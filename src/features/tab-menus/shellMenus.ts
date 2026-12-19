import type { MbHostLink } from '../../shared/api/hostLink.ts';
import { displayIdentityName, formatShortcut, t } from '../../i18n/i18n.tsx';
import { GROUP_COLORS, type MbGroup, type MbIdentity, type MbModel, type MbTab } from '../../entities/browser/model.ts';
import { cleanTrackingUrl, hasTrackingParams } from '../../shared/lib/cleanUrl.ts';
import { displayUrl } from '../../shared/lib/url.ts';
import { askText, confirmAction, showMenu, type MenuEntrySpec } from '../../shared/ui/overlayStore.ts';
import { isSiteMuted, siteKeyOfUrl } from '../tabs/mutedSites.ts';

export { openAppMenu } from './appMenu.ts';

export interface ShellMenuContext {
  model: MbModel;
  host: MbHostLink;
  currentWindowId: string;
  getWindowIdentityId: () => string;
  setWindowIdentityId: (id: string) => void;
  activeLiveTab: () => { group: MbGroup; tab: MbTab } | undefined;
  switchLiveTabProfile: (id: string) => void;
  themeLabel: () => string;
  cycleTheme: () => void;
  openGroups: () => void;
  openBookmarks?: () => void;
  openHistory?: () => void;
  toggleBookmarksBar?: () => void;
  openDownloads: () => void;
  openExtensions: () => void;
  openOverview: () => void;
  openTabSwitcher: () => void;
  toggleTabLayout: () => void;
  splitTabId: () => string | null;
  openSplitWithTab: (tabId: string) => void;
  closeSplitView: () => void;
  openPalette: () => void;
  openSettings: () => void;
  findInPage?: () => void;
  printPage?: () => void;
  zoomIn?: () => void;
  zoomOut?: () => void;
  zoomReset?: () => void;
  zoomPercent?: () => number;
  newTab: (identityId?: string | null) => void;
  newTabRight: (tab: MbTab) => void;
  duplicateTab: (tab: MbTab) => void;
  reloadTabs: (ids: string[]) => void;
  setTabsMuted: (ids: string[], muted: boolean) => void;
  setSiteMuted: (url: string, muted: boolean) => void;
  setTabsPinned: (ids: string[], pinned: boolean) => void;
  closeOtherTabs: (keepIds: string[]) => void;
  closeTabsToRight: (tab: MbTab) => void;
  hasOtherClosableTabs: (keepIds: string[]) => boolean;
  hasClosableTabsToRight: (tab: MbTab) => boolean;
  moveTabsToWindow: (ids: string[], windowId: string) => void;
  getSelectedIds: () => string[];
  clearSelected: () => void;
  selectTab: (tabId: string) => void;
  liveTabUrl: (tab: MbTab) => string;
  copyUrl: (url: string) => void;
  looseGroupForWindow: () => MbGroup;
  detachTab: (tabId: string) => void;
  sleepTab: (group: MbGroup, tab: MbTab) => void;
  closeTab: (group: MbGroup, tab: MbTab) => void;
  openGroupInWindow: (group: MbGroup) => void;
  releaseTabRuntime: (tabId: string) => void;
  ensureWindowHasTab?: () => void;
  sleepGroup: (groupId: string) => void;
  reopenClosedTab?: () => void;
  canReopenClosedTab?: () => boolean;
  toggleBookmarkTab?: (tab: MbTab, anchor: HTMLElement) => void;
  isBookmarked?: (url: string) => boolean;
  showToast: (msg: string) => void;
  notify: () => void;
}

