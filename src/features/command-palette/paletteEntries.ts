import { displayIdentityName, t } from '../../i18n/i18n.tsx';
import type { MbGroup, MbModel, MbTab } from '../../entities/browser/model.ts';
import { displayUrl, hostOf, NEWTAB_URL } from '../../shared/lib/url.ts';

export interface PaletteActions {
  model: MbModel;
  current: { group: MbGroup; tab: MbTab } | undefined;
  selectTab: (tabId: string) => void;
  openUrl: (url: string) => void;
  openGroup: (groupId: string, inNewWindow: boolean) => void;
  reopenClosed: (index: number) => void;
  moveTabToGroup: (tabId: string, groupId: string) => void;
  sleepGroup: (groupId: string) => void;
  sleepOtherGroups: () => void;
  suspendInactiveTabs: () => void;
  toggleMemorySaver: () => void;
  memorySaverEnabled: () => boolean;
  openOverview: () => void;
  closeDuplicates: () => number;
  createGroup: (name: string) => void;
  cycleTheme: () => void;
  themeLabel: () => string;
  focusShell: () => void;
  toggleDevTools: () => void;
  copyCleanUrl: () => void;
  toggleMuteCurrent: () => void;
  togglePinCurrent: () => void;
  duplicateCurrent: () => void;
  openDownloads: () => void;
  openExtensions: () => void;
  openBookmarks?: () => void;
  openHistory?: () => void;
  zoomIn?: () => void;
  zoomOut?: () => void;
  zoomReset?: () => void;
  findInPage?: () => void;
  reopenClosedLatest?: () => void;
  toggleTabLayout: () => void;
  toggleCompactSidebar: () => void;
  isSplitActive: () => boolean;
  openSplitRecent: () => void;
  closeSplitView: () => void;
}

export interface PaletteEntry {
  key: string;
  kind: 'tab' | 'group' | 'closed' | 'bookmark' | 'history' | 'action';
  title: string;
  subtitle: string;
  searchText: string;
  badge?: string;
  dotColor?: string;
  identityColor?: string;
  identityName?: string;
  sleeping?: boolean;
  onSelect: (shiftKey: boolean) => void;
}

function normalizeDedupKey(url: string): string {
  return displayUrl(url).trim().replace(/\/+$/, '').toLowerCase();
}

function formatEntryTitle(title: string | undefined, url: string): string {
  const trimmed = (title ?? '').trim();
  if (url === NEWTAB_URL || trimmed.toLowerCase() === 'newtab') return t('app.newTab');
  return trimmed || hostOf(displayUrl(url));
}

function appendCurrentTabCommands(actions: PaletteActions, entries: PaletteEntry[]): void {
  if (!actions.current) return;
  const title = formatEntryTitle(actions.current.tab.title, actions.current.tab.url);
  entries.push(
    { key: 'act-devtools', kind: 'action', title: t('palette.openDevTools'), subtitle: t('palette.openDevToolsSub'), searchText: 'devtools inspector console network f12 debug', badge: t('palette.badgeDev'), onSelect: () => actions.toggleDevTools() },
    { key: 'act-copy-clean', kind: 'action', title: t('palette.copyCleanUrl'), subtitle: t('palette.copyCleanUrlSub'), searchText: 'copy clean url link address share utm', badge: t('palette.badgeTab'), onSelect: () => actions.copyCleanUrl() },
    { key: 'act-mute', kind: 'action', title: t('palette.toggleMute'), subtitle: title, searchText: 'mute unmute sound audio silence tab', badge: t('palette.badgeTab'), onSelect: () => actions.toggleMuteCurrent() },
    { key: 'act-pin', kind: 'action', title: t('palette.togglePin'), subtitle: title, searchText: 'pin unpin tab stick', badge: t('palette.badgeTab'), onSelect: () => actions.togglePinCurrent() },
    { key: 'act-dup', kind: 'action', title: t('palette.duplicateTab'), subtitle: title, searchText: 'duplicate clone copy tab', badge: t('palette.badgeTab'), onSelect: () => actions.duplicateCurrent() },
  );
  appendCurrentTabViewCommands(actions, entries);
}

