import type { MbDownloadItem } from '../../shared/api/hostLink.ts';
import type { TranslationKey } from '../../i18n/en.ts';
import { formatSpeedLocalized, useI18n } from '../../i18n/i18n.tsx';
import { DownloadCard, DownloadIcon, hasSegmentMap, SegmentKey, type DownloadRowAction } from '../../features/downloads/DownloadCard.tsx';
import type { DownloadStatusFilter, DownloadTypeFilter, DownloadsPageState } from '../../features/downloads/types.ts';

export type { DownloadStatusFilter, DownloadTypeFilter, DownloadsPageState };

export interface DownloadsPageProps {
  items: MbDownloadItem[];
  ownerName: string;
  isPrivate: boolean;
  speedLimit: number;
  state: DownloadsPageState;
  onStatePatch: (patch: Partial<DownloadsPageState>) => void;
  onAction: (action: DownloadRowAction, item: MbDownloadItem, trigger: HTMLElement) => void;
  onBulk: (action: 'pause-all' | 'resume-all' | 'clear-completed', trigger: HTMLElement) => void;
  onSpeedLimit: (bytesPerSec: number) => void;
  onClose?: () => void;
}

const STATUS_TABS: { id: DownloadStatusFilter; key: TranslationKey }[] = [
  { id: 'all', key: 'downloads.statusAll' },
  { id: 'active', key: 'downloads.statusActive' },
  { id: 'paused', key: 'downloads.statusPaused' },
  { id: 'done', key: 'downloads.statusDone' },
  { id: 'failed', key: 'downloads.statusFailed' },
];

const SPEED_LIMIT_VALUES = [0, 1024 * 1024, 5 * 1024 * 1024, 20 * 1024 * 1024] as const;

function matchesFilters(item: MbDownloadItem, state: DownloadsPageState): boolean {
  const statusOk =
    state.status === 'all' ||
    item.state === state.status ||
    (state.status === 'active' && item.state === 'retrying');
  if (!statusOk) return false;
  if (state.type !== 'all' && item.kind !== state.type) return false;
  const q = state.query.trim().toLowerCase();
  if (!q) return true;
  return `${item.filename} ${item.sourceDomain}`.toLowerCase().includes(q);
}

function BulkBar(props: {
  items: MbDownloadItem[];
  visible: MbDownloadItem[];
  state: DownloadsPageState;
  ownerName: string;
  isPrivate: boolean;
  onBulk: DownloadsPageProps['onBulk'];
}) {
  const { t } = useI18n();
  const filtered = Boolean(props.state.query.trim() || props.state.type !== 'all' || props.state.status !== 'all');
  const active = props.items.filter((d) => d.state === 'active' || d.state === 'retrying');
  const paused = props.items.filter((d) => d.state === 'paused');
  const done = props.items.filter((d) => d.state === 'done');
  const visIds = new Set(props.visible.map((d) => d.id));

  const label = (base: string, count: number) => (filtered ? `${base} (${count})` : base);
  const hiddenParts: string[] = [];
  const hiddenActive = active.filter((d) => !visIds.has(d.id)).length;
  const hiddenPaused = paused.filter((d) => !visIds.has(d.id)).length;
  const hiddenDone = done.filter((d) => !visIds.has(d.id)).length;
  if (hiddenActive) hiddenParts.push(t('downloads.hiddenToPause', { count: hiddenActive }));
  if (hiddenPaused) hiddenParts.push(t('downloads.hiddenToResume', { count: hiddenPaused }));
  if (hiddenDone) hiddenParts.push(t('downloads.hiddenCompleted', { count: hiddenDone }));

  const scopeName = props.isPrivate
    ? t('downloads.scopePrivate')
    : t('downloads.scopeProfile', { name: props.ownerName });
  const scopeText = hiddenParts.length
    ? t('downloads.scopeHidden', { scope: scopeName, parts: hiddenParts.join(', ') })
    : t('downloads.scopeAll', { scope: scopeName });

  return (
    <div className="dl-bulk-wrap">
      <div className="dl-bulk">
        <button
          type="button"
          data-testid="dl-pause-all"
          disabled={active.length === 0}
          onClick={(ev) => props.onBulk('pause-all', ev.currentTarget)}
        >
          <DownloadIcon name="pause" />
          <span>{label(t('downloads.pauseAll'), active.length)}</span>
        </button>
        <button
          type="button"
          data-testid="dl-resume-all"
          disabled={paused.length === 0}
          onClick={(ev) => props.onBulk('resume-all', ev.currentTarget)}
        >
          {label(t('downloads.resumeAll'), paused.length)}
        </button>
        <button
          type="button"
          data-testid="dl-clear-completed"
          disabled={done.length === 0}
          onClick={(ev) => props.onBulk('clear-completed', ev.currentTarget)}
        >
          {label(t('downloads.clearCompleted'), done.length)}
        </button>
      </div>
      {filtered || props.isPrivate ? (
        <p className="dl-bulk-scope" data-testid="dl-bulk-scope">
          {scopeText}
        </p>
      ) : null}
    </div>
  );
}

