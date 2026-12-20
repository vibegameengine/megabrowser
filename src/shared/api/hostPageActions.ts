import type { MbHostLink } from './hostLink.ts';
import type { MbDevToolsAttach } from './hostLinkTypes.ts';

function postHost(host: MbHostLink, path: string, args: Record<string, string>): void {
  const ep = host.getEndpoint();
  if (!ep) return;
  const qs = new URLSearchParams({ ...args, window: ep.windowId }).toString();
  void fetch(`http://127.0.0.1:${ep.port}${path}?${qs}`, {
    method: 'POST',
    headers: { 'X-Megabrowser-Token': ep.token },
  }).catch(() => undefined);
}

export function hostSaveAs(host: MbHostLink, url: string, identityId: string, isPrivate: boolean, fallback: string): void {
  if (!url) return;
  postHost(host, '/save-as', { url, identity: identityId, private: isPrivate ? '1' : '0', fallback });
}

export function hostCopyImage(host: MbHostLink, url: string): void {
  if (!url) return;
  postHost(host, '/copy-image', { url });
}

export function hostOpenDefaultApps(host: MbHostLink): void {
  postHost(host, '/open-default-apps', {});
}

const inflightDock = new Map<string, boolean>();
const queuedDock = new Map<string, { url: string; token: string }>();

function flushQueuedDock(path: string): void {
  const next = queuedDock.get(path);
  if (!next) {
    inflightDock.delete(path);
    return;
  }
  queuedDock.delete(path);
  void fetch(next.url, { method: 'POST', headers: { 'X-Megabrowser-Token': next.token } })
    .catch(() => undefined)
    .finally(() => flushQueuedDock(path));
}

function postHostCoalesced(host: MbHostLink, path: string, args: Record<string, string>): void {
  const ep = host.getEndpoint();
  if (!ep) return;
  const qs = new URLSearchParams({ ...args, window: ep.windowId }).toString();
  const entry = { url: `http://127.0.0.1:${ep.port}${path}?${qs}`, token: ep.token };
  if (inflightDock.get(path)) {
    queuedDock.set(path, entry);
    return;
  }
  inflightDock.set(path, true);
  void fetch(entry.url, { method: 'POST', headers: { 'X-Megabrowser-Token': entry.token } })
    .catch(() => undefined)
    .finally(() => flushQueuedDock(path));
}

export function hostDevtoolsDock(host: MbHostLink, width: number): void {
  postHostCoalesced(host, '/devtools/dock', { width: String(Math.max(0, Math.round(width))) });
}

export function hostSidebarDock(host: MbHostLink, width: number): void {
  postHostCoalesced(host, '/sidebar/dock', { width: String(Math.max(0, Math.round(width))) });
}

export function hostTopBarHeight(host: MbHostLink, height: number): void {
  postHostCoalesced(host, '/topbar/height', { height: String(Math.max(45, Math.round(height))) });
}

export function hostSplitDock(host: MbHostLink, tabId: string, ratio: number): void {
  postHostCoalesced(host, '/split', { id: tabId, ratio: ratio.toFixed(3) });
}

export function hostGlanceOpen(
  host: MbHostLink,
  url: string,
  identityId: string,
  persistent: boolean,
  rect: { x: number; y: number; w: number; h: number },
): void {
  postHost(host, '/glance/open', {
    url,
    identity: identityId,
    persistent: persistent ? '1' : '0',
    x: String(rect.x),
    y: String(rect.y),
    w: String(rect.w),
    h: String(rect.h),
  });
}

export function hostGlanceClose(host: MbHostLink): void {
  postHost(host, '/glance/close', {});
}

export async function hostDevtoolsAttach(host: MbHostLink, tabId: string): Promise<MbDevToolsAttach | null> {
  const ep = host.getEndpoint();
  if (!ep || !tabId) return null;
  const qs = new URLSearchParams({ id: tabId, window: ep.windowId }).toString();
  const res = await fetch(`http://127.0.0.1:${ep.port}/devtools/attach?${qs}`, {
    method: 'POST',
    headers: { 'X-Megabrowser-Token': ep.token },
  }).catch(() => null);
  if (!res?.ok) return null;
  return (await res.json().catch(() => null)) as MbDevToolsAttach | null;
}
