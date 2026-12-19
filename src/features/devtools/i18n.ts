import type { MessageValue } from '../../i18n/types.ts';

export const DEVTOOLS_EN = {
  'devtools.title': 'DevTools',
  'devtools.close': 'Close DevTools',
  'devtools.connecting': 'Connecting DevTools…',
  'devtools.unavailable': 'Open a web page to inspect it.',
} as const satisfies Record<string, MessageValue>;

export const DEVTOOLS_RU: Record<keyof typeof DEVTOOLS_EN, MessageValue> = {
  'devtools.title': 'DevTools',
  'devtools.close': 'Закрыть DevTools',
  'devtools.connecting': 'Подключение DevTools…',
  'devtools.unavailable': 'Откройте веб-страницу для инспектирования.',
};
