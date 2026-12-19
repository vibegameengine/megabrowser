import type {
  MbDownloadsResponse,
  MbFindRequest,
  MbHostEvent,
  MbHostIdentityRef,
  MbHostTabRef,
  MbImportResult,
  MbImportSource,
  MbPageCommand,
} from './hostLinkTypes.ts';

export type {
  MbDownloadItem, MbDownloadSegment, MbDownloadsResponse, MbFindRequest, MbHostEvent,
  MbImportItem, MbImportResult, MbImportSource, MbPageCommand, MbPageState,
  MbShaderCachePolicy, MbShaderCachePolicyPatch, MbShaderCacheQuotaExceeded,
  MbShaderCacheSite, MbShaderCacheStatus, MbShaderStaleMode,
} from './hostLinkTypes.ts';

function consumeHostToken(): string {
  const w = window as unknown as { __mbHostToken?: string };
  if (typeof w.__mbHostToken === 'string' && w.__mbHostToken.length > 0) {
    const token = w.__mbHostToken;
    delete w.__mbHostToken;
    return token;
  }
  const hash = location.hash.startsWith('#') ? location.hash.slice(1) : '';
  const params = new URLSearchParams(hash);
  const token = params.get('token') ?? '';
  if (token) {
    params.delete('token');
    const rest = params.toString();
    history.replaceState(null, '', location.pathname + location.search + (rest ? `#${rest}` : ''));
  }
  return token;
}

export class MbHostLink {
  private readonly port = new URLSearchParams(location.search).get('host');
  private readonly windowId = new URLSearchParams(location.search).get('window') ?? '1';
  private readonly token = consumeHostToken();
  private shown: string | null = null;
  private home = true;
  private readonly started = new Map<string, string>();
  private sendQueue: Promise<void> = Promise.resolve();

  get available(): boolean {
    return !!this.port && !!this.token;
  }

  getEndpoint(): { port: string; windowId: string; token: string } | null {
    return this.port && this.token ? { port: this.port, windowId: this.windowId, token: this.token } : null;
  }

  private headers(): Record<string, string> {
    return { 'X-Megabrowser-Token': this.token };
  }

  private send(path: string, args: Record<string, string> = {}): void {
    if (!this.available) return;
    const query = new URLSearchParams({ ...args, window: this.windowId }).toString();
    const url = `http://127.0.0.1:${this.port}${path}?${query}`;
    const headers = this.headers();
    this.sendQueue = this.sendQueue
      .then(() => fetch(url, { method: 'POST', headers }).then(() => undefined))
      .catch(() => undefined);
  }

  async clipboardText(): Promise<string> {
    if (!this.available) return '';
    const response = await fetch(`http://127.0.0.1:${this.port}/clipboard`, { headers: this.headers() });
    return response.ok ? response.text() : '';
  }

  async userKeymap(): Promise<string> {
    if (!this.available) return '';
    const response = await fetch(`http://127.0.0.1:${this.port}/keymap/user`, { headers: this.headers() });
    return response.ok ? response.text() : '';
  }

  publishKeymap(compiled: string): void {
    if (!this.available) return;
    void fetch(`http://127.0.0.1:${this.port}/keymap`, {
      method: 'POST',
      headers: this.headers(),
      body: compiled,
    }).catch(() => undefined);
  }

  listen(onEvent: (event: MbHostEvent) => void): void {
    if (!this.available) return;
    const qs = new URLSearchParams({ window: this.windowId }).toString();
    const url = `http://127.0.0.1:${this.port}/events?${qs}`;
    const connect = async (): Promise<void> => {
      try {
        const res = await fetch(url, {
          headers: { ...this.headers(), Accept: 'text/event-stream' },
          cache: 'no-store',
        });
        if (!res.ok || !res.body) {
          setTimeout(() => void connect(), 1000);
          return;
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = '';
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          for (;;) {
            const sep = buf.indexOf('\n\n');
            if (sep < 0) break;
            const frame = buf.slice(0, sep);
            buf = buf.slice(sep + 2);
            for (const line of frame.split('\n')) {
              if (line.startsWith('data: ')) {
                try {
                  onEvent(JSON.parse(line.slice(6)) as MbHostEvent);
                } catch {
                  continue;
                }
              }
            }
          }
        }
      } catch {
        setTimeout(() => void connect(), 1000);
        return;
      }
      setTimeout(() => void connect(), 1000);
    };
    void connect();
  }

  window(action: 'minimize' | 'maximize' | 'close' | 'drag' | 'fullscreen'): void {
    this.send(`/${action}`);
  }

