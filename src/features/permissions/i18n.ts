import type { MessageValue } from '../../i18n/types.ts';

export const PERMISSIONS_EN = {
  'perm.title': '{origin} requests permission',
  'perm.allow': 'Allow',
  'perm.block': 'Block',
  'perm.paste': 'Paste',
  'perm.notifications': 'Show notifications',
  'perm.geolocation': 'Access your location',
  'perm.storage': 'Store data in persistent storage',
  'perm.midi': 'Access MIDI devices',
  'perm.clipboardRead': 'Read text and data from your clipboard',
  'perm.camera': 'Use your camera',
  'perm.microphone': 'Use your microphone',
  'perm.cameraMic': 'Use your camera and microphone',
  'perm.screen': 'Share your screen',
  'perm.speaker': 'Select audio output device',
  'perm.generic': 'Use permission: {type}',
} as const satisfies Record<string, MessageValue>;

export const PERMISSIONS_RU: Record<keyof typeof PERMISSIONS_EN, MessageValue> = {
  'perm.title': '{origin} запрашивает разрешение',
  'perm.allow': 'Разрешить',
  'perm.block': 'Запретить',
  'perm.paste': 'Вставить',
  'perm.notifications': 'Показывать уведомления',
  'perm.geolocation': 'Определять ваше местоположение',
  'perm.storage': 'Хранить данные в постоянном хранилище',
  'perm.midi': 'Доступ к MIDI-устройствам',
  'perm.clipboardRead': 'Прочитать данные из буфера обмена',
  'perm.camera': 'Доступ к камере',
  'perm.microphone': 'Доступ к микрофону',
  'perm.cameraMic': 'Доступ к камере и микрофону',
  'perm.screen': 'Демонстрация экрана',
  'perm.speaker': 'Выбор устройства вывода звука',
  'perm.generic': 'Использовать разрешение: {type}',
};
