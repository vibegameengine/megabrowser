import { useEffect, useState } from 'react';
import './oobe.css';
import brandPanelUrl from '../../shared/assets/first-run-brand-panel-v1.png';
import type { MbHostLink, MbImportResult, MbImportSource } from '../../shared/api/hostLink.ts';
import type { TranslationKey } from '../../i18n/en.ts';
import { detectSystemLocale, resolveLocale, t, useI18n } from '../../i18n/i18n.tsx';
import { LOCALE_META, type LocaleMode } from '../../i18n/types.ts';
import type { MbModel, MbSettings } from '../../entities/browser/model.ts';
import type { ThemeMode } from '../../shared/config/ui.ts';

export type { ThemeMode };

export interface OobeScreenProps {
  model: MbModel;
  host: MbHostLink;
  currentWindowId: string;
  windowIdentityId: string;
  themeMode: ThemeMode;
  onSetTheme: (mode: ThemeMode) => void;
  onSetLocale: (mode: LocaleMode) => void;
  onFinish: (importedGroupId?: string) => void;
}

type SearchEngineId = MbSettings['searchEngine'] | 'yandex';

const THEME_MODES: { id: ThemeMode; key: TranslationKey }[] = [
  { id: 'auto', key: 'oobe.themeSystem' },
  { id: 'light', key: 'oobe.themeLight' },
  { id: 'dark', key: 'oobe.themeDark' },
];

function browserCaption(loaded: boolean, failed: boolean, sources: MbImportSource[]): string {
  if (!loaded) return t('oobe.checkingBrowsers');
  if (failed) return t('oobe.importUnavailable');
  const labels = [...new Set(sources.map((s) => s.label))];
  if (labels.length === 0) return t('oobe.noBrowsersFound');
  if (labels.length === 1) return t('oobe.fromSingleBrowser', { browser: labels[0] });
  return t('oobe.fromMultiBrowsers', { list: labels.slice(0, -1).join(', '), last: labels[labels.length - 1] });
}

function applyImportResult(
  model: MbModel,
  windowCtx: { currentWindowId: string; windowIdentityId: string },
  res: MbImportResult,
  includeBookmarks: boolean,
): { text: string; isError: boolean; groupId?: string } {
  if (!res.ok) {
    return { text: res.error || t('oobe.importReadError'), isError: true };
  }
  let tabsAdded = 0;
  let createdGroupId: string | undefined;
  if (res.tabs.length > 0) {
    const group = model.createGroup(t('oobe.importedGroupName', { browser: res.browser }), windowCtx.windowIdentityId, windowCtx.currentWindowId);
    createdGroupId = group.id;
    for (const item of res.tabs) {
      const tab = model.openTab(group.id, item.url, null, tabsAdded === 0);
      if (tab && item.title) model.updateTab(tab.id, { title: item.title });
      tabsAdded += 1;
    }
  }
  let bmAdded = 0;
  if (includeBookmarks) {
    for (const item of res.bookmarks) {
      if (!model.isBookmarked(item.url)) {
        model.toggleBookmark(item.url, item.title || item.url, null);
        bmAdded += 1;
      }
    }
  }
  const warn = res.warnings.length ? ` ${res.warnings.join(' ')}` : '';
  if (tabsAdded === 0 && bmAdded === 0) {
    const emptyText = res.warnings.length
      ? t('oobe.importEmptyWarn', { warnings: res.warnings.join(' ') })
      : includeBookmarks
        ? t('oobe.importEmptyTabsAndBookmarks', { browser: res.browser })
        : t('oobe.importEmptyTabs', { browser: res.browser });
    return { text: emptyText, isError: res.warnings.length > 0, groupId: createdGroupId };
  }
  const parts: string[] = [];
  if (tabsAdded > 0) parts.push(t('count.tabs', { count: tabsAdded }));
  if (bmAdded > 0) parts.push(t('count.bookmarks', { count: bmAdded }));
  return {
    text: t('oobe.importSuccess', { items: parts.join(', '), browser: res.browser, warnings: warn }),
    isError: false,
    groupId: createdGroupId,
  };
}

