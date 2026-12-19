import { t } from '../../i18n/i18n.tsx';
import { PRIVATE_IDENTITY_ID, type MbGroup, type MbIdentity, type MbTab } from '../../entities/browser/model.ts';
import { hostSaveAs } from '../../shared/api/hostPageActions.ts';
import { cleanTrackingUrl } from '../../shared/lib/cleanUrl.ts';
import { NEWTAB_URL } from '../../shared/lib/url.ts';
import { clearIdentityHistoryAndPredictor } from '../../entities/omnibox/predictor.ts';
import { hostOf } from '../../shared/lib/url.ts';
import { confirmOverlay } from '../../shared/ui/overlayStore.ts';
import type { ShellRuntime } from '../shell/shellRuntime.ts';
import { setSiteMuted, siteKeyOfUrl } from './mutedSites.ts';
import { snapshotStripTabRects } from './tabFlip.ts';

const pendingCloseTabs = new Set<string>();
let unloadPromptQueue: Promise<void> = Promise.resolve();

export function openAddressInShell(rt: ShellRuntime, text: string, explicitTargetIdentityId?: string): void {
  const trimmed = text.trim();
  if (!trimmed) return;
  if (/^megabrowser:\/\/downloads\/?$/i.test(trimmed)) {
    rt.openDownloadsView();
    return;
  }
  if (/^megabrowser:\/\/extensions\/?$/i.test(trimmed)) {
    rt.openExtensionsView('modules', null);
    return;
  }
  const url = rt.normalizeAddress(trimmed);
  const current = rt.currentTab();
  const activeNewTab = current && rt.isNewTab(current.tab) ? current.tab : undefined;
  const targetId = explicitTargetIdentityId ?? (activeNewTab ? rt.newTabTargets.get(activeNewTab.id) : undefined) ?? rt.windowIdentityId;
  if (targetId !== rt.windowIdentityId) {
    const targetIdentity = rt.model.identity(targetId);
    if (rt.host.available) {
      rt.host.openWindow({ open: url, identity: targetIdentity.id, private: targetIdentity.isPrivate, reuse: !targetIdentity.isPrivate });
      return;
    }
    const group = rt.model.looseGroup();
    const opened = rt.model.openTab(group.id, url, targetIdentity.id);
    if (opened) rt.markTabLoading(opened.id);
    rt.setView({ kind: 'group', groupId: group.id });
    return;
  }
  if (rt.view.kind === 'group') {
    const group = rt.model.group(rt.view.groupId);
    const active = rt.activeTabOf(group);
    if (group && active) {
      const explicitId = targetId !== group.identityId ? targetId : null;
      rt.newTabTargets.delete(active.id);
      rt.newTabDrafts.delete(active.id);
      rt.imposter.forget(active.id, true);
      rt.troubled.delete(active.id);
      rt.waiting.delete(active.id);
      rt.loadingDelay.clearStopped(active.id);
      rt.markTabLoading(active.id);
      rt.model.updateTab(active.id, { url, title: hostOf(url), identityId: explicitId });
      return;
    }
  }
  const group = rt.looseGroupForWindow();
  const explicitId = rt.pendingNewTabIdentityId && rt.pendingNewTabIdentityId !== group.identityId ? rt.pendingNewTabIdentityId : null;
  rt.pendingNewTabIdentityId = null;
  const opened = rt.model.openTab(group.id, url, explicitId);
  if (opened) rt.markTabLoading(opened.id);
  rt.setView({ kind: 'group', groupId: group.id });
}

export function suspendInactiveTabsInShell(rt: ShellRuntime): void {
  const active = rt.currentTab()?.tab.id;
  let changed = false;
  for (const group of rt.model.state.groups) {
    for (const tab of rt.model.tabsOf(group)) {
      if (tab.id !== active && tab.state !== 'sleeping' && !rt.suspended.has(tab.id)) {
        rt.suspended.add(tab.id);
        rt.host.suspend(tab.id, true);
        changed = true;
      }
    }
  }
  if (changed) rt.emit();
}

