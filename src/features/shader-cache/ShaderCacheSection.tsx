import { useCallback, useEffect, useState } from 'react';
import type {
  MbHostLink,
  MbShaderCachePolicyPatch,
  MbShaderCacheSite,
  MbShaderCacheStatus,
  MbShaderStaleMode,
} from '../../shared/api/hostLink.ts';
import type { TranslationKey } from '../../i18n/en.ts';
import { useI18n } from '../../i18n/i18n.tsx';
import { confirmAction } from '../../shared/ui/overlayStore.ts';
import {
  clearAllShaderCache,
  clearShaderCacheSite,
  clearStaleShaderCache,
  fetchShaderCacheStatus,
  formatCacheBytes,
  formatLimitMb,
  nextExpandedLimitMb,
  subscribeShaderCacheChanges,
  updateShaderCachePolicy,
} from './shaderCacheClient.ts';

const LIMIT_PRESETS = [1024, 2048, 4096, 8192, 16384, 0];
const STALE_DAY_PRESETS = [7, 14, 30, 60];
const STALE_MODES: { id: MbShaderStaleMode; key: TranslationKey }[] = [
  { id: 'remind', key: 'shaderCache.modeRemind' },
  { id: 'auto', key: 'shaderCache.modeAuto' },
  { id: 'manual', key: 'shaderCache.modeManual' },
];

function QuotaAlertBanner(props: {
  status: MbShaderCacheStatus;
  onExpand: (nextMb: number) => void;
  onDismiss: () => void;
}) {
  const { t } = useI18n();
  const q = props.status.quotaExceeded;
  if (!q) return null;
  const nextMb = nextExpandedLimitMb(props.status.policy.limitMb);
  const nextLabel = formatLimitMb(nextMb, t('shaderCache.unlimited'));
  const limitLabel = formatLimitMb(props.status.policy.limitMb, t('shaderCache.unlimited'));
  return (
    <div className="sc-alert" data-testid="shader-cache-quota-alert">
      <div className="sc-alert-copy">
        <div className="sc-alert-title">{t('shaderCache.quotaAlertTitle')}</div>
        <div className="settings-row-sub">
          {t('shaderCache.quotaAlertDetail', {
            origin: q.origin || 'WebGPU',
            used: formatCacheBytes(q.totalBytes),
            limit: limitLabel,
          })}
        </div>
      </div>
      <div className="groups-detail-actions">
        <button className="groups-action-btn" type="button" onClick={() => props.onExpand(nextMb)}>
          {t('shaderCache.quotaExpandBtn', { limit: nextLabel })}
        </button>
        <button className="groups-action-btn" type="button" onClick={props.onDismiss}>
          {t('shaderCache.dismiss')}
        </button>
      </div>
    </div>
  );
}

function SiteCacheRow(props: { site: MbShaderCacheSite; onClear: (site: MbShaderCacheSite) => void }) {
  const { t } = useI18n();
  const { site } = props;
  const ageText = site.idleDays <= 0
    ? t('shaderCache.usedToday')
    : t('shaderCache.usedDaysAgo', { days: site.idleDays });
  return (
    <div className="sc-site-row" data-testid="shader-cache-site">
      <div className="sc-site-meta">
        <div className="sc-site-origin">
          <span>{site.origin}</span>
          {site.isStale ? <span className="sc-stale-badge">{t('shaderCache.staleBadge')}</span> : null}
        </div>
        <div className="settings-row-sub">
          {formatCacheBytes(site.bytes)} · {t('shaderCache.entriesCount', { count: site.entries })} · {ageText}
        </div>
      </div>
      <button className="groups-action-btn" type="button" onClick={() => props.onClear(site)}>
        {t('shaderCache.clearSite')}
      </button>
    </div>
  );
}

function UsageBar(props: { status: MbShaderCacheStatus }) {
  const { t } = useI18n();
  const { totalBytes, totalEntries, policy } = props.status;
  const limitBytes = policy.limitMb > 0 ? policy.limitMb * 1024 * 1024 : 0;
  const pct = limitBytes > 0 ? Math.min(100, Math.round((totalBytes / limitBytes) * 100)) : 0;
  const limitLabel = formatLimitMb(policy.limitMb, t('shaderCache.unlimited'));
  const warn = !!props.status.quotaExceeded || pct >= 85;
  return (
    <div className="sc-usage">
      <div className="sc-usage-head">
        <span>{t('shaderCache.usedOf', { used: formatCacheBytes(totalBytes), limit: limitLabel })}</span>
        <span className="settings-row-sub">
          {t('shaderCache.sitesAndEntries', { sites: props.status.sites.length, entries: totalEntries })}
        </span>
      </div>
      {limitBytes > 0 ? (
        <div className="sc-bar">
          <div className={`sc-bar-fill${warn ? ' warn' : ''}`} style={{ width: `${Math.max(pct, totalBytes > 0 ? 2 : 0)}%` }} />
        </div>
      ) : null}
    </div>
  );
}

