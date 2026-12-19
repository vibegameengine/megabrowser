export interface EmbeddedPanelArgs {
  tabId: string;
  loadError: string;
  shouldShowLoading: (isLoading: boolean) => boolean;
  isLoading: boolean;
}

export type EmbeddedPanelKind = 'none' | 'error' | 'imposter' | 'loading';

export interface EmbeddedPanelResult {
  overlay: boolean;
  kind: EmbeddedPanelKind;
  snapshotUrl?: string | null;
}

export interface ImposterHost {
  readonly available: boolean;
  listSnapshots(): Promise<Record<string, number>>;
  fetchSnapshot(tabId: string): Promise<Blob | null>;
  deleteSnapshot(tabId: string): void;
}

type WakeMode = 'sleep' | 'suspend';

interface CachedBlob {
  rev: number;
  url: string;
  lastUsed: number;
}

interface WakeState {
  mode: WakeMode;
  showSpinner: boolean;
  spinnerTimer: number;
  fallbackTimer: number;
  handoffRaf: number;
}

const MAX_BLOB_CACHE = 16;
const SPINNER_DELAY_MS = 200;
const SUSPEND_SETTLE_MS = 160;
const SLEEP_FALLBACK_MS = 4_000;

export class TabImposterController {
  private readonly host: ImposterHost;
  private readonly onUpdate: () => void;
  private readonly known = new Map<string, number>();
  private readonly blobs = new Map<string, CachedBlob>();
  private readonly inflight = new Map<string, number>();
  private readonly waking = new Map<string, WakeState>();
  private lruTick = 0;

  constructor(host: ImposterHost, onUpdate: () => void) {
    this.host = host;
    this.onUpdate = onUpdate;
  }

  async hydrate(): Promise<void> {
    if (!this.host.available) return;
    const revs = await this.host.listSnapshots();
    for (const [tabId, rev] of Object.entries(revs)) {
      if (typeof rev === 'number' && rev > 0) this.known.set(tabId, rev);
    }
  }

  onSnapshotStored(tabId: string, rev: number): void {
    const prev = this.known.get(tabId) ?? 0;
    if (rev <= prev) return;
    this.known.set(tabId, rev);
    void this.prefetch(tabId, rev);
  }

  hasSnapshot(tabId: string): boolean {
    return this.blobs.has(tabId) || this.known.has(tabId);
  }

  isShowing(tabId: string): boolean {
    return this.waking.has(tabId) && this.blobs.has(tabId);
  }

  isWaking(tabId: string): boolean {
    return this.waking.has(tabId);
  }

  shouldShowSpinner(tabId: string): boolean {
    return this.waking.get(tabId)?.showSpinner === true;
  }

  beginWake(tabId: string, mode: WakeMode): void {
    if (!this.host.available || !this.hasSnapshot(tabId)) return;
    this.clearWake(tabId);
    const rev = this.known.get(tabId) ?? 0;
    if (!this.blobs.has(tabId) || (rev > 0 && this.blobs.get(tabId)!.rev < rev)) {
      void this.prefetch(tabId, rev);
    }
    const spinnerTimer = window.setTimeout(() => {
      const entry = this.waking.get(tabId);
      if (!entry || entry.showSpinner) return;
      entry.showSpinner = true;
      this.onUpdate();
    }, SPINNER_DELAY_MS);
    const fallbackMs = mode === 'suspend' ? SUSPEND_SETTLE_MS : SLEEP_FALLBACK_MS;
    const fallbackTimer = window.setTimeout(() => this.finishWake(tabId), fallbackMs);
    this.waking.set(tabId, { mode, showSpinner: false, spinnerTimer, fallbackTimer, handoffRaf: 0 });
  }

  onTabContentReady(tabId: string): void {
    const entry = this.waking.get(tabId);
    if (!entry || entry.handoffRaf) return;
    entry.handoffRaf = window.requestAnimationFrame(() => {
      const cur = this.waking.get(tabId);
      if (!cur) return;
      cur.handoffRaf = window.requestAnimationFrame(() => this.finishWake(tabId));
    });
  }

  cancelWake(tabId: string): void {
    if (!this.clearWake(tabId)) return;
    this.onUpdate();
  }

  forget(tabId: string, deleteRemote: boolean): void {
    this.clearWake(tabId);
    this.known.delete(tabId);
    this.inflight.delete(tabId);
    const cached = this.blobs.get(tabId);
    if (cached) {
      URL.revokeObjectURL(cached.url);
      this.blobs.delete(tabId);
    }
    if (deleteRemote) this.host.deleteSnapshot(tabId);
  }

  getSnapshotUrl(tabId: string): string | null {
    const cached = this.blobs.get(tabId);
    if (!cached) return null;
    cached.lastUsed = ++this.lruTick;
    return cached.url;
  }

  resolveEmbeddedPanel(args: EmbeddedPanelArgs): EmbeddedPanelResult {
    const showImposter = !args.loadError && this.isShowing(args.tabId);
    const showLoading = !showImposter && args.shouldShowLoading(args.isLoading);
    if (args.loadError) return { overlay: true, kind: 'error' };
    if (showImposter) return { overlay: true, kind: 'imposter', snapshotUrl: this.getSnapshotUrl(args.tabId) };
    if (showLoading) return { overlay: true, kind: 'loading' };
    return { overlay: false, kind: 'none' };
  }

  private finishWake(tabId: string): void {
    if (!this.clearWake(tabId)) return;
    this.onUpdate();
  }

  private clearWake(tabId: string): boolean {
    const entry = this.waking.get(tabId);
    if (!entry) return false;
    window.clearTimeout(entry.spinnerTimer);
    window.clearTimeout(entry.fallbackTimer);
    if (entry.handoffRaf) window.cancelAnimationFrame(entry.handoffRaf);
    this.waking.delete(tabId);
    return true;
  }

  private async prefetch(tabId: string, rev: number): Promise<void> {
    if (this.inflight.get(tabId) === rev) return;
    this.inflight.set(tabId, rev);
    try {
      const blob = await this.host.fetchSnapshot(tabId);
      if (!blob || !blob.size) return;
      if (this.inflight.get(tabId) !== rev) return;
      if (!this.known.has(tabId)) return;
      const prev = this.blobs.get(tabId);
      if (prev) URL.revokeObjectURL(prev.url);
      const url = URL.createObjectURL(blob);
      this.blobs.set(tabId, { rev, url, lastUsed: ++this.lruTick });
      this.evictBlobs();
      if (this.waking.has(tabId)) this.onUpdate();
    } finally {
      if (this.inflight.get(tabId) === rev) this.inflight.delete(tabId);
    }
  }

  private evictBlobs(): void {
    while (this.blobs.size > MAX_BLOB_CACHE) {
      let oldestId = '';
      let oldestTick = Infinity;
      for (const [id, entry] of this.blobs) {
        if (this.waking.has(id)) continue;
        if (entry.lastUsed < oldestTick) {
          oldestTick = entry.lastUsed;
          oldestId = id;
        }
      }
      if (!oldestId) break;
      const victim = this.blobs.get(oldestId);
      if (victim) URL.revokeObjectURL(victim.url);
      this.blobs.delete(oldestId);
    }
  }
}
