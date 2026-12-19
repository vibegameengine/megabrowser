import type { MbNrState, MbTabNrMode } from '../../shared/api/extensionsTypes.ts';
import type { TranslationKey } from '../../i18n/en.ts';
import { useI18n } from '../../i18n/i18n.tsx';
import { closeTooltipOverlay } from '../../shared/ui/overlayStore.ts';
import { tooltipHandlers } from '../../shared/ui/tooltipHandlers.ts';
import { GpuChipIcon } from './NeuralRenderingCard.tsx';

export interface NrQuickButtonProps {
  nrState: MbNrState;
  tabMode: MbTabNrMode;
  onClick: () => void;
}

function quickTooltipKey(state: MbNrState, tabMode: MbTabNrMode): TranslationKey {
  if (tabMode === 'working') return 'ext.nrQuickWorking';
  if (state === 'unsupported_gpu') return 'ext.nrQuickUnsupported';
  if (state === 'not_installed') return 'ext.nrQuickNeedsInstall';
  if (state === 'weights_missing') return 'ext.nrQuickNeedsModel';
  if (state === 'ready_disabled') return 'ext.nrQuickDisabled';
  return 'ext.nrQuickEnabled';
}

export function NrQuickButton(props: NrQuickButtonProps) {
  const { t } = useI18n();
  const label = t(quickTooltipKey(props.nrState, props.tabMode));
  const isLit = props.tabMode === 'working';

  return (
    <button
      className={`chrome-tool nr-quick-tool${isLit ? ' working' : ''}`}
      type="button"
      data-testid="nr-quick-button"
      data-active={isLit ? 'true' : 'false'}
      aria-label={label}
      title={label}
      {...tooltipHandlers(label)}
      onClick={() => {
        closeTooltipOverlay();
        props.onClick();
      }}
    >
      <GpuChipIcon />
    </button>
  );
}