export function sleepTabInShell(rt: ShellRuntime, group: MbGroup, tab: MbTab): void {
  if (rt.split.secondaryTabId === tab.id) rt.split.close();
  const wasActive = rt.view.kind === 'group' && rt.view.groupId === group.id && group.activeTabId === tab.id;
  if (wasActive) {
    const next = rt.model.tabsOf(group).find((t) => t.id !== tab.id && t.state !== 'sleeping');
    if (next) rt.model.activateTab(group.id, next.id);
    else rt.view = { kind: 'groups', selectedId: group.id, query: '' };
  }
  rt.releaseTabRuntime(tab.id, true);
  rt.model.sleepTab(tab.id);
}

export function sleepGroupInShell(rt: ShellRuntime, groupId: string): void {
  if (rt.view.kind === 'group' && rt.view.groupId === groupId) {
    rt.view = { kind: 'groups', selectedId: groupId, query: '' };
  }
  for (const id of rt.model.sleepGroup(groupId)) rt.releaseTabRuntime(id, true);
}

export function sleepOtherGroupsInShell(rt: ShellRuntime): void {
  const keep = rt.view.kind === 'group' ? rt.view.groupId : rt.model.state.activeGroupId;
  for (const id of rt.model.sleepOtherGroups(keep)) rt.releaseTabRuntime(id, true);
}

export function closeDuplicatesInShell(rt: ShellRuntime): number {
  const dupes = rt.model.duplicateTabIds();
  for (const id of dupes) {
    const owner = rt.model.groupOf(id);
    const tab = rt.model.state.tabs[id];
    if (owner && tab) rt.closeTab(owner, tab);
  }
  return dupes.length;
}

export function detachTabInShell(rt: ShellRuntime, tabId: string, screenX?: number, screenY?: number): void {
  const tab = rt.model.state.tabs[tabId];
  const group = rt.model.groupOf(tabId);
  if (!tab || !group) return;
  const identity = rt.model.effectiveIdentity(tab, group);
  if (rt.host.available && screenX !== undefined && screenY !== undefined) {
    rt.host.detachTab(tab, identity, screenX, screenY);
  } else {
    rt.host.openWindow({ open: tab.url, private: identity.isPrivate });
  }
  rt.finalizeCloseTab(group, tab, true);
}

function canCloseImmediately(rt: ShellRuntime, tab: MbTab): boolean {
  if (!rt.host.available || !rt.host.isStarted(tab.id)) return true;
  if (tab.state === 'sleeping' || rt.suspended.has(tab.id)) return true;
  if (rt.isNewTab(tab) || rt.troubled.has(tab.id)) return true;
  return rt.pendingLoads.has(tab.id) && !rt.pageStates.get(tab.id)?.hasContent;
}

function pickNextVisibleTabId(rt: ShellRuntime, group: MbGroup, closingId: string): string | null {
  const visible = group.tabIds.filter((id) => id !== closingId && !rt.closingTabs.has(id));
  if (!visible.length) return null;
  const idx = group.tabIds.indexOf(closingId);
  for (let i = idx + 1; i < group.tabIds.length; i += 1) {
    if (!rt.closingTabs.has(group.tabIds[i])) return group.tabIds[i];
  }
  return visible[visible.length - 1];
}

function pickFallbackVisibleTab(rt: ShellRuntime, excludeGroupId: string, closingId: string): { groupId: string; tabId: string } | null {
  for (const g of rt.visibleStripGroups()) {
    if (g.id === excludeGroupId) continue;
    const candidate = g.tabIds.find((id) => id !== closingId && !rt.closingTabs.has(id));
    if (candidate) return { groupId: g.id, tabId: candidate };
  }
  return null;
}

