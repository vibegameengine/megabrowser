import type { MessageValue } from '../../i18n/types.ts';

export const HISTORY_EN = {
  'history.pageTitle': 'History',
  'history.searchPlaceholder': 'Search history',
  'history.done': 'Done',
  'history.today': 'Today',
  'history.yesterday': 'Yesterday',
  'history.older': 'Older',
  'history.delete': 'Delete',
  'history.clear': 'Clear history',
  'history.clearConfirm': 'Clear',
  'history.clearCancel': 'Cancel',
  'history.clearPrompt': 'Remove browsing history from:',
  'history.rangeHour': 'Last hour',
  'history.rangeDay': 'Last 24 hours',
  'history.rangeWeek': 'Last 7 days',
  'history.rangeAll': 'All time',
  'history.empty': 'No browsing history yet.',
  'history.emptySearch': 'No history entries match your search.',
  'history.privateNotice': 'Private window · New visits in this window are not saved to history.',
  'history.visits': '{count}×',
} as const satisfies Record<string, MessageValue>;

export const HISTORY_RU: Record<keyof typeof HISTORY_EN, MessageValue> = {
  'history.pageTitle': 'История',
  'history.searchPlaceholder': 'Поиск по истории',
  'history.done': 'Готово',
  'history.today': 'Сегодня',
  'history.yesterday': 'Вчера',
  'history.older': 'Ранее',
  'history.delete': 'Удалить',
  'history.clear': 'Очистить историю',
  'history.clearConfirm': 'Очистить',
  'history.clearCancel': 'Отмена',
  'history.clearPrompt': 'Удалить историю посещений за:',
  'history.rangeHour': 'Последний час',
  'history.rangeDay': 'Последние 24 часа',
  'history.rangeWeek': 'Последние 7 дней',
  'history.rangeAll': 'Всё время',
  'history.empty': 'История посещений пока пуста.',
  'history.emptySearch': 'По вашему запросу ничего не найдено.',
  'history.privateNotice': 'Приватное окно · новые посещения в этом окне не сохраняются в историю.',
  'history.visits': '{count}×',
};

export type HistoryKey = keyof typeof HISTORY_EN;
