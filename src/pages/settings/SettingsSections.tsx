import { useRef, useState } from 'react';
import type { TranslationKey } from '../../i18n/en.ts';
import { detectSystemLocale, displayIdentityName, useI18n } from '../../i18n/i18n.tsx';
import { LOCALE_META, type LocaleMode } from '../../i18n/types.ts';
import { GROUP_COLORS, type MbIdentity, type MbModel, type MbSettings } from '../../entities/browser/model.ts';
import { askText, confirmAction } from '../../shared/ui/overlayStore.ts';
import type { ThemeMode } from '../../shared/config/ui.ts';

type SearchEngineId = MbSettings['searchEngine'] | 'yandex';

const STARTUP_MODES: { id: MbSettings['startupBehavior']; key: TranslationKey }[] = [
  { id: 'last-session', key: 'settings.startupLastSession' },
  { id: 'groups', key: 'settings.startupGroups' },
  { id: 'new-tab', key: 'settings.startupNewTab' },
];

const THEME_MODES: { id: ThemeMode; key: TranslationKey }[] = [
  { id: 'auto', key: 'settings.themeAuto' },
  { id: 'dark', key: 'settings.themeDark' },
  { id: 'light', key: 'settings.themeLight' },
];

export interface SettingsVisibility {
  dlss: boolean;
  appearance: boolean;
  search: boolean;
  perf: boolean;
  profiles: boolean;
  importOnboarding: boolean;
  defaultBrowser: boolean;
  about: boolean;
  advExt: boolean;
  advPreconnect: boolean;
  advCache: boolean;
  advanced: boolean;
  any: boolean;
}

function matchesQuery(query: string, terms: string[]): boolean {
  if (!query) return true;
  return terms.some((item) => item.toLowerCase().includes(query));
}

export function computeSettingsVisibility(rawQuery: string, t: (key: TranslationKey) => string): SettingsVisibility {
  const q = rawQuery.trim().toLowerCase();
  const dlss = matchesQuery(q, [
    t('settings.dlssSection'), t('settings.dlssTitle'), t('settings.dlssSub'),
    'dlss', 'neural', 'нейро', 'нейрорендеринг', '3d', 'game', 'игра', 'rtx', 'graphics', 'графика',
  ]);
  const appearance = matchesQuery(q, [
    t('settings.appearance'), t('settings.language'), t('settings.languageSub'),
    t('settings.theme'), t('settings.themeSub'), t('settings.bookmarkBtn'), t('vtabs.layoutTitle'),
    'language', 'язык', 'theme', 'тема', 'zoom', 'масштаб', 'dark', 'light', 'bookmark', 'закладка', 'tabs', 'вкладки',
  ]);
  const search = matchesQuery(q, [
    t('settings.searchStartup'), t('settings.defaultSearch'), t('settings.defaultSearchSub'),
    t('settings.onStartup'), 'search', 'поиск', 'yandex', 'яндекс', 'google', 'duckduckgo', 'bing', 'brave', 'startup', 'запуск',
  ]);
  const perf = matchesQuery(q, [
    t('settings.performance'), t('settings.memorySaver'), t('settings.memorySaverSub'),
    t('settings.suspendNow'), 'memory', 'память', 'ram', 'озу', 'performance', 'производительность',
  ]);
  const profiles = matchesQuery(q, [t('settings.profiles'), 'profile', 'профиль', 'private', 'приватный']);
  const importOnboarding = matchesQuery(q, [
    t('settings.importOnboarding'), t('settings.importBookmarks'), t('settings.welcomeSetup'),
    'import', 'импорт', 'bookmarks', 'закладки', 'html', 'welcome', 'мастер', 'oobe',
  ]);
  const defaultBrowser = matchesQuery(q, [
    t('settings.defaultBrowserTitle'), t('settings.defaultBrowserSub'),
    'default', 'браузер по умолчанию', 'по умолчанию', 'windows', 'apps',
  ]);
  const about = matchesQuery(q, [
    t('settings.aboutSection'), t('settings.aboutTitle'), t('settings.aboutSub'),
    'about', 'о программе', 'version', 'версия', '0.1.0', 'magma', 'engine', 'движок',
  ]);
  const advExt = matchesQuery(q, [
    t('ext.settingsTitle'), t('ext.settingsSub'), 'mv3', 'extensions', 'расширения', 'advanced', 'дополнительно', 'developer', 'разработчик',
  ]);
  const advPreconnect = matchesQuery(q, [
    t('settings.preconnect'), t('settings.preconnectSub'), 'dns', 'tls', 'preconnect', 'advanced', 'дополнительно', 'developer', 'разработчик',
  ]);
  const advCache = matchesQuery(q, [
    t('shaderCache.title'), 'cache', 'кэш', 'shader', 'шейдер', 'webgpu', 'gpu', 'advanced', 'дополнительно', 'developer', 'разработчик',
  ]);
  const advanced = advExt || advPreconnect || advCache;
  const any = dlss || appearance || search || perf || profiles || importOnboarding || defaultBrowser || about || advanced;
  return { dlss, appearance, search, perf, profiles, importOnboarding, defaultBrowser, about, advExt, advPreconnect, advCache, advanced, any };
}

