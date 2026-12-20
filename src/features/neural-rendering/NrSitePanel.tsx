import { useEffect, useRef, useState } from 'react';
import type {
  MbNrAutoPasses,
  MbNrAutoPatch,
  MbNrAutoQuality,
  MbNrAutoStatus,
  MbNrAutoStyle,
  MbTabNrMode,
} from '../../shared/api/extensionsTypes.ts';
import type { OverlayRect } from '../../shared/ui/overlayStore.ts';
import { useI18n } from '../../i18n/i18n.tsx';
import { NrSplitBar, useOverlayBox } from './NrSplitBar.tsx';

export { NrSplitBar };

export interface NrSitePanelProps {
  origin: string;
  mode: MbTabNrMode;
  nativeActive: boolean;
  autoBound: boolean;
  originAllowed: boolean;
  isPrivate: boolean;
  isInternalPage?: boolean;
  autoNr?: MbNrAutoStatus;
  onUpdateAuto: (patch: MbNrAutoPatch) => void;
  onAllowTab: () => void;
  onAllowAlways: () => void;
  onRefresh: () => void;
  onOpenSettings: () => void;
  onOpenDemo?: () => void;
  onClose: () => void;
  onOverlay: (rect: OverlayRect | null) => void;
}

const DEFAULT_AUTO: MbNrAutoStatus = {
  enabled: false,
  working: false,
  intensity: 1,
  localTone: 1,
  localStructure: 1,
  skinStructure: 1,
  colorStrength: 1,
  paperWhite: 1,
  quality: 'balanced',
  style: 'default',
  passes: 1,
  temporal: true,
  splitEnabled: false,
  splitPos: 0.5,
  framesProcessed: 0,
  width: 0,
  height: 0,
  backend: '',
  gpuMs: 0,
  statusCode: 0,
};

function NrSlider(props: {
  label: string;
  display: string;
  min: number;
  max: number;
  value: number;
  testId?: string;
  onChange: (val: number) => void;
}) {
  return (
    <label className="ext-nr-slider-row">
      <span className="ext-nr-slider-head">
        <span>{props.label}</span>
        <strong>{props.display}</strong>
      </span>
      <input
        type="range"
        min={props.min}
        max={props.max}
        value={props.value}
        data-testid={props.testId}
        onChange={(e) => props.onChange(Number(e.target.value))}
      />
    </label>
  );
}

