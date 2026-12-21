import type { MbExtensionsStatus, MbGpuInfo, MbNrState } from '../../shared/api/extensionsTypes.ts';
import type { TranslationKey } from '../../i18n/en.ts';
import { useI18n } from '../../i18n/i18n.tsx';
import { formatBytesCompact } from '../extensions/extensionsStore.ts';

export interface NeuralRenderingCardProps {
  status: MbExtensionsStatus;
  busy: boolean;
  onConfigure: () => void;
  onInstallRuntime: () => void;
  onImportModel: () => void;
  onEnable: () => void;
  onOpenDemo: () => void;
  onRecheck: () => void;
}

export function GpuChipIcon() {
  return (
    <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="9" y="11" width="28" height="28" rx="4" />
      <rect x="16" y="18" width="14" height="14" rx="2" />
      <path d="M15 5v6m8-6v6m8-6v6M15 39v5m8-5v5m8-5v5M3 17h6m-6 8h6m-6 8h6m28-16h6m-6 8h6m-6 8h6" />
    </svg>
  );
}

export function nrStateLabelKey(state: MbNrState): TranslationKey {
  if (state === 'unsupported_gpu') return 'ext.nrStateUnsupported';
  if (state === 'not_installed') return 'ext.nrStateNotInstalled';
  if (state === 'weights_missing') return 'ext.nrStateWeightsMissing';
  if (state === 'ready_disabled') return 'ext.nrStateReadyDisabled';
  return 'ext.nrStateEnabled';
}

export function nrStateTone(state: MbNrState): 'good' | 'warning' | 'muted' {
  if (state === 'enabled' || state === 'ready_disabled') return 'good';
  if (state === 'unsupported_gpu' || state === 'weights_missing') return 'warning';
  return 'muted';
}

export function localizedGpuReason(gpu: MbGpuInfo, t: (key: TranslationKey) => string): string {
  if (gpu.needsDriverUpdate) return t('ext.nrDriverUpdateNote');
  if (!gpu.supported || gpu.tier === 'unsupported') return t('ext.nrRequiresRtx');
  if (gpu.tier === 'rtx50' || gpu.officialOneClick) return t('ext.nrTierRtx50Note');
  return t('ext.nrTierRtx40Note');
}

export function canInstallAndEnable({ gpu, nr }: MbExtensionsStatus): boolean {
  return gpu.tier === 'rtx50' && gpu.supported && nr.modelValid && nr.runtimeStaged;
}

export function installLabel(status: MbExtensionsStatus): TranslationKey {
  if (canInstallAndEnable(status)) return 'ext.nrInstallOfficialBtn';
  return status.nr.runtimeStaged ? 'ext.nrInstallBtn' : 'ext.nrInstallCustomBtn';
}

export function localizedRuntimeStatus(
  status: MbExtensionsStatus,
  t: (key: TranslationKey) => string,
): string {
  const { nr } = status;
  if (nr.state === 'unsupported_gpu') return t('ext.nrRuntimeUnavailable');
  if (nr.runtimeInstalled) return `${formatBytesCompact(nr.runtimeBytes)}`;
  return t('ext.nrStateNotInstalled');
}

export function NeuralRenderingCard(props: NeuralRenderingCardProps) {
  const { t } = useI18n();
  const { gpu, nr } = props.status;
  const tone = nrStateTone(nr.state);
  const totalDisk = nr.runtimeBytes + nr.modelBytes;
  const tierNote = localizedGpuReason(gpu, t);

  return (
    <article className="ext-card ext-catalog-card" data-testid="nr-module-card" data-state={nr.state}>
      <div className="ext-gpu-tile">
        <GpuChipIcon />
      </div>
      <div className="ext-module-summary">
        <h2>{t('ext.nrTitle')}</h2>
        <p>{t('ext.nrDesc')}</p>
        <div className="ext-metadata">
          <span className={`ext-status ext-tone-${tone}`} data-testid="nr-state-badge">
            {t(nrStateLabelKey(nr.state))}
          </span>
          <span>{gpu.name}</span>
          {nr.runtimeInstalled && <span>{nr.provider} · {nr.runtimeVersion}</span>}
          {totalDisk > 0 && <span>{formatBytesCompact(totalDisk)}</span>}
        </div>
        {nr.state === 'unsupported_gpu' && (
          <p className="ext-note ext-tone-warning">{tierNote}</p>
        )}
        {nr.state === 'not_installed' && (
          <p className="ext-note ext-tone-muted">{tierNote}</p>
        )}
        {nr.state === 'weights_missing' && (
          <p className="ext-note ext-tone-warning">{t('ext.nrStateWeightsMissing')}</p>
        )}
      </div>
      <div className="ext-card-action">
        {nr.state === 'unsupported_gpu' && (
          <button className="ext-btn" type="button" disabled={props.busy} onClick={props.onRecheck}>
            {t('ext.nrRecheckBtn')}
          </button>
        )}
        {nr.state === 'not_installed' && (
          <button className="ext-btn primary" type="button" disabled={props.busy} data-testid="nr-install-btn" onClick={props.onInstallRuntime}>
            {t(installLabel(props.status))}
          </button>
        )}
        {nr.state === 'weights_missing' && (
          <button className="ext-btn primary" type="button" disabled={props.busy} data-testid="nr-connect-model-btn" onClick={props.onImportModel}>
            {t('ext.nrConnectModelBtn')}
          </button>
        )}
        {nr.state === 'ready_disabled' && (
          <button className="ext-btn primary" type="button" disabled={props.busy} data-testid="nr-enable-btn" onClick={props.onEnable}>
            {t('ext.nrEnableBtn')}
          </button>
        )}
        {nr.state === 'enabled' && (
          <button className="ext-btn primary" type="button" disabled={props.busy} data-testid="nr-open-demo-btn" onClick={props.onOpenDemo}>
            {t('ext.nrOpenDemoBtn')}
          </button>
        )}
        <button className="ext-btn" type="button" disabled={props.busy} data-testid="nr-configure-link" data-focus-row="magma-nr" onClick={props.onConfigure}>
          {t('ext.nrConfigureBtn')}
        </button>
      </div>
    </article>
  );
}
