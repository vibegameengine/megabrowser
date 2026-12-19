import { displayIdentityName, t } from '../../i18n/i18n.tsx';
import type { MbGroup, MbModel, MbTab } from '../../entities/browser/model.ts';
import { confirmAction } from '../../shared/ui/overlayStore.ts';
import { hostOf } from '../../shared/lib/url.ts';

export interface GroupsDragContext {
  model: MbModel;
  sourceGroup: MbGroup;
  tab: MbTab;
  onMoveTabToGroup: (tabId: string, targetGroupId: string) => void;
  onOpenTabLinkInGroup: (tab: MbTab, targetGroup: MbGroup) => void;
}

function findDropTarget(x: number, y: number, sourceGroupId: string): HTMLElement | null {
  for (const el of document.elementsFromPoint(x, y)) {
    const item = (el as HTMLElement).closest?.<HTMLElement>('.groups-nav-item[data-drop-group]');
    if (item && item.dataset.dropGroup && item.dataset.dropGroup !== sourceGroupId) return item;
  }
  return null;
}

async function applyDrop(ctx: GroupsDragContext, targetEl: HTMLElement): Promise<void> {
  const targetId = targetEl.dataset.dropGroup;
  if (!targetId) return;
  const targetGroup = ctx.model.group(targetId);
  if (!targetGroup) return;
  const sourceId = ctx.model.effectiveIdentity(ctx.tab, ctx.sourceGroup);
  const targetIdObj = ctx.model.identity(targetGroup.identityId);
  if (sourceId.id === targetIdObj.id) {
    ctx.onMoveTabToGroup(ctx.tab.id, targetGroup.id);
    return;
  }
  const ok = await confirmAction(
    targetEl,
    t('menu.openLinksTitle', { count: 1, profile: displayIdentityName(targetIdObj) }),
    t('menu.openLinksInGroupDetail', { count: 1, profile: displayIdentityName(targetIdObj), group: targetGroup.name, source: displayIdentityName(sourceId) }),
    t('menu.openLinksAction', { count: 1 }),
  );
  if (ok) ctx.onOpenTabLinkInGroup(ctx.tab, targetGroup);
}

export function startGroupsTabDrag(start: PointerEvent, row: HTMLElement, ctx: GroupsDragContext): void {
  if (start.button !== 0 || (start.target as HTMLElement).closest('button')) return;
  let dragging = false;
  let ghost: HTMLElement | null = null;
  let hovered: HTMLElement | null = null;

  const setHovered = (next: HTMLElement | null) => {
    if (hovered === next) return;
    hovered?.classList.remove('drop-target');
    hovered = next;
    hovered?.classList.add('drop-target');
  };

  const cleanup = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
    window.removeEventListener('blur', onCancel);
    window.removeEventListener('keydown', onKey);
    ghost?.remove();
    ghost = null;
    setHovered(null);
    row.classList.remove('is-dragging');
  };

  const onMove = (event: PointerEvent) => {
    if (!dragging) {
      if (Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) < 6) return;
      dragging = true;
      row.classList.add('is-dragging');
      ghost = document.createElement('div');
      ghost.className = 'tab-drag-ghost';
      ghost.textContent = ctx.tab.title || hostOf(ctx.tab.url);
      document.body.append(ghost);
    }
    if (ghost) {
      ghost.style.left = `${event.clientX + 12}px`;
      ghost.style.top = `${event.clientY + 12}px`;
    }
    setHovered(findDropTarget(event.clientX, event.clientY, ctx.sourceGroup.id));
  };

  const onUp = (event: PointerEvent) => {
    const target = dragging ? findDropTarget(event.clientX, event.clientY, ctx.sourceGroup.id) : null;
    const wasDragging = dragging;
    cleanup();
    if (wasDragging) {
      row.dataset.skipNextClick = '1';
      setTimeout(() => { delete row.dataset.skipNextClick; }, 60);
    }
    if (target) void applyDrop(ctx, target);
  };

  const onCancel = () => cleanup();
  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      cleanup();
    }
  };

  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onCancel);
  window.addEventListener('blur', onCancel);
  window.addEventListener('keydown', onKey);
}
