import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useI18n } from '../../i18n/i18n.tsx';
import { MenuIcon } from './MenuIcons.tsx';
import { MenuZoomBar } from './MenuZoomBar.tsx';
import {
  clearToastOverlay,
  closeMenuOverlay,
  closeTooltipOverlay,
  expandOverlayRect,
  focusOverlayHost,
  invokeMenuOverlayAction,
  useOverlaySnapshot,
  type ActiveMenuOverlay,
  type MenuEntrySpec,
  type MenuItemSpec,
  type MenuOverlayState,
  type ToastOverlayState,
  type TooltipOverlayState,
} from './overlayStore.ts';

function publishUnionOverlay(primary: HTMLElement, secondary: HTMLElement | null): void {
  const a = primary.getBoundingClientRect();
  if (a.width <= 0 || a.height <= 0) return;
  let left = a.left;
  let top = a.top;
  let right = a.right;
  let bottom = a.bottom;
  if (secondary) {
    const b = secondary.getBoundingClientRect();
    if (b.width > 0 && b.height > 0) {
      left = Math.min(left, b.left);
      top = Math.min(top, b.top);
      right = Math.max(right, b.right);
      bottom = Math.max(bottom, b.bottom);
    }
  }
  expandOverlayRect({
    x: Math.max(0, Math.floor(left) - 2),
    y: Math.max(0, Math.floor(top) - 2),
    w: Math.ceil(right - left) + 4,
    h: Math.ceil(bottom - top) + 6,
  });
}

function layoutPopover(
  popover: HTMLElement,
  box: DOMRect,
  secondary: HTMLElement | null = null,
  minTop = 8,
): void {
  const width = popover.offsetWidth;
  const height = popover.offsetHeight;
  const detached = box.width === 0 && box.height === 0 && box.left === 0 && box.top === 0;
  const left = detached ? Math.max(8, Math.round((window.innerWidth - width) / 2)) : Math.min(box.left, window.innerWidth - width - 8);
  const preferBelow = window.innerHeight < 120 || box.bottom + height + 6 <= window.innerHeight;
  const rawTop = detached ? Math.max(52, Math.round(window.innerHeight * 0.18)) : (preferBelow ? box.bottom + 6 : box.top - height - 6);
  const floorTop = window.innerHeight >= 120 ? minTop : 8;
  const maxTop = window.innerHeight >= 120 ? Math.max(floorTop, window.innerHeight - height - 8) : rawTop;
  const top = Math.max(floorTop, Math.min(rawTop, maxTop));
  popover.style.left = `${Math.max(8, left)}px`;
  popover.style.top = `${top}px`;
  publishUnionOverlay(popover, secondary);
}

function layoutSubmenu(sub: HTMLElement, anchorRect: DOMRect, parentRect: DOMRect, minTop = 8): void {
  const width = sub.offsetWidth;
  const height = sub.offsetHeight;
  const rightSpace = window.innerWidth - parentRect.right - 8;
  const left = rightSpace >= width ? parentRect.right - 2 : Math.max(8, parentRect.left - width + 2);
  const floorTop = window.innerHeight >= 120 ? minTop : 8;
  const maxTop = Math.max(floorTop, window.innerHeight - height - 8);
  const top = Math.min(Math.max(floorTop, anchorRect.top - 6), maxTop);
  sub.style.left = `${left}px`;
  sub.style.top = `${top}px`;
}

function MenuItemContent({ item }: { item: MenuItemSpec }) {
  return (
    <>
      {item.markerColor ? (
        <span className="dot" style={{ background: item.markerColor }} />
      ) : item.icon ? (
        <MenuIcon name={item.icon} />
      ) : null}
      <span className="menu-item-label">{item.label}</span>
      {item.hint ? <span className="menu-item-hint">{item.hint}</span> : null}
      {item.shortcut ? <span className="menu-item-shortcut">{item.shortcut}</span> : null}
      {item.submenu ? <span className="menu-item-arrow" aria-hidden="true">›</span> : null}
    </>
  );
}

