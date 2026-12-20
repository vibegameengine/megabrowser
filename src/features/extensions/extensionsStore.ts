import type { MbHostLink } from '../../shared/api/hostLink.ts';
import { getLocale } from '../../i18n/i18n.tsx';
import type {
  MbExtensionsActionResult,
  MbExtensionsStatus,
  MbNrAutoPatch,
  MbNrAutoStatus,
  MbTabNrMode,
  MbWebExtension,
} from '../../shared/api/extensionsTypes.ts';
import {
  allowNrOrigin,
  fetchExtensionsStatus,
  importNrModelFolder,
  inspectUnpackedWebExt,
  installNrRuntime,
  installUnpackedWebExt,
  pinWebExtension,
  recheckNrHardware,
  removeWebExtension,
  revokeNrOrigin,
  toggleNrEnabled,
  toggleNrPinned,
  toggleWebExtension,
  uninstallNrModule,
  updateNrAutoConfig,
} from '../../shared/api/extensionsApi.ts';

export interface ExtensionsStoreDeps {
  host: MbHostLink;
  getIdentityId: () => string;
  onUpdate: () => void;
}

function toOrigin(raw: string): string {
  if (!raw) return '';
  try {
    return new URL(raw).origin;
  } catch {
    return raw;
  }
}

const PINNED_HINT_KEY = 'megabrowser.nr.lastPinned';

function mergeAutoPatch(cur: MbNrAutoStatus, patch: MbNrAutoPatch): MbNrAutoStatus {
  return {
    ...cur,
    ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
    ...(patch.intensity !== undefined ? { intensity: patch.intensity } : {}),
    ...(patch.localTone !== undefined ? { localTone: patch.localTone } : {}),
    ...(patch.localStructure !== undefined ? { localStructure: patch.localStructure } : {}),
    ...(patch.skinStructure !== undefined ? { skinStructure: patch.skinStructure } : {}),
    ...(patch.colorStrength !== undefined ? { colorStrength: patch.colorStrength } : {}),
    ...(patch.paperWhite !== undefined ? { paperWhite: patch.paperWhite } : {}),
    ...(patch.quality !== undefined ? { quality: patch.quality } : {}),
    ...(patch.style !== undefined ? { style: patch.style } : {}),
    ...(patch.passes !== undefined ? { passes: patch.passes } : {}),
    ...(patch.temporal !== undefined ? { temporal: patch.temporal } : {}),
    ...(patch.splitEnabled !== undefined ? { splitEnabled: patch.splitEnabled } : {}),
    ...(patch.splitPos !== undefined ? { splitPos: patch.splitPos } : {}),
  };
}

function mergeAutoTelemetry(cur: MbNrAutoStatus, incoming: MbNrAutoStatus): MbNrAutoStatus {
  return {
    ...cur,
    working: incoming.working,
    framesProcessed: incoming.framesProcessed,
    width: incoming.width,
    height: incoming.height,
    backend: incoming.backend,
    gpuMs: incoming.gpuMs,
    statusCode: incoming.statusCode,
  };
}

function readPinnedHint(): boolean {
  try {
    return localStorage.getItem(PINNED_HINT_KEY) === '1';
  } catch {
    return false;
  }
}

function writePinnedHint(pinned: boolean): void {
  try {
    localStorage.setItem(PINNED_HINT_KEY, pinned ? '1' : '0');
  } catch {
    void 0;
  }
}