function parseNetscapeBookmarksHtml(html: string): { url: string; title: string }[] {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const out: { url: string; title: string }[] = [];
  for (const a of doc.querySelectorAll('a[href]')) {
    const href = (a.getAttribute('href') ?? '').trim();
    if (!/^https?:\/\//i.test(href)) continue;
    out.push({ url: href, title: (a.textContent ?? '').trim() || href });
  }
  return out;
}

export function ImportBookmarksWidget(props: { model: MbModel }) {
  const { t } = useI18n();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [status, setStatus] = useState({ text: '', error: false });

  const handleFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.target;
    const file = input.files?.[0];
    if (!file) return;
    try {
      const links = parseNetscapeBookmarksHtml(await file.text());
      let added = 0;
      let skipped = 0;
      for (const item of links) {
        if (props.model.isBookmarked(item.url)) {
          skipped += 1;
        } else {
          props.model.toggleBookmark(item.url, item.title, null);
          added += 1;
        }
      }
      setStatus({
        text: skipped
          ? t('settings.importedBookmarksSkipped', { added, skipped })
          : t('settings.importedBookmarks', { added }),
        error: false,
      });
    } catch {
      setStatus({ text: t('settings.importBookmarksError'), error: true });
    }
    input.value = '';
  };

  return (
    <div className="import-widget">
      <input
        ref={fileRef}
        type="file"
        accept=".html,.htm"
        style={{ display: 'none' }}
        onChange={(event) => void handleFile(event)}
      />
      <button className="groups-action-btn" type="button" onClick={() => fileRef.current?.click()}>
        {t('settings.importBookmarksBtn')}
      </button>
      <div className={`import-status${status.error ? ' error' : ''}`}>{status.text}</div>
    </div>
  );
}

