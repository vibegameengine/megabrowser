import { invokeMenuOverlayAction, type MenuZoomBarSpec } from './overlayStore.ts';

export function MenuZoomBar({ spec }: { spec: MenuZoomBarSpec['zoomBar'] }) {
  return (
    <div className="menu-zoom-bar" role="group" aria-label={spec.label}>
      <span className="menu-item-label">{spec.label}</span>
      <div className="menu-zoom-controls">
        <button
          className="menu-zoom-btn"
          type="button"
          title={spec.outLabel}
          aria-label={spec.outLabel ?? '-'}
          onClick={() => invokeMenuOverlayAction(spec.onOut)}
        >
          −
        </button>
        <button
          className="menu-zoom-btn menu-zoom-val"
          type="button"
          title={spec.resetLabel}
          aria-label={spec.resetLabel ?? spec.percent}
          onClick={() => invokeMenuOverlayAction(spec.onReset)}
        >
          {spec.percent}
        </button>
        <button
          className="menu-zoom-btn"
          type="button"
          title={spec.inLabel}
          aria-label={spec.inLabel ?? '+'}
          onClick={() => invokeMenuOverlayAction(spec.onIn)}
        >
          +
        </button>
      </div>
    </div>
  );
}
