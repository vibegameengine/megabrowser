import { useRef } from 'react';
import type { MbDownloadItem } from '../../shared/api/hostLink.ts';
import type { TranslationKey } from '../../i18n/en.ts';
import { formatBytesLocalized, formatCompletedTimeLocalized, formatEtaLocalized, formatSpeedLocalized, t, useI18n } from '../../i18n/i18n.tsx';
import { InlineSvg } from '../../shared/ui/Icons.tsx';

export type DownloadRowAction = 'pause' | 'resume' | 'retry' | 'cancel' | 'remove' | 'open' | 'folder' | 'copy';

const STATUS_KEYS: Record<MbDownloadItem['state'], TranslationKey> = {
  active: 'downloads.stateActive',
  paused: 'downloads.statePaused',
  done: 'downloads.stateDone',
  failed: 'downloads.stateFailed',
  retrying: 'downloads.stateRetrying',
};

const PRIMARY_KEYS: Record<MbDownloadItem['state'], TranslationKey> = {
  active: 'downloads.actPause',
  paused: 'downloads.actResume',
  done: 'downloads.actOpen',
  failed: 'downloads.actRetry',
  retrying: 'downloads.actPause',
};

const PRIMARY_ACTION: Record<MbDownloadItem['state'], DownloadRowAction> = {
  active: 'pause',
  paused: 'resume',
  done: 'open',
  failed: 'retry',
  retrying: 'pause',
};

const OVERFLOW_KEYS: Record<DownloadRowAction, TranslationKey> = {
  folder: 'downloads.actFolder',
  cancel: 'downloads.actCancel',
  copy: 'downloads.actCopy',
  remove: 'downloads.actRemove',
  pause: 'downloads.actPause',
  resume: 'downloads.actResume',
  retry: 'downloads.actRetry',
  open: 'downloads.actOpen',
};

const ICON_PATHS: Record<string, string> = {
  download: '<path d="M12 3.5v11m-4-4 4 4 4-4M5 15.5v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3"/>',
  search: '<circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 4 4"/>',
  file: '<path d="M6 4h8l4 4v12H6zM14 4v5h4M9 13h6m-6 3h6"/>',
  archive: '<path d="M5 5h14v4H5zm1 4v10h12V9m-8 4h4"/>',
  film: '<rect x="4" y="6" width="16" height="12" rx="2"/><path d="m10 9 5 3-5 3z"/>',
  folder: '<path d="M4 19V6h6l2 2h8v11z"/>',
  pause: '<path d="M9 5v14m6-14v14"/>',
  more: '<path d="M5 12h.01m6.99 0h.01m6.99 0h.01" stroke-width="3"/>',
  close: '<path d="m7 7 10 10M17 7 7 17"/>',
};

export function DownloadIcon(props: { name: string; cls?: string }) {
  const inner = ICON_PATHS[props.name] ?? ICON_PATHS.file;
  const svg = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;
  return (
    <span className="dl-icon-wrap" aria-hidden="true">
      <InlineSvg className={props.cls ?? 'dl-svg'} raw={svg} />
    </span>
  );
}

export function formatBytes(bytes: number): string {
  return formatBytesLocalized(bytes);
}

export function formatSpeed(bps: number): string {
  return formatSpeedLocalized(bps);
}

export function formatEta(sec: number): string {
  return formatEtaLocalized(sec);
}

export function formatCompletedTime(ts: number): string {
  return formatCompletedTimeLocalized(ts);
}

export function readSummary(item: MbDownloadItem): string {
  if (item.state === 'done') return formatBytes(item.totalBytes >= 0 ? item.totalBytes : item.receivedBytes);
  if (item.totalBytes > 0) {
    return t('downloads.ofTotal', { received: formatBytes(item.receivedBytes), total: formatBytes(item.totalBytes) });
  }
  return t('downloads.downloadedOnly', { received: formatBytes(item.receivedBytes) });
}

export function isTransferState(state: MbDownloadItem['state']): boolean {
  return state === 'active' || state === 'paused' || state === 'retrying';
}

export function hasSegmentMap(item: MbDownloadItem): boolean {
  return isTransferState(item.state) && item.totalBytes > 0 && item.segments.length > 0;
}

function buildRowFacts(item: MbDownloadItem, compact: boolean): string {
  const transfer = isTransferState(item.state);
  const parts: string[] = [readSummary(item)];
  if (transfer && item.totalBytes <= 0) parts.push(t('downloads.sizeUnknown'));
  if (item.state === 'active') {
    const spd = formatSpeed(item.speedBps);
    const eta = formatEta(item.etaSec);
    if (spd) parts.push(spd);
    if (eta) parts.push(eta);
  } else if (item.state === 'retrying') {
    parts.push(item.notice || t('downloads.waitingConnection'));
  } else if (item.state === 'failed') {
    parts.push(item.error || t('downloads.connectionInterrupted'));
  } else if (item.state === 'done') {
    const t = formatCompletedTime(item.completedAtMs);
    if (t) parts.push(t);
  }
  if (item.notice && item.state !== 'retrying') parts.push(item.notice);
  if (!compact && item.sourceDomain) parts.push(item.sourceDomain);
  return parts.join(' · ');
}

