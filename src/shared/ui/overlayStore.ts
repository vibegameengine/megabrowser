import { useSyncExternalStore } from 'react';
import type { MenuIconName } from './MenuIcons.tsx';

export interface OverlayRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface MenuItemSpec {
  label: string;
  icon?: MenuIconName;
  shortcut?: string;
  hint?: string;
  markerColor?: string;
  danger?: boolean;
  checked?: boolean;
  disabled?: boolean;
  submenu?: MenuEntrySpec[];
  onSelect?: () => void;
}

export interface MenuIconActionSpec {
  icon: MenuIconName;
  label: string;
  shortcut?: string;
  disabled?: boolean;
  active?: boolean;
  onSelect: () => void;
}

export interface MenuIconBarSpec {
  iconBar: readonly MenuIconActionSpec[];
}

export interface MenuColorRowSpec {
  colors: readonly string[];
  current: string;
  onSelect: (color: string) => void;
}

export interface MenuZoomBarSpec {
  zoomBar: {
    label: string;
    percent: string;
    outLabel?: string;
    resetLabel?: string;
    inLabel?: string;
    onOut: () => void;
    onReset: () => void;
    onIn: () => void;
  };
}

export type MenuEntrySpec = MenuItemSpec | MenuColorRowSpec | MenuIconBarSpec | MenuZoomBarSpec | 'separator';

export interface MenuOverlayState {
  kind: 'menu';
  anchor: HTMLElement;
  box: DOMRect;
  items: MenuEntrySpec[];
}

export interface AskOverlayState {
  kind: 'ask';
  anchor: HTMLElement;
  box: DOMRect;
  title: string;
  initialValue: string;
  resolve: (value: string | null) => void;
}

export interface ConfirmOverlayState {
  kind: 'confirm';
  anchor: HTMLElement;
  box: DOMRect;
  title: string;
  detail: string;
  actionLabel: string;
  cancelLabel?: string;
  danger: boolean;
  resolve: (ok: boolean) => void;
}

export type ActiveMenuOverlay = MenuOverlayState | AskOverlayState | ConfirmOverlayState;

export interface ToastOverlayState {
  message: string;
  inBarOnly: boolean;
  undo?: () => void;
}

export interface TooltipOverlayState {
  anchor: HTMLElement;
  focusKey: string | null;
  text: string;
}

export interface OverlaySnapshot {
  menu: ActiveMenuOverlay | null;
  toast: ToastOverlayState | null;
  tooltip: TooltipOverlayState | null;
  paletteOpen: boolean;
}

type Listener = () => void;

const listeners = new Set<Listener>();
let state: OverlaySnapshot = { menu: null, toast: null, tooltip: null, paletteOpen: false };
let toastTimer = 0;
let suppressTooltipClose = false;
let expandHost: (rect?: OverlayRect) => void = () => undefined;
let shrinkHost: () => void = () => undefined;
let canUseTooltipOverlay: () => boolean = () => true;

function emit(): void {
  for (const listener of listeners) listener();
}

function setState(next: Partial<OverlaySnapshot>): void {
  state = { ...state, ...next };
  emit();
}

let hostOverlayFn: (want: boolean, rect?: OverlayRect) => void = () => undefined;
let hostFocusFn: () => void = () => undefined;
let menuOverlayActive = false;
let menuOverlayRect: OverlayRect | undefined;
let tabOverlayActive = false;
const activeModalOverlays = new Set<string>();
let lastHostOverlay = false;
let lastHostOverlayKey = '';

function syncHostOverlay(): void {
  const fullModal = tabOverlayActive || activeModalOverlays.size > 0 || state.paletteOpen;
  const want = fullModal || menuOverlayActive;
  const rect = !fullModal && menuOverlayActive ? menuOverlayRect : undefined;
  const key = want ? (rect ? `${rect.x},${rect.y},${rect.w},${rect.h}` : 'full') : 'off';
  if (want === lastHostOverlay && key === lastHostOverlayKey) return;
  lastHostOverlay = want;
  lastHostOverlayKey = key;
  hostOverlayFn(want, rect);
}

export function setModalOverlayOpen(key: string, open: boolean): void {
  if (open) activeModalOverlays.add(key);
  else activeModalOverlays.delete(key);
  syncHostOverlay();
}

export function bindOverlayHost(
  fn: (want: boolean, rect?: OverlayRect) => void,
  focusShell?: () => void,
): void {
  hostOverlayFn = fn;
  hostFocusFn = focusShell ?? (() => undefined);
  expandHost = (rect?: OverlayRect) => {
    menuOverlayActive = true;
    menuOverlayRect = rect;
    syncHostOverlay();
  };
  shrinkHost = () => {
    menuOverlayActive = false;
    menuOverlayRect = undefined;
    syncHostOverlay();
  };
}

export function focusOverlayHost(): void {
  hostFocusFn();
}

export function setMenuOverlay(active: boolean, rect?: OverlayRect): void {
  menuOverlayActive = active;
  menuOverlayRect = active ? rect : undefined;
  syncHostOverlay();
}

export function setTabOverlay(active: boolean): void {
  tabOverlayActive = active;
  syncHostOverlay();
}

export function isAnyOverlayOpen(): boolean {
  return state.menu !== null || state.paletteOpen || activeModalOverlays.size > 0;
}

export function closeActiveOverlay(): void {
  closeMenuOverlay();
  closeTooltipOverlay();
}

