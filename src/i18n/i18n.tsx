import { createContext, useContext, useSyncExternalStore, type ReactNode } from 'react';
import { EN, type TranslationKey } from './en.ts';
import { RU } from './ru.ts';
import { FALLBACK_LOCALE, LOCALE_META, SUPPORTED_LOCALES, type LocaleMode, type MessageValue, type SupportedLocale, type TextDirection } from './types.ts';

const LOCALE_STORAGE_KEY = 'megabrowser.locale';

const DICTIONARIES: Record<SupportedLocale, Record<TranslationKey, MessageValue>> = {
  en: EN,
  ru: RU,
};

const pluralRulesCache = new Map<SupportedLocale, Intl.PluralRules>();
const numberFormatCache = new Map<string, Intl.NumberFormat>();

function getPluralRules(locale: SupportedLocale): Intl.PluralRules {
  let pr = pluralRulesCache.get(locale);
  if (!pr) {
    pr = new Intl.PluralRules(locale);
    pluralRulesCache.set(locale, pr);
  }
  return pr;
}

export function formatNumber(value: number, maxFractionDigits = 0, locale: SupportedLocale = currentLocale): string {
  const key = `${locale}:${maxFractionDigits}`;
  let nf = numberFormatCache.get(key);
  if (!nf) {
    nf = new Intl.NumberFormat(locale, { maximumFractionDigits: maxFractionDigits });
    numberFormatCache.set(key, nf);
  }
  return nf.format(value);
}

export function detectSystemLocale(candidates?: readonly string[]): SupportedLocale {
  const list = candidates ?? (typeof navigator !== 'undefined' ? (navigator.languages?.length ? navigator.languages : [navigator.language]) : []);
  for (const raw of list) {
    const base = String(raw || '').toLowerCase().split(/[-_]/)[0];
    if ((SUPPORTED_LOCALES as readonly string[]).includes(base)) return base as SupportedLocale;
  }
  return FALLBACK_LOCALE;
}

export function resolveLocale(mode: LocaleMode, candidates?: readonly string[]): SupportedLocale {
  return mode === 'auto' ? detectSystemLocale(candidates) : mode;
}

export function translateMessage(
  locale: SupportedLocale,
  key: TranslationKey,
  params?: Record<string, string | number>,
): string {
  const entry = DICTIONARIES[locale][key] ?? DICTIONARIES[FALLBACK_LOCALE][key];
  let template: string;
  if (typeof entry === 'string') {
    template = entry;
  } else {
    const rawCount = typeof params?.count === 'number' ? params.count : Number(params?.count ?? 0);
    if (rawCount === 1 && entry.exactOne !== undefined) {
      template = entry.exactOne;
    } else {
      const cat = getPluralRules(locale).select(rawCount);
      template = entry[cat as keyof typeof entry] ?? entry.other;
    }
  }
  if (!params) return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (_, name: string) => {
    const v = params[name];
    if (v === undefined) return `{${name}}`;
    return typeof v === 'number' ? formatNumber(v, 0, locale) : String(v);
  });
}

function readStoredMode(): LocaleMode {
  try {
    const saved = localStorage.getItem(LOCALE_STORAGE_KEY);
    if (saved === 'auto' || saved === 'en' || saved === 'ru') return saved;
  } catch {
    void 0;
  }
  return 'auto';
}

let currentMode: LocaleMode = readStoredMode();
let currentLocale: SupportedLocale = resolveLocale(currentMode);
let snapshot = { mode: currentMode, locale: currentLocale, dir: LOCALE_META[currentLocale].dir };
const listeners = new Set<() => void>();

export function applyDocumentLocale(locale: SupportedLocale = currentLocale): void {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = locale;
  document.documentElement.dir = LOCALE_META[locale].dir;
}

export function getLocaleMode(): LocaleMode {
  return currentMode;
}

export function getLocale(): SupportedLocale {
  return currentLocale;
}

