import { useEffect, useLayoutEffect, useRef } from 'react';
import type { OverlayRect } from '../../shared/ui/overlayStore.ts';
import { useI18n } from '../../i18n/i18n.tsx';

export function useOverlayBox(
  ref: React.RefObject<HTMLElement | null>,
  onOverlay: (rect: OverlayRect | null) => void,
  dep: string,
) {
  const cbRef = useRef(onOverlay);
  cbRef.current = onOverlay;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const sync = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        cbRef.current({
          x: Math.max(0, Math.floor(r.left) - 4),
          y: Math.max(0, Math.floor(r.top) - 4),
          w: Math.ceil(r.width) + 8,
          h: Math.ceil(r.height) + 10,
        });
      }
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    window.addEventListener('resize', sync);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', sync);
      cbRef.current(null);
    };
  }, [ref, dep]);
}

export function NrSplitBar(props: {
  splitPos: number;
  onChangePos: (pos: number) => void;
  onClose: () => void;
  onOverlay: (rect: OverlayRect | null) => void;
}) {
  const { t } = useI18n();
  const barRef = useRef<HTMLDivElement | null>(null);
  const handleRef = useRef<HTMLButtonElement | null>(null);
  const pct = Math.round(props.splitPos * 100);

  useOverlayBox(barRef, props.onOverlay, String(pct));

  useEffect(() => {
    handleRef.current?.focus();
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        props.onClose();
      } else if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') {
        ev.preventDefault();
        const step = ev.shiftKey ? 0.1 : 0.02;
        const delta = ev.key === 'ArrowRight' ? step : -step;
        props.onChangePos(Math.max(0.05, Math.min(0.95, props.splitPos + delta)));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [props.onClose, props.onChangePos, props.splitPos]);

  const onPointerDown = (ev: React.PointerEvent<HTMLButtonElement>) => {
    ev.currentTarget.setPointerCapture(ev.pointerId);
  };

  const onPointerMove = (ev: React.PointerEvent<HTMLButtonElement>) => {
    if (!ev.currentTarget.hasPointerCapture(ev.pointerId)) return;
    const w = Math.max(1, window.innerWidth);
    props.onChangePos(Math.max(0.05, Math.min(0.95, ev.clientX / w)));
  };

  return (
    <div
      ref={barRef}
      className="ext-nr-split-anchor"
      data-testid="nr-split-bar"
      role="region"
      aria-label={t('ext.nrSplitBtn')}
      style={{ left: `clamp(16px, ${pct}%, calc(100vw - 16px))` }}
    >
      <button
        ref={handleRef}
        type="button"
        className="ext-nr-split-handle"
        data-testid="nr-split-handle"
        title={`${t('ext.nrSplitBefore')} / ${t('ext.nrSplitAfter')} (${pct}%) · ${t('ext.nrSplitExit')}`}
        aria-valuenow={pct}
        aria-valuemin={5}
        aria-valuemax={95}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
      >
        <span>← {t('ext.nrSplitBefore')}</span>
        <strong>◂ {pct}% ▸</strong>
        <span>{t('ext.nrSplitAfter')} (DLSS 5) →</span>
      </button>
      <button className="ext-nr-split-close" type="button" onClick={props.onClose} title={t('ext.nrSplitExit')}>
        ✕
      </button>
    </div>
  );
}
