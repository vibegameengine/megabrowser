import { useI18n } from '../../i18n/i18n.tsx';
import { errorMessageOf } from '../../shared/lib/loadingDelay.ts';
import type { MbTab } from './model.ts';

export function LoadingPanel({ tab }: { tab: MbTab }) {
  const { t } = useI18n();
  return (
    <main className="load-panel" data-testid="loading-panel" data-tab={tab.id}>
      <div className="load-motion" role="status" aria-label={t('status.loadingAria')}>
        <svg aria-hidden="true" viewBox="0 0 60 60">
          <g className="load-shape">
            <path className="load-fill load-edge" d="M30 7c1.4 0 2.8.6 3.8 1.6l17.6 17.6a5.4 5.4 0 0 1 0 7.6L33.8 51.4a5.4 5.4 0 0 1-7.6 0L8.6 33.8a5.4 5.4 0 0 1 0-7.6L26.2 8.6A5.4 5.4 0 0 1 30 7Z" />
            <path className="load-inset" d="m30 23 7 7-7 7-7-7Z" />
          </g>
          <g className="load-shape">
            <rect className="load-fill load-edge" x="10" y="10" width="40" height="40" rx="11" />
            <rect className="load-inset" x="24" y="24" width="12" height="12" rx="3.5" />
          </g>
          <g className="load-shape">
            <path className="load-fill load-edge" d="M24.5 9.5a11 11 0 0 1 11 0l11 6.4a11 11 0 0 1 5.5 9.5v9.2a11 11 0 0 1-5.5 9.5l-11 6.4a11 11 0 0 1-11 0l-11-6.4A11 11 0 0 1 8 34.6v-9.2a11 11 0 0 1 5.5-9.5Z" />
            <path className="load-inset" d="m30 23 6 3.5v7L30 37l-6-3.5v-7Z" />
          </g>
        </svg>
        <span className="sr-only">{t('status.loadingPage')}</span>
      </div>
    </main>
  );
}

export function CrashPanel({ tab, onRestart }: { tab: MbTab; onRestart: () => void }) {
  const { t } = useI18n();
  return (
    <main className="crash-panel">
      <h2>{t('status.crashedTitle')}</h2>
      <p>{tab.url}</p>
      <button className="menu-button primary" type="button" onClick={onRestart}>
        {t('status.reload')}
      </button>
    </main>
  );
}

export function HungPanel({ tab, onWait, onClose }: { tab: MbTab; onWait: () => void; onClose: () => void }) {
  const { t } = useI18n();
  return (
    <main className="crash-panel">
      <h2>{t('status.hungTitle')}</h2>
      <p>{tab.url}</p>
      <div className="menu-actions">
        <button className="menu-button" type="button" onClick={onWait}>
          {t('status.wait')}
        </button>
        <button className="menu-button primary" type="button" onClick={onClose}>
          {t('status.closeTab')}
        </button>
      </div>
    </main>
  );
}

export function LoadErrorPanel({ tab, code, onRetry }: { tab: MbTab; code: string; onRetry: () => void }) {
  const { t } = useI18n();
  return (
    <main className="load-panel" data-testid="load-error-panel" data-tab={tab.id} data-error={code}>
      <h2>{t('status.loadErrorTitle')}</h2>
      <p>{errorMessageOf(code)}</p>
      <p className="load-url">{tab.url}</p>
      <div className="menu-actions">
        <button className="menu-button primary" type="button" data-testid="retry-button" onClick={onRetry}>
          {t('status.retry')}
        </button>
      </div>
    </main>
  );
}

export function TabImposterPanel({ tabId, snapshotUrl }: { tabId: string; snapshotUrl: string | null }) {
  return (
    <div className="imposter-layer" data-imposter-tab={tabId}>
      {snapshotUrl ? <img className="imposter-img" src={snapshotUrl} alt="" draggable={false} /> : null}
    </div>
  );
}