export const closeStatusTooltip = closeTooltipOverlay;
export const showMenu = showMenuOverlay;
export const askText = askTextOverlay;
export const showToastBanner = showToastOverlay;

export function confirmAction(
  anchor: HTMLElement,
  title: string,
  detail: string,
  actionLabel: string,
  danger = true,
): Promise<boolean> {
  return confirmOverlay({ anchor, title, detail, actionLabel, danger });
}

export function configureOverlayHost(opts: {
  expand: (rect?: OverlayRect) => void;
  shrink: () => void;
  canUseTooltip: () => boolean;
}): void {
  expandHost = opts.expand;
  shrinkHost = opts.shrink;
  canUseTooltipOverlay = opts.canUseTooltip;
}

export function expandOverlayRect(rect?: OverlayRect): void {
  expandHost(rect);
}

export function shrinkOverlayRect(): void {
  shrinkHost();
}

export function subscribeOverlays(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getOverlaySnapshot(): OverlaySnapshot {
  return state;
}

export function useOverlaySnapshot(): OverlaySnapshot {
  return useSyncExternalStore(subscribeOverlays, getOverlaySnapshot);
}

export function isMenuOverlayOpen(): boolean {
  return state.menu !== null;
}

export function isPaletteOverlayOpen(): boolean {
  return state.paletteOpen;
}

export function closeMenuOverlay(): void {
  if (!state.menu) return;
  const prev = state.menu;
  setState({ menu: null });
  if (prev.kind === 'ask') prev.resolve(null);
  if (prev.kind === 'confirm') prev.resolve(false);
  shrinkHost();
}

export function invokeMenuOverlayAction(fn: () => void): void {
  const prev = state.menu;
  setState({ menu: null });
  if (prev?.kind === 'ask') prev.resolve(null);
  if (prev?.kind === 'confirm') prev.resolve(false);
  fn();
  if (!state.menu && !state.paletteOpen) shrinkHost();
}

export function showMenuOverlay(anchor: HTMLElement, items: MenuEntrySpec[]): void {
  closeMenuOverlay();
  closeTooltipOverlay();
  setState({ menu: { kind: 'menu', anchor, box: anchor.getBoundingClientRect(), items } });
}

export function showMenuAtPoint(x: number, y: number, items: MenuEntrySpec[]): void {
  closeMenuOverlay();
  closeTooltipOverlay();
  setState({ menu: { kind: 'menu', anchor: document.body, box: new DOMRect(x, y, 0, 0), items } });
}

export function askTextOverlay(anchor: HTMLElement, title: string, value = ''): Promise<string | null> {
  closeMenuOverlay();
  closeTooltipOverlay();
  return new Promise((resolve) => {
    let settled = false;
    const finish = (res: string | null) => {
      if (settled) return;
      settled = true;
      resolve(res && res.trim() ? res.trim() : null);
    };
    setState({
      menu: { kind: 'ask', anchor, box: anchor.getBoundingClientRect(), title, initialValue: value, resolve: finish },
    });
  });
}

export function confirmOverlay(opts: {
  anchor: HTMLElement;
  title: string;
  detail: string;
  actionLabel: string;
  cancelLabel?: string;
  danger?: boolean;
}): Promise<boolean> {
  closeMenuOverlay();
  closeTooltipOverlay();
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    setState({
      menu: {
        kind: 'confirm',
        anchor: opts.anchor,
        box: opts.anchor.getBoundingClientRect(),
        title: opts.title,
        detail: opts.detail,
        actionLabel: opts.actionLabel,
        cancelLabel: opts.cancelLabel,
        danger: opts.danger ?? true,
        resolve: finish,
      },
    });
  });
}

export function clearToastOverlay(): void {
  window.clearTimeout(toastTimer);
  if (!state.toast) return;
  const wasBar = state.toast.inBarOnly;
  setState({ toast: null });
  if (wasBar && !state.menu && !state.paletteOpen) shrinkHost();
}

export function showToastOverlay(message: string, inBarOnly: boolean, undo?: () => void): void {
  clearToastOverlay();
  setState({ toast: { message, inBarOnly, undo } });
  toastTimer = window.setTimeout(clearToastOverlay, 4500);
}

export function setTooltipGuard(active: boolean): void {
  suppressTooltipClose = active;
}

export function closeTooltipOverlay(): void {
  if (suppressTooltipClose || !state.tooltip) return;
  setState({ tooltip: null });
  if (!state.menu && !state.paletteOpen) shrinkHost();
}

export function showTooltipOverlay(anchor: HTMLElement, text: string): void {
  const focusKey = anchor.dataset.focusKey ?? null;
  if (state.tooltip && focusKey && state.tooltip.focusKey === focusKey && state.tooltip.text === text) return;
  if (!canUseTooltipOverlay()) return;
  setState({ tooltip: { anchor, focusKey, text } });
}

export function setPaletteOverlayOpen(open: boolean): void {
  if (open) {
    closeMenuOverlay();
    closeTooltipOverlay();
    setState({ paletteOpen: true });
    expandHost();
  } else if (state.paletteOpen) {
    setState({ paletteOpen: false });
    shrinkHost();
  }
}

export function copyUrlToClipboard(url: string): void {
  const area = document.createElement('textarea');
  area.value = url;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.append(area);
  area.focus();
  area.select();
  const copied = document.execCommand('copy');
  area.remove();
  if (!copied) {
    void navigator.clipboard.writeText(url).catch(() => undefined);
  }
}