  isStarted(tabId: string): boolean {
    return this.started.has(tabId);
  }

  page(tabId: string, command: MbPageCommand): void {
    if (this.started.has(tabId)) this.send('/page', { id: tabId, command });
  }

  suspend(tabId: string, on: boolean): void {
    if (this.started.has(tabId)) this.send('/suspend', { id: tabId, on: on ? '1' : '0' });
  }

  openWindow(options: { private?: boolean; open?: string; group?: string; identity?: string; reuse?: boolean; x?: number; y?: number } = {}): void {
    const args: Record<string, string> = {};
    if (options.private) args.private = '1';
    if (options.open) args.open = options.open;
    if (options.group) args.group = options.group;
    if (options.identity) args.identity = options.identity;
    if (options.reuse) args.reuse = '1';
    if (options.x !== undefined) args.x = String(Math.round(options.x));
    if (options.y !== undefined) args.y = String(Math.round(options.y));
    this.send('/new-window', args);
  }

  setIdentity(identityId: string): void {
    if (identityId) this.send('/set-identity', { identity: identityId });
  }

  faviconUrl(pageUrl: string): string | null {
    if (!this.port || !/^https?:\/\//i.test(pageUrl)) return null;
    return `http://127.0.0.1:${this.port}/favicon?url=${encodeURIComponent(pageUrl)}`;
  }

  detachTab(tab: MbHostTabRef, identity: MbHostIdentityRef, screenX: number, screenY: number): void {
    this.send('/detach-tab', {
      id: tab.id,
      url: tab.url,
      title: tab.title,
      identity: identity.id,
      private: identity.isPrivate ? '1' : '0',
      x: String(Math.round(screenX)),
      y: String(Math.round(screenY)),
    });
  }

  async readState(): Promise<string> {
    if (!this.available) return '';
    const response = await fetch(`http://127.0.0.1:${this.port}/state`, { headers: this.headers() }).catch(() => null);
    return response?.ok ? response.text() : '';
  }

  async listImportSources(): Promise<MbImportSource[]> {
    if (!this.available) return [];
    const response = await fetch(`http://127.0.0.1:${this.port}/import/sources`, { headers: this.headers() }).catch(() => null);
    if (!response?.ok) return [];
    const data = (await response.json().catch(() => null)) as { sources?: MbImportSource[] } | null;
    return Array.isArray(data?.sources) ? data.sources : [];
  }

  async runImport(sourceId: string, includeBookmarks: boolean): Promise<MbImportResult> {
    if (!this.available) {
      return { ok: false, browser: '', error: 'Host import service is unavailable.', warnings: [], tabs: [], bookmarks: [] };
    }
    const qs = new URLSearchParams({ source: sourceId, bookmarks: includeBookmarks ? '1' : '0' }).toString();
    const response = await fetch(`http://127.0.0.1:${this.port}/import/run?${qs}`, {
      method: 'POST',
      headers: this.headers(),
    }).catch(() => null);
    if (!response?.ok) {
      return { ok: false, browser: '', error: 'Could not complete import.', warnings: [], tabs: [], bookmarks: [] };
    }
    return (await response.json()) as MbImportResult;
  }

  async listDownloads(identityId: string, isPrivate: boolean): Promise<MbDownloadsResponse> {
    if (!this.available) return { speedLimit: 0, downloads: [] };
    const qs = new URLSearchParams({
      identity: identityId,
      window: this.windowId,
      private: isPrivate ? '1' : '0',
    }).toString();
    const response = await fetch(`http://127.0.0.1:${this.port}/downloads?${qs}`, {
      headers: this.headers(),
    }).catch(() => null);
    if (!response?.ok) return { speedLimit: 0, downloads: [] };
    const data = (await response.json().catch(() => null)) as MbDownloadsResponse | null;
    return data && Array.isArray(data.downloads) ? data : { speedLimit: 0, downloads: [] };
  }

  async startDownload(url: string, identityId: string, isPrivate: boolean, filename = ''): Promise<string> {
    if (!this.available) return '';
    const qs = new URLSearchParams({
      identity: identityId,
      window: this.windowId,
      private: isPrivate ? '1' : '0',
    }).toString();
    const response = await fetch(`http://127.0.0.1:${this.port}/downloads/start?${qs}`, {
      method: 'POST',
      headers: { ...this.headers(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, filename, identity: identityId, private: isPrivate }),
    }).catch(() => null);
    if (!response?.ok) return '';
    const data = (await response.json().catch(() => null)) as { id?: string } | null;
    return data?.id ?? '';
  }

  async downloadAction(
    id: string,
    action: 'pause' | 'resume' | 'retry' | 'cancel' | 'remove' | 'open' | 'folder',
    identityId: string,
    isPrivate: boolean,
  ): Promise<boolean> {
    if (!this.available) return false;
    const qs = new URLSearchParams({
      id,
      action,
      identity: identityId,
      window: this.windowId,
      private: isPrivate ? '1' : '0',
    }).toString();
    const response = await fetch(`http://127.0.0.1:${this.port}/downloads/action?${qs}`, {
      method: 'POST',
      headers: this.headers(),
    }).catch(() => null);
    return !!response?.ok;
  }

  async downloadBulk(
    action: 'pause-all' | 'resume-all' | 'clear-completed',
    identityId: string,
    isPrivate: boolean,
  ): Promise<number> {
    if (!this.available) return 0;
    const qs = new URLSearchParams({
      action,
      identity: identityId,
      window: this.windowId,
      private: isPrivate ? '1' : '0',
    }).toString();
    const response = await fetch(`http://127.0.0.1:${this.port}/downloads/bulk?${qs}`, {
      method: 'POST',
      headers: this.headers(),
    }).catch(() => null);
    if (!response?.ok) return 0;
    const data = (await response.json().catch(() => null)) as { count?: number } | null;
    return data?.count ?? 0;
  }

  setDownloadSpeedLimit(bytesPerSec: number): void {
    this.send('/downloads/settings', { speedLimit: String(Math.max(0, Math.round(bytesPerSec))) });
  }

  async closePrivateDownloads(): Promise<void> {
    if (!this.available) return;
    const qs = new URLSearchParams({ window: this.windowId }).toString();
    await fetch(`http://127.0.0.1:${this.port}/downloads/close-private?${qs}`, {
      method: 'POST',
      headers: this.headers(),
    }).catch(() => undefined);
  }

  async listSnapshots(): Promise<Record<string, number>> {
    if (!this.available) return {};
    const qs = new URLSearchParams({ window: this.windowId }).toString();
    const response = await fetch(`http://127.0.0.1:${this.port}/snapshots?${qs}`, {
      headers: this.headers(),
    }).catch(() => null);
    if (!response?.ok) return {};
    const data = (await response.json().catch(() => null)) as Record<string, number> | null;
    return data && typeof data === 'object' ? data : {};
  }

  async fetchSnapshot(tabId: string): Promise<Blob | null> {
    if (!this.available || !tabId) return null;
    const qs = new URLSearchParams({ id: tabId, window: this.windowId }).toString();
    const response = await fetch(`http://127.0.0.1:${this.port}/snapshot?${qs}`, {
      headers: this.headers(),
      cache: 'no-store',
    }).catch(() => null);
    return response?.ok ? response.blob() : null;
  }

  deleteSnapshot(tabId: string): void {
    if (tabId) this.send('/snapshot/delete', { id: tabId });
  }

  writeState(text: string): void {
    if (!this.available) return;
    void fetch(`http://127.0.0.1:${this.port}/state?window=${this.windowId}`, {
      method: 'POST',
      headers: this.headers(),
      body: text,
    }).catch(() => undefined);
  }

  requestHistory(tabId: string): void {
    if (this.started.has(tabId)) this.send('/history', { id: tabId });
  }

  go(tabId: string, delta: number): void {
    if (this.started.has(tabId)) this.send('/go', { id: tabId, delta: String(delta) });
  }

  overlay(on: boolean, rect?: { x: number; y: number; w: number; h: number }): void {
    const args: Record<string, string> = { on: on ? '1' : '0' };
    if (on && rect && rect.w > 0 && rect.h > 0) {
      args.x = String(Math.round(rect.x));
      args.y = String(Math.round(rect.y));
      args.w = String(Math.round(rect.w));
      args.h = String(Math.round(rect.h));
    }
    this.send('/overlay', args);
  }

  focusShell(): void {
    this.send('/focus-shell');
  }

  focusWindow(targetWindowId: string, groupId?: string): void {
    const args: Record<string, string> = { target: targetWindowId };
    if (groupId) args.group = groupId;
    this.send('/focus-window', args);
  }

  find(tabId: string, request: MbFindRequest): void {
    if (!this.started.has(tabId)) return;
    this.send('/find', {
      id: tabId,
      text: request.text,
      backwards: request.backwards ? '1' : '0',
      matchCase: request.matchCase ? '1' : '0',
      close: request.close ? '1' : '0',
    });
  }

  noteUrl(tabId: string, identity: MbHostIdentityRef, url: string): void {
    if (this.started.has(tabId)) this.started.set(tabId, `${identity.id}|${url}`);
  }

  showHome(): void {
    if (this.home) return;
    this.home = true;
    this.shown = null;
    this.send('/home');
  }

  private args(tab: MbHostTabRef, identity: MbHostIdentityRef): Record<string, string> {
    return { id: tab.id, url: tab.url, identity: identity.id, persistent: identity.isPrivate ? '0' : '1', shellMs: (performance.timeOrigin + performance.now()).toFixed(3) };
  }

  startInBackground(tab: MbHostTabRef, identity: MbHostIdentityRef): void {
    if (this.started.has(tab.id)) return;
    this.started.set(tab.id, `${identity.id}|${tab.url}`);
    this.send('/show', { ...this.args(tab, identity), background: '1' });
  }

  showTab(tab: MbHostTabRef, identity: MbHostIdentityRef, overlay = false): void {
    const key = `${identity.id}|${tab.url}`;
    const started = this.started.get(tab.id);
    if (started !== undefined && started !== key) {
      this.started.set(tab.id, key);
      this.home = false;
      this.shown = tab.id;
      this.send('/navigate', this.args(tab, identity));
      return;
    }
    if (!this.home && this.shown === tab.id) return;
    this.started.set(tab.id, key);
    this.home = false;
    this.shown = tab.id;
    const args = this.args(tab, identity);
    if (overlay) args.overlay = '1';
    this.send('/show', args);
  }

  navigateTab(tab: MbHostTabRef, identity: MbHostIdentityRef): void {
    const key = `${identity.id}|${tab.url}`;
    this.started.set(tab.id, key);
    this.home = false;
    this.shown = tab.id;
    this.send('/navigate', this.args(tab, identity));
  }

  forget(tabId: string): void {
    this.started.delete(tabId);
    if (this.shown === tabId) this.shown = null;
  }

  async permitUnload(tabId: string): Promise<boolean> {
    if (!this.available || !this.started.has(tabId)) return true;
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), 1800);
    const qs = new URLSearchParams({ id: tabId, window: this.windowId }).toString();
    const res = await fetch(`http://127.0.0.1:${this.port}/permit-unload?${qs}`, { method: 'POST', headers: this.headers(), signal: ctrl.signal })
      .catch(() => null).finally(() => window.clearTimeout(timer));
    if (!res?.ok) return true;
    const data = (await res.json().catch(() => null)) as { allow?: boolean } | null;
    return data?.allow !== false;
  }

  close(tabId: string, keepSnapshot = false): void {
    if (!this.started.has(tabId)) {
      if (!keepSnapshot) this.deleteSnapshot(tabId);
      return;
    }
    this.started.delete(tabId);
    if (this.shown === tabId) this.shown = null;
    const args: Record<string, string> = { id: tabId };
    if (keepSnapshot) args.keepSnapshot = '1';
    this.send('/close', args);
  }

  clearIdentity(identityId: string): void {
    this.send('/clear-identity', { identity: identityId });
  }

  replyPermission(tabId: string, reqId: string, allow: boolean, remember: boolean): void {
    this.send('/permission-reply', {
      id: tabId,
      req: reqId,
      allow: allow ? '1' : '0',
      remember: remember ? '1' : '0',
    });
  }

  preconnect(identityId: string, persistent: boolean, url: string): void {
    this.send('/preconnect', { identity: identityId, persistent: persistent ? '1' : '0', url });
  }

  cancelPreconnect(identityId: string, url: string): void {
    this.send('/preconnect-cancel', { identity: identityId, url });
  }

  preconnectMetric(m: { identityId: string; kind: string; matched?: boolean; reused?: boolean; leadMs?: number; url?: string }): void {
    this.send('/preconnect-metric', { identity: m.identityId, kind: m.kind, matched: m.matched ? '1' : '0', reused: m.reused ? '1' : '0', leadMs: String(Math.round(m.leadMs ?? 0)), url: m.url ?? '' });
  }

  async fetchHostJson<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T | null> {
    if (!this.available) return null;
    const headers: Record<string, string> = this.headers();
    let body: string | undefined;
    if (init?.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(init.body);
    }
    const res = await fetch(`http://127.0.0.1:${this.port}${path}`, {
      method: init?.method ?? 'GET',
      headers,
      body,
    }).catch(() => null);
    if (!res?.ok) return null;
    return (await res.json().catch(() => null)) as T | null;
  }

  prune(alive: Set<string>): void {
    for (const id of [...this.started.keys()]) {
      if (!alive.has(id)) this.close(id);
    }
  }
}
