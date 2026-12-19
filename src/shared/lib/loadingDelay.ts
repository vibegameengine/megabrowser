import { t } from '../../i18n/i18n.tsx';

export const LOADING_SPINNER_DELAY_MS = 200;
const STOP_GRACE_MS = 400;
const REPEAT_ABORT_GRACE_MS = 180;

export class LoadingSpinnerDelay {
  private readonly startedAt = new Map<string, number>();
  private readonly timers = new Map<string, number>();
  private readonly navStartedAt = new Map<string, number>();
  private readonly stoppedAt = new Map<string, number>();
  private readonly committed = new Map<string, string>();

  constructor(private readonly onThreshold: (tabId: string) => void) {}

  start(tabId: string, reset = true): void {
    if (reset) {
      this.clearTimer(tabId);
      this.stoppedAt.delete(tabId);
      this.navStartedAt.set(tabId, Date.now());
    }
    if (this.startedAt.has(tabId)) return;
    this.startedAt.set(tabId, Date.now());
    const id = window.setTimeout(() => {
      this.timers.delete(tabId);
      if (this.startedAt.has(tabId)) this.onThreshold(tabId);
    }, LOADING_SPINNER_DELAY_MS);
    this.timers.set(tabId, id);
  }

  private clearTimer(tabId: string): void {
    const id = this.timers.get(tabId);
    if (id !== undefined) {
      window.clearTimeout(id);
      this.timers.delete(tabId);
    }
    this.startedAt.delete(tabId);
  }

  clear(tabId: string): void {
    this.clearTimer(tabId);
    this.navStartedAt.delete(tabId);
  }

  markStopped(tabId: string): void {
    this.stoppedAt.set(tabId, Date.now());
    this.clear(tabId);
  }

  isStopped(tabId: string): boolean {
    return this.stoppedAt.has(tabId);
  }

  clearStopped(tabId: string): void {
    this.stoppedAt.delete(tabId);
  }

  shouldIgnoreStoppedEvent(tabId: string, loading: boolean): boolean {
    const at = this.stoppedAt.get(tabId);
    if (at === undefined) return false;
    if (!loading) {
      this.stoppedAt.delete(tabId);
      return true;
    }
    if (Date.now() - at > STOP_GRACE_MS) {
      this.stoppedAt.delete(tabId);
      return false;
    }
    return true;
  }

  isRepeatAbortEvent(tabId: string, loading: boolean, hasContent: boolean, error: string): boolean {
    if (loading || hasContent || error) return false;
    const at = this.navStartedAt.get(tabId);
    return at !== undefined && Date.now() - at < REPEAT_ABORT_GRACE_MS;
  }

  setCommittedUrl(tabId: string, url: string): void {
    if (url) this.committed.set(tabId, url);
    else this.committed.delete(tabId);
  }

  committedUrl(tabId: string): string {
    return this.committed.get(tabId) ?? '';
  }

  release(tabId: string): void {
    this.clear(tabId);
    this.stoppedAt.delete(tabId);
    this.committed.delete(tabId);
  }

  shouldShow(tabId: string, isLoading: boolean): boolean {
    if (!isLoading) {
      this.clear(tabId);
      return false;
    }
    if (!this.startedAt.has(tabId)) this.start(tabId, false);
    const start = this.startedAt.get(tabId) ?? Date.now();
    return Date.now() - start >= LOADING_SPINNER_DELAY_MS;
  }
}

export function errorMessageOf(code: string): string {
  switch (code) {
    case 'dns': return t('error.dns');
    case 'connection_refused': return t('error.connection_refused');
    case 'timeout': return t('error.timeout');
    case 'connection_reset': return t('error.connection_reset');
    case 'offline': return t('error.offline');
    case 'tls_error': return t('error.tls_error');
    case 'redirect_loop': return t('error.redirect_loop');
    case 'file_not_found': return t('error.file_not_found');
    default: return t('error.default');
  }
}
