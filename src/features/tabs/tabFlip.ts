let activeDragTabId: string | null = null;
let dragVisualLeft: number | null = null;
let pendingFlip = false;
const prevLeftByTab = new Map<string, number>();
const activeTimers = new WeakMap<HTMLElement, number>();

function cancelTabTimer(el: HTMLElement): void {
  const prev = activeTimers.get(el);
  if (prev !== undefined) {
    window.clearTimeout(prev);
    activeTimers.delete(el);
  }
}

export function getActiveDragTabId(): string | null {
  return activeDragTabId;
}

export function setActiveDragVisual(tabId: string | null, visualLeft: number | null): void {
  activeDragTabId = tabId;
  dragVisualLeft = visualLeft;
}

function currentTranslateX(el: HTMLElement): number {
  const tr = window.getComputedStyle(el).transform;
  if (!tr || tr === 'none') return 0;
  try {
    return new DOMMatrix(tr).m41;
  } catch {
    return 0;
  }
}

export function naturalLeftInStrip(el: HTMLElement, _strip: HTMLElement): number {
  return el.getBoundingClientRect().left - currentTranslateX(el);
}

export function snapshotStripTabRects(strip: HTMLElement): void {
  prevLeftByTab.clear();
  for (const el of strip.querySelectorAll<HTMLElement>('[data-tab]')) {
    const id = el.dataset.tab;
    if (!id) continue;
    prevLeftByTab.set(id, el.getBoundingClientRect().left);
  }
  pendingFlip = true;
}

function animateTabShift(el: HTMLElement, deltaX: number): void {
  cancelTabTimer(el);
  el.style.transition = 'none';
  el.style.transform = `translate3d(${deltaX}px, 0, 0)`;
  void el.offsetWidth;
  el.style.transition = 'transform 210ms cubic-bezier(0.22, 1, 0.36, 1)';
  el.style.transform = '';
  const clear = () => {
    cancelTabTimer(el);
    if (el.dataset.tab === activeDragTabId) return;
    el.style.transition = '';
    el.removeEventListener('transitionend', onEnd);
  };
  const onEnd = (ev: TransitionEvent) => {
    if (ev.propertyName === 'transform') clear();
  };
  el.addEventListener('transitionend', onEnd);
  activeTimers.set(el, window.setTimeout(clear, 250));
}

export function applyStripFlip(strip: HTMLElement): void {
  const tabs = strip.querySelectorAll<HTMLElement>('[data-tab]');
  const shouldAnimate = pendingFlip;
  pendingFlip = false;
  for (const el of tabs) {
    const id = el.dataset.tab;
    if (!id) continue;
    const naturalLeft = naturalLeftInStrip(el, strip);
    if (id === activeDragTabId && dragVisualLeft !== null) {
      const dx = dragVisualLeft - naturalLeft;
      el.classList.add('is-dragging');
      el.style.transition = 'none';
      el.style.transform = `translate3d(${dx}px, -1px, 0) scale(1.02)`;
      prevLeftByTab.set(id, dragVisualLeft);
      continue;
    }
    const prevLeft = prevLeftByTab.get(id);
    if (shouldAnimate && prevLeft !== undefined) {
      const deltaX = prevLeft - naturalLeft;
      if (Math.abs(deltaX) > 0.5) animateTabShift(el, deltaX);
    }
    prevLeftByTab.set(id, naturalLeft);
  }
}

export function settleDraggedTab(el: HTMLElement | null): void {
  if (!el) return;
  cancelTabTimer(el);
  el.style.transition = 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 180ms ease';
  el.style.transform = 'translate3d(0, 0, 0) scale(1)';
  const clear = () => {
    cancelTabTimer(el);
    el.classList.remove('is-dragging', 'detaching');
    el.style.transition = '';
    el.style.transform = '';
    el.removeEventListener('transitionend', onEnd);
  };
  const onEnd = (ev: TransitionEvent) => {
    if (ev.propertyName === 'transform') clear();
  };
  el.addEventListener('transitionend', onEnd);
  activeTimers.set(el, window.setTimeout(clear, 220));
}
