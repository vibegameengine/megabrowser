export type SupportedLocale = 'en' | 'ru';
export type LocaleMode = 'auto' | SupportedLocale;
export type TextDirection = 'ltr' | 'rtl';

export interface PluralForms {
  exactOne?: string;
  one: string;
  few?: string;
  many?: string;
  other: string;
}

export type MessageValue = string | PluralForms;

export interface LocaleMeta {
  dir: TextDirection;
  nativeName: string;
}

export const SUPPORTED_LOCALES: readonly SupportedLocale[] = ['en', 'ru'];
export const FALLBACK_LOCALE: SupportedLocale = 'en';

export const LOCALE_META: Record<SupportedLocale, LocaleMeta> = {
  en: { dir: 'ltr', nativeName: 'English' },
  ru: { dir: 'ltr', nativeName: 'Русский' },
};