function appendCurrentTabViewCommands(actions: PaletteActions, entries: PaletteEntry[]): void {
  if (actions.findInPage) {
    entries.push({ key: 'act-find', kind: 'action', title: t('palette.findInPage'), subtitle: t('palette.findInPageSub'), searchText: 'find search page ctrl+f', badge: t('palette.badgeTab'), onSelect: () => actions.findInPage?.() });
  }
  if (actions.zoomIn) {
    entries.push({ key: 'act-zoom-in', kind: 'action', title: t('palette.zoomIn'), subtitle: t('palette.zoomInSub'), searchText: 'zoom in scale larger', badge: t('palette.badgeView'), onSelect: () => actions.zoomIn?.() });
  }
  if (actions.zoomOut) {
    entries.push({ key: 'act-zoom-out', kind: 'action', title: t('palette.zoomOut'), subtitle: t('palette.zoomOutSub'), searchText: 'zoom out scale smaller', badge: t('palette.badgeView'), onSelect: () => actions.zoomOut?.() });
  }
  if (actions.zoomReset) {
    entries.push({ key: 'act-zoom-reset', kind: 'action', title: t('palette.zoomReset'), subtitle: t('palette.zoomResetSub'), searchText: 'zoom reset 100% normal', badge: t('palette.badgeView'), onSelect: () => actions.zoomReset?.() });
  }
}

function appendTabEntry(actions: PaletteActions, group: MbGroup, tab: MbTab, entries: PaletteEntry[]): void {
  const id = actions.model.effectiveIdentity(tab, group);
  const idName = displayIdentityName(id);
  const decodedUrl = displayUrl(tab.url);
  const groupBadge = group.loose ? t('vtabs.tabs') : group.name;
  entries.push({
    key: `tab-${tab.id}`,
    kind: 'tab',
    title: formatEntryTitle(tab.title, tab.url),
    subtitle: tab.url === NEWTAB_URL ? t('app.newTab') : decodedUrl,
    searchText: `${tab.title} ${decodedUrl} ${tab.url} ${groupBadge} ${idName}`,
    badge: groupBadge,
    dotColor: group.color,
    identityColor: id.color,
    identityName: idName,
    sleeping: tab.state === 'sleeping',
    onSelect: () => actions.selectTab(tab.id),
  });
}

function appendTabAndGroupEntries(actions: PaletteActions, entries: PaletteEntry[], seenUrls: Set<string>): void {
  const { model } = actions;
  for (const group of model.state.groups) {
    for (const tab of model.tabsOf(group)) {
      if (tab.url !== NEWTAB_URL) seenUrls.add(normalizeDedupKey(tab.url));
      appendTabEntry(actions, group, tab, entries);
    }
    if (!group.loose) {
      const grpId = model.identity(group.identityId);
      const grpIdName = displayIdentityName(grpId);
      entries.push({
        key: `grp-${group.id}`,
        kind: 'group',
        title: group.name,
        subtitle: t('palette.groupSub', { tabs: t('count.tabs', { count: group.tabIds.length }) }),
        searchText: `group ${group.name} ${grpIdName}`,
        badge: t('palette.badgeGroup'),
        dotColor: group.color,
        identityColor: grpId.color,
        identityName: grpIdName,
        onSelect: (shift) => actions.openGroup(group.id, shift),
      });
    }
  }
}

function appendClosedEntries(actions: PaletteActions, entries: PaletteEntry[]): void {
  (actions.model.state.closed ?? []).slice(0, 15).forEach((closed, index) => {
    const decodedUrl = displayUrl(closed.tab.url);
    entries.push({
      key: `closed-${index}-${closed.tab.id}`,
      kind: 'closed',
      title: formatEntryTitle(closed.tab.title, closed.tab.url),
      subtitle: t('palette.closedSub', { group: closed.groupName, url: decodedUrl }),
      searchText: `closed recent ${closed.tab.title} ${decodedUrl} ${closed.tab.url} ${closed.groupName}`,
      badge: t('palette.badgeClosed'),
      onSelect: () => actions.reopenClosed(index),
    });
  });
}

function appendBookmarkEntries(actions: PaletteActions, entries: PaletteEntry[], seenUrls: Set<string>): void {
  for (const bm of actions.model.state.bookmarks ?? []) {
    const key = normalizeDedupKey(bm.url);
    if (seenUrls.has(key)) continue;
    seenUrls.add(key);
    const decodedUrl = displayUrl(bm.url);
    entries.push({
      key: `bm-${bm.url}`,
      kind: 'bookmark',
      title: formatEntryTitle(bm.title, bm.url),
      subtitle: decodedUrl,
      searchText: `bookmark star ${bm.title} ${decodedUrl} ${bm.url}`,
      badge: t('palette.badgeBookmark'),
      onSelect: () => actions.openUrl(bm.url),
    });
  }
}