function OobeImportSection(props: {
  model: MbModel;
  host: MbHostLink;
  currentWindowId: string;
  windowIdentityId: string;
  onImportedGroup: (groupId: string) => void;
}) {
  const { t: tr } = useI18n();
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sources, setSources] = useState<MbImportSource[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [includeBookmarks, setIncludeBookmarks] = useState(false);
  const [status, setStatus] = useState({ text: '', error: false });

  useEffect(() => {
    let alive = true;
    void props.host
      .listImportSources()
      .then((list) => {
        if (!alive) return;
        setSources(list);
        if (list.length > 0) setSelectedId(list[0].id);
        setLoaded(true);
        setFailed(false);
      })
      .catch(() => {
        if (!alive) return;
        setLoaded(true);
        setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [props.host]);

  const executeImport = async () => {
    if (busy || !selectedId) return;
    setBusy(true);
    setStatus({ text: tr('oobe.importing'), error: false });
    try {
      const res = await props.host.runImport(selectedId, includeBookmarks);
      const outcome = applyImportResult(
        props.model,
        { currentWindowId: props.currentWindowId, windowIdentityId: props.windowIdentityId },
        res,
        includeBookmarks,
      );
      if (outcome.groupId) props.onImportedGroup(outcome.groupId);
      setStatus({ text: outcome.text, error: outcome.isError });
    } catch {
      setStatus({ text: tr('oobe.importFailed'), error: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="welcome-field welcome-import-section">
      <div className="welcome-import-row">
        <div className="welcome-import-meta">
          <div className="welcome-label">{tr('oobe.bringTabs')}</div>
          <div className="welcome-import-caption" data-testid="import-caption">
            {browserCaption(loaded, failed, sources)}
          </div>
        </div>
        <button
          className="welcome-import-btn"
          type="button"
          data-testid="welcome-import-btn"
          data-focus-key="welcome-import-btn"
          aria-expanded={open ? 'true' : 'false'}
          disabled={!loaded || sources.length === 0}
          onClick={() => setOpen((v) => !v)}
        >
          {tr('oobe.importTabsBtn')}
        </button>
      </div>
      {open && sources.length > 0 ? (
        <div className="welcome-import-panel" data-testid="import-panel">
          <select
            className="welcome-select welcome-import-select"
            data-testid="import-source-select"
            data-focus-key="import-source-select"
            aria-label={tr('oobe.browserProfileAria')}
            disabled={busy}
            value={selectedId}
            onChange={(event) => setSelectedId(event.target.value)}
          >
            {sources.map((s) => (
              <option key={s.id} value={s.id}>
                {`${s.label} — ${s.profile}`}
              </option>
            ))}
          </select>
          <div className="welcome-import-controls">
            <label className="welcome-import-check" htmlFor="welcome-import-bm">
              <input
                type="checkbox"
                id="welcome-import-bm"
                data-testid="import-bookmarks-check"
                data-focus-key="import-bookmarks-check"
                checked={includeBookmarks}
                disabled={busy}
                onChange={(event) => setIncludeBookmarks(event.target.checked)}
              />
              <span>{tr('oobe.alsoImportBookmarks')}</span>
            </label>
            <button
              className={`welcome-import-run${busy ? ' busy' : ''}`}
              type="button"
              data-testid="import-run-btn"
              data-focus-key="import-run-btn"
              aria-busy={busy ? 'true' : 'false'}
              onClick={() => void executeImport()}
            >
              {busy ? tr('oobe.importing') : tr('oobe.importNow')}
            </button>
          </div>
        </div>
      ) : null}
      {status.text ? (
        <div
          className={`welcome-import-status${status.error ? ' error' : ''}`}
          role="status"
          data-testid="import-status"
        >
          {status.text}
        </div>
      ) : null}
    </section>
  );
}

export function OobeScreen(props: OobeScreenProps) {
  const { t: tr, mode: localeMode } = useI18n();
  const [importedGroupId, setImportedGroupId] = useState<string | undefined>(undefined);
  const [engineTouched, setEngineTouched] = useState(false);
  const currentEngine = props.model.settings().searchEngine as SearchEngineId;
  const sysLang = LOCALE_META[detectSystemLocale()].nativeName;
  const searchEngines: { id: SearchEngineId; label: string }[] = [
    { id: 'yandex', label: tr('oobe.engineYandex') },
    { id: 'google', label: 'Google' },
    { id: 'duckduckgo', label: 'DuckDuckGo' },
    { id: 'brave', label: 'Brave Search' },
    { id: 'bing', label: 'Bing' },
  ];

  const handleLanguageChange = (nextLocale: LocaleMode) => {
    props.onSetLocale(nextLocale);
    if (!engineTouched && resolveLocale(nextLocale) === 'ru') {
      props.model.updateSettings({ searchEngine: 'yandex' as MbSettings['searchEngine'] });
    }
  };

  const skip = () => {
    props.model.completeOobe();
    props.onFinish();
  };

  const start = () => {
    props.model.completeOobe();
    props.onFinish(importedGroupId);
  };

  return (
    <main className="welcome-screen" data-testid="oobe-screen">
      <aside className="welcome-art" aria-hidden="true">
        <img className="welcome-art-img" src={brandPanelUrl} alt="" />
      </aside>
      <section className="welcome-panel">
        <div className="welcome-form">
          <header className="welcome-head">
            <h1>{tr('oobe.title')}</h1>
            <p>{tr('oobe.subtitle')}</p>
          </header>
          <section className="welcome-field">
            <label className="welcome-label" htmlFor="welcome-language-select">
              {tr('oobe.language')}
            </label>
            <select
              id="welcome-language-select"
              className="welcome-select"
              data-testid="welcome-language-select"
              data-focus-key="welcome-language-select"
              value={localeMode}
              onChange={(event) => handleLanguageChange(event.target.value as LocaleMode)}
            >
              <option value="auto">{tr('settings.languageAuto', { lang: sysLang })}</option>
              <option value="en">{LOCALE_META.en.nativeName}</option>
              <option value="ru">{LOCALE_META.ru.nativeName}</option>
            </select>
          </section>
          <section className="welcome-field">
            <label className="welcome-label">{tr('oobe.appearance')}</label>
            <div className="welcome-pills">
              {THEME_MODES.map((mode) => {
                const active = props.themeMode === mode.id;
                return (
                  <button
                    key={mode.id}
                    className={`welcome-pill${active ? ' active' : ''}`}
                    type="button"
                    data-testid={`welcome-theme-${mode.id}`}
                    data-focus-key={`welcome-theme-${mode.id}`}
                    aria-pressed={active ? 'true' : 'false'}
                    onClick={() => props.onSetTheme(mode.id)}
                  >
                    {active ? <span className="welcome-check">✓</span> : null}
                    <span>{tr(mode.key)}</span>
                  </button>
                );
              })}
            </div>
          </section>
          <section className="welcome-field">
            <label className="welcome-label" htmlFor="welcome-search-select">
              {tr('oobe.searchEngine')}
            </label>
            <select
              id="welcome-search-select"
              className="welcome-select"
              data-testid="welcome-search-select"
              data-focus-key="welcome-search-select"
              value={currentEngine}
              onChange={(event) => {
                setEngineTouched(true);
                props.model.updateSettings({
                  searchEngine: event.target.value as MbSettings['searchEngine'],
                });
              }}
            >
              {searchEngines.map((engine) => (
                <option key={engine.id} value={engine.id}>
                  {engine.label}
                </option>
              ))}
            </select>
          </section>
          <OobeImportSection
            model={props.model}
            host={props.host}
            currentWindowId={props.currentWindowId}
            windowIdentityId={props.windowIdentityId}
            onImportedGroup={setImportedGroupId}
          />
          <hr className="welcome-divider" />
          <div className="welcome-actions">
            <button
              className="welcome-skip"
              type="button"
              data-testid="oobe-skip"
              data-focus-key="oobe-skip"
              onClick={skip}
            >
              {tr('oobe.skipSetup')}
            </button>
            <button
              className="welcome-start"
              type="button"
              data-testid="oobe-finish"
              data-focus-key="oobe-finish"
              onClick={start}
            >
              {tr('oobe.startBrowsing')}
            </button>
          </div>
        </div>
      </section>
    </main>
  );
}
