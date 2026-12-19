import type { MbHostEvent } from '../../shared/api/hostLink.ts';
import { t } from '../../i18n/i18n.tsx';
import { confirmOverlay } from '../../shared/ui/overlayStore.ts';
import {
  clearStaleShaderCache,
  formatCacheBytes,
  formatLimitMb,
  nextExpandedLimitMb,
  notifyShaderCacheChanged,
  updateShaderCachePolicy,
} from './shaderCacheClient.ts';
import type { ShellRuntime } from '../shell/shellRuntime.ts';

type AlertEvent = Extract<MbHostEvent, { type: 'shaderCacheAlert' }>;
type ChangedEvent = Extract<MbHostEvent, { type: 'shaderCacheChanged' }>;

const queue: AlertEvent[] = [];
let showing = false;

function promptAnchor(): HTMLElement {
  return document.querySelector<HTMLElement>('.address-box') ?? document.body;
}

async function showQuotaPrompt(rt: ShellRuntime, ev: AlertEvent): Promise<void> {
  const currentMb = ev.limitMb ?? Math.round((ev.limitBytes ?? 0) / 1048576);
  const nextMb = nextExpandedLimitMb(currentMb);
  const nextLabel = formatLimitMb(nextMb, t('shaderCache.unlimited'));
  const currentLabel = formatLimitMb(currentMb, t('shaderCache.unlimited'));
  const ok = await confirmOverlay({
    anchor: promptAnchor(),
    title: t('shaderCache.quotaAlertTitle'),
    detail: t('shaderCache.quotaAlertDetail', {
      origin: ev.origin || 'WebGPU',
      used: formatCacheBytes(ev.totalBytes ?? 0),
      limit: currentLabel,
    }),
    actionLabel: t('shaderCache.quotaExpandBtn', { limit: nextLabel }),
    cancelLabel: t('shaderCache.quotaOpenSettings'),
    danger: false,
  });
  if (ok) {
    await updateShaderCachePolicy(rt.host, ev.identity, { limitMb: nextMb, dismissQuota: true });
    rt.showToast(t('shaderCache.quotaExpandedToast', { limit: nextLabel }));
    notifyShaderCacheChanged(ev.identity);
  } else {
    await updateShaderCachePolicy(rt.host, ev.identity, { dismissQuota: true });
    rt.setView({ kind: 'settings' });
  }
}

async function showStalePrompt(rt: ShellRuntime, ev: AlertEvent): Promise<void> {
  const size = formatCacheBytes(ev.staleBytes ?? 0);
  const ok = await confirmOverlay({
    anchor: promptAnchor(),
    title: t('shaderCache.staleAlertTitle'),
    detail: t('shaderCache.staleAlertDetail', {
      count: ev.staleCount ?? 0,
      size,
      days: ev.staleDays ?? 14,
    }),
    actionLabel: t('shaderCache.clearStaleNowBtn', { size }),
    cancelLabel: t('shaderCache.remindLater'),
    danger: false,
  });
  if (ok) {
    const res = await clearStaleShaderCache(rt.host, ev.identity);
    if (res?.ok) {
      rt.showToast(t('shaderCache.clearedToast', { size: formatCacheBytes(res.removedBytes) }));
      notifyShaderCacheChanged(ev.identity);
    }
  } else {
    await updateShaderCachePolicy(rt.host, ev.identity, { snoozeReminder: true });
  }
}

function drainQueue(rt: ShellRuntime): void {
  if (showing) return;
  const ev = queue.shift();
  if (!ev) return;
  showing = true;
  const run = ev.kind === 'quota' ? showQuotaPrompt(rt, ev) : showStalePrompt(rt, ev);
  void run.finally(() => {
    showing = false;
    drainQueue(rt);
  });
}

export function handleShaderCacheAlert(rt: ShellRuntime, event: AlertEvent): void {
  if (rt.privateWindow) return;
  if (event.identity && event.identity !== rt.windowIdentityId) return;
  queue.push(event);
  drainQueue(rt);
}

export function handleShaderCacheChanged(rt: ShellRuntime, event: ChangedEvent): void {
  notifyShaderCacheChanged(event.identity);
  if ((event.autoCleanedCount ?? 0) > 0 && (event.autoCleanedBytes ?? 0) > 0) {
    rt.showToast(
      t('shaderCache.autoCleanedToast', {
        count: event.autoCleanedCount ?? 0,
        size: formatCacheBytes(event.autoCleanedBytes ?? 0),
      }),
    );
  }
}
