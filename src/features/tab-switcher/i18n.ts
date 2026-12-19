import type { MessageValue } from '../../i18n/types.ts';

export const TAB_SWITCHER_EN = {
  'switcher.title': 'Recent tabs',
  'switcher.menuItem': 'Recent tabs ({shortcut})',
  'switcher.hint': 'Tab / Shift+Tab to cycle · Release Ctrl to switch · Esc to cancel',
  'switcher.hintMouse': 'Click a tab to switch · Esc to close',
  'switcher.close': 'Close',
  'switcher.recentlyClosed': 'Recently closed',
  'switcher.sleeping': 'Sleeping',
  'switcher.audible': 'Playing',
  'switcher.muted': 'Muted',
} as const satisfies Record<string, MessageValue>;

export const TAB_SWITCHER_RU: Record<keyof typeof TAB_SWITCHER_EN, MessageValue> = {
  'switcher.title': 'Недавние вкладки',
  'switcher.menuItem': 'Недавние вкладки ({shortcut})',
  'switcher.hint': 'Tab / Shift+Tab — выбор · Отпустите Ctrl — перейти · Esc — отмена',
  'switcher.hintMouse': 'Нажмите на вкладку для перехода · Esc — закрыть',
  'switcher.close': 'Закрыть',
  'switcher.recentlyClosed': 'Недавно закрытые',
  'switcher.sleeping': 'Спит',
  'switcher.audible': 'Звук',
  'switcher.muted': 'Без звука',
};