function appendHistoryEntries(actions: PaletteActions, entries: PaletteEntry[], seenUrls: Set<string>): void {
  for (const item of (actions.model.state.history ?? []).slice(0, 60)) {
    const key = normalizeDedupKey(item.url);
    if (seenUrls.has(key)) continue;
    seenUrls.add(key);
    const decodedUrl = displayUrl(item.url);
    const sub = item.visits > 1 ? t('palette.historySubVisits', { url: decodedUrl, visits: t('count.visits', { count: item.visits }) }) : decodedUrl;
    entries.push({
      key: `hist-${item.url}`,
      kind: 'history',
      title: formatEntryTitle(item.title, item.url),
      subtitle: sub,
      searchText: `history visited ${item.title} ${decodedUrl} ${item.url}`,
      badge: t('palette.badgeHistory'),
      onSelect: () => actions.openUrl(item.url),
    });
  }
}

function appendGroupActionEntries(actions: PaletteActions, entries: PaletteEntry[]): void {
  const { model, current } = actions;
  if (current) {
    for (const group of model.namedGroups()) {
      if (group.id === current.group.id) continue;
      entries.push({
        key: `move-${group.id}`,
        kind: 'action',
        title: t('palette.moveTabTo', { group: group.name }),
        subtitle: current.tab.title,
        searchText: `move tab ${group.name} ${current.tab.title}`,
        badge: t('palette.badgeAction'),
        dotColor: group.color,
        onSelect: () => actions.moveTabToGroup(current.tab.id, group.id),
      });
    }
  }
  for (const group of model.namedGroups()) {
    entries.push({
      key: `openwin-${group.id}`,
      kind: 'action',
      title: t('palette.openGroupWindow', { group: group.name }),
      subtitle: t('count.tabs', { count: group.tabIds.length }),
      searchText: `open window group ${group.name}`,
      badge: t('palette.badgeWindow'),
      dotColor: group.color,
      onSelect: () => actions.openGroup(group.id, true),
    });
    if (model.tabsOf(group).some((tab) => tab.state !== 'sleeping')) {
      entries.push({
        key: `sleep-${group.id}`,
        kind: 'action',
        title: t('palette.sleepGroup', { group: group.name }),
        subtitle: t('palette.sleepGroupSub', { tabs: t('count.tabs', { count: group.tabIds.length }) }),
        searchText: `sleep suspend hibernate group ${group.name}`,
        badge: t('palette.badgeSleep'),
        dotColor: group.color,
        onSelect: () => actions.sleepGroup(group.id),
      });
    }
  }
}

function appendLayoutActionEntries(actions: PaletteActions, entries: PaletteEntry[]): void {
  const splitEntry: PaletteEntry = actions.isSplitActive()
    ? { key: 'act-split-close', kind: 'action', title: t('palette.splitClose'), subtitle: t('palette.splitCloseSub'), searchText: 'split view screen close unsplit panes side', badge: t('palette.badgeView'), onSelect: () => actions.closeSplitView() }
    : { key: 'act-split-open', kind: 'action', title: t('palette.splitOpen'), subtitle: t('palette.splitOpenSub'), searchText: 'split view screen side by side dual pane two tabs', badge: t('palette.badgeView'), onSelect: () => actions.openSplitRecent() };
  entries.push(
    { key: 'act-vertical-tabs', kind: 'action', title: t('vtabs.paletteToggleLayout'), subtitle: t('vtabs.layoutSub'), searchText: 'vertical horizontal tabs sidebar layout left', badge: t('palette.badgeView'), onSelect: () => actions.toggleTabLayout() },
    { key: 'act-compact-sidebar', kind: 'action', title: t('vtabs.paletteToggleCompact'), subtitle: t('vtabs.compactSub'), searchText: 'compact sidebar collapse rail hover zen arc', badge: t('palette.badgeView'), onSelect: () => actions.toggleCompactSidebar() },
    splitEntry,
  );
}

