import { useI18n } from '../../i18n/i18n.tsx';
import { HISTORY_EN, HISTORY_RU, type HistoryKey } from './i18n.ts';
import type { MessageValue, SupportedLocale } from '../../i18n/types.ts';

const DICTS: Record<SupportedLocale, Record<HistoryKey, MessageValue>> = {
  en: HISTORY_EN,
  ru: HISTORY_RU,
};

export function historyText(
  locale: SupportedLocale,
  key: HistoryKey,
  params?: Record<string, string | number>,
): string {
  const entry = DICTS[locale][key] ?? HISTORY_EN[key];
  const raw = typeof entry === 'string' ? entry : entry.other;
  if (!params) return raw;
  return raw.replace(/\{([a-zA-Z0-9_]+)\}/g, (_, name: string) =>
    params[name] === undefined ? `{${name}}` : String(params[name]),
  );
}

export function useHistoryT() {
  const { locale } = useI18n();
  return (key: HistoryKey, params?: Record<string, string | number>) => historyText(locale, key, params);
}