export function AppearanceSection(props: {
  model: MbModel;
  themeMode: ThemeMode;
  onSetTheme: (mode: ThemeMode) => void;
  onSetLocale: (mode: LocaleMode) => void;
}) {
  const { t, mode: localeMode } = useI18n();
  const settings = props.model.settings();
  const sysLang = LOCALE_META[detectSystemLocale()].nativeName;
  const langOptions: { id: LocaleMode; label: string }[] = [
    { id: 'auto', label: t('settings.languageAuto', { lang: sysLang }) },
    { id: 'en', label: LOCALE_META.en.nativeName },
    { id: 'ru', label: LOCALE_META.ru.nativeName },
  ];

  return (
    <section className="settings-section">
      <h2>{t('settings.appearance')}</h2>
      <div className="settings-row">
        <div>
          <div className="settings-row-title">{t('settings.language')}</div>
          <div className="settings-row-sub">{t('settings.languageSub')}</div>
        </div>
        <div className="segmented" data-testid="settings-language">
          {langOptions.map((opt) => (
            <button
              key={opt.id}
              className={`seg-btn${localeMode === opt.id ? ' active' : ''}`}
              type="button"
              data-testid={`settings-lang-${opt.id}`}
              onClick={() => props.onSetLocale(opt.id)}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>
      <div className="settings-row">
        <div>
          <div className="settings-row-title">{t('settings.theme')}</div>
          <div className="settings-row-sub">{t('settings.themeSub')}</div>
        </div>
        <div className="segmented">
          {THEME_MODES.map((mode) => (
            <button
              key={mode.id}
              className={`seg-btn${props.themeMode === mode.id ? ' active' : ''}`}
              type="button"
              onClick={() => props.onSetTheme(mode.id)}
            >
              {t(mode.key)}
            </button>
          ))}
        </div>
      </div>
      <div className="settings-row">
        <div>
          <div className="settings-row-title">{t('settings.bookmarkBtn')}</div>
          <div className="settings-row-sub">{t('settings.bookmarkBtnSub')}</div>
        </div>
        <button
          className={`toggle-pill${settings.showBookmarksInOmnibox ? ' on' : ''}`}
          type="button"
          onClick={() => props.model.updateSettings({ showBookmarksInOmnibox: !settings.showBookmarksInOmnibox })}
        >
          {settings.showBookmarksInOmnibox ? t('settings.on') : t('settings.off')}
        </button>
      </div>
      <div className="settings-row">
        <div>
          <div className="settings-row-title">{t('vtabs.layoutTitle')}</div>
          <div className="settings-row-sub">{t('vtabs.layoutSub')}</div>
        </div>
        <div className="segmented" data-testid="settings-tab-layout">
          <button
            className={`seg-btn${settings.tabLayout !== 'vertical' ? ' active' : ''}`}
            type="button"
            onClick={() => props.model.updateSettings({ tabLayout: 'horizontal' })}
          >
            {t('vtabs.layoutHorizontal')}
          </button>
          <button
            className={`seg-btn${settings.tabLayout === 'vertical' ? ' active' : ''}`}
            type="button"
            onClick={() => props.model.updateSettings({ tabLayout: 'vertical' })}
          >
            {t('vtabs.layoutVertical')}
          </button>
        </div>
      </div>
      {settings.tabLayout === 'vertical' ? (
        <div className="settings-row">
          <div>
            <div className="settings-row-title">{t('vtabs.compactTitle')}</div>
            <div className="settings-row-sub">{t('vtabs.compactSub')}</div>
          </div>
          <button
            className={`toggle-pill${settings.sidebarCompact ? ' on' : ''}`}
            type="button"
            onClick={() => props.model.updateSettings({ sidebarCompact: !settings.sidebarCompact })}
          >
            {settings.sidebarCompact ? t('settings.on') : t('settings.off')}
          </button>
        </div>
      ) : null}
    </section>
  );
}

export function SearchStartupSection(props: { model: MbModel }) {
  const { t } = useI18n();
  const settings = props.model.settings();
  const searchEngines: { id: SearchEngineId; label: string }[] = [
    { id: 'yandex', label: t('settings.engineYandex') },
    { id: 'google', label: 'Google' },
    { id: 'duckduckgo', label: 'DuckDuckGo' },
    { id: 'brave', label: 'Brave Search' },
    { id: 'bing', label: 'Bing' },
  ];

  return (
    <section className="settings-section">
      <h2>{t('settings.searchStartup')}</h2>
      <div className="settings-row">
        <div>
          <div className="settings-row-title">{t('settings.defaultSearch')}</div>
          <div className="settings-row-sub">{t('settings.defaultSearchSub')}</div>
        </div>
        <div className="segmented" data-testid="settings-search-engine">
          {searchEngines.map((engine) => (
            <button
              key={engine.id}
              className={`seg-btn${(settings.searchEngine as SearchEngineId) === engine.id ? ' active' : ''}`}
              type="button"
              data-testid={`settings-engine-${engine.id}`}
              onClick={() => props.model.updateSettings({ searchEngine: engine.id as MbSettings['searchEngine'] })}
            >
              {engine.label}
            </button>
          ))}
        </div>
      </div>
      <div className="settings-row">
        <div>
          <div className="settings-row-title">{t('settings.onStartup')}</div>
          <div className="settings-row-sub">{t('settings.onStartupSub')}</div>
        </div>
        <div className="segmented">
          {STARTUP_MODES.map((m) => (
            <button
              key={m.id}
              className={`seg-btn${settings.startupBehavior === m.id ? ' active' : ''}`}
              type="button"
              onClick={() => props.model.updateSettings({ startupBehavior: m.id })}
            >
              {t(m.key)}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

export function ProfilesSection(props: {
  model: MbModel;
  onClearIdentity: (identity: MbIdentity) => void;
}) {
  const { t } = useI18n();
  return (
    <section className="settings-section">
      <div className="settings-section-head">
        <h2>{t('settings.profiles')}</h2>
        <button
          className="groups-action-btn"
          type="button"
          onClick={async (event) => {
            const name = await askText(event.currentTarget, t('dialog.newProfile'));
            if (name) {
              props.model.createIdentity(name, GROUP_COLORS[props.model.state.identities.length % GROUP_COLORS.length]);
            }
          }}
        >
          {t('settings.newProfileBtn')}
        </button>
      </div>
      {props.model.state.identities.map((identity) => (
        <div key={identity.id} className="settings-row">
          <div className="settings-profile-name">
            <span className="groups-dot" style={{ background: identity.color }} />
            <span className="settings-row-title">{displayIdentityName(identity)}</span>
            <span className="settings-row-sub">{t('count.tabs', { count: props.model.tabsInIdentity(identity.id) })}</span>
          </div>
          <div className="groups-detail-actions">
            {!identity.isPrivate ? (
              <button
                className="groups-action-btn"
                type="button"
                onClick={async (event) => {
                  const name = await askText(event.currentTarget, t('dialog.renameProfile'), identity.name);
                  if (name) props.model.renameIdentity(identity.id, name);
                }}
              >
                {t('menu.rename')}
              </button>
            ) : null}
            <button
              className="groups-action-btn danger"
              type="button"
              onClick={async (event) => {
                const ok = await confirmAction(
                  event.currentTarget,
                  t('settings.clearProfileTitle', { name: displayIdentityName(identity) }),
                  t('settings.clearProfileDetail'),
                  t('settings.clearData'),
                );
                if (ok) props.onClearIdentity(identity);
              }}
            >
              {t('settings.clearData')}
            </button>
          </div>
        </div>
      ))}
    </section>
  );
}

export function DefaultBrowserAndAbout(props: {
  showDefault: boolean;
  showAbout: boolean;
  onOpenDefaultApps?: () => void;
}) {
  const { t } = useI18n();
  const [showHint, setShowHint] = useState(false);

  const handleDefaultClick = () => {
    if (props.onOpenDefaultApps) {
      props.onOpenDefaultApps();
    } else {
      setShowHint(true);
    }
  };

  return (
    <>
      {props.showDefault ? (
        <section className="settings-section" data-testid="settings-default-browser">
          <h2>{t('settings.defaultBrowserTitle')}</h2>
          <div className="settings-row">
            <div>
              <div className="settings-row-title">{t('settings.defaultBrowserTitle')}</div>
              <div className="settings-row-sub">{t('settings.defaultBrowserSub')}</div>
              {showHint ? (
                <div className="settings-inline-hint">{t('settings.defaultBrowserHint')}</div>
              ) : null}
            </div>
            <button
              className="groups-action-btn"
              type="button"
              data-testid="settings-default-browser-btn"
              onClick={handleDefaultClick}
            >
              {t('settings.defaultBrowserBtn')}
            </button>
          </div>
        </section>
      ) : null}
      {props.showAbout ? (
        <section className="settings-section" data-testid="settings-about">
          <h2>{t('settings.aboutSection')}</h2>
          <div className="settings-row">
            <div>
              <div className="settings-row-title">{t('settings.aboutTitle')}</div>
              <div className="settings-row-sub">{t('settings.aboutSub')}</div>
            </div>
            <div className="settings-about-meta">
              <span>{t('settings.aboutEngineLabel')}:</span>
              <strong>{t('settings.aboutEngineValue')}</strong>
            </div>
          </div>
        </section>
      ) : null}
    </>
  );
}
