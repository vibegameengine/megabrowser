import type { MbHostLink } from './hostLink.ts';
import type {
  MbExtensionsActionResult,
  MbExtensionsStatus,
  MbNrAutoPatch,
} from './extensionsTypes.ts';

function endpointOf(host: MbHostLink): { base: string; token: string } | null {
  const ep = host.getEndpoint();
  if (!ep) return null;
  return { base: `http://127.0.0.1:${ep.port}`, token: ep.token };
}

async function getJson<T>(host: MbHostLink, path: string, identity: string): Promise<T | null> {
  const ep = endpointOf(host);
  if (!ep) return null;
  const url = `${ep.base}${path}?identity=${encodeURIComponent(identity)}`;
  const res = await fetch(url, {
    headers: { 'X-Megabrowser-Token': ep.token },
    cache: 'no-store',
  });
  if (!res.ok) return null;
  return (await res.json()) as T;
}

async function postJson(
  host: MbHostLink,
  path: string,
  identity: string,
  payload?: Record<string, unknown>,
): Promise<MbExtensionsActionResult> {
  const ep = endpointOf(host);
  if (!ep) return { ok: false, code: 'offline', error: 'Host unavailable' };
  const url = `${ep.base}${path}?identity=${encodeURIComponent(identity)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'X-Megabrowser-Token': ep.token,
      'Content-Type': 'application/json; charset=utf-8',
    },
    body: payload ? JSON.stringify(payload) : '{}',
  });
  if (!res.ok) return { ok: false, code: 'http_error', error: `HTTP ${res.status}` };
  return (await res.json()) as MbExtensionsActionResult;
}

export function fetchExtensionsStatus(
  host: MbHostLink,
  identity: string,
): Promise<MbExtensionsStatus | null> {
  return getJson<MbExtensionsStatus>(host, '/extensions/status', identity);
}

export function recheckNrHardware(
  host: MbHostLink,
  identity: string,
): Promise<MbExtensionsStatus | null> {
  const ep = endpointOf(host);
  if (!ep) return Promise.resolve(null);
  const url = `${ep.base}/extensions/nr/recheck?identity=${encodeURIComponent(identity)}`;
  return fetch(url, {
    method: 'POST',
    headers: { 'X-Megabrowser-Token': ep.token },
  }).then((r) => (r.ok ? (r.json() as Promise<MbExtensionsStatus>) : null));
}

export function installNrRuntime(
  host: MbHostLink,
  identity: string,
  folder?: string,
): Promise<MbExtensionsActionResult> {
  return postJson(host, '/extensions/nr/install-runtime', identity, folder ? { folder } : undefined);
}

export function importNrModelFolder(
  host: MbHostLink,
  identity: string,
  folder?: string,
): Promise<MbExtensionsActionResult> {
  return postJson(host, '/extensions/nr/import-model', identity, folder ? { folder } : undefined);
}

export function toggleNrEnabled(
  host: MbHostLink,
  identity: string,
  enabled: boolean,
): Promise<MbExtensionsActionResult> {
  return postJson(host, '/extensions/nr/toggle', identity, { enabled });
}

export function updateNrAutoConfig(
  host: MbHostLink,
  identity: string,
  patch: MbNrAutoPatch,
): Promise<MbExtensionsActionResult> {
  return postJson(host, '/extensions/nr/auto-config', identity, { ...patch });
}

export function toggleNrPinned(
  host: MbHostLink,
  identity: string,
  pinned: boolean,
): Promise<MbExtensionsActionResult> {
  return postJson(host, '/extensions/nr/pin', identity, { pinned });
}

export function allowNrOrigin(
  host: MbHostLink,
  identity: string,
  origin: string,
): Promise<MbExtensionsActionResult> {
  return postJson(host, '/extensions/nr/allow-origin', identity, { origin });
}

export function revokeNrOrigin(
  host: MbHostLink,
  identity: string,
  origin: string,
): Promise<MbExtensionsActionResult> {
  return postJson(host, '/extensions/nr/revoke-origin', identity, { origin });
}

export function uninstallNrModule(
  host: MbHostLink,
  identity: string,
): Promise<MbExtensionsActionResult> {
  return postJson(host, '/extensions/nr/uninstall', identity);
}

export function inspectUnpackedWebExt(
  host: MbHostLink,
  identity: string,
  folder?: string,
): Promise<MbExtensionsActionResult> {
  return postJson(host, '/extensions/web/inspect-unpacked', identity, folder ? { folder } : undefined);
}

export function installUnpackedWebExt(
  host: MbHostLink,
  identity: string,
  folder: string,
): Promise<MbExtensionsActionResult> {
  return postJson(host, '/extensions/web/install-unpacked', identity, { folder });
}

export function toggleWebExtension(
  host: MbHostLink,
  identity: string,
  id: string,
  enabled: boolean,
): Promise<MbExtensionsActionResult> {
  return postJson(host, '/extensions/web/toggle', identity, { id, enabled });
}

export function pinWebExtension(
  host: MbHostLink,
  identity: string,
  id: string,
  pinned: boolean,
): Promise<MbExtensionsActionResult> {
  return postJson(host, '/extensions/web/pin', identity, { id, pinned });
}

export function removeWebExtension(
  host: MbHostLink,
  identity: string,
  id: string,
): Promise<MbExtensionsActionResult> {
  return postJson(host, '/extensions/web/remove', identity, { id });
}