function QualitySelector(props: {
  value: MbNrAutoQuality;
  onChange: (q: MbNrAutoQuality) => void;
}) {
  const { t } = useI18n();
  const opts: Array<{ id: MbNrAutoQuality; label: string }> = [
    { id: 'performance', label: '50%' },
    { id: 'balanced', label: '67%' },
    { id: 'quality', label: '75%' },
    { id: 'native', label: '100%' },
  ];
  return (
    <div className="ext-nr-style-row">
      <span>{t('ext.nrQualityLabel')}</span>
      <div className="ext-seg">
        {opts.map((o) => (
          <button
            key={o.id}
            type="button"
            className={props.value === o.id ? 'active' : ''}
            onClick={() => props.onChange(o.id)}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function PassesSelector(props: {
  value: MbNrAutoPasses;
  onChange: (p: MbNrAutoPasses) => void;
}) {
  const { t } = useI18n();
  const opts: MbNrAutoPasses[] = [1, 2, 3];
  return (
    <div className="ext-nr-style-row">
      <span>{t('ext.nrPassesLabel')}</span>
      <div className="ext-seg">
        {opts.map((p) => (
          <button
            key={p}
            type="button"
            className={props.value === p ? 'active' : ''}
            data-testid={`nr-passes-${p}`}
            onClick={() => props.onChange(p)}
          >
            {`${p}×`}
          </button>
        ))}
      </div>
    </div>
  );
}

function StyleSelector(props: {
  value: MbNrAutoStyle;
  onChange: (s: MbNrAutoStyle) => void;
}) {
  const { t } = useI18n();
  const opts: Array<{ id: MbNrAutoStyle; label: string }> = [
    { id: 'default', label: t('ext.nrStyleDefault') },
    { id: 'natural', label: t('ext.nrStyleNatural') },
    { id: 'cinematic', label: t('ext.nrStyleCinematic') },
  ];
  return (
    <div className="ext-nr-style-row">
      <span>{t('ext.nrStyleLabel')}</span>
      <div className="ext-seg">
        {opts.map((o) => (
          <button
            key={o.id}
            type="button"
            className={props.value === o.id ? 'active' : ''}
            onClick={() => props.onChange(o.id)}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function FineTuningSection(props: {
  cfg: MbNrAutoStatus;
  onUpdateAuto: (patch: MbNrAutoPatch) => void;
}) {
  const { t } = useI18n();
  const { cfg, onUpdateAuto } = props;
  const pct = (v: number) => Math.round((v ?? 1) * 100);
  const expVal = Math.round((cfg.paperWhite ?? 1) * 100);
  return (
    <details className="ext-nr-details" data-testid="nr-fine-tuning">
      <summary>{t('ext.nrFineTuningLabel')}</summary>
      <div className="ext-nr-details-body">
        <NrSlider
          label={t('ext.nrLocalToneLabel')}
          display={`${pct(cfg.localTone)}%`}
          min={0}
          max={200}
          value={pct(cfg.localTone)}
          onChange={(v) => onUpdateAuto({ localTone: v / 100 })}
        />
        <NrSlider
          label={t('ext.nrLocalStructureLabel')}
          display={`${pct(cfg.localStructure)}%`}
          min={0}
          max={200}
          value={pct(cfg.localStructure)}
          onChange={(v) => onUpdateAuto({ localStructure: v / 100 })}
        />
        <NrSlider
          label={t('ext.nrSkinStructureLabel')}
          display={`${pct(cfg.skinStructure)}%`}
          min={0}
          max={200}
          value={pct(cfg.skinStructure)}
          onChange={(v) => onUpdateAuto({ skinStructure: v / 100 })}
        />
        <NrSlider
          label={t('ext.nrColorStrengthLabel')}
          display={`${pct(cfg.colorStrength)}%`}
          min={0}
          max={100}
          value={pct(cfg.colorStrength)}
          onChange={(v) => onUpdateAuto({ colorStrength: v / 100 })}
        />
        <NrSlider
          label={t('ext.nrPaperWhiteLabel')}
          display={(expVal / 100).toFixed(2)}
          min={20}
          max={200}
          value={expVal}
          onChange={(v) => onUpdateAuto({ paperWhite: v / 100 })}
        />
        <button
          type="button"
          className="ext-link"
          onClick={() =>
            onUpdateAuto({
              intensity: 1,
              localTone: 1,
              localStructure: 1,
              skinStructure: 1,
              colorStrength: 1,
              paperWhite: 1,
              style: 'default',
              passes: 1,
              temporal: true,
              reset: true,
            })
          }
        >
          {t('ext.nrResetBtn')}
        </button>
      </div>
    </details>
  );
}

function AutoNrSliders(props: {
  cfg: MbNrAutoStatus;
  onUpdateAuto: (patch: MbNrAutoPatch) => void;
}) {
  const { t } = useI18n();
  const { cfg, onUpdateAuto } = props;
  const pct = (v: number) => Math.round((v ?? 1) * 100);

  return (
    <div className="ext-nr-controls">
      <NrSlider
        label={t('ext.nrIntensityLabel')}
        display={`${pct(cfg.intensity)}%`}
        min={0}
        max={100}
        value={pct(cfg.intensity)}
        testId="nr-intensity-slider"
        onChange={(v) => onUpdateAuto({ intensity: v / 100 })}
      />
      <QualitySelector
        value={cfg.quality ?? 'balanced'}
        onChange={(quality) => onUpdateAuto({ quality })}
      />
      <PassesSelector
        value={cfg.passes ?? 1}
        onChange={(passes) => onUpdateAuto({ passes })}
      />
      <StyleSelector
        value={cfg.style ?? 'default'}
        onChange={(style) => onUpdateAuto({ style })}
      />
      <label className="ext-nr-check" title={t('ext.nrTemporalHint')}>
        <input
          type="checkbox"
          checked={cfg.temporal}
          onChange={(e) => onUpdateAuto({ temporal: e.target.checked })}
        />
        <span>{t('ext.nrTemporalLabel')}</span>
      </label>
      <FineTuningSection cfg={cfg} onUpdateAuto={onUpdateAuto} />
    </div>
  );
}

function NrSitePanelBody(props: {
  panelProps: NrSitePanelProps;
  cfg: MbNrAutoStatus;
  askScope: boolean;
  setAskScope: (v: boolean) => void;
}) {
  const { t } = useI18n();
  const { panelProps, cfg, askScope, setAskScope } = props;
  const autoOnHere = panelProps.autoBound && cfg.enabled;
  const workingHere = panelProps.autoBound && cfg.working;

  if (panelProps.isInternalPage || !panelProps.origin) {
    return (
      <>
        <p data-testid="nr-non3d-note">{t('ext.nrNon3dNote')}</p>
        <div className="ext-nr-footer">
          {panelProps.onOpenDemo ? (
            <button className="ext-btn primary" type="button" onClick={panelProps.onOpenDemo}>
              {t('ext.nrOpenDemoBtn')}
            </button>
          ) : null}
          <button className="ext-link" type="button" onClick={panelProps.onOpenSettings}>
            {t('ext.nrModuleSettings')} →
          </button>
        </div>
      </>
    );
  }

  const statusLine = panelProps.nativeActive
    ? t('ext.nrStatusWorking')
    : workingHere
      ? `${t('ext.nrStatusWorking')} · ${t('ext.nrTelemetryLive', {
          backend: cfg.backend || 'GPU',
          width: cfg.width,
          height: cfg.height,
          ms: cfg.gpuMs.toFixed(1),
        })}`
      : autoOnHere
        ? cfg.statusCode >= 2
          ? t('ext.nrStatusError')
          : t('ext.nrStatusStarting')
        : panelProps.originAllowed
          ? t('ext.nrStatusAllowed')
          : t('ext.nrStatusStandard');

  const handleToggle = (checked: boolean) => {
    if (!checked) {
      setAskScope(false);
      panelProps.onUpdateAuto({ enabled: false, splitEnabled: false });
      return;
    }
    if (!panelProps.originAllowed) {
      setAskScope(true);
      return;
    }
    panelProps.onUpdateAuto({ enabled: true, origin: panelProps.origin });
  };

  if (panelProps.isPrivate) {
    return (
      <>
        <p>{statusLine}</p>
        <p>{t('ext.nrPrivateModeNote')}</p>
      </>
    );
  }

  if (panelProps.nativeActive) {
    return (
      <>
        <p className="ext-tone-good">{statusLine}</p>
        <div className="ext-nr-master">
          <span>{t('ext.nrNativeMode')}</span>
        </div>
        <div className="ext-nr-footer">
          <button className="ext-link" type="button" onClick={panelProps.onOpenSettings}>
            {t('ext.nrModuleSettings')} →
          </button>
        </div>
      </>
    );
  }

  return (
    <>
      <p className={workingHere ? 'ext-tone-good' : ''}>{statusLine}</p>
      <label className="ext-nr-master">
        <span>{t('ext.nrAutoToggle')}</span>
        <input
          type="checkbox"
          checked={autoOnHere || askScope}
          data-testid="nr-auto-toggle"
          onChange={(e) => handleToggle(e.target.checked)}
        />
      </label>
      {askScope && !autoOnHere && (
        <div className="ext-nr-scope" data-testid="nr-scope-prompt">
          <div className="ext-nr-scope-row">
            <button
              className="ext-btn primary"
              type="button"
              data-testid="nr-allow-tab-btn"
              onClick={() => {
                setAskScope(false);
                panelProps.onAllowTab();
                panelProps.onUpdateAuto({ enabled: true, origin: panelProps.origin });
              }}
            >
              {t('ext.nrAllowTabBtn')}
            </button>
            <button
              className="ext-btn"
              type="button"
              data-testid="nr-allow-always-btn"
              onClick={() => {
                setAskScope(false);
                panelProps.onAllowAlways();
                panelProps.onUpdateAuto({ enabled: true, origin: panelProps.origin, remember: true });
              }}
            >
              {t('ext.nrAllowAlwaysBtn')}
            </button>
          </div>
          <button
            className="ext-link ext-nr-scope-cancel"
            type="button"
            data-testid="nr-deny-btn"
            onClick={() => setAskScope(false)}
          >
            {t('ext.nrDenyBtn')}
          </button>
        </div>
      )}
      {autoOnHere && <AutoNrSliders cfg={cfg} onUpdateAuto={panelProps.onUpdateAuto} />}
      <div className="ext-nr-footer">
        {autoOnHere && (
          <button
            className="ext-btn"
            type="button"
            data-testid="nr-split-toggle"
            onClick={() => {
              panelProps.onUpdateAuto({ splitEnabled: !cfg.splitEnabled });
              if (!cfg.splitEnabled) panelProps.onClose();
            }}
          >
            {t('ext.nrSplitBtn')}
          </button>
        )}
        <button className="ext-link" type="button" onClick={panelProps.onOpenSettings}>
          {t('ext.nrModuleSettings')} →
        </button>
      </div>
    </>
  );
}

export function NrSitePanel(props: NrSitePanelProps) {
  const { t } = useI18n();
  const cfg = props.autoNr ?? DEFAULT_AUTO;
  const autoOnHere = props.autoBound && cfg.enabled;
  const workingHere = props.autoBound && cfg.working;
  const panelRef = useRef<HTMLElement | null>(null);
  const [askScope, setAskScope] = useState(false);

  useOverlayBox(panelRef, props.onOverlay, `${autoOnHere}:${askScope}:${workingHere}:${!!props.isInternalPage}`);

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        props.onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [props.onClose]);

  useEffect(() => {
    const timer = window.setInterval(props.onRefresh, 900);
    return () => window.clearInterval(timer);
  }, [props.onRefresh, autoOnHere]);

  return (
    <aside
      ref={panelRef}
      className="ext-site-panel"
      data-testid="nr-site-panel"
      role="dialog"
      aria-label={t('ext.nrTitle')}
    >
      <div className="ext-nr-head">
        <h3>{props.origin || t('ext.nrTitle')}</h3>
        {(workingHere || props.nativeActive) && !props.isInternalPage && <span className="ext-nr-live-dot" />}
      </div>
      <NrSitePanelBody panelProps={props} cfg={cfg} askScope={askScope} setAskScope={setAskScope} />
    </aside>
  );
}