export function openProfileMenu(ctx: ShellMenuContext, anchor: HTMLElement): void {
  const live = ctx.activeLiveTab();
  const current = live ? ctx.model.effectiveIdentity(live.tab, live.group) : ctx.model.identity(ctx.getWindowIdentityId());
  const selectProfile = async (target: MbIdentity) => {
    const active = ctx.activeLiveTab();
    if (active) {
      const source = ctx.model.effectiveIdentity(active.tab, active.group);
      if (source.id !== target.id) {
        const ok = await confirmAction(
          anchor,
          t('menu.switchTabProfileTitle', { profile: displayIdentityName(target) }),
          t('menu.switchTabProfileDetail', { profile: displayIdentityName(target), source: displayIdentityName(source) }),
          t('menu.switchTabProfileAction'),
          false,
        );
        if (!ok) return;
        ctx.switchLiveTabProfile(target.id);
        return;
      }
    }
    ctx.setWindowIdentityId(target.id);
  };
  showMenu(anchor, [
    ...ctx.model.state.identities.map((identity) => ({
      label: displayIdentityName(identity),
      markerColor: identity.color,
      checked: identity.id === current.id,
      onSelect: () => void selectProfile(identity),
    })),
    'separator',
    {
      label: t('menu.newProfileEllipsis'),
      onSelect: async () => {
        const name = await askText(anchor, t('dialog.newProfile'));
        if (name) {
          const created = ctx.model.createIdentity(name, GROUP_COLORS[ctx.model.state.identities.length % GROUP_COLORS.length]);
          await selectProfile(created);
        }
      },
    },
    { label: t('menu.manageProfiles'), onSelect: ctx.openSettings },
  ]);
}

export function openNewTabIdentityMenu(ctx: ShellMenuContext, anchor: HTMLElement): void {
  showMenu(
    anchor,
    ctx.model.state.identities.map((identity) => ({
      label: t('menu.newTabInProfile', { name: displayIdentityName(identity) }),
      markerColor: identity.color,
      onSelect: () => ctx.newTab(identity.id),
    })),
  );
}

function buildMoveToGroupEntries(
  ctx: ShellMenuContext,
  args: { group: MbGroup; current: MbIdentity; ids: string[]; anchor: HTMLElement },
): MenuEntrySpec[] {
  const { group, current, ids, anchor } = args;
  const count = ids.length;
  return ctx.model.namedGroups()
    .filter((other) => other.id !== group.id)
    .map((other) => {
      const otherId = ctx.model.identity(other.identityId);
      const otherName = displayIdentityName(otherId);
      const curName = displayIdentityName(current);
      const cross = otherId.id !== current.id;
      const otherWindow = other.windowId && other.windowId !== ctx.currentWindowId;
      const hints: string[] = [];
      if (otherWindow) hints.push(ctx.model.windowLabel(other.windowId, ctx.currentWindowId));
      if (cross) hints.push(otherName);
      return {
        label: other.name,
        hint: hints.length ? hints.join(' · ') : undefined,
        markerColor: other.color,
        onSelect: async () => {
          ctx.clearSelected();
          if (!cross) {
            ctx.model.groupTabs(ids, other.name, other.id);
            return;
          }
          const ok = await confirmAction(
            anchor,
            t('menu.openLinksTitle', { count, profile: otherName }),
            t('menu.openLinksInGroupDetail', { count, profile: otherName, group: other.name, source: curName }),
            t('menu.openLinksAction', { count }),
          );
          if (!ok) return;
          for (const id of ids) {
            const item = ctx.model.state.tabs[id];
            if (item) ctx.model.openTab(other.id, item.url, null, false);
          }
          ctx.showToast(t('menu.openedInGroupToast', { group: other.name }));
        },
      };
    });
}

function buildGroupSubmenuEntry(
  ctx: ShellMenuContext,
  args: { group: MbGroup; current: MbIdentity; ids: string[]; anchor: HTMLElement },
): MenuEntrySpec {
  const { ids, anchor } = args;
  const count = ids.length;
  const createNew = async () => {
    const name = await askText(anchor, t('dialog.newGroup'));
    ctx.clearSelected();
    if (name) ctx.model.groupTabs(ids, name);
    else ctx.notify();
  };
  const existing = buildMoveToGroupEntries(ctx, args);
  if (!existing.length) {
    return { label: t('menu.addTabsToNewGroup', { count }), icon: 'folder', onSelect: () => void createNew() };
  }
  return {
    label: t('menu.addTabsToGroup', { count }),
    icon: 'folder',
    submenu: [
      { label: t('menu.newGroupEllipsis'), icon: 'plus', onSelect: () => void createNew() },
      'separator',
      ...existing,
    ],
  };
}

