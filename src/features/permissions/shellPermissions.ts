import type { MbHostEvent } from '../../shared/api/hostLink.ts';
import type { TranslationKey } from '../../i18n/en.ts';
import { t } from '../../i18n/i18n.tsx';
import { confirmOverlay } from '../../shared/ui/overlayStore.ts';
import type { ShellRuntime } from '../shell/shellRuntime.ts';

type PermEvent = Extract<MbHostEvent, { type: 'permissionPrompt' }>;

const queue: PermEvent[] = [];
let showing = false;

const PERMISSION_KEYS: Record<string, TranslationKey> = {
  'desktop-notification': 'perm.notifications',
  geolocation: 'perm.geolocation',
  'persistent-storage': 'perm.storage',
  midi: 'perm.midi',
  'clipboard-read': 'perm.clipboardRead',
  camera: 'perm.camera',
  microphone: 'perm.microphone',
  'camera+microphone': 'perm.cameraMic',
  screen: 'perm.screen',
  speaker: 'perm.speaker',
};

function describePermission(permission: string): string {
  const key = PERMISSION_KEYS[permission];
  return key ? t(key) : t('perm.generic', { type: permission });
}

function showNext(rt: ShellRuntime): void {
  if (showing) return;
  const ev = queue.shift();
  if (!ev) return;
  showing = true;
  const isClip = ev.permission === 'clipboard-read';
  const isTransient = isClip || ev.permission === 'screen';
  const anchor = document.querySelector<HTMLElement>('.address-box') ?? document.body;
  void confirmOverlay({
    anchor,
    title: t('perm.title', { origin: ev.origin }),
    detail: describePermission(ev.permission),
    actionLabel: isClip ? t('perm.paste') : t('perm.allow'),
    cancelLabel: isClip ? t('dialog.cancel') : t('perm.block'),
    danger: false,
  })
    .then((ok) => {
      rt.host.replyPermission(ev.tab, ev.reqId, ok, !isTransient);
    })
    .finally(() => {
      showing = false;
      showNext(rt);
    });
}

export function handlePermissionPrompt(rt: ShellRuntime, event: PermEvent): void {
  queue.push(event);
  showNext(rt);
}
