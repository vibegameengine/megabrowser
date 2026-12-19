export function clampDevtoolsWidth(width: number, viewportWidth: number, sidebarWidth = 0): number {
  const maxW = Math.max(260, Math.min(1100, Math.floor(viewportWidth - sidebarWidth - 240)));
  return Math.max(260, Math.min(maxW, Math.round(width)));
}

export function clampSidebarWidth(width: number, viewportWidth: number): number {
  const maxW = Math.max(180, Math.min(380, Math.floor(viewportWidth - 240)));
  return Math.max(180, Math.min(maxW, Math.round(width)));
}

export function clampSplitRatio(ratio: number): number {
  return Math.max(0.2, Math.min(0.8, Math.round(ratio * 1000) / 1000));
}

export function computeSplitDividerX(
  viewportWidth: number,
  leftInset: number,
  rightInset: number,
  ratio: number,
  dividerPx = 8,
): number {
  const avail = Math.max(1, viewportWidth - leftInset - rightInset - dividerPx);
  const minPane = Math.min(220, Math.floor(avail / 2));
  const leftW = Math.max(minPane, Math.min(avail - minPane, Math.round(avail * clampSplitRatio(ratio))));
  return Math.round(leftInset + leftW);
}

export interface ShellDragResizeOptions {
  event: React.PointerEvent<HTMLElement>;
  onMove: (clientX: number, deltaX: number) => void;
  onCancel?: () => void;
  onEnd?: () => void;
}

function observeDisconnect(el: HTMLElement, onDisconnect: () => void): MutationObserver | null {
  if (typeof MutationObserver === 'undefined' || !el.parentNode) return null;
  const obs = new MutationObserver(() => {
    if (!el.isConnected) onDisconnect();
  });
  obs.observe(document.body, { childList: true, subtree: true });
  return obs;
}

export function startShellDragResize(opts: ShellDragResizeOptions): void {
  const { event, onMove, onCancel, onEnd } = opts;
  if (event.button !== 0) return;
  event.preventDefault();
  event.stopPropagation();

  const handle = event.currentTarget;
  const pointerId = event.pointerId;
  const startX = event.clientX;
  let rafId = 0;
  let lastX = startX;
  let active = true;

  try {
    handle.setPointerCapture(pointerId);
  } catch {
  }
  handle.classList.add('dragging');
  document.documentElement.classList.add('mb-resizing');

  const flush = () => {
    rafId = 0;
    if (!active) return;
    if (!handle.isConnected) { finish(true); return; }
    onMove(lastX, lastX - startX);
  };

  const handleMove = (ev: PointerEvent) => {
    if (!active || ev.pointerId !== pointerId) return;
    if (!handle.isConnected) { finish(true); return; }
    lastX = ev.clientX;
    if (!rafId) rafId = window.requestAnimationFrame(flush);
  };

  const finish = (cancelled: boolean) => {
    if (!active) return;
    active = false;
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
    handle.classList.remove('dragging');
    document.documentElement.classList.remove('mb-resizing');
    try {
      if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
    } catch {
    }
    handle.removeEventListener('pointermove', handleMove);
    handle.removeEventListener('pointerup', handleUp);
    handle.removeEventListener('pointercancel', handleCancel);
    handle.removeEventListener('lostpointercapture', handleUp);
    window.removeEventListener('pointermove', handleMove, true);
    window.removeEventListener('pointerup', handleUp, true);
    window.removeEventListener('blur', handleBlur);
    window.removeEventListener('keydown', handleKey, true);
    observer?.disconnect();
    if (cancelled) onCancel?.();
    else onMove(lastX, lastX - startX);
    onEnd?.();
  };

  const observer = observeDisconnect(handle, () => finish(true));

  const handleUp = (ev: PointerEvent) => {
    if (ev.pointerId === pointerId) finish(false);
  };
  const handleCancel = (ev: PointerEvent) => {
    if (ev.pointerId === pointerId) finish(true);
  };
  const handleBlur = () => finish(false);
  const handleKey = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      finish(true);
    }
  };

  handle.addEventListener('pointermove', handleMove);
  handle.addEventListener('pointerup', handleUp);
  handle.addEventListener('pointercancel', handleCancel);
  handle.addEventListener('lostpointercapture', handleUp);
  window.addEventListener('pointermove', handleMove, true);
  window.addEventListener('pointerup', handleUp, true);
  window.addEventListener('blur', handleBlur);
  window.addEventListener('keydown', handleKey, true);
}