function buildMoveWindowEntry(ctx: ShellMenuContext, tab: MbTab, ids: string[]): MenuEntrySpec {
  const others = Object.values(ctx.model.state.windows ?? {}).filter((w) => w.id !== ctx.currentWindowId);
  const detach = () => {
    ctx.clearSelected();
    ctx.detachTab(tab.id);
  };
  if (!others.length) {
    return { label: t('menu.moveTabNewWindow'), icon: 'window', onSelect: detach };
  }
  return {
    label: t('menu.moveTabAnotherWindow'),
    icon: 'window',
    submenu: [
      { label: t('menu.newWindowOption'), icon: 'plus', onSelect: detach },
      'separator',
      ...others.map((win) => ({
        label: win.name,
        icon: 'window' as const,
        onSelect: () => {
          ctx.clearSelected();
          ctx.moveTabsToWindow(ids, win.id);
        },
      })),
    ],
  };
}

function buildCrossIdentityEntries(
  ctx: ShellMenuContext,
  current: MbIdentity,
  ids: string[],
  anchor: HTMLElement,
): MenuEntrySpec[] {
  const count = ids.length;
  const items: MenuEntrySpec[] = ctx.model.state.identities
    .filter((identity) => identity.id !== current.id)
    .map((identity) => ({
      label: t('menu.openLinksInProfile', { count, profile: displayIdentityName(identity) }),
      markerColor: identity.color,
      onSelect: async () => {
        const ok = await confirmAction(
          anchor,
          t('menu.openLinksTitle', { count, profile: displayIdentityName(identity) }),
          t('menu.openLinksInProfileDetail', { count, profile: displayIdentityName(identity), source: displayIdentityName(current) }),
          t('menu.openLinksAction', { count }),
        );
        if (!ok) return;
        for (const id of ids) {
          const item = ctx.model.state.tabs[id];
          if (item && ctx.host.available) {
            ctx.host.openWindow({ open: item.url, identity: identity.id, private: identity.isPrivate, reuse: !identity.isPrivate });
          }
        }
      },
    }));
  if (items.length <= 1) return items;
  return [{ label: t('menu.openInProfile'), submenu: items }];
}

function buildTabMuteEntries(ctx: ShellMenuContext, ids: string[], tabUrl: string, allMuted: boolean): MenuEntrySpec[] {
  const count = ids.length;
  const out: MenuEntrySpec[] = [
    { label: t(allMuted ? 'menu.unmuteTabs' : 'menu.muteTabs', { count }), icon: allMuted ? 'unmute' : 'mute', onSelect: () => { ctx.clearSelected(); ctx.setTabsMuted(ids, !allMuted); } },
  ];
  const siteKey = siteKeyOfUrl(tabUrl);
  if (siteKey && count === 1) {
    const siteMuted = isSiteMuted(tabUrl);
    const shortHost = siteKey.length > 24 ? `${siteKey.slice(0, 22)}…` : siteKey;
    out.push({
      label: t(siteMuted ? 'menu.unmuteSite' : 'menu.muteSite'),
      hint: shortHost,
      icon: siteMuted ? 'unmute' : 'mute',
      onSelect: () => { ctx.clearSelected(); ctx.setSiteMuted(tabUrl, !siteMuted); },
    });
  }
  return out;
}

function buildTabBookmarkAndReopenEntries(ctx: ShellMenuContext, tab: MbTab, tabUrl: string, anchor: HTMLElement): MenuEntrySpec[] {
  const out: MenuEntrySpec[] = [];
  if (/^https?:\/\//i.test(tabUrl)) {
    const bookmarked = ctx.isBookmarked ? ctx.isBookmarked(tabUrl) : ctx.model.isBookmarked(tabUrl);
    const labelKey = bookmarked ? (ctx.toggleBookmarkTab ? 'menu.editBookmark' : 'pageMenu.removeBookmark') : 'menu.addBookmark';
    out.push({
      label: t(labelKey),
      icon: bookmarked ? 'bookmarkFilled' : 'bookmark',
      onSelect: () => {
        ctx.clearSelected();
        if (ctx.toggleBookmarkTab) ctx.toggleBookmarkTab(tab, anchor);
        else ctx.model.toggleBookmark(tabUrl, tab.title, tab.icon);
      },
    });
  }
  const canReopen = ctx.canReopenClosedTab ? ctx.canReopenClosedTab() : (ctx.model.state.closed?.length ?? 0) > 0;
  out.push({
    label: t('menu.reopenClosedTab'),
    icon: 'undo',
    shortcut: formatShortcut('Ctrl+Shift+T'),
    disabled: !canReopen,
    onSelect: () => {
      ctx.clearSelected();
      if (ctx.reopenClosedTab) ctx.reopenClosedTab();
      else ctx.model.reopenClosed(0);
    },
  });
  return out;
}