export function finalizeCloseTabInShell(rt: ShellRuntime, group: MbGroup, tab: MbTab, closeIfEmpty = false): void {
  rt.selected.delete(tab.id);
  if (rt.split.secondaryTabId === tab.id) rt.split.close();
  rt.releaseTabRuntime(tab.id);
  rt.model.closeTab(group.id, tab.id);
  const remainingInWindow = rt.visibleStripGroups().reduce((sum, g) => sum + g.tabIds.length, 0);
  if (remainingInWindow === 0) {
    if (closeIfEmpty && rt.host.available) {
      rt.host.window('close');
    } else {
      rt.pinnedGroupId = null;
      rt.newTab(rt.privateWindow ? PRIVATE_IDENTITY_ID : rt.windowIdentityId);
    }
  }
}

export function ensureWindowHasTabInShell(rt: ShellRuntime): void {
  const remainingInWindow = rt.visibleStripGroups().reduce((sum, g) => sum + g.tabIds.length, 0);
  if (remainingInWindow === 0 && rt.view.kind === 'group') {
    rt.pinnedGroupId = null;
    rt.newTab(rt.privateWindow ? PRIVATE_IDENTITY_ID : rt.windowIdentityId);
  }
}

export function closeTabInShell(rt: ShellRuntime, group: MbGroup, tab: MbTab): void {
  if (pendingCloseTabs.has(tab.id)) return;
  const strip = document.querySelector<HTMLElement>('.tab-strip');
  if (strip) snapshotStripTabRects(strip);
  if (canCloseImmediately(rt, tab)) {
    rt.finalizeCloseTab(group, tab);
    return;
  }
  pendingCloseTabs.add(tab.id);
  rt.closingTabs.add(tab.id);
  if (group.activeTabId === tab.id) {
    const nextId = pickNextVisibleTabId(rt, group, tab.id);
    if (nextId) {
      rt.model.activateTab(group.id, nextId);
    } else {
      const fallback = pickFallbackVisibleTab(rt, group.id, tab.id);
      if (fallback) {
        rt.model.activateTab(fallback.groupId, fallback.tabId);
        rt.view = { kind: 'group', groupId: fallback.groupId };
      }
    }
  }
  rt.emit();
  void confirmTabUnload(rt, group, tab).finally(() => {
    pendingCloseTabs.delete(tab.id);
    rt.closingTabs.delete(tab.id);
  });
}

async function confirmTabUnload(rt: ShellRuntime, group: MbGroup, tab: MbTab): Promise<void> {
  const allowed = await rt.host.permitUnload(tab.id);
  if (!rt.model.state.tabs[tab.id]) return;
  if (!allowed) {
    let leave = false;
    const promptTask = unloadPromptQueue.then(async () => {
      if (!rt.model.state.tabs[tab.id]) return;
      rt.closingTabs.delete(tab.id);
      rt.selectTab(tab.id);
      rt.host.focusShell();
      const anchor = (document.querySelector('.tab.current') as HTMLElement | null)
        ?? (document.querySelector('.chrome') as HTMLElement | null)
        ?? document.body;
      leave = await confirmOverlay({
        anchor,
        title: t('tab.leaveTitle'),
        detail: t('tab.leaveDetail'),
        actionLabel: t('tab.leaveAction'),
        cancelLabel: t('tab.stayAction'),
        danger: true,
      });
    });
    unloadPromptQueue = promptTask.catch(() => undefined);
    await promptTask;
    if (!leave || !rt.model.state.tabs[tab.id]) return;
  }
  const owner = rt.model.groupOf(tab.id) ?? group;
  const current = rt.model.state.tabs[tab.id] ?? tab;
  rt.closingTabs.delete(tab.id);
  rt.finalizeCloseTab(owner, current);
}