function renderMenuEntries(
  items: MenuEntrySpec[],
  opts: {
    openSubIdx?: number | null;
    onHoverItem?: (idx: number, item: MenuItemSpec, el: HTMLElement) => void;
    onClickSubmenu?: (idx: number, item: MenuItemSpec, el: HTMLElement) => void;
  },
) {
  return items.map((item, idx) => {
    if (item === 'separator') return <div key={idx} className="menu-separator" />;
    if ('iconBar' in item) {
      return (
        <div key={idx} className="menu-icon-bar" role="group">
          {item.iconBar.map((act, actIdx) => (
            <button
              key={actIdx}
              className={`menu-icon-btn${act.active ? ' active' : ''}`}
              type="button"
              disabled={act.disabled}
              title={act.shortcut ? `${act.label} (${act.shortcut})` : act.label}
              aria-label={act.label}
              onClick={() => {
                if (act.disabled) return;
                invokeMenuOverlayAction(() => act.onSelect());
              }}
            >
              <MenuIcon name={act.icon} />
            </button>
          ))}
        </div>
      );
    }
    if ('zoomBar' in item) return <MenuZoomBar key={idx} spec={item.zoomBar} />;
    if ('colors' in item) {
      return (
        <div key={idx} className="menu-colors">
          {item.colors.map((color) => (
            <button
              key={color}
              className={`color-swatch${color === item.current ? ' current' : ''}`}
              type="button"
              style={{ background: color }}
              title={color}
              onClick={() => {
                invokeMenuOverlayAction(() => item.onSelect(color));
              }}
            />
          ))}
        </div>
      );
    }
    const isSubOpen = opts.openSubIdx === idx;
    const cls = `menu-item${item.danger ? ' danger' : ''}${item.checked ? ' checked' : ''}${item.disabled ? ' disabled' : ''}${isSubOpen ? ' submenu-open' : ''}`;
    return (
      <button
        key={idx}
        className={cls}
        type="button"
        role="menuitem"
        disabled={item.disabled}
        title={item.hint ? `${item.label} · ${item.hint}` : item.label}
        aria-haspopup={item.submenu ? 'menu' : undefined}
        aria-expanded={item.submenu ? isSubOpen : undefined}
        onMouseEnter={(event) => opts.onHoverItem?.(idx, item, event.currentTarget)}
        onClick={(event) => {
          if (item.disabled) return;
          if (item.submenu) {
            opts.onClickSubmenu?.(idx, item, event.currentTarget);
            return;
          }
          invokeMenuOverlayAction(() => item.onSelect?.());
        }}
      >
        <MenuItemContent item={item} />
      </button>
    );
  });
}

function ContextMenuView({ menu }: { menu: MenuOverlayState }) {
  const ref = useRef<HTMLDivElement>(null);
  const subRef = useRef<HTMLDivElement>(null);
  const idxRef = useRef(-1);
  const [subState, setSubState] = useState<{ idx: number; items: MenuEntrySpec[]; anchor: DOMRect } | null>(null);

  useLayoutEffect(() => {
    setSubState(null);
  }, [menu]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const isPointMenu = menu.anchor === document.body || menu.box.top >= 44;
    const minTop = isPointMenu ? 46 : 8;
    const relayout = () => {
      const sub = subRef.current;
      layoutPopover(el, menu.box, null, minTop);
      if (sub && subState) {
        layoutSubmenu(sub, subState.anchor, el.getBoundingClientRect(), minTop);
        publishUnionOverlay(el, sub);
      }
    };
    relayout();
    if (!subState) el.focus();
    window.addEventListener('resize', relayout);
    return () => window.removeEventListener('resize', relayout);
  }, [menu, subState]);

  const openSub = (idx: number, item: MenuItemSpec, target: HTMLElement) => {
    if (!item.submenu || item.disabled) {
      setSubState(null);
      return;
    }
    setSubState({ idx, items: item.submenu, anchor: target.getBoundingClientRect() });
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (subState) {
        setSubState(null);
        return;
      }
      closeMenuOverlay();
      menu.anchor.focus();
      return;
    }
    if (event.key === 'ArrowLeft' && subState) {
      event.preventDefault();
      setSubState(null);
      ref.current?.focus();
      return;
    }
    const el = ref.current;
    if (!el) return;
    const buttons = [...el.querySelectorAll<HTMLButtonElement>('.menu-item:not(:disabled)')];
    if (!buttons.length) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      idxRef.current = (idxRef.current + 1) % buttons.length;
      buttons[idxRef.current].focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      idxRef.current = (idxRef.current - 1 + buttons.length) % buttons.length;
      buttons[idxRef.current].focus();
    } else if (event.key === 'Home') {
      event.preventDefault();
      idxRef.current = 0;
      buttons[0].focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      idxRef.current = buttons.length - 1;
      buttons[idxRef.current].focus();
    }
  };

  return (
    <>
      <div ref={ref} className="menu" role="menu" tabIndex={-1} onKeyDown={onKeyDown}>
        {renderMenuEntries(menu.items, {
          openSubIdx: subState?.idx ?? null,
          onHoverItem: (idx, item, target) => openSub(idx, item, target),
          onClickSubmenu: (idx, item, target) => openSub(idx, item, target),
        })}
      </div>
      {subState ? (
        <div ref={subRef} className="menu submenu" role="menu" tabIndex={-1} onKeyDown={onKeyDown}>
          {renderMenuEntries(subState.items, {})}
        </div>
      ) : null}
    </>
  );
}

