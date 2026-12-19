import type { DownloadRowAction } from './DownloadCard.tsx';
import type { DownloadsPageState } from './types.ts';
import type { DownloadModalSpec } from './DownloadsPopover.tsx';
import type { MbDownloadItem, MbHostLink } from '../../shared/api/hostLink.ts';
import { t } from '../../i18n/i18n.tsx';
import { closeActiveOverlay, setMenuOverlay } from '../../shared/ui/overlayStore.ts';

export interface ShellDownloadsOptions {
  host: MbHostLink;
  getIdentityId: () => string;
  isPrivate: () => boolean;
  onUpdate: () => void;
  onCopyUrl: (url: string) => void;
  onToast?: (message: string) => void;
}

export class ShellDownloads {
  items: MbDownloadItem[] = [];
  speedLimit = 0;
  popoverAnchor: HTMLElement | null = null;
  modal: { spec: DownloadModalSpec; resolve: (ok: boolean) => void } | null = null;
  pageState: DownloadsPageState = { query: '', status: 'all', type: 'all', feedback: '' };
  private refreshInFlight = false;
  private refreshQueued = false;
  private feedbackTimer = 0;
  private prevStates = new Map<string, MbDownloadItem['state']>();
  private hasLoadedOnce = false;

  constructor(private readonly opts: ShellDownloadsOptions) {}

  isPopoverOpen(): boolean {
    return this.popoverAnchor !== null;
  }

  isModalOpen(): boolean {
    return this.modal !== null;
  }

  patchPageState(patch: Partial<DownloadsPageState>): void {
    this.pageState = { ...this.pageState, ...patch };
    this.opts.onUpdate();
  }

  setSpeedLimit(limit: number): void {
    this.speedLimit = limit;
    this.opts.host.setDownloadSpeedLimit(limit);
    this.opts.onUpdate();
  }

  togglePopover(anchor: HTMLElement): void {
    if (this.popoverAnchor) {
      this.closePopover(true);
      return;
    }
    closeActiveOverlay();
    this.popoverAnchor = anchor;
    this.opts.onUpdate();
    void this.refresh();
  }

  closePopover(restoreFocus: boolean): void {
    if (!this.popoverAnchor) return;
    const trigger = this.popoverAnchor;
    this.popoverAnchor = null;
    if (!this.modal) setMenuOverlay(false);
    this.opts.onUpdate();
    if (restoreFocus) {
      window.requestAnimationFrame(() => {
        const live = document.querySelector<HTMLElement>('[data-testid="downloads-toolbar-btn"]');
        (live ?? (trigger.isConnected ? trigger : null))?.focus();
      });
    }
  }

  resolveModal(accepted: boolean): void {
    const active = this.modal;
    if (!active) return;
    this.modal = null;
    if (!this.popoverAnchor) setMenuOverlay(false);
    this.opts.onUpdate();
    if (!accepted && active.spec.trigger?.isConnected) active.spec.trigger.focus();
    active.resolve(accepted);
  }

  openModal(spec: DownloadModalSpec): Promise<boolean> {
    if (this.modal) this.resolveModal(false);
    return new Promise<boolean>((resolve) => {
      this.modal = { spec, resolve };
      setMenuOverlay(true);
      this.opts.onUpdate();
    });
  }

  async refresh(): Promise<void> {
    if (!this.opts.host.available) return;
    if (this.refreshInFlight) {
      this.refreshQueued = true;
      return;
    }
    this.refreshInFlight = true;
    try {
      const res = await this.opts.host.listDownloads(this.opts.getIdentityId(), this.opts.isPrivate());
      this.emitStateToasts(res.downloads);
      this.items = res.downloads;
      this.speedLimit = res.speedLimit;
      this.opts.onUpdate();
    } finally {
      this.refreshInFlight = false;
      if (this.refreshQueued) {
        this.refreshQueued = false;
        void this.refresh();
      }
    }
  }

