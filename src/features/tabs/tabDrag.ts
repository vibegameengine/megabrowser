import { t } from '../../i18n/i18n.tsx';
import type { MbGroup, MbModel, MbTab } from '../../entities/browser/model.ts';
import { hostOf } from '../../shared/lib/url.ts';
import { setMenuOverlay } from '../../shared/ui/overlayStore.ts';
import {
  naturalLeftInStrip,
  setActiveDragVisual,
  settleDraggedTab,
  snapshotStripTabRects,
} from './tabFlip.ts';

export interface TabDragCallbacks {
  model: MbModel;
  currentWindowId: string;
  getActiveTabId: () => string | undefined;
  onActivateGroupTab: (groupId: string, tabId: string) => void;
  onShowGroup: (groupId: string) => void;
  onShowGroups: (selectedId: string) => void;
  onDetachTab: (tabId: string, screenX: number, screenY: number) => void;
  onShowToast: (message: string, undo?: () => void) => void;
  onDragMoved: () => void;
}

interface ChipDropTarget {
  groupId: string;
  groupName: string;
  collapsed: boolean;
  el: HTMLElement;
}

interface DragSession {
  startX: number;
  startY: number;
  grabOffsetX: number;
  tabWidth: number;
  pointerId: number;
  stripEl: HTMLElement | null;
  captureEl: HTMLElement | null;
  tabId: string;
  pinned: boolean;
  wasActive: boolean;
  originGroupId: string | null;
  originIndex: number;
  dragging: boolean;
  moved: boolean;
  detaching: boolean;
  ghost: HTMLElement | null;
  chipTarget: ChipDropTarget | null;
  highlightedCluster: HTMLElement | null;
  lastSwapDir: number;
  lastSwapAt: number;
}

function createGhostElement(tab: MbTab): HTMLElement {
  const el = document.createElement('div');
  el.className = 'tab-detach-ghost';
  const title = document.createElement('span');
  title.className = 'tab-title';
  title.textContent = tab.title || hostOf(tab.url);
  const hint = document.createElement('span');
  hint.className = 'ghost-hint';
  el.append(title, hint);
  return el;
}

function hideDetachGhost(s: DragSession): void {
  if (!s.ghost) return;
  s.ghost.remove();
  s.ghost = null;
  setMenuOverlay(false);
}

function showDetachGhost(s: DragSession, model: MbModel, event: PointerEvent): void {
  const tab = model.state.tabs[s.tabId];
  if (!tab) return;
  if (!s.ghost) {
    s.ghost = createGhostElement(tab);
    document.body.append(s.ghost);
  }
  const hint = s.ghost.querySelector<HTMLElement>('.ghost-hint');
  if (hint) {
    hint.textContent = t('drag.newWindowHint');
    hint.style.display = 'inline';
  }
  s.ghost.classList.add('detach-mode');
  s.ghost.style.left = `${Math.max(8, Math.min(event.clientX - 32, window.innerWidth - 260))}px`;
  s.ghost.style.top = `${Math.max(8, Math.min(event.clientY + 12, window.innerHeight - 44))}px`;
  const gr = s.ghost.getBoundingClientRect();
  if (gr.width > 0 && gr.height > 0) {
    setMenuOverlay(true, {
      x: Math.floor(gr.left) - 4,
      y: Math.floor(gr.top) - 4,
      w: Math.ceil(gr.width) + 8,
      h: Math.ceil(gr.height) + 8,
    });
  }
}

function setClusterHighlight(s: DragSession, el: HTMLElement | null): void {
  const cluster = el?.closest<HTMLElement>('.group-cluster') ?? null;
  if (s.highlightedCluster === cluster) return;
  s.highlightedCluster?.classList.remove('drop-target');
  s.highlightedCluster = cluster;
  s.highlightedCluster?.classList.add('drop-target');
}

function clearChipTarget(s: DragSession): void {
  setClusterHighlight(s, null);
  if (!s.chipTarget) return;
  s.chipTarget.el.classList.remove('drop-into');
  s.chipTarget = null;
}

function findChipTarget(s: DragSession, model: MbModel, clientX: number): ChipDropTarget | null {
  if (!s.stripEl) return null;
  for (const chipEl of s.stripEl.querySelectorAll<HTMLElement>('.group-chip[data-group-id]')) {
    const groupId = chipEl.dataset.groupId;
    if (!groupId) continue;
    const rect = chipEl.getBoundingClientRect();
    if (clientX < rect.left || clientX > rect.right) continue;
    const group = model.group(groupId);
    if (group && group.id !== model.groupOf(s.tabId)?.id && group.collapsed) {
      return { groupId: group.id, groupName: group.name, collapsed: true, el: chipEl };
    }
  }
  return null;
}