function ProgressBar(props: { item: MbDownloadItem }) {
  const { item } = props;
  if (!isTransferState(item.state)) return null;
  if (item.totalBytes <= 0 || item.segments.length === 0) {
    return (
      <div
        className="dl-indeterminate"
        role="progressbar"
        aria-label={t('downloads.progressUnknownAria', { summary: readSummary(item) })}
      />
    );
  }
  const pct = Math.min(100, Math.round((item.receivedBytes / Math.max(1, item.totalBytes)) * 100));
  return (
    <div
      className="dl-segments"
      role="progressbar"
      aria-label={t('downloads.progressAria', { filename: item.filename })}
      aria-valuetext={t('downloads.downloadedOnly', { received: readSummary(item) })}
      aria-valuenow={pct}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      {item.segments.map((seg, idx) => {
        const len = Math.max(1, seg.end >= seg.start ? seg.end - seg.start + 1 : item.totalBytes);
        const frac = Math.min(100, Math.max(0, (seg.written / len) * 100));
        return (
          <span key={idx} style={{ flexGrow: len }}>
            <i style={{ width: `${frac.toFixed(1)}%` }} />
          </span>
        );
      })}
    </div>
  );
}

function OverflowMenu(props: {
  item: MbDownloadItem;
  onAction: (action: DownloadRowAction, item: MbDownloadItem, trigger: HTMLElement) => void;
}) {
  const detailsRef = useRef<HTMLDetailsElement | null>(null);
  const extras: DownloadRowAction[] =
    props.item.state === 'done'
      ? ['folder', 'copy', 'remove']
      : isTransferState(props.item.state)
        ? ['cancel', 'copy']
        : ['copy', 'remove'];
  return (
    <details ref={detailsRef} className="dl-row-menu">
      <summary aria-label={t('downloads.moreActionsAria', { filename: props.item.filename })}>
        <DownloadIcon name="more" />
      </summary>
      <div className="dl-row-menu-list">
        {extras.map((act) => (
          <button
            key={act}
            type="button"
            onClick={(ev) => {
              if (detailsRef.current) detailsRef.current.open = false;
              props.onAction(act, props.item, ev.currentTarget);
            }}
          >
            {t(OVERFLOW_KEYS[act])}
          </button>
        ))}
      </div>
    </details>
  );
}

export function DownloadCard(props: {
  item: MbDownloadItem;
  compact: boolean;
  onAction: (action: DownloadRowAction, item: MbDownloadItem, trigger: HTMLElement) => void;
}) {
  const i18n = useI18n();
  const { item, compact, onAction } = props;
  const transfer = isTransferState(item.state);
  const segCount = item.totalBytes > 0 && item.segments.length > 1 ? item.segments.length : 1;
  const segLabel = i18n.t('downloads.segmentsCount', { count: segCount });
  const openDisabled = item.state === 'done' && !item.fileExists;
  const primaryLabel = i18n.t(PRIMARY_KEYS[item.state]);

  return (
    <article className={`dl-item ${item.state}`} data-testid={`dl-item-${item.id}`}>
      <div className={`dl-file-icon ${item.kind}`}>
        <DownloadIcon name={item.kind} />
      </div>
      <div className="dl-file-info">
        <div className="dl-file-title">
          <strong title={item.filename}>{item.filename}</strong>
          <span className="dl-state">{i18n.t(STATUS_KEYS[item.state])}</span>
        </div>
        <p className="dl-facts">{buildRowFacts(item, compact)}</p>
        {transfer ? (
          <div className="dl-transfer">
            <ProgressBar item={item} />
            {!compact ? <span className="dl-seg-count">{segLabel}</span> : null}
          </div>
        ) : null}
      </div>
      <div className="dl-actions">
        <button
          className="dl-row-primary"
          type="button"
          data-testid={`dl-primary-${item.id}`}
          disabled={openDisabled}
          title={openDisabled ? i18n.t('downloads.fileMissingTip') : primaryLabel}
          onClick={(ev) => onAction(PRIMARY_ACTION[item.state], item, ev.currentTarget)}
        >
          {primaryLabel}
        </button>
        {item.state === 'done' ? (
          <button
            className="dl-row-secondary"
            type="button"
            aria-label={i18n.t('downloads.showInFolderAria', { filename: item.filename })}
            title={i18n.t('downloads.actFolder')}
            onClick={(ev) => onAction('folder', item, ev.currentTarget)}
          >
            <DownloadIcon name="folder" />
          </button>
        ) : null}
        {compact && transfer ? (
          <button
            className="dl-row-secondary"
            type="button"
            aria-label={i18n.t('downloads.cancelAria', { filename: item.filename })}
            title={i18n.t('downloads.actCancel')}
            onClick={(ev) => onAction('cancel', item, ev.currentTarget)}
          >
            <DownloadIcon name="close" />
          </button>
        ) : null}
        {!compact ? <OverflowMenu item={item} onAction={onAction} /> : null}
      </div>
    </article>
  );
}

export function SegmentKey(props: { extraClass?: string }) {
  const { t: tr } = useI18n();
  return (
    <p className={`dl-segment-key${props.extraClass ? ` ${props.extraClass}` : ''}`}>
      <i className="dl-key-fill" />
      {tr('downloads.segmentKeyFilled')}
      <i className="dl-key-gap" />
      {tr('downloads.segmentKeyGaps')}
    </p>
  );
}
