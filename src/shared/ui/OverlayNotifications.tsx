import { useEffect, useLayoutEffect, useRef } from 'react';
import { useI18n } from '../../i18n/i18n.tsx';
import {
  clearToastOverlay,
  closeTooltipOverlay,
  expandOverlayRect,
  type ToastOverlayState,
  type TooltipOverlayState,
} from './overlayStore.ts';

export function ToastView({ toast }: { toast: ToastOverlayState }) {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !toast.inBarOnly) return;
    const r = el.getBoundingClientRect();
    expandOverlayRect({
      x: Math.max(0, Math.floor(r.left) - 2),
      y: Math.max(0, Math.floor(r.top) - 2),
      w: Math.ceil(r.width) + 4,
      h: Math.ceil(r.height) + 4,
    });
  }, [toast]);

  return (
    <div ref={ref} className={`mb-toast${toast.inBarOnly ? ' top-docked' : ''}`} role="status">
      <span>{toast.message}</span>
      {toast.undo ? (
        <button
          className="mb-toast-undo"
          type="button"
          onClick={() => {
            const fn = toast.undo;
            clearToastOverlay();
            fn?.();
          }}
        >
          {t('dialog.undo')}
        </button>
      ) : null}
    </div>
  );
}

export function TooltipView({ tooltip }: { tooltip: TooltipOverlayState }) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const box = tooltip.anchor.getBoundingClientRect();
    el.style.left = '0px';
    el.style.top = `${Math.round(box.bottom) + 8}px`;
    const measured = el.getBoundingClientRect();
    const centered = Math.round(box.left + box.width / 2 - measured.width / 2);
    const clampedLeft = Math.max(8, Math.min(centered, window.innerWidth - Math.ceil(measured.width) - 8));
    el.style.left = `${clampedLeft}px`;
    const r = el.getBoundingClientRect();
    expandOverlayRect({
      x: Math.max(0, Math.floor(r.left) - 1),
      y: Math.max(0, Math.floor(r.top) - 1),
      w: Math.ceil(r.width) + 2,
      h: Math.ceil(r.height) + 2,
    });
  }, [tooltip]);

  useEffect(() => {
    const startWidth = window.innerWidth;
    const onBlur = () => closeTooltipOverlay();
    const onResize = () => {
      if (window.innerWidth !== startWidth) closeTooltipOverlay();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeTooltipOverlay();
    };
    window.addEventListener('blur', onBlur);
    window.addEventListener('resize', onResize);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('keydown', onKey);
    };
  }, [tooltip]);

  return (
    <div ref={ref} className="status-tooltip" role="tooltip" data-testid="status-tooltip">
      {tooltip.text}
    </div>
  );
}
