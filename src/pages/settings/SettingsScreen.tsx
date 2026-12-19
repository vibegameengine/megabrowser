import { useState } from 'react';
import './settings.css';
import type { MbHostLink } from '../../shared/api/hostLink.ts';
import { useI18n } from '../../i18n/i18n.tsx';
import type { LocaleMode } from '../../i18n/types.ts';
import type { MbIdentity, MbModel } from '../../entities/browser/model.ts';
import type { ThemeMode } from '../../shared/config/ui.ts';
import { ShaderCacheSection } from '../../features/shader-cache/ShaderCacheSection.tsx';
import {
  AppearanceSection,
  computeSettingsVisibility,
  DefaultBrowserAndAbout,
  ImportBookmarksWidget,
  ProfilesSection,
  SearchStartupSection,
} from './SettingsSections.tsx';

export interface SettingsScreenProps {
  model: MbModel;
  host: MbHostLink;
  identityId: string;
  themeMode: ThemeMode;
  memorySaver: boolean;
  onSetTheme: (mode: ThemeMode) => void;
  onSetLocale: (mode: LocaleMode) => void;
  onToggleMemorySaver: () => void;
  onSuspendInactiveNow: () => void;
  onClearIdentity: (identity: MbIdentity) => void;
  onReopenOobe: () => void;
  onOpenExtensions: () => void;
  onOpenDefaultApps?: () => void;
  onBack?: () => void;
  onClose: () => void;
}