function liveSwapTab(s: DragSession, cb: TabDragCallbacks, visualCenter: number): void {
  const strip = s.stripEl;
  if (!strip) return;
  const tabEls = [...strip.querySelectorAll<HTMLElement>('[data-tab]')].filter((el) => {
    const id = el.dataset.tab;
    return !!id && !!cb.model.state.tabs[id]?.pinned === s.pinned;
  });
  const myPos = tabEls.findIndex((el) => el.dataset.tab === s.tabId);
  if (myPos < 0) return;
  const myEl = tabEls[myPos];
  const myCenter = naturalLeftInStrip(myEl, strip) + myEl.offsetWidth / 2;
  const dir = visualCenter > myCenter ? 1 : -1;
  const now = performance.now();
  if (s.lastSwapDir === -dir && now - s.lastSwapAt < 70) return;
  const hysteresis = 10;
  let targetPos = myPos;
  for (let i = myPos + dir; i >= 0 && i < tabEls.length; i += dir) {
    const el = tabEls[i];
    const center = naturalLeftInStrip(el, strip) + el.offsetWidth / 2;
    if ((dir > 0 && visualCenter > center + hysteresis) || (dir < 0 && visualCenter < center - hysteresis)) {
      targetPos = i;
    } else {
      break;
    }
  }
  if (targetPos === myPos) return;
  const targetId = tabEls[targetPos].dataset.tab;
  const targetGroup = targetId ? cb.model.groupOf(targetId) : undefined;
  const sourceGroup = cb.model.groupOf(s.tabId);
  if (!targetId || !targetGroup || !sourceGroup) return;
  const rawIdx = targetGroup.tabIds.indexOf(targetId);
  const insertIdx =
    sourceGroup === targetGroup
      ? rawIdx
      : dir > 0
        ? rawIdx + 1
        : rawIdx;
  snapshotStripTabRects(strip);
  cb.model.placeTab(s.tabId, targetGroup.id, insertIdx);
  if (s.wasActive && sourceGroup !== targetGroup) cb.onActivateGroupTab(targetGroup.id, s.tabId);
  s.lastSwapDir = dir;
  s.lastSwapAt = now;
  s.moved = true;
}

function autoScrollStrip(strip: HTMLElement, clientX: number): void {
  const rect = strip.getBoundingClientRect();
  const edge = 36;
  if (clientX < rect.left + edge) strip.scrollLeft -= 10;
  else if (clientX > rect.right - edge) strip.scrollLeft += 10;
}

function positionDraggedTab(s: DragSession, clientX: number): number {
  const strip = s.stripEl;
  const tabEl = strip?.querySelector<HTMLElement>(`[data-tab="${s.tabId}"]`) ?? null;
  if (!strip || !tabEl) return clientX;
  const stripRect = strip.getBoundingClientRect();
  const minLeft = stripRect.left;
  const maxLeft = Math.max(minLeft, stripRect.right - s.tabWidth);
  const desiredLeft = Math.max(minLeft, Math.min(clientX - s.grabOffsetX, maxLeft));
  const naturalLeft = naturalLeftInStrip(tabEl, strip);
  const dx = desiredLeft - naturalLeft;
  setActiveDragVisual(s.tabId, desiredLeft);
  tabEl.classList.add('is-dragging');
  tabEl.classList.remove('detaching');
  tabEl.style.transition = 'none';
  tabEl.style.transform = `translate3d(${dx}px, -1px, 0) scale(1.02)`;
  return desiredLeft + s.tabWidth / 2;
}

function commitChipDrop(s: DragSession, cb: TabDragCallbacks, target: ChipDropTarget): void {
  const group: MbGroup | undefined = cb.model.group(target.groupId);
  if (!group) return;
  cb.model.placeTab(s.tabId, group.id, group.tabIds.length);
  if (s.wasActive && target.collapsed) {
    const origin = s.originGroupId ? cb.model.group(s.originGroupId) : undefined;
    const fallback =
      (origin?.tabIds.length ? origin : undefined) ??
      cb.model.state.groups.find(
        (g) => !g.collapsed && (!g.windowId || g.windowId === cb.currentWindowId) && g.tabIds.length > 0,
      );
    if (fallback) {
      cb.model.activateGroup(fallback.id);
      cb.onShowGroup(fallback.id);
    } else {
      cb.onShowGroups(group.id);
    }
  } else if (s.wasActive) {
    cb.onActivateGroupTab(group.id, s.tabId);
  }
  cb.onShowToast(t('drag.movedToast', { group: target.groupName }), () => {
    if (s.originGroupId && cb.model.group(s.originGroupId)) cb.model.placeTab(s.tabId, s.originGroupId, s.originIndex);
  });
}

function beginDrag(s: DragSession, cb: TabDragCallbacks): void {
  s.dragging = true;
  cb.onDragMoved();
  document.body.classList.add('dragging-tab');
  s.stripEl?.classList.add('is-reordering');
  try {
    s.captureEl?.setPointerCapture(s.pointerId);
  } catch {
    void 0;
  }
}