function DownloadSection(props: {
  title: string;
  items: MbDownloadItem[];
  onAction: DownloadsPageProps['onAction'];
}) {
  if (props.items.length === 0) return null;
  return (
    <section className="dl-row-group">
      <h2>{props.title}</h2>
      {props.items.map((item) => (
        <DownloadCard key={item.id} item={item} compact={false} onAction={props.onAction} />
      ))}
    </section>
  );
}

export function DownloadsPage(props: DownloadsPageProps) {
  const { t, locale } = useI18n();
  const visible = props.items.filter((d) => matchesFilters(d, props.state));
  const inProgress = visible.filter((d) => d.state === 'active' || d.state === 'retrying');
  const paused = visible.filter((d) => d.state === 'paused');
  const recent = visible.filter((d) => d.state === 'done' || d.state === 'failed');
  const hasAny = inProgress.length > 0 || paused.length > 0 || recent.length > 0;
  const emptyMsg = props.items.length ? t('downloads.emptyFiltered') : t('downloads.empty');

  return (
    <main className="dl-page" data-testid="downloads-screen">
      <div className="dl-manager">
        <div className="dl-page-head">
          <div>
            <div className="dl-title-line">
              <h1>{t('downloads.title')}</h1>
              <span className="dl-owner">
                <i />
                {props.ownerName}
              </span>
              {props.onClose ? (
                <button
                  className="dl-close-page-btn"
                  type="button"
                  data-testid="downloads-done-btn"
                  style={{
                    marginLeft: '8px',
                    height: '28px',
                    padding: '0 12px',
                    borderRadius: '8px',
                    border: '1px solid var(--line)',
                    background: 'var(--chip)',
                    color: 'var(--text)',
                    fontSize: '12px',
                  }}
                  onClick={props.onClose}
                >
                  {t('find.close')}
                </button>
              ) : null}
            </div>
            {props.isPrivate ? <p className="dl-private-copy">{t('downloads.privateCopy')}</p> : null}
          </div>
          <BulkBar
            items={props.items}
            visible={visible}
            state={props.state}
            ownerName={props.ownerName}
            isPrivate={props.isPrivate}
            onBulk={props.onBulk}
          />
        </div>
        <div className="dl-filters">
          <label className="dl-search">
            <DownloadIcon name="search" />
            <input
              type="search"
              data-testid="dl-search-input"
              data-focus-key="dl-search-input"
              aria-label={t('downloads.searchPlaceholder')}
              placeholder={t('downloads.searchPlaceholder')}
              value={props.state.query}
              onChange={(ev) => props.onStatePatch({ query: ev.target.value })}
            />
          </label>
          <select
            className="dl-select"
            data-testid="dl-type-select"
            aria-label={t('downloads.fileTypeAria')}
            value={props.state.type}
            onChange={(ev) => props.onStatePatch({ type: ev.target.value as DownloadTypeFilter })}
          >
            <option value="all">{t('downloads.typeAll')}</option>
            <option value="archive">{t('downloads.typeArchive')}</option>
            <option value="film">{t('downloads.typeVideo')}</option>
            <option value="file">{t('downloads.typeDocuments')}</option>
          </select>
          <select
            className="dl-select dl-speed-select"
            data-testid="dl-speed-select"
            aria-label={t('downloads.speedLimitAria')}
            value={String(props.speedLimit)}
            onChange={(ev) => props.onSpeedLimit(Number(ev.target.value) || 0)}
          >
            {SPEED_LIMIT_VALUES.map((value) => (
              <option key={value} value={String(value)}>
                {value === 0
                  ? t('downloads.speedUnlimited')
                  : t('downloads.speedLimitValue', { speed: formatSpeedLocalized(value, locale) })}
              </option>
            ))}
          </select>
        </div>
        <nav className="dl-statuses" aria-label={t('downloads.statusAria')}>
          {STATUS_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              data-testid={`dl-status-${tab.id}`}
              aria-pressed={props.state.status === tab.id ? 'true' : 'false'}
              onClick={() => props.onStatePatch({ status: tab.id })}
            >
              {t(tab.key)}
            </button>
          ))}
        </nav>
        {visible.some(hasSegmentMap) ? <SegmentKey /> : null}
        {hasAny ? (
          <div className="dl-list">
            <DownloadSection title={t('downloads.sectionInProgress')} items={inProgress} onAction={props.onAction} />
            <DownloadSection title={t('downloads.sectionPaused')} items={paused} onAction={props.onAction} />
            <DownloadSection title={t('downloads.sectionRecent')} items={recent} onAction={props.onAction} />
          </div>
        ) : (
          <p className="dl-empty" data-testid="dl-empty">
            {emptyMsg}
          </p>
        )}
        {props.state.feedback ? (
          <div className="dl-feedback" role="status" data-testid="dl-feedback">
            {props.state.feedback}
          </div>
        ) : null}
      </div>
    </main>
  );
}
