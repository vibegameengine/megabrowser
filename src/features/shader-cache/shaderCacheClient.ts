import type {
  MbHostLink,
  MbShaderCachePolicyPatch,
  MbShaderCacheStatus,
} from '../../shared/api/hostLink.ts';
import { getLocale } from '../../i18n/i18n.tsx';

type Listener = (identity: string) => void;
const listeners = new Set<Listener>();

export function subscribeShaderCacheChanges(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function notifyShaderCacheChanged(identity: string): void {
  for (const fn of listeners) fn(identity);
}

function byteUnits(): readonly [string, string, string, string] {
  return getLocale() === 'ru' ? ['Б', 'КБ', 'МБ', 'ГБ'] : ['B', 'KB', 'MB', 'GB'];
}

export function formatCacheBytes(bytes: number): string {
  const [b, kbUnit, mbUnit, gbUnit] = byteUnits();
  if (!Number.isFinite(bytes) || bytes <= 0) return `0 ${b}`;
  if (bytes < 1024) return `${Math.round(bytes)} ${b}`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} ${kbUnit}`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(mb >= 100 ? 0 : 1)} ${mbUnit}`;
  const gb = mb / 1024;
  return `${gb.toFixed(gb >= 10 ? 1 : 2)} ${gbUnit}`;
}

export function formatLimitMb(limitMb: number, unlimitedLabel: string): string {
  if (limitMb <= 0) return unlimitedLabel;
  const [, , mbUnit, gbUnit] = byteUnits();
  if (limitMb >= 1024 && limitMb % 1024 === 0) return `${limitMb / 1024} ${gbUnit}`;
  return `${limitMb} ${mbUnit}`;
}

export function nextExpandedLimitMb(currentMb: number): number {
  const steps = [1024, 2048, 4096, 8192, 16384];
  for (const step of steps) {
    if (step > currentMb) return step;
  }
  return currentMb > 0 ? currentMb + 8192 : 0;
}

export function fetchShaderCacheStatus(
  host: MbHostLink,
  identity: string,
): Promise<MbShaderCacheStatus | null> {
  const qs = new URLSearchParams({ identity }).toString();
  return host.fetchHostJson<MbShaderCacheStatus>(`/shader-cache?${qs}`);
}

export function updateShaderCachePolicy(
  host: MbHostLink,
  identity: string,
  patch: MbShaderCachePolicyPatch,
): Promise<MbShaderCacheStatus | null> {
  const qs = new URLSearchParams({ identity }).toString();
  return host.fetchHostJson<MbShaderCacheStatus>(`/shader-cache/policy?${qs}`, {
    method: 'POST',
    body: patch,
  });
}

export function clearShaderCacheSite(
  host: MbHostLink,
  identity: string,
  prefix: string,
): Promise<{ ok: boolean; removedBytes: number } | null> {
  const qs = new URLSearchParams({ identity, prefix }).toString();
  return host.fetchHostJson(`/shader-cache/clear?${qs}`, { method: 'POST' });
}

export function clearStaleShaderCache(
  host: MbHostLink,
  identity: string,
): Promise<{ ok: boolean; removedCount: number; removedBytes: number } | null> {
  const qs = new URLSearchParams({ identity }).toString();
  return host.fetchHostJson(`/shader-cache/clear-stale?${qs}`, { method: 'POST' });
}

export function clearAllShaderCache(
  host: MbHostLink,
  identity: string,
): Promise<{ ok: boolean; removedCount: number; removedBytes: number } | null> {
  const qs = new URLSearchParams({ identity }).toString();
  return host.fetchHostJson(`/shader-cache/clear-all?${qs}`, { method: 'POST' });
}