export function SettingsScreen(props: SettingsScreenProps) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const settings = props.model.settings();
  const preconnectEnabled = !!settings.preconnectAddressBar;
  const trimmedQuery = query.trim();
  const vis = computeSettingsVisibility(trimmedQuery, t);

  return (
    <main className="settings-screen" data-testid="settings-screen">
      <div className="settings-container">
        <div className="settings-head">
          <div className="settings-head-left">
            <button
              className="groups-action-btn"
              type="button"
              data-testid="settings-back-btn"
              onClick={() => (props.onBack ?? props.onClose)()}
            >
              ← {t('settings.back')}
            </button>
            <h1>{t('settings.title')}</h1>
          </div>
          <div className="settings-head-actions">
            <button className="groups-action-btn primary" type="button" onClick={props.onClose}>
              {t('settings.done')}
            </button>
          </div>
        </div>
        <div className="settings-search-wrap">
          <input
            type="search"
            className="settings-search-input"
            data-testid="settings-search-input"
            value={query}
            placeholder={t('settings.searchPlaceholder')}
            aria-label={t('settings.searchPlaceholder')}
            onChange={(event) => setQuery(event.target.value)}
          />
          {query ? (
            <button
              type="button"
              className="settings-search-clear"
              aria-label={t('settings.searchClear')}
              onClick={() => setQuery('')}
            >
              ×
            </button>
          ) : null}
        </div>
        {!vis.any ? (
          <div className="settings-empty-search" data-testid="settings-search-empty">
            {t('settings.searchEmpty', { query: trimmedQuery })}
          </div>
        ) : null}
        {vis.dlss ? (
          <section className="settings-section settings-dlss-card" data-testid="settings-dlss-card">
            <h2>{t('settings.dlssSection')}</h2>
            <div className="settings-row">
              <div>
                <div className="settings-row-title">{t('settings.dlssTitle')}</div>
                <div className="settings-row-sub">{t('settings.dlssSub')}</div>
              </div>
              <button
                className="groups-action-btn primary"
                type="button"
                data-testid="settings-open-extensions"
                onClick={props.onOpenExtensions}
              >
                {t('settings.dlssOpenBtn')}
              </button>
            </div>
          </section>
        ) : null}
        {vis.appearance ? (
          <AppearanceSection
            model={props.model}
            themeMode={props.themeMode}
            onSetTheme={props.onSetTheme}
            onSetLocale={props.onSetLocale}
          />
        ) : null}
        {vis.search ? <SearchStartupSection model={props.model} /> : null}
        {vis.perf ? (
          <section className="settings-section">
            <h2>{t('settings.performance')}</h2>
            <div className="settings-row">
              <div>
                <div className="settings-row-title">{t('settings.memorySaver')}</div>
                <div className="settings-row-sub">{t('settings.memorySaverSub')}</div>
              </div>
              <button
                className={`toggle-pill${props.memorySaver ? ' on' : ''}`}
                type="button"
                onClick={props.onToggleMemorySaver}
              >
                {props.memorySaver ? t('settings.on') : t('settings.off')}
              </button>
            </div>
            <div className="settings-row">
              <div>
                <div className="settings-row-title">{t('settings.suspendNow')}</div>
                <div className="settings-row-sub">{t('settings.suspendNowSub')}</div>
              </div>
              <button className="groups-action-btn" type="button" onClick={props.onSuspendInactiveNow}>
                {t('settings.suspendNowBtn')}
              </button>
            </div>
          </section>
        ) : null}
        {vis.profiles ? <ProfilesSection model={props.model} onClearIdentity={props.onClearIdentity} /> : null}
        {vis.importOnboarding ? (
          <section className="settings-section">
            <h2>{t('settings.importOnboarding')}</h2>
            <div className="settings-row">
              <div>
                <div className="settings-row-title">{t('settings.importBookmarks')}</div>
                <div className="settings-row-sub">{t('settings.importBookmarksSub')}</div>
              </div>
              <ImportBookmarksWidget model={props.model} />
            </div>
            <div className="settings-row">
              <div>
                <div className="settings-row-title">{t('settings.welcomeSetup')}</div>
                <div className="settings-row-sub">{t('settings.welcomeSetupSub')}</div>
              </div>
              <button className="groups-action-btn" type="button" onClick={props.onReopenOobe}>
                {t('settings.openWelcomeBtn')}
              </button>
            </div>
          </section>
        ) : null}
        <DefaultBrowserAndAbout
          showDefault={vis.defaultBrowser}
          showAbout={vis.about}
          onOpenDefaultApps={props.onOpenDefaultApps}
        />
        {vis.advanced ? (
          <details
            className="settings-advanced"
            data-testid="settings-advanced-details"
            open={trimmedQuery.length > 0 ? true : undefined}
          >
            <summary className="settings-advanced-summary">{t('settings.advancedSection')}</summary>
            <div className="settings-advanced-body">
              {vis.advExt || vis.advPreconnect ? (
                <section className="settings-section">
                  {vis.advExt ? (
                    <div className="settings-row">
                      <div>
                        <div className="settings-row-title">{t('ext.settingsTitle')}</div>
                        <div className="settings-row-sub">{t('ext.settingsSub')}</div>
                      </div>
                      <button className="groups-action-btn" type="button" onClick={props.onOpenExtensions}>
                        {t('ext.settingsOpen')}
                      </button>
                    </div>
                  ) : null}
                  {vis.advPreconnect ? (
                    <div className="settings-row">
                      <div>
                        <div className="settings-row-title">{t('settings.preconnect')}</div>
                        <div className="settings-row-sub">{t('settings.preconnectSub')}</div>
                      </div>
                      <button
                        className={`toggle-pill${preconnectEnabled ? ' on' : ''}`}
                        type="button"
                        data-testid="toggle-preconnect-address-bar"
                        onClick={() => props.model.updateSettings({ preconnectAddressBar: !preconnectEnabled })}
                      >
                        {preconnectEnabled ? t('settings.on') : t('settings.off')}
                      </button>
                    </div>
                  ) : null}
                </section>
              ) : null}
              {vis.advCache ? <ShaderCacheSection host={props.host} identityId={props.identityId} /> : null}
            </div>
          </details>
        ) : null}
      </div>
    </main>
  );
}