function buildTabCloseEntries(ctx: ShellMenuContext, tab: MbTab, ids: string[]): MenuEntrySpec[] {
  const count = ids.length;
  const vertical = ctx.model.settings().tabLayout === 'vertical';
  return [
    'separator',
    {
      label: t(vertical ? 'vtabs.showHorizontally' : 'vtabs.showVertically'),
      onSelect: ctx.toggleTabLayout,
    },
    'separator',
    {
      label: t('menu.closeTabs', { count }),
      icon: 'close',
      shortcut: formatShortcut('Ctrl+W'),
      danger: true,
      onSelect: () => {
        ctx.clearSelected();
        for (const id of ids) {
          const owner = ctx.model.groupOf(id);
          const item = ctx.model.state.tabs[id];
          if (owner && item) ctx.closeTab(owner, item);
        }
      },
    },
    { label: t('menu.closeOtherTabs'), icon: 'close', disabled: !ctx.hasOtherClosableTabs(ids), onSelect: () => { ctx.clearSelected(); ctx.closeOtherTabs(ids); } },
    { label: t('menu.closeTabsToRight'), icon: 'close', disabled: !ctx.hasClosableTabsToRight(tab), onSelect: () => { ctx.clearSelected(); ctx.closeTabsToRight(tab); } },
  ];
}

export function openTabMenu(ctx: ShellMenuContext, group: MbGroup, tab: MbTab, anchor: HTMLElement): void {
  const current = ctx.model.effectiveIdentity(tab, group);
  const selectedIds = ctx.getSelectedIds();
  const ids = selectedIds.length > 1 && selectedIds.includes(tab.id) ? selectedIds : [tab.id];
  const count = ids.length;
  const selectedTabs = ids.map((id) => ctx.model.state.tabs[id]).filter((item): item is MbTab => !!item);
  const allPinned = selectedTabs.length > 0 && selectedTabs.every((item) => !!item.pinned);
  const allMuted = selectedTabs.length > 0 && selectedTabs.every((item) => !!item.muted);
  const tabUrl = ctx.liveTabUrl(tab);
  const cleanCopy = hasTrackingParams(tabUrl);
  const entries: MenuEntrySpec[] = [
    { label: t('menu.newTabRight'), icon: 'plus', onSelect: () => { ctx.clearSelected(); ctx.newTabRight(tab); } },
  ];
  const activeTabId = ctx.activeLiveTab()?.tab.id;
  if (count === 1 && activeTabId && activeTabId !== tab.id) {
    entries.push({
      label: t('split.openWith'),
      icon: 'window',
      onSelect: () => { ctx.clearSelected(); ctx.openSplitWithTab(tab.id); },
    });
  } else if (ctx.splitTabId()) {
    entries.push({
      label: t('split.close'),
      icon: 'close',
      onSelect: () => { ctx.clearSelected(); ctx.closeSplitView(); },
    });
  }
  entries.push(buildGroupSubmenuEntry(ctx, { group, current, ids, anchor }));
  if (!group.loose) {
    entries.push({
      label: t('menu.removeFromGroup'),
      icon: 'ungroup',
      onSelect: () => { ctx.clearSelected(); ctx.model.ungroupTabs(ids, ctx.looseGroupForWindow().id); ctx.selectTab(tab.id); },
    });
  }
  entries.push(
    buildMoveWindowEntry(ctx, tab, ids),
    'separator',
    { label: t('menu.reloadTabs', { count }), icon: 'reload', shortcut: formatShortcut('Ctrl+R'), onSelect: () => { ctx.clearSelected(); ctx.reloadTabs(ids); } },
    { label: t('menu.duplicateTab'), icon: 'duplicate', onSelect: () => { ctx.clearSelected(); ctx.duplicateTab(tab); } },
    { label: t(allPinned ? 'menu.unpinTabs' : 'menu.pinTabs', { count }), icon: 'pin', onSelect: () => { ctx.clearSelected(); ctx.setTabsPinned(ids, !allPinned); } },
    ...buildTabMuteEntries(ctx, ids, tabUrl, allMuted),
    'separator',
    {
      label: t(cleanCopy ? 'menu.copyCleanAddress' : 'menu.copyAddress'),
      icon: cleanCopy ? 'cleanLink' : 'link',
      shortcut: formatShortcut('Ctrl+Shift+C'),
      onSelect: () => { ctx.copyUrl(displayUrl(cleanTrackingUrl(tabUrl))); ctx.showToast(t('menu.copiedUrlToast')); },
    },
    ...(count === 1 ? buildTabBookmarkAndReopenEntries(ctx, tab, tabUrl, anchor) : []),
    ...buildCrossIdentityEntries(ctx, current, ids, anchor),
  );
  if (tab.state !== 'sleeping') {
    entries.push({
      label: t('menu.sleepTabs', { count }),
      icon: 'sleep',
      onSelect: () => {
        ctx.clearSelected();
        for (const id of ids) {
          const owner = ctx.model.groupOf(id);
          const item = ctx.model.state.tabs[id];
          if (owner && item) ctx.sleepTab(owner, item);
        }
      },
    });
  }
  entries.push(...buildTabCloseEntries(ctx, tab, ids));
  showMenu(anchor, entries);
}

