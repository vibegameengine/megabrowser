import type { MessageValue } from '../../i18n/types.ts';

export const VERTICAL_TABS_EN = {
  'vtabs.showVertically': 'Show tabs vertically',
  'vtabs.showHorizontally': 'Show tabs horizontally',
  'vtabs.sidebarLabel': 'Vertical tabs',
  'vtabs.pinned': 'Pinned',
  'vtabs.tabs': 'Tabs',
  'vtabs.newTab': 'New tab',
  'vtabs.compactOn': 'Collapse sidebar',
  'vtabs.compactOff': 'Expand sidebar',
  'vtabs.layoutTitle': 'Tab layout',
  'vtabs.layoutSub': 'Keep tabs in the top bar or move them to a resizable left sidebar.',
  'vtabs.layoutHorizontal': 'Horizontal',
  'vtabs.layoutVertical': 'Vertical',
  'vtabs.compactTitle': 'Compact sidebar',
  'vtabs.compactSub': 'Collapse vertical tabs to an icon rail that expands on hover.',
  'vtabs.paletteToggleLayout': 'Toggle vertical tabs',
  'vtabs.paletteToggleCompact': 'Toggle compact sidebar',
} as const satisfies Record<string, MessageValue>;

export const VERTICAL_TABS_RU: Record<keyof typeof VERTICAL_TABS_EN, MessageValue> = {
  'vtabs.showVertically': 'Показать вкладки вертикально',
  'vtabs.showHorizontally': 'Показать вкладки горизонтально',
  'vtabs.sidebarLabel': 'Вертикальные вкладки',
  'vtabs.pinned': 'Закреплённые',
  'vtabs.tabs': 'Вкладки',
  'vtabs.newTab': 'Новая вкладка',
  'vtabs.compactOn': 'Свернуть панель',
  'vtabs.compactOff': 'Развернуть панель',
  'vtabs.layoutTitle': 'Расположение вкладок',
  'vtabs.layoutSub': 'Держать вкладки в верхней панели или перенести в боковую панель слева.',
  'vtabs.layoutHorizontal': 'Сверху',
  'vtabs.layoutVertical': 'Сбоку',
  'vtabs.compactTitle': 'Компактная боковая панель',
  'vtabs.compactSub': 'Сворачивать вертикальные вкладки в полосу иконок с раскрытием при наведении.',
  'vtabs.paletteToggleLayout': 'Переключить вертикальные вкладки',
  'vtabs.paletteToggleCompact': 'Переключить компактную панель',
};
