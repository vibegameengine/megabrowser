import type { MessageValue } from '../../i18n/types.ts';

export const MEDIA_HUB_EN = {
  'mediaHub.buttonTitle': 'Control audio & media',
  'mediaHub.header': 'Active media',
  'mediaHub.play': 'Play',
  'mediaHub.pause': 'Pause',
  'mediaHub.mute': 'Mute tab',
  'mediaHub.unmute': 'Unmute tab',
  'mediaHub.jump': 'Switch to tab',
  'mediaHub.playing': 'Playing',
  'mediaHub.muted': 'Muted',
} as const satisfies Record<string, MessageValue>;

export const MEDIA_HUB_RU: Record<keyof typeof MEDIA_HUB_EN, MessageValue> = {
  'mediaHub.buttonTitle': 'Управление звуком и медиа',
  'mediaHub.header': 'Активное медиа',
  'mediaHub.play': 'Воспроизвести',
  'mediaHub.pause': 'Пауза',
  'mediaHub.mute': 'Выключить звук',
  'mediaHub.unmute': 'Включить звук',
  'mediaHub.jump': 'Перейти на вкладку',
  'mediaHub.playing': 'Играет',
  'mediaHub.muted': 'Без звука',
};