export function openGroupMenu(ctx: ShellMenuContext, group: MbGroup, anchor: HTMLElement): void {
  showMenu(anchor, [
    {
      label: t('menu.rename'),
      icon: 'edit',
      onSelect: async () => {
        const name = await askText(anchor, t('dialog.groupName'), group.name);
        if (name) ctx.model.renameGroup(group.id, name);
      },
    },
    { colors: GROUP_COLORS, current: group.color, onSelect: (color: string) => ctx.model.setGroupColor(group.id, color) },
    'separator',
    { label: group.collapsed ? t('menu.expandGroup') : t('menu.collapseGroup'), onSelect: () => ctx.model.toggleCollapsed(group.id) },
    { label: t('menu.moveGroupNewWindow'), onSelect: () => ctx.openGroupInWindow(group) },
    { label: t('menu.saveGroup'), onSelect: () => ctx.model.saveGroup(group.id, false) },
    {
      label: t('menu.saveCloseGroup'),
      onSelect: () => {
        for (const id of [...group.tabIds]) ctx.releaseTabRuntime(id);
        ctx.model.saveGroup(group.id, true);
        ctx.ensureWindowHasTab?.();
      },
    },
    { label: t('menu.sleepGroup'), onSelect: () => ctx.sleepGroup(group.id) },
    'separator',
    ...ctx.model.state.identities
      .filter((identity) => identity.id !== group.identityId)
      .map((identity) => ({
        label: t('menu.openLinksInProfile', { count: 2, profile: displayIdentityName(identity) }),
        markerColor: identity.color,
        onSelect: async () => {
          const tabs = ctx.model.tabsOf(group);
          const count = tabs.length;
          const srcName = displayIdentityName(ctx.model.identity(group.identityId));
          const idName = displayIdentityName(identity);
          const ok = await confirmAction(
            anchor,
            t('menu.openLinksTitle', { count, profile: idName }),
            t('menu.openLinksInProfileDetail', { count, profile: idName, source: srcName }),
            t('menu.openLinksAction', { count }),
          );
          if (!ok) return;
          const links = tabs.map((item) => ({ url: item.url, title: item.title, icon: item.icon }));
          ctx.model.openLinksInProfile(links, group.name, identity.id, ctx.currentWindowId);
          ctx.showToast(t('menu.openedLinksInProfileToast', { profile: idName }));
        },
      })),
    'separator',
    {
      label: t('menu.ungroup'),
      onSelect: () => {
        const focusId = group.activeTabId ?? group.tabIds[0];
        ctx.model.ungroupTabs([...group.tabIds], ctx.looseGroupForWindow().id);
        if (focusId) ctx.selectTab(focusId);
      },
    },
    {
      label: t('menu.deleteGroupEllipsis'),
      danger: true,
      onSelect: async () => {
        const ok = await confirmAction(
          anchor,
          t('menu.deleteGroupTitle', { name: group.name }),
          t('menu.deleteGroupDetail', { count: group.tabIds.length }),
          t('menu.deleteGroupAction'),
        );
        if (ok) {
          for (const id of [...group.tabIds]) ctx.releaseTabRuntime(id);
          ctx.model.deleteGroup(group.id);
          ctx.ensureWindowHasTab?.();
        }
      },
    },
  ]);
}
