import type { PaletteActions } from '../features/command-palette/CommandPalette.tsx';
import { openBookmarksViewInShell, openHistoryViewInShell, openOrEditBookmarkInShell } from '../features/shell/shellNavigation.ts';
import type { ShellRuntime } from '../features/shell/shellRuntime.ts';
import { openSplitWithRecentInShell, openSplitWithTabInShell } from '../features/split-view/shellSplitActions.ts';
import type { ShellMenuContext } from '../features/tab-menus/shellMenus.ts';
import { openTabSwitcherFromMenuInShell } from '../features/tab-switcher/shellTabSwitcher.ts';
import {
  closeOtherTabsInShell,
  closeTabsToRightInShell,
  copyCleanUrlInShell,
  duplicateTabInShell,
  moveTabsToWindowInShell,
  newTabRightInShell,
  reloadTabsInShell,
  setSiteMutedInShell,
  setTabsMutedInShell,
  setTabsPinnedInShell,
  windowStripTabs,
} from '../features/tabs/shellTabActions.ts';

function reopenClosedInShell(rt: ShellRuntime, index = 0): void {
  rt.model.reopenClosed(index);
  if (rt.model.state.activeGroupId) rt.setView({ kind: 'group', groupId: rt.model.state.activeGroupId });
}

function buildMenuTools(rt: ShellRuntime) {
  return {
    openGroups: () => rt.setView({ kind: 'groups', selectedId: rt.model.state.activeGroupId, query: '' }),
    openBookmarks: () => openBookmarksViewInShell(rt),
    openHistory: () => openHistoryViewInShell(rt),
    toggleBookmarksBar: () => rt.model.updateSettings({ showBookmarksBar: !rt.model.settings().showBookmarksBar }),
    openDownloads: () => rt.openDownloadsView(),
    openExtensions: () => rt.openExtensionsView('modules', null),
    openOverview: () => rt.setView({ kind: 'overview' }),
    openTabSwitcher: () => openTabSwitcherFromMenuInShell(rt),
    toggleTabLayout: () => {
      const cur = rt.model.settings().tabLayout;
      rt.model.updateSettings({ tabLayout: cur === 'vertical' ? 'horizontal' : 'vertical' });
    },
    splitTabId: () => rt.split.secondaryTabId,
    openSplitWithTab: (id: string) => openSplitWithTabInShell(rt, id),
    closeSplitView: () => rt.split.close(),
    openPalette: () => rt.togglePalette(),
    openSettings: () => rt.setView({ kind: 'settings' }),
    findInPage: () => rt.runCommand('find'),
    printPage: () => rt.runCommand('printPage'),
    zoomIn: () => rt.runCommand('zoomIn'),
    zoomOut: () => rt.runCommand('zoomOut'),
    zoomReset: () => rt.runCommand('zoomReset'),
    zoomPercent: () => {
      const tab = rt.currentTab()?.tab;
      const z = tab ? rt.pageStates.get(tab.id)?.zoom : 1;
      return Math.round((z && Number.isFinite(z) ? z : 1) * 100);
    },
  };
}

function buildMenuTabOps(rt: ShellRuntime) {
  return {
    newTab: (id?: string | null) => rt.newTab(id),
    newTabRight: (tab: Parameters<typeof newTabRightInShell>[1]) => newTabRightInShell(rt, tab),
    duplicateTab: (tab: Parameters<typeof duplicateTabInShell>[1]) => duplicateTabInShell(rt, tab),
    reloadTabs: (ids: string[]) => reloadTabsInShell(rt, ids),
    setTabsMuted: (ids: string[], muted: boolean) => setTabsMutedInShell(rt, ids, muted),
    setSiteMuted: (url: string, muted: boolean) => setSiteMutedInShell(rt, url, muted),
    setTabsPinned: (ids: string[], pinned: boolean) => setTabsPinnedInShell(rt, ids, pinned),
    closeOtherTabs: (keepIds: string[]) => closeOtherTabsInShell(rt, keepIds),
    closeTabsToRight: (tab: Parameters<typeof closeTabsToRightInShell>[1]) => closeTabsToRightInShell(rt, tab),
    hasOtherClosableTabs: (keepIds: string[]) => {
      const keep = new Set(keepIds);
      return windowStripTabs(rt).some((item) => !keep.has(item.tab.id) && !item.tab.pinned);
    },
    hasClosableTabsToRight: (tab: { id: string }) => {
      const items = windowStripTabs(rt);
      const idx = items.findIndex((item) => item.tab.id === tab.id);
      return idx >= 0 && items.slice(idx + 1).some((item) => !item.tab.pinned);
    },
    moveTabsToWindow: (ids: string[], winId: string) => moveTabsToWindowInShell(rt, ids, winId),
    reopenClosedTab: () => reopenClosedInShell(rt, 0),
    canReopenClosedTab: () => (rt.model.state.closed?.length ?? 0) > 0,
    isBookmarked: (url: string) => rt.model.isBookmarked(url),
    toggleBookmarkTab: (tab: { id: string; url: string; title: string; icon: string | null }, anchor: HTMLElement) => {
      const url = rt.loadingDelay.committedUrl(tab.id) || rt.pageStates.get(tab.id)?.url || tab.url;
      openOrEditBookmarkInShell(rt, url, tab.title, tab.icon, anchor);
    },
  };
}