  async confirmClosePrivateWindow(trigger?: HTMLElement | null): Promise<boolean> {
    if (!this.opts.isPrivate()) return true;
    await this.refresh();
    const unfinished = this.items.filter((d) => d.state !== 'done').length;
    if (unfinished === 0) {
      await this.opts.host.closePrivateDownloads();
      return true;
    }
    const ok = await this.openModal({
      title: t('downloads.closePrivateTitle'),
      copy: t('downloads.closePrivateCopy', { count: unfinished }),
      keepLabel: t('downloads.keepWindowOpen'),
      acceptLabel: t('downloads.closeWindow'),
      trigger,
    });
    if (ok) await this.opts.host.closePrivateDownloads();
    return ok;
  }

  async handleAction(action: DownloadRowAction, item: MbDownloadItem, trigger: HTMLElement): Promise<void> {
    if (action === 'copy') {
      this.opts.onCopyUrl(item.url);
      return;
    }
    if (action === 'cancel') {
      const ok = await this.openModal({
        title: t('downloads.cancelTitle'),
        copy: t('downloads.cancelCopy', { filename: item.filename }),
        keepLabel: t('downloads.keepDownload'),
        acceptLabel: t('downloads.actCancel'),
        trigger,
      });
      if (!ok) return;
      await this.opts.host.downloadAction(item.id, 'cancel', this.opts.getIdentityId(), this.opts.isPrivate());
      this.tell(t('downloads.feedbackCanceled'));
      await this.refresh();
      return;
    }
    const ok = await this.opts.host.downloadAction(item.id, action, this.opts.getIdentityId(), this.opts.isPrivate());
    if (action === 'remove') this.tell(t('downloads.feedbackRemoved'));
    if (action === 'open' && !ok) this.tell(t('downloads.feedbackMissing'));
    await this.refresh();
  }

  async handleBulk(action: 'pause-all' | 'resume-all' | 'clear-completed', trigger: HTMLElement): Promise<void> {
    if (action === 'clear-completed') {
      const count = this.items.filter((d) => d.state === 'done').length;
      if (count === 0) return;
      const ok = await this.openModal({
        title: t('downloads.clearTitle', { count }),
        copy: t('downloads.clearCopy'),
        keepLabel: t('downloads.keepHistory'),
        acceptLabel: t('downloads.clearHistory'),
        trigger,
      });
      if (!ok) return;
      const removed = await this.opts.host.downloadBulk('clear-completed', this.opts.getIdentityId(), this.opts.isPrivate());
      this.tell(t('downloads.feedbackCleared', { count: removed }));
      await this.refresh();
      return;
    }
    await this.opts.host.downloadBulk(action, this.opts.getIdentityId(), this.opts.isPrivate());
    await this.refresh();
  }

  private emitStateToasts(nextItems: MbDownloadItem[]): void {
    const nextStates = new Map<string, MbDownloadItem['state']>();
    for (const item of nextItems) {
      nextStates.set(item.id, item.state);
      if (!this.hasLoadedOnce) continue;
      const prev = this.prevStates.get(item.id);
      if (!prev && (item.state === 'active' || item.state === 'retrying')) {
        this.opts.onToast?.(t('downloads.toastStarted', { filename: item.filename }));
      } else if (prev && prev !== 'done' && item.state === 'done') {
        this.opts.onToast?.(t('downloads.toastCompleted', { filename: item.filename }));
      }
    }
    this.prevStates = nextStates;
    this.hasLoadedOnce = true;
  }

  private tell(message: string): void {
    this.pageState = { ...this.pageState, feedback: message };
    window.clearTimeout(this.feedbackTimer);
    this.feedbackTimer = window.setTimeout(() => {
      this.pageState = { ...this.pageState, feedback: '' };
      this.opts.onUpdate();
    }, 3600);
    this.opts.onUpdate();
  }
}