function appendNavigationActionEntries(actions: PaletteActions, entries: PaletteEntry[]): void {
  if ((actions.model.state.closed?.length ?? 0) > 0 || actions.reopenClosedLatest) {
    entries.push({
      key: 'act-reopen-closed',
      kind: 'action',
      title: t('palette.reopenClosed'),
      subtitle: t('palette.reopenClosedSub'),
      searchText: 'reopen restore closed tab undo ctrl+shift+t',
      badge: t('palette.badgeClosed'),
      onSelect: () => {
        if (actions.reopenClosedLatest) actions.reopenClosedLatest();
        else actions.reopenClosed(0);
      },
    });
  }
  if (actions.openBookmarks) {
    entries.push({ key: 'act-bookmarks', kind: 'action', title: t('palette.openBookmarks'), subtitle: t('palette.openBookmarksSub'), searchText: 'bookmarks favorites stars', badge: t('palette.badgeNav'), onSelect: () => actions.openBookmarks?.() });
  }
  if (actions.openHistory) {
    entries.push({ key: 'act-history', kind: 'action', title: t('palette.openHistory'), subtitle: t('palette.openHistorySub'), searchText: 'history visited pages ctrl+h', badge: t('palette.badgeNav'), onSelect: () => actions.openHistory?.() });
  }
}

function appendSystemActionEntries(actions: PaletteActions, entries: PaletteEntry[]): void {
  entries.push(
    { key: 'act-downloads', kind: 'action', title: t('palette.openDownloads'), subtitle: t('palette.openDownloadsSub'), searchText: 'downloads files saved ctrl+j', badge: t('palette.badgeView'), onSelect: () => actions.openDownloads() },
    { key: 'act-extensions', kind: 'action', title: t('ext.menuItem'), subtitle: t('ext.settingsSub'), searchText: 'extensions modules dlss neural rendering magma-nr plugins', badge: t('palette.badgeView'), onSelect: () => actions.openExtensions() },
    { key: 'act-suspend', kind: 'action', title: t('palette.suspendInactive'), subtitle: t('palette.suspendInactiveSub'), searchText: 'suspend freeze pause background tabs memory ram', badge: t('palette.badgeRam'), onSelect: () => actions.suspendInactiveTabs() },
    { key: 'act-memsaver', kind: 'action', title: t('palette.memorySaverToggle', { state: actions.memorySaverEnabled() ? t('settings.on') : t('settings.off') }), subtitle: t('palette.memorySaverSub'), searchText: 'memory saver auto suspend sleep ram toggle', badge: t('palette.badgeRam'), onSelect: () => actions.toggleMemorySaver() },
    { key: 'act-sleep-other', kind: 'action', title: t('palette.sleepOtherGroups'), subtitle: t('palette.sleepOtherGroupsSub'), searchText: 'sleep suspend hibernate other groups memory', badge: t('palette.badgeSleep'), onSelect: () => actions.sleepOtherGroups() },
    { key: 'act-theme', kind: 'action', title: t('palette.switchTheme', { theme: actions.themeLabel() }), subtitle: t('palette.switchThemeSub'), searchText: 'theme dark light auto appearance', badge: t('palette.badgeTheme'), onSelect: () => actions.cycleTheme() },
  );
}

function appendGlobalActionEntries(actions: PaletteActions, entries: PaletteEntry[]): void {
  appendLayoutActionEntries(actions, entries);
  appendNavigationActionEntries(actions, entries);
  entries.push({ key: 'act-overview', kind: 'action', title: t('palette.openOverview'), subtitle: t('palette.openOverviewSub'), searchText: 'overview tabs grid columns bulk manage', badge: t('palette.badgeView'), onSelect: () => actions.openOverview() });
  const dupeCount = actions.model.duplicateTabIds().length;
  if (dupeCount > 0) {
    entries.push({ key: 'act-dupes', kind: 'action', title: t('palette.closeDuplicates', { count: dupeCount }), subtitle: t('palette.closeDuplicatesSub'), searchText: 'close duplicates deduplicate tabs clean', badge: t('palette.badgeClean'), onSelect: () => { actions.closeDuplicates(); } });
  }
  appendSystemActionEntries(actions, entries);
}

export function buildPaletteEntries(actions: PaletteActions): PaletteEntry[] {
  const out: PaletteEntry[] = [];
  const seenUrls = new Set<string>();
  appendTabAndGroupEntries(actions, out, seenUrls);
  appendClosedEntries(actions, out);
  appendBookmarkEntries(actions, out, seenUrls);
  appendHistoryEntries(actions, out, seenUrls);
  appendCurrentTabCommands(actions, out);
  appendGroupActionEntries(actions, out);
  appendGlobalActionEntries(actions, out);
  return out;
}
