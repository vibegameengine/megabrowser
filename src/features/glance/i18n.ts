import type { MessageValue } from '../../i18n/types.ts';

export const GLANCE_EN = {
  'glance.peekLink': 'Peek link',
  'glance.expandTab': 'Open as tab',
  'glance.openSplit': 'Split view',
  'glance.copyClean': 'Copy clean link',
  'glance.close': 'Close preview (Esc)',
  'glance.dialogLabel': 'Link preview',
} as const satisfies Record<string, MessageValue>;

export const GLANCE_RU: Record<keyof typeof GLANCE_EN, MessageValue> = {
  'glance.peekLink': 'Быстрый предпросмотр',
  'glance.expandTab': 'Открыть во вкладке',
  'glance.openSplit': 'В Split View',
  'glance.copyClean': 'Чистая ссылка',
  'glance.close': 'Закрыть (Esc)',
  'glance.dialogLabel': 'Предпросмотр ссылки',
};