export function setLocaleMode(mode: LocaleMode): void {
  const nextLocale = resolveLocale(mode);
  const changed = mode !== currentMode || nextLocale !== currentLocale;
  currentMode = mode;
  currentLocale = nextLocale;
  try {
    localStorage.setItem(LOCALE_STORAGE_KEY, mode);
  } catch {
    void 0;
  }
  applyDocumentLocale(currentLocale);
  if (changed) {
    snapshot = { mode: currentMode, locale: currentLocale, dir: LOCALE_META[currentLocale].dir };
    for (const fn of listeners) fn();
  }
}

export function subscribeLocale(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function t(key: TranslationKey, params?: Record<string, string | number>): string {
  return translateMessage(currentLocale, key, params);
}

export function displayIdentityName(identity: { id: string; name: string }, locale: SupportedLocale = currentLocale): string {
  if (identity.id === 'default' && identity.name === 'Default') return translateMessage(locale, 'app.defaultProfile');
  if (identity.id === 'private' && identity.name === 'Private') return translateMessage(locale, 'app.privateProfile');
  return identity.name;
}

export function formatShortcut(keys: string): string {
  return keys;
}

export function formatBytesLocalized(bytes: number, locale: SupportedLocale = currentLocale): string {
  if (bytes < 0) return `0 ${translateMessage(locale, 'downloads.unitB')}`;
  if (bytes < 1024) return `${formatNumber(bytes, 0, locale)} ${translateMessage(locale, 'downloads.unitB')}`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${formatNumber(kb, kb >= 100 ? 0 : 1, locale)} ${translateMessage(locale, 'downloads.unitKB')}`;
  const mb = kb / 1024;
  if (mb < 1024) return `${formatNumber(mb, mb >= 100 ? 0 : 1, locale)} ${translateMessage(locale, 'downloads.unitMB')}`;
  return `${formatNumber(mb / 1024, 2, locale)} ${translateMessage(locale, 'downloads.unitGB')}`;
}

export function formatSpeedLocalized(bps: number, locale: SupportedLocale = currentLocale): string {
  if (bps <= 0) return '';
  return translateMessage(locale, 'downloads.unitPerSec', { value: formatBytesLocalized(bps, locale) });
}

export function formatEtaLocalized(sec: number, locale: SupportedLocale = currentLocale): string {
  if (sec < 0) return '';
  if (sec < 60) return translateMessage(locale, 'downloads.etaSec', { count: Math.max(1, Math.round(sec)) });
  const mins = Math.round(sec / 60);
  if (mins < 60) return translateMessage(locale, 'downloads.etaMin', { count: mins });
  return translateMessage(locale, 'downloads.etaHours', { hours: Math.floor(mins / 60), mins: mins % 60 });
}

export function formatCompletedTimeLocalized(ts: number, locale: SupportedLocale = currentLocale): string {
  if (!ts) return '';
  const d = new Date(ts);
  const now = new Date();
  const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(d);
  if (d.toDateString() === now.toDateString()) {
    return translateMessage(locale, 'downloads.todayTime', { time });
  }
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'short' }).format(d);
  return `${date} ${time}`;
}

export interface I18nContextValue {
  mode: LocaleMode;
  locale: SupportedLocale;
  dir: TextDirection;
  t: (key: TranslationKey, params?: Record<string, string | number>) => string;
  setMode: (mode: LocaleMode) => void;
}

const I18nContext = createContext<I18nContextValue>({
  mode: currentMode,
  locale: currentLocale,
  dir: LOCALE_META[currentLocale].dir,
  t,
  setMode: setLocaleMode,
});

export function I18nProvider(props: { children: ReactNode }) {
  const snap = useSyncExternalStore(subscribeLocale, () => snapshot);
  const value: I18nContextValue = {
    mode: snap.mode,
    locale: snap.locale,
    dir: snap.dir,
    t: (key, params) => translateMessage(snap.locale, key, params),
    setMode: setLocaleMode,
  };
  return <I18nContext.Provider value={value}>{props.children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}

applyDocumentLocale(currentLocale);
