import { useI18n } from '../../i18n/i18n.tsx';
import { BOOKMARKS_EN, BOOKMARKS_RU, type BookmarkKey } from './i18n.ts';
import type { MessageValue, SupportedLocale } from '../../i18n/types.ts';

const DICTS: Record<SupportedLocale, Record<BookmarkKey, MessageValue>> = {
  en: BOOKMARKS_EN,
  ru: BOOKMARKS_RU,
};

export function bookmarkText(
  locale: SupportedLocale,
  key: BookmarkKey,
  params?: Record<string, string | number>,
): string {
  const entry = DICTS[locale][key] ?? BOOKMARKS_EN[key];
  const raw = typeof entry === 'string' ? entry : entry.other;
  if (!params) return raw;
  return raw.replace(/\{([a-zA-Z0-9_]+)\}/g, (_, name: string) =>
    params[name] === undefined ? `{${name}}` : String(params[name]),
  );
}

export function useBookmarksT() {
  const { locale } = useI18n();
  return (key: BookmarkKey, params?: Record<string, string | number>) => bookmarkText(locale, key, params);
}