export function clearIdentityDataInShell(rt: ShellRuntime, identity: MbIdentity): void {
  for (const group of rt.model.state.groups) {
    for (const tab of rt.model.tabsOf(group)) {
      if (rt.model.effectiveIdentity(tab, group).id === identity.id) {
        rt.releaseTabRuntime(tab.id);
        rt.model.sleepTab(tab.id);
      }
    }
  }
  clearIdentityHistoryAndPredictor(rt.model, identity.id);
  rt.host.clearIdentity(identity.id);
}

export function switchLiveTabProfileInShell(rt: ShellRuntime, identityId: string): void {
  rt.setWindowIdentity(identityId);
  const live = rt.activeLiveTab();
  if (!live) return;
  const liveUrl = rt.loadingDelay.committedUrl(live.tab.id) || rt.pageStates.get(live.tab.id)?.url || live.tab.url;
  const explicitId = identityId !== live.group.identityId ? identityId : null;
  rt.suspended.delete(live.tab.id);
  rt.imposter.forget(live.tab.id, true);
  rt.pageStates.delete(live.tab.id);
  rt.loadingDelay.release(live.tab.id);
  rt.markTabLoading(live.tab.id);
  rt.model.updateTab(live.tab.id, { url: liveUrl, identityId: explicitId });
}

export function retryTabInShell(rt: ShellRuntime, tab: MbTab, bypassCache: boolean): void {
  rt.troubled.delete(tab.id);
  rt.waiting.delete(tab.id);
  rt.imposter.cancelWake(tab.id);
  rt.loadingDelay.clearStopped(tab.id);
  if (rt.suspended.delete(tab.id)) rt.host.suspend(tab.id, false);
  const prev = rt.pageStates.get(tab.id);
  const stuckLoading = !!prev && !prev.hasContent && prev.loading;
  const currentUrl = prev?.url;
  const group = rt.model.groupOf(tab.id);
  rt.markTabLoading(tab.id);
  if ((!rt.host.isStarted(tab.id) || !currentUrl || currentUrl === 'about:blank' || stuckLoading) && group && tab.url && !rt.isNewTab(tab)) {
    if (stuckLoading && rt.host.isStarted(tab.id)) rt.host.close(tab.id, false);
    rt.host.navigateTab(tab, rt.model.effectiveIdentity(tab, group));
  } else {
    rt.host.page(tab.id, bypassCache ? 'reloadBypassingCache' : 'reload');
  }
  rt.emit();
}

export function windowStripTabs(rt: ShellRuntime): { group: MbGroup; tab: MbTab }[] {
  const out: { group: MbGroup; tab: MbTab }[] = [];
  for (const group of rt.visibleStripGroups()) {
    if (group.collapsed) continue;
    for (const tab of rt.model.tabsOf(group)) out.push({ group, tab });
  }
  return out;
}

export function newTabRightInShell(rt: ShellRuntime, afterTab: MbTab): void {
  const opened = rt.model.openTabAfter(afterTab.id, NEWTAB_URL, true);
  if (!opened) return;
  const group = rt.model.groupOf(opened.id);
  const targetId = opened.identityId ?? group?.identityId ?? rt.windowIdentityId;
  rt.model.updateTab(opened.id, { title: t('app.newTab') });
  rt.newTabTargets.set(opened.id, targetId);
  rt.newTabDrafts.set(opened.id, '');
  if (group) rt.setView({ kind: 'group', groupId: group.id });
  window.requestAnimationFrame(() => {
    const input = document.querySelector<HTMLInputElement>('.newtab-input') ?? document.querySelector<HTMLInputElement>('.address');
    if (input) { rt.host.focusShell(); input.focus(); input.select(); }
  });
}

export function duplicateTabInShell(rt: ShellRuntime, tab: MbTab): void {
  const liveUrl = rt.loadingDelay.committedUrl(tab.id) || rt.pageStates.get(tab.id)?.url || tab.url;
  const opened = rt.model.openTabAfter(tab.id, liveUrl, true);
  if (!opened) return;
  rt.model.updateTab(opened.id, { title: tab.title, icon: tab.icon });
  if (!rt.isNewTab(opened)) rt.markTabLoading(opened.id);
  const group = rt.model.groupOf(opened.id);
  if (group) rt.setView({ kind: 'group', groupId: group.id });
}