export function buildMenuContext(rt: ShellRuntime): ShellMenuContext {
  return {
    model: rt.model,
    host: rt.host,
    currentWindowId: rt.currentWindowId,
    getWindowIdentityId: () => rt.windowIdentityId,
    setWindowIdentityId: (id) => rt.setWindowIdentity(id),
    activeLiveTab: () => rt.activeLiveTab(),
    switchLiveTabProfile: (id) => rt.switchLiveTabProfile(id),
    themeLabel: () => rt.themeLabel(),
    cycleTheme: () => rt.cycleTheme(),
    ...buildMenuTools(rt),
    ...buildMenuTabOps(rt),
    getSelectedIds: () => [...rt.selected],
    clearSelected: () => { if (rt.selected.size) { rt.selected.clear(); rt.emit(); } },
    selectTab: (id) => rt.selectTab(id),
    liveTabUrl: (tab) => rt.loadingDelay.committedUrl(tab.id) || rt.pageStates.get(tab.id)?.url || tab.url,
    copyUrl: (url) => rt.copyUrl(url),
    looseGroupForWindow: () => rt.looseGroupForWindow(),
    detachTab: (tabId) => rt.detachTab(tabId),
    sleepTab: (g, t) => rt.sleepTab(g, t),
    closeTab: (g, t) => rt.closeTab(g, t),
    openGroupInWindow: (g) => rt.openGroupInWindow(g),
    releaseTabRuntime: (id) => rt.releaseTabRuntime(id),
    ensureWindowHasTab: () => rt.ensureWindowHasTab(),
    sleepGroup: (id) => rt.sleepGroup(id),
    showToast: (msg) => rt.showToast(msg),
    notify: () => rt.emit(),
  };
}

export function buildPaletteActions(rt: ShellRuntime): PaletteActions {
  return {
    model: rt.model,
    current: rt.currentTab(),
    selectTab: (id) => rt.selectTab(id),
    openUrl: (rawUrl) => {
      const url = rt.normalizeAddress(rawUrl);
      const existing = rt.model.findTabByUrl(url);
      if (existing) { rt.selectTab(existing.tab.id); return; }
      const group = rt.looseGroupForWindow();
      const opened = rt.model.openTab(group.id, url);
      if (opened) rt.markTabLoading(opened.id);
      rt.setView({ kind: 'group', groupId: group.id });
    },
    openGroup: (groupId, inNewWindow) => {
      const group = rt.model.group(groupId);
      if (!group) return;
      if (inNewWindow) { rt.openGroupInWindow(group); return; }
      rt.model.activateGroup(group.id);
      const first = group.activeTabId ?? group.tabIds[0];
      if (first) rt.model.activateTab(group.id, first);
      rt.setView({ kind: 'group', groupId: group.id });
    },
    reopenClosed: (index) => reopenClosedInShell(rt, index),
    reopenClosedLatest: () => reopenClosedInShell(rt, 0),
    moveTabToGroup: (tabId, groupId) => { rt.model.moveTab(tabId, groupId); rt.selectTab(tabId); },
    sleepGroup: (id) => rt.sleepGroup(id),
    sleepOtherGroups: () => rt.sleepOtherGroups(),
    suspendInactiveTabs: () => rt.suspendInactiveTabs(),
    toggleMemorySaver: () => rt.toggleMemorySaver(),
    memorySaverEnabled: () => rt.memorySaver,
    openOverview: () => rt.setView({ kind: 'overview' }),
    openBookmarks: () => openBookmarksViewInShell(rt),
    openHistory: () => openHistoryViewInShell(rt),
    zoomIn: () => rt.runCommand('zoomIn'),
    zoomOut: () => rt.runCommand('zoomOut'),
    zoomReset: () => rt.runCommand('zoomReset'),
    findInPage: () => rt.runCommand('find'),
    closeDuplicates: () => rt.closeDuplicates(),
    createGroup: (name) => {
      const g = rt.model.createGroup(name, rt.windowIdentityId, rt.currentWindowId);
      rt.model.activateGroup(g.id);
      rt.setView({ kind: 'groups', selectedId: g.id, query: '' });
    },
    cycleTheme: () => rt.cycleTheme(),
    themeLabel: () => rt.themeLabel(),
    focusShell: () => rt.host.focusShell(),
    toggleDevTools: () => rt.devtools.toggle(),
    copyCleanUrl: () => { const c = rt.currentTab(); if (c) copyCleanUrlInShell(rt, c.tab); },
    toggleMuteCurrent: () => { const c = rt.currentTab(); if (c) setTabsMutedInShell(rt, [c.tab.id], !c.tab.muted); },
    togglePinCurrent: () => { const c = rt.currentTab(); if (c) setTabsPinnedInShell(rt, [c.tab.id], !c.tab.pinned); },
    duplicateCurrent: () => { const c = rt.currentTab(); if (c) duplicateTabInShell(rt, c.tab); },
    openDownloads: () => rt.openDownloadsView(),
    openExtensions: () => rt.openExtensionsView('modules', null),
    toggleTabLayout: () => {
      const cur = rt.model.settings().tabLayout;
      rt.model.updateSettings({ tabLayout: cur === 'vertical' ? 'horizontal' : 'vertical' });
    },
    toggleCompactSidebar: () => {
      const s = rt.model.settings();
      if (s.tabLayout !== 'vertical') rt.model.updateSettings({ tabLayout: 'vertical', sidebarCompact: true });
      else rt.model.updateSettings({ sidebarCompact: !s.sidebarCompact });
    },
    isSplitActive: () => !!rt.split.secondaryTabId,
    openSplitRecent: () => openSplitWithRecentInShell(rt),
    closeSplitView: () => rt.split.close(),
  };
}
