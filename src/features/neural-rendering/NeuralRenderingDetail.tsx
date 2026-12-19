import { useI18n } from '../../i18n/i18n.tsx';
import type { MbExtensionsStatus } from '../../shared/api/extensionsTypes.ts';
import { confirmAction } from '../../shared/ui/overlayStore.ts';
import { formatBytesCompact } from '../extensions/extensionsStore.ts';
import {
  GpuChipIcon,
  localizedGpuReason,
  localizedRuntimeStatus,
  nrStateLabelKey,
  nrStateTone,
} from './NeuralRenderingCard.tsx';

export interface NeuralRenderingDetailProps {
  status: MbExtensionsStatus;
  busy: boolean;
  lastError: string;
  onBack: () => void;
  onDone?: () => void;
  onRecheck: () => void;
  onInstallRuntime: () => void;
  onImportModel: () => void;
  onToggleEnabled: (enabled: boolean) => void;
  onTogglePinned: (pinned: boolean) => void;
  onOpenDemo: () => void;
  onRevokeOrigin: (origin: string) => void;
  onUninstall: () => void;
}

export function NeuralRenderingDetail(props: NeuralRenderingDetailProps) {
  const { t } = useI18n();
  const { gpu, nr } = props.status;
  const tone = nrStateTone(nr.state);
  const totalBytes = nr.runtimeBytes + nr.modelBytes;
  const canToggle = nr.state === 'ready_disabled' || nr.state === 'enabled';
  const tierNote = localizedGpuReason(gpu, t);
  const runtimeLabel = localizedRuntimeStatus(props.status, t);
  const openAdvancedDefault = nr.state === 'weights_missing' || (gpu.tier === 'rtx40_custom' && gpu.supported);

  const handleUninstall = async (anchor: HTMLElement) => {
    const ok = await confirmAction(
      anchor,
      t('ext.nrUninstallConfirmTitle'),
      t('ext.nrUninstallConfirmBody', { size: formatBytesCompact(totalBytes) }),
      t('ext.nrUninstallBtn'),
      true,
    );
    if (ok) props.onUninstall();
  };

  return (
    <section className="ext-detail" data-testid="nr-detail-screen">
      <div className="ext-page-head" style={{ marginBottom: 16 }}>
        <button className="ext-btn" type="button" data-testid="nr-back-btn" onClick={props.onBack}>
          ← {t('ext.pageBack')}
        </button>
        {props.onDone ? (
          <button className="ext-btn primary" type="button" onClick={props.onDone}>
            {t('settings.done')}
          </button>
        ) : null}
      </div>
      <div className="ext-detail-head">
        <div className="ext-gpu-tile">
          <GpuChipIcon />
        </div>
        <div>
          <h1>{t('ext.nrTitle')}</h1>
          <p>{t('ext.nrDesc')}</p>
        </div>
      </div>

      {props.lastError && <p className="ext-notice" role="alert">{props.lastError}</p>}

      <div className="ext-card ext-detail-card">
        <div className="ext-row">
          <div>
            <h3 className={`ext-tone-${tone}`} data-testid="nr-detail-state">{t(nrStateLabelKey(nr.state))}</h3>
            <p>{nr.state === 'unsupported_gpu' ? t('ext.nrTierCustomNote') : t('ext.nrDeviceScopeNote')}</p>
          </div>
          <div className="ext-actions">
            {nr.state === 'not_installed' && (
              <button className="ext-btn primary" type="button" disabled={props.busy} onClick={props.onInstallRuntime}>
                {gpu.officialOneClick ? t('ext.nrInstallOfficialBtn') : (nr.runtimeStaged ? t('ext.nrInstallBtn') : t('ext.nrInstallCustomBtn'))}
              </button>
            )}
            {canToggle && (
              <button
                className={nr.enabled ? 'ext-btn' : 'ext-btn primary'}
                type="button"
                disabled={props.busy}
                data-testid="nr-detail-toggle-btn"
                onClick={() => props.onToggleEnabled(!nr.enabled)}
              >
                {nr.enabled ? t('ext.nrDisableBtn') : t('ext.nrEnableBtn')}
              </button>
            )}
            {nr.enabled && (
              <button className="ext-btn primary" type="button" disabled={props.busy} onClick={props.onOpenDemo}>
                {t('ext.nrOpenDemoBtn')}
              </button>
            )}
            <button
              className="ext-btn"
              type="button"
              disabled={props.busy}
              data-testid="nr-pin-btn"
              onClick={() => props.onTogglePinned(!nr.pinned)}
            >
              {nr.pinned ? t('ext.nrUnpinBtn') : t('ext.nrPinBtn')}
            </button>
          </div>
        </div>
      </div>

      <div className="ext-card ext-detail-card">
        <h2>{t('ext.nrGpuLabel')}</h2>
        <div className="ext-row">
          <div>
            <strong>{gpu.name}</strong>
            {(gpu.driverVersion || gpu.vramMb > 0) ? (
              <p>
                {[gpu.driverVersion, gpu.vramMb > 0 ? `${formatBytesCompact(gpu.vramMb * 1024 * 1024)} VRAM` : ''].filter(Boolean).join(' · ')}
              </p>
            ) : null}
            <p className={gpu.supported ? 'ext-tone-good' : 'ext-tone-warning'}>{tierNote}</p>
          </div>
          <button className="ext-btn" type="button" disabled={props.busy} onClick={props.onRecheck}>
            {t('ext.nrRecheckBtn')}
          </button>
        </div>
        <div className="ext-row">
          <div>
            <strong>{t('ext.nrRuntimeLabel')}</strong>
            <p data-testid="nr-runtime-status" className={nr.state === 'unsupported_gpu' ? 'ext-tone-warning' : ''}>
              {runtimeLabel}
            </p>
          </div>
          {nr.runtimeInstalled && (
            <div className="ext-caption ext-path">
              {nr.provider} · {nr.runtimeVersion}
            </div>
          )}
        </div>
      </div>

      <div className="ext-card ext-detail-card">
        <h2>{t('ext.nrSiteAccessTitle')}</h2>
        {nr.allowedOrigins.length === 0 ? (
          <p>{t('ext.nrSiteAccessEmpty')}</p>
        ) : (
          nr.allowedOrigins.map((origin) => (
            <div className="ext-row" key={origin}>
              <span className="ext-path">{origin}</span>
              <button className="ext-btn" type="button" disabled={props.busy} onClick={() => props.onRevokeOrigin(origin)}>
                {t('ext.nrRevokeBtn')}
              </button>
            </div>
          ))
        )}
      </div>

      <details
        className="ext-advanced-details"
        data-testid="nr-advanced-details"
        open={openAdvancedDefault ? true : undefined}
      >
        <summary>{t('ext.nrAdvancedTitle')}</summary>
        <div className="ext-advanced-body">
          <div className="ext-row">
            <div>
              <strong>{t('ext.nrModelStepTitle')}</strong>
              <p>{t('ext.nrModelStepDesc')}</p>
              <p className="ext-caption ext-path" data-testid="nr-model-summary" style={{ marginTop: 6 }}>
                <strong>{t('ext.nrModelLabel')}: </strong>
                {nr.modelValid
                  ? `${nr.modelVersion} · ${formatBytesCompact(nr.modelBytes)} · ${nr.modelPath}`
                  : (nr.modelError || t('ext.nrModelNotConnected'))}
              </p>
            </div>
            <div className="ext-actions">
              <button
                className={nr.state === 'weights_missing' ? 'ext-btn primary' : 'ext-btn'}
                type="button"
                disabled={props.busy}
                data-testid="nr-import-model-btn"
                onClick={props.onImportModel}
              >
                {t('ext.nrChooseFolderBtn')}
              </button>
            </div>
          </div>
          <div className="ext-row">
            <div>
              <strong>{t('ext.nrProviderLabel')}</strong>
              <p className="ext-caption">{nr.provider} · {nr.runtimeVersion}</p>
            </div>
            {nr.runtimeInstalled && (
              <div className="ext-caption ext-path">{nr.runtimePath}</div>
            )}
          </div>
          <div className="ext-row">
            <div>
              <strong>{t('ext.nrSystemNgxLabel')}</strong>
              <p className="ext-caption ext-path">
                {nr.systemNgxDetected
                  ? t('ext.nrSystemNgxFound', { path: nr.systemNgxPath })
                  : t('ext.nrSystemNgxNotFound')}
              </p>
            </div>
          </div>
        </div>
      </details>

      {nr.runtimeInstalled && (
        <div className="ext-card ext-detail-card" style={{ marginTop: 14 }}>
          <div className="ext-row">
            <div>
              <strong>{t('ext.nrUninstallBtn')}</strong>
              <p>{formatBytesCompact(totalBytes)}</p>
            </div>
            <button
              className="ext-btn danger"
              type="button"
              disabled={props.busy}
              data-testid="nr-uninstall-btn"
              onClick={(e) => void handleUninstall(e.currentTarget)}
            >
              {t('ext.nrUninstallBtn')}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