export function reloadTabsInShell(rt: ShellRuntime, ids: string[]): void {
  for (const id of ids) {
    const tab = rt.model.state.tabs[id];
    if (tab && !rt.isNewTab(tab)) rt.retryTab(tab, false);
  }
}

export function setTabsMutedInShell(rt: ShellRuntime, ids: string[], muted: boolean): void {
  for (const id of ids) {
    rt.model.setTabMuted(id, muted);
    if (rt.host.isStarted(id)) rt.host.page(id, muted ? 'mute' : 'unmute');
  }
}

export function setSiteMutedInShell(rt: ShellRuntime, url: string, muted: boolean): void {
  const key = setSiteMuted(url, muted);
  if (!key) return;
  const matchedIds: string[] = [];
  for (const tab of Object.values(rt.model.state.tabs)) {
    const live = rt.loadingDelay.committedUrl(tab.id) || rt.pageStates.get(tab.id)?.url || tab.url;
    if (siteKeyOfUrl(live) === key) matchedIds.push(tab.id);
  }
  if (matchedIds.length) setTabsMutedInShell(rt, matchedIds, muted);
}

export function copyCleanUrlInShell(rt: ShellRuntime, tab: MbTab): void {
  const live = rt.loadingDelay.committedUrl(tab.id) || rt.pageStates.get(tab.id)?.url || tab.url;
  if (!live || rt.isNewTab(tab)) return;
  rt.copyUrl(cleanTrackingUrl(live));
  rt.showToast(t('menu.copiedUrlToast'));
}

export function setTabsPinnedInShell(rt: ShellRuntime, ids: string[], pinned: boolean): void {
  for (const id of ids) rt.model.setTabPinned(id, pinned);
}

export function closeOtherTabsInShell(rt: ShellRuntime, keepIds: readonly string[]): void {
  const keep = new Set(keepIds);
  for (const { group, tab } of windowStripTabs(rt)) {
    if (!keep.has(tab.id) && !tab.pinned) rt.closeTab(group, tab);
  }
}

export function viewPageSourceInShell(rt: ShellRuntime, tab: MbTab): void {
  const u = rt.loadingDelay.committedUrl(tab.id) || rt.pageStates.get(tab.id)?.url || tab.url;
  const group = rt.model.groupOf(tab.id);
  if (!group || !/^https?:\/\//i.test(u)) return;
  const opened = rt.model.openTabAfter(tab.id, `view-source:${u}`, true);
  if (!opened) return;
  rt.markTabLoading(opened.id);
  rt.setView({ kind: 'group', groupId: group.id });
}

export function savePageAsInShell(rt: ShellRuntime, tab: MbTab): void {
  const u = rt.loadingDelay.committedUrl(tab.id) || rt.pageStates.get(tab.id)?.url || tab.url;
  if (/^https?:\/\//i.test(u)) hostSaveAs(rt.host, u, rt.windowIdentityId, rt.privateWindow, 'page.html');
}

export function closeTabsToRightInShell(rt: ShellRuntime, anchorTab: MbTab): void {
  const entries = windowStripTabs(rt);
  const index = entries.findIndex((item) => item.tab.id === anchorTab.id);
  if (index < 0) return;
  for (let i = index + 1; i < entries.length; i += 1) {
    const { group, tab } = entries[i];
    if (!tab.pinned) rt.closeTab(group, tab);
  }
}

export function moveTabsToWindowInShell(rt: ShellRuntime, ids: string[], windowId: string): void {
  const meta = rt.model.state.windows?.[windowId];
  const targetLoose = rt.model.looseGroupFor(windowId, meta?.identityId ?? rt.windowIdentityId);
  rt.model.ungroupTabs(ids, targetLoose.id);
}