export function formatBytesCompact(bytes: number): string {
  const ru = getLocale() === 'ru';
  const [b, kb, mb, gb] = ru ? ['Б', 'КБ', 'МБ', 'ГБ'] : ['B', 'KB', 'MB', 'GB'];
  if (bytes <= 0) return `0 ${b}`;
  if (bytes < 1024) return `${bytes} ${b}`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} ${kb}`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} ${mb}`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} ${gb}`;
}

export class ExtensionsController {
  status: MbExtensionsStatus | null = null;
  lastKnownPinned = readPinnedHint();
  busy = false;
  lastError = '';
  sitePanelOpen = false;
  splitBarVisible = false;
  pendingWebPreview: MbWebExtension | null = null;
  private readonly tabAllowedOrigins = new Map<string, string>();
  private readonly tabNrModes = new Map<string, MbTabNrMode>();
  private readonly autoTabUrls = new Map<string, string>();
  private readonly autoOrigins = new Set<string>();
  private activeAutoTabId = '';
  private activeAutoUrl = '';
  private lastSyncedTabKey = '';
  private autoNrSeq = 0;
  private pendingAutoPatch: MbNrAutoPatch | null = null;
  private autoFlushPromise: Promise<MbExtensionsActionResult> | null = null;
  private readonly deps: ExtensionsStoreDeps;

  constructor(deps: ExtensionsStoreDeps) {
    this.deps = deps;
  }

  async refresh(): Promise<void> {
    if (!this.deps.host.available) return;
    const seq = this.autoNrSeq;
    const data = await fetchExtensionsStatus(this.deps.host, this.deps.getIdentityId());
    if (data) {
      this.applyIncomingStatus(data, seq !== this.autoNrSeq || this.pendingAutoPatch !== null || this.autoFlushPromise !== null);
      this.lastKnownPinned = data.nr.pinned;
      writePinnedHint(data.nr.pinned);
      this.deps.onUpdate();
    }
  }

  async recheck(): Promise<void> {
    await this.runBusy(async () => {
      const data = await recheckNrHardware(this.deps.host, this.deps.getIdentityId());
      if (data) this.status = data;
    });
  }

  async installRuntime(folder?: string): Promise<MbExtensionsActionResult> {
    return this.runAction(() => installNrRuntime(this.deps.host, this.deps.getIdentityId(), folder));
  }

  async importModel(folder?: string): Promise<MbExtensionsActionResult> {
    return this.runAction(() => importNrModelFolder(this.deps.host, this.deps.getIdentityId(), folder));
  }

  async setNrEnabled(enabled: boolean): Promise<MbExtensionsActionResult> {
    const res = await this.runAction(() => toggleNrEnabled(this.deps.host, this.deps.getIdentityId(), enabled));
    if (res.ok && !enabled) {
      this.tabAllowedOrigins.clear();
      this.tabNrModes.clear();
    }
    return res;
  }

  async setNrPinned(pinned: boolean): Promise<MbExtensionsActionResult> {
    return this.runAction(() => toggleNrPinned(this.deps.host, this.deps.getIdentityId(), pinned));
  }

  async setAutoNrConfig(
    patch: MbNrAutoPatch,
    tabId?: string,
    url?: string,
  ): Promise<MbExtensionsActionResult> {
    const origin = url ? toOrigin(url) : '';
    if (patch.enabled === true && tabId && url) {
      this.activeAutoTabId = tabId;
      this.activeAutoUrl = url;
      this.autoTabUrls.set(tabId, url);
      if (patch.remember && origin) this.autoOrigins.add(origin);
    } else if (patch.enabled === false) {
      if (tabId) this.autoTabUrls.delete(tabId);
      if (origin) this.autoOrigins.delete(origin);
      this.activeAutoTabId = '';
      this.activeAutoUrl = '';
    }
    if (patch.splitEnabled === true) {
      this.splitBarVisible = true;
    } else if (patch.splitEnabled === false || patch.enabled === false) {
      this.splitBarVisible = false;
    }
    this.autoNrSeq += 1;
    if (this.status?.nr.autoNr) {
      this.status = {
        ...this.status,
        nr: {
          ...this.status.nr,
          autoNr: mergeAutoPatch(this.status.nr.autoNr, patch),
        },
      };
      this.deps.onUpdate();
    }
    this.pendingAutoPatch = this.pendingAutoPatch
      ? {
          ...this.pendingAutoPatch,
          ...patch,
          ...(this.pendingAutoPatch.reset || patch.reset ? { reset: true } : {}),
        }
      : { ...patch };
    return this.flushAutoNrQueue();
  }

  private applyIncomingStatus(data: MbExtensionsStatus, preserveAutoControls: boolean): void {
    const curAuto = this.status?.nr.autoNr;
    const nextAuto = data.nr.autoNr;
    if (preserveAutoControls && curAuto && nextAuto) {
      this.status = {
        ...data,
        nr: {
          ...data.nr,
          autoNr: mergeAutoTelemetry(curAuto, nextAuto),
        },
      };
      return;
    }
    this.status = data;
  }

  private flushAutoNrQueue(): Promise<MbExtensionsActionResult> {
    if (this.autoFlushPromise) return this.autoFlushPromise;
    const run = async (): Promise<MbExtensionsActionResult> => {
      let lastRes: MbExtensionsActionResult = { ok: true };
      while (this.pendingAutoPatch) {
        const next = this.pendingAutoPatch;
        this.pendingAutoPatch = null;
        const seqBefore = this.autoNrSeq;
        const res = await updateNrAutoConfig(this.deps.host, this.deps.getIdentityId(), next);
        lastRes = res;
        let changed = false;
        if (res.status) {
          this.applyIncomingStatus(res.status, this.autoNrSeq !== seqBefore || this.pendingAutoPatch !== null);
          changed = true;
        } else if (!res.ok) {
          this.lastError = res.error ?? res.code ?? 'Operation failed';
          changed = true;
        }
        if (changed) this.deps.onUpdate();
      }
      return lastRes;
    };
    const promise = run().finally(() => {
      this.autoFlushPromise = null;
    });
    this.autoFlushPromise = promise;
    return promise;
  }

  isAutoBoundTo(tabId: string, url: string): boolean {
    return !!tabId && !!url && this.activeAutoTabId === tabId && this.activeAutoUrl === url;
  }

  syncActiveTabContext(tabId: string, url: string, isRealUrl: boolean): void {
    const origin = isRealUrl ? toOrigin(url) : '';
    const key = `${tabId}|${isRealUrl ? url : ''}`;
    if (key === this.lastSyncedTabKey) return;
    this.lastSyncedTabKey = key;
    const auto = this.status?.nr.autoNr;
    if (!auto) return;
    if (!isRealUrl || !tabId || !origin) {
      if (auto.enabled || auto.splitEnabled) {
        void this.setAutoNrConfig({ enabled: false, splitEnabled: false });
      }
      return;
    }
    const wantAutoHere =
      !!this.status?.nr.enabled &&
      (this.autoTabUrls.get(tabId) === url || this.autoOrigins.has(origin));
    if (wantAutoHere) {
      if (!this.isAutoBoundTo(tabId, url) || auto.splitEnabled) {
        void this.setAutoNrConfig({ enabled: true, splitEnabled: false, reset: true }, tabId, url);
      }
    } else if (auto.enabled || auto.splitEnabled) {
      void this.setAutoNrConfig({ enabled: false, splitEnabled: false });
    }
  }

  async allowOriginAlways(origin: string): Promise<MbExtensionsActionResult> {
    return this.runAction(() => allowNrOrigin(this.deps.host, this.deps.getIdentityId(), origin));
  }

  async revokeOrigin(origin: string): Promise<MbExtensionsActionResult> {
    for (const [tabId, allowed] of this.tabAllowedOrigins.entries()) {
      if (allowed === origin) {
        this.tabAllowedOrigins.delete(tabId);
        this.tabNrModes.delete(tabId);
      }
    }
    return this.runAction(() => revokeNrOrigin(this.deps.host, this.deps.getIdentityId(), origin));
  }

  async uninstallNr(): Promise<MbExtensionsActionResult> {
    const res = await this.runAction(() => uninstallNrModule(this.deps.host, this.deps.getIdentityId()));
    if (res.ok) {
      this.tabAllowedOrigins.clear();
      this.tabNrModes.clear();
    }
    return res;
  }

  allowOriginInTab(tabId: string, origin: string): void {
    this.tabAllowedOrigins.set(tabId, origin);
    this.tabNrModes.set(tabId, 'allowed');
    this.deps.onUpdate();
  }

  isOriginAllowed(tabId: string, originOrUrl: string): boolean {
    const origin = toOrigin(originOrUrl);
    if (!origin) return false;
    if (this.tabAllowedOrigins.get(tabId) === origin) return true;
    return this.status?.nr.allowedOrigins.includes(origin) ?? false;
  }

  tabModeFor(tabId: string, originOrUrl: string): MbTabNrMode {
    const origin = toOrigin(originOrUrl);
    if (this.isAutoBoundTo(tabId, originOrUrl) && this.status?.nr.autoNr?.enabled) return 'working';
    const explicit = this.tabNrModes.get(tabId);
    if (explicit === 'working' || explicit === 'fallback') return explicit;
    if (this.isOriginAllowed(tabId, origin) && this.status?.nr.enabled) return 'allowed';
    return 'ordinary';
  }

  clearTabState(tabId: string): void {
    this.tabAllowedOrigins.delete(tabId);
    this.tabNrModes.delete(tabId);
    this.autoTabUrls.delete(tabId);
    if (this.activeAutoTabId === tabId) {
      this.activeAutoTabId = '';
      this.activeAutoUrl = '';
      if (this.status?.nr.autoNr?.enabled || this.status?.nr.autoNr?.splitEnabled) {
        void this.setAutoNrConfig({ enabled: false, splitEnabled: false });
      }
    }
  }

  async inspectUnpacked(folder?: string): Promise<MbExtensionsActionResult> {
    const res = await this.runAction(() =>
      inspectUnpackedWebExt(this.deps.host, this.deps.getIdentityId(), folder),
    );
    if (res.ok && res.preview) {
      this.pendingWebPreview = res.preview;
      this.deps.onUpdate();
    }
    return res;
  }

  cancelWebPreview(): void {
    this.pendingWebPreview = null;
    this.deps.onUpdate();
  }

  setSitePanelOpen(open: boolean): void {
    this.sitePanelOpen = open;
    this.deps.onUpdate();
  }

  dismissTransientOverlays(): void {
    if (!this.sitePanelOpen && !this.splitBarVisible) return;
    this.sitePanelOpen = false;
    this.splitBarVisible = false;
    this.deps.onUpdate();
  }

  async confirmInstallPendingWebExt(): Promise<MbExtensionsActionResult> {
    const preview = this.pendingWebPreview;
    if (!preview) return { ok: false, code: 'no_preview' };
    this.pendingWebPreview = null;
    return this.runAction(() =>
      installUnpackedWebExt(this.deps.host, this.deps.getIdentityId(), preview.sourcePath),
    );
  }

  async setWebExtEnabled(id: string, enabled: boolean): Promise<MbExtensionsActionResult> {
    return this.runAction(() => toggleWebExtension(this.deps.host, this.deps.getIdentityId(), id, enabled));
  }

  async setWebExtPinned(id: string, pinned: boolean): Promise<MbExtensionsActionResult> {
    return this.runAction(() => pinWebExtension(this.deps.host, this.deps.getIdentityId(), id, pinned));
  }

  async removeWebExt(id: string): Promise<MbExtensionsActionResult> {
    return this.runAction(() => removeWebExtension(this.deps.host, this.deps.getIdentityId(), id));
  }

  private async runBusy(fn: () => Promise<void>): Promise<void> {
    this.busy = true;
    this.lastError = '';
    this.deps.onUpdate();
    try {
      await fn();
    } finally {
      this.busy = false;
      this.deps.onUpdate();
    }
  }

  private async runAction(fn: () => Promise<MbExtensionsActionResult>): Promise<MbExtensionsActionResult> {
    this.busy = true;
    this.lastError = '';
    this.deps.onUpdate();
    try {
      const res = await fn();
      if (res.status) {
        this.status = res.status;
        this.lastKnownPinned = res.status.nr.pinned;
        writePinnedHint(res.status.nr.pinned);
      }
      if (!res.ok && res.code !== 'cancelled') {
        this.lastError = res.error ?? res.code ?? 'Operation failed';
      }
      return res;
    } finally {
      this.busy = false;
      this.deps.onUpdate();
    }
  }
}