function handleDragMove(s: DragSession, cb: TabDragCallbacks, event: PointerEvent): void {
  if (!s.dragging && Math.hypot(event.clientX - s.startX, event.clientY - s.startY) < 4) return;
  if (!s.dragging) beginDrag(s, cb);
  const detaching = Math.abs(event.clientY - s.startY) > 72 || event.clientY < -36 || event.clientY > 116;
  s.detaching = detaching;
  if (detaching) {
    clearChipTarget(s);
    setActiveDragVisual(s.tabId, null);
    const tabEl = s.stripEl?.querySelector<HTMLElement>(`[data-tab="${s.tabId}"]`);
    if (tabEl) {
      tabEl.classList.add('is-dragging', 'detaching');
      tabEl.style.transform = '';
    }
    showDetachGhost(s, cb.model, event);
    return;
  }
  hideDetachGhost(s);
  if (s.stripEl) autoScrollStrip(s.stripEl, event.clientX);
  const visualCenter = positionDraggedTab(s, event.clientX);
  clearChipTarget(s);
  const chip = findChipTarget(s, cb.model, event.clientX);
  if (chip) {
    s.chipTarget = chip;
    chip.el.classList.add('drop-into');
    setClusterHighlight(s, chip.el);
    return;
  }
  liveSwapTab(s, cb, visualCenter);
}

function releaseDragCapture(s: DragSession): void {
  try {
    if (s.captureEl?.hasPointerCapture(s.pointerId)) s.captureEl.releasePointerCapture(s.pointerId);
  } catch {
    void 0;
  }
}

function finalizeDrag(s: DragSession, cb: TabDragCallbacks, event: PointerEvent | null, cancelled: boolean): void {
  const chip = s.chipTarget;
  clearChipTarget(s);
  hideDetachGhost(s);
  setActiveDragVisual(null, null);
  s.stripEl?.classList.remove('is-reordering');
  document.body.classList.remove('dragging-tab');
  releaseDragCapture(s);
  const tabEl = s.stripEl?.querySelector<HTMLElement>(`[data-tab="${s.tabId}"]`) ?? null;
  if (!s.dragging) return;
  if (cancelled) {
    if (s.moved && s.originGroupId && cb.model.group(s.originGroupId)) {
      if (s.stripEl) snapshotStripTabRects(s.stripEl);
      cb.model.placeTab(s.tabId, s.originGroupId, s.originIndex);
      if (s.wasActive) cb.onActivateGroupTab(s.originGroupId, s.tabId);
    }
    settleDraggedTab(tabEl);
    return;
  }
  if (s.detaching && event) {
    tabEl?.classList.remove('is-dragging', 'detaching');
    if (tabEl) { tabEl.style.transform = ''; tabEl.style.transition = ''; }
    cb.onDetachTab(s.tabId, event.screenX, event.screenY);
    return;
  }
  if (chip) {
    tabEl?.classList.remove('is-dragging', 'detaching');
    if (tabEl) { tabEl.style.transform = ''; tabEl.style.transition = ''; }
    commitChipDrop(s, cb, chip);
    return;
  }
  settleDraggedTab(tabEl);
}

export function startTabStripDrag(start: PointerEvent, tabId: string, cb: TabDragCallbacks): void {
  const tabEl =
    (start.target as HTMLElement | null)?.closest<HTMLElement>(`[data-tab="${tabId}"]`) ??
    document.querySelector<HTMLElement>(`[data-tab="${tabId}"]`);
  const stripEl = tabEl?.closest<HTMLElement>('.tab-strip') ?? null;
  const rect = tabEl?.getBoundingClientRect();
  const originGroup = cb.model.groupOf(tabId);
  const s: DragSession = {
    startX: start.clientX,
    startY: start.clientY,
    grabOffsetX: rect ? start.clientX - rect.left : 24,
    tabWidth: rect?.width ?? 140,
    pointerId: start.pointerId,
    stripEl,
    captureEl: stripEl ?? tabEl,
    tabId,
    pinned: !!cb.model.state.tabs[tabId]?.pinned,
    wasActive: cb.getActiveTabId() === tabId,
    originGroupId: originGroup?.id ?? null,
    originIndex: originGroup ? originGroup.tabIds.indexOf(tabId) : 0,
    dragging: false,
    moved: false,
    detaching: false,
    ghost: null,
    chipTarget: null,
    highlightedCluster: null,
    lastSwapDir: 0,
    lastSwapAt: 0,
  };

  const cleanup = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
    window.removeEventListener('blur', onBlur);
    window.removeEventListener('keydown', onKey);
  };
  const onMove = (ev: PointerEvent) => handleDragMove(s, cb, ev);
  const onUp = (ev: PointerEvent) => { cleanup(); finalizeDrag(s, cb, ev, false); };
  const onCancel = () => { cleanup(); finalizeDrag(s, cb, null, true); };
  const onBlur = () => { cleanup(); finalizeDrag(s, cb, null, true); };
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') { ev.preventDefault(); cleanup(); finalizeDrag(s, cb, null, true); }
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onCancel);
  window.addEventListener('blur', onBlur);
  window.addEventListener('keydown', onKey);
}