function PolicyControls(props: {
  status: MbShaderCacheStatus;
  onPatch: (patch: MbShaderCachePolicyPatch) => void;
}) {
  const { t } = useI18n();
  const { policy } = props.status;
  return (
    <>
      <div className="settings-row">
        <div>
          <div className="settings-row-title">{t('shaderCache.limitTitle')}</div>
          <div className="settings-row-sub">{t('shaderCache.limitSub')}</div>
        </div>
        <div className="segmented" data-testid="shader-cache-limit">
          {LIMIT_PRESETS.map((mb) => (
            <button
              key={mb}
              className={`seg-btn${policy.limitMb === mb ? ' active' : ''}`}
              type="button"
              onClick={() => props.onPatch({ limitMb: mb })}
            >
              {formatLimitMb(mb, t('shaderCache.unlimited'))}
            </button>
          ))}
        </div>
      </div>
      <div className="settings-row">
        <div>
          <div className="settings-row-title">{t('shaderCache.stalePolicyTitle')}</div>
          <div className="settings-row-sub">{t('shaderCache.stalePolicySub', { days: policy.staleDays })}</div>
        </div>
        <div className="segmented" data-testid="shader-cache-mode">
          {STALE_MODES.map((m) => (
            <button
              key={m.id}
              className={`seg-btn${policy.staleMode === m.id ? ' active' : ''}`}
              type="button"
              onClick={() => props.onPatch({ staleMode: m.id })}
            >
              {t(m.key)}
            </button>
          ))}
        </div>
      </div>
      <div className="settings-row">
        <div>
          <div className="settings-row-title">{t('shaderCache.staleDaysTitle')}</div>
          <div className="settings-row-sub">{t('shaderCache.staleDaysSub')}</div>
        </div>
        <div className="segmented" data-testid="shader-cache-days">
          {STALE_DAY_PRESETS.map((days) => (
            <button
              key={days}
              className={`seg-btn${policy.staleDays === days ? ' active' : ''}`}
              type="button"
              onClick={() => props.onPatch({ staleDays: days })}
            >
              {t('shaderCache.daysShort', { days })}
            </button>
          ))}
        </div>
      </div>
    </>
  );
}

export function ShaderCacheSection(props: { host: MbHostLink; identityId: string }) {
  const { t } = useI18n();
  const [status, setStatus] = useState<MbShaderCacheStatus | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    if (!props.host.available) return;
    const next = await fetchShaderCacheStatus(props.host, props.identityId);
    if (next) setStatus(next);
  }, [props.host, props.identityId]);

  useEffect(() => {
    void reload();
    return subscribeShaderCacheChanges((id) => {
      if (!id || id === props.identityId) void reload();
    });
  }, [reload, props.identityId]);

  const applyPatch = async (patch: MbShaderCachePolicyPatch) => {
    setBusy(true);
    const next = await updateShaderCachePolicy(props.host, props.identityId, patch);
    if (next) setStatus(next);
    setBusy(false);
  };

  const handleClearSite = async (site: MbShaderCacheSite) => {
    setBusy(true);
    await clearShaderCacheSite(props.host, props.identityId, site.prefix);
    await reload();
    setBusy(false);
  };

  const handleClearStale = async () => {
    setBusy(true);
    await clearStaleShaderCache(props.host, props.identityId);
    await reload();
    setBusy(false);
  };

  const handleClearAll = async (anchor: HTMLElement) => {
    const ok = await confirmAction(
      anchor,
      t('shaderCache.clearAllTitle'),
      t('shaderCache.clearAllDetail'),
      t('shaderCache.clearAllBtn'),
    );
    if (!ok) return;
    setBusy(true);
    await clearAllShaderCache(props.host, props.identityId);
    await reload();
    setBusy(false);
  };

  return (
    <section className="settings-section" data-testid="shader-cache-section">
      <div className="settings-section-head">
        <h2>{t('shaderCache.title')}</h2>
        <div className="groups-detail-actions">
          {status && status.staleCount > 0 ? (
            <button className="groups-action-btn" type="button" disabled={busy} onClick={() => void handleClearStale()}>
              {t('shaderCache.clearStaleNowBtn', { size: formatCacheBytes(status.staleBytes) })}
            </button>
          ) : null}
          {status && status.sites.length > 0 ? (
            <button
              className="groups-action-btn danger"
              type="button"
              disabled={busy}
              onClick={(e) => void handleClearAll(e.currentTarget)}
            >
              {t('shaderCache.clearAllBtn')}
            </button>
          ) : null}
        </div>
      </div>
      {!status ? (
        <div className="settings-row-sub">{t('shaderCache.unavailable')}</div>
      ) : (
        <>
          <QuotaAlertBanner
            status={status}
            onExpand={(nextMb) => void applyPatch({ limitMb: nextMb, dismissQuota: true })}
            onDismiss={() => void applyPatch({ dismissQuota: true })}
          />
          <UsageBar status={status} />
          <PolicyControls status={status} onPatch={(p) => void applyPatch(p)} />
          <div className="sc-site-list">
            {status.sites.length === 0 ? (
              <div className="settings-row-sub">{t('shaderCache.empty')}</div>
            ) : (
              status.sites.map((site) => (
                <SiteCacheRow key={site.prefix} site={site} onClear={(s) => void handleClearSite(s)} />
              ))
            )}
          </div>
        </>
      )}
    </section>
  );
}