function AskMenuView({ menu }: { menu: Extract<ActiveMenuOverlay, { kind: 'ask' }> }) {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [val, setVal] = useState(menu.initialValue);

  useEffect(() => {
    setVal(menu.initialValue);
  }, [menu]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (el) layoutPopover(el, menu.box);
    focusOverlayHost();
    inputRef.current?.focus();
    inputRef.current?.select();
    const raf = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [menu]);

  const finish = (result: string | null) => {
    const resolve = menu.resolve;
    resolve(result);
    closeMenuOverlay();
  };

  return (
    <div ref={ref} className="menu ask" role="dialog" aria-label={menu.title}>
      <div className="menu-title">{menu.title}</div>
      <input
        ref={inputRef}
        className="menu-input"
        value={val}
        onChange={(e) => setVal(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            e.stopPropagation();
            finish(val);
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            finish(null);
          }
        }}
      />
      <div className="menu-actions">
        <button className="menu-button" type="button" onClick={() => finish(null)}>
          {t('dialog.cancel')}
        </button>
        <button className="menu-button primary" type="button" onClick={() => finish(val)}>
          {t('dialog.save')}
        </button>
      </div>
    </div>
  );
}

function ConfirmMenuView({ menu }: { menu: Extract<ActiveMenuOverlay, { kind: 'confirm' }> }) {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (el) layoutPopover(el, menu.box);
    cancelRef.current?.focus();
  }, [menu]);

  const finish = (ok: boolean) => {
    const resolve = menu.resolve;
    resolve(ok);
    closeMenuOverlay();
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        finish(false);
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [menu]);

  return (
    <div ref={ref} className="menu ask" role="dialog">
      <div className="menu-title">{menu.title}</div>
      <p className="menu-detail">{menu.detail}</p>
      <div className="menu-actions">
        <button ref={cancelRef} className="menu-button" type="button" onClick={() => finish(false)}>
          {menu.cancelLabel ?? t('dialog.cancel')}
        </button>
        <button
          className={`menu-button${menu.danger ? ' danger-primary' : ' primary'}`}
          type="button"
          onClick={() => finish(true)}
        >
          {menu.actionLabel}
        </button>
      </div>
    </div>
  );
}

function ToastView({ toast }: { toast: ToastOverlayState }) {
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

function TooltipView({ tooltip }: { tooltip: TooltipOverlayState }) {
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

export function OverlayLayer() {
  const snap = useOverlaySnapshot();

  useEffect(() => {
    if (!snap.menu) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      const menus = document.querySelectorAll('.menu');
      if (menus.length && ![...menus].some((menuEl) => menuEl.contains(target))) closeMenuOverlay();
    };
    const onBlur = () => closeMenuOverlay();
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('blur', onBlur);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('blur', onBlur);
    };
  }, [snap.menu]);

  return (
    <>
      {snap.menu?.kind === 'menu' ? <ContextMenuView menu={snap.menu} /> : null}
      {snap.menu?.kind === 'ask' ? <AskMenuView menu={snap.menu} /> : null}
      {snap.menu?.kind === 'confirm' ? <ConfirmMenuView menu={snap.menu} /> : null}
      {snap.toast ? <ToastView toast={snap.toast} /> : null}
      {snap.tooltip && !snap.menu && !snap.paletteOpen ? <TooltipView tooltip={snap.tooltip} /> : null}
    </>
  );
}
