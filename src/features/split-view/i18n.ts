import type { MessageValue } from '../../i18n/types.ts';

export const SPLIT_VIEW_EN = {
  'split.openWith': 'Add tab to split view',
  'split.close': 'Close split view',
  'split.swap': 'Swap panes',
  'split.dividerTitle': 'Drag to resize · Double-click to reset 50/50',
} as const satisfies Record<string, MessageValue>;

export const SPLIT_VIEW_RU: Record<keyof typeof SPLIT_VIEW_EN, MessageValue> = {
  'split.openWith': 'Открыть на разделённом экране',
  'split.close': 'Закрыть разделённый экран',
  'split.swap': 'Поменять панели местами',
  'split.dividerTitle': 'Перетащите для размера · Двойной клик — 50/50',
};
