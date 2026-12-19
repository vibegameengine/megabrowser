import { t } from '../../i18n/i18n.tsx';
import {
  BOOKMARKS_BAR_FOLDER_ID, DEFAULT_IDENTITY_ID, DEFAULT_SETTINGS, GROUP_COLORS, OTHER_BOOKMARKS_FOLDER_ID, PRIVATE_IDENTITY_ID,
  type MbBookmark, type MbBookmarkFolder, type MbClosedTab, type MbGroup, type MbHistoryEntry, type MbIdentity,
  type MbSavedGroup, type MbSavedTab, type MbSettings, type MbState, type MbTab, type MbTabState, type MbWindowMeta,
} from './types.ts';
import {
  addBookmarkInState, clearHistoryRangeInState, createBookmarkFolderInState, defaultBookmarkFolders,
  deleteBookmarkFolderInState, findBookmarkInState, isDefaultBookmarkFolder, listBookmarksInState,
  normalizeUrlKey, recordHistoryInState, removeBookmarkByIdInState, removeHistoryEntryInState,
  renameBookmarkFolderInState, updateBookmarkInState, upgradeBookmarks,
} from './bookmarksModel.ts';

export {
  BOOKMARKS_BAR_FOLDER_ID, DEFAULT_IDENTITY_ID, DEFAULT_SETTINGS, GROUP_COLORS, OTHER_BOOKMARKS_FOLDER_ID, PRIVATE_IDENTITY_ID,
  isDefaultBookmarkFolder, type MbBookmark, type MbBookmarkFolder, type MbClosedTab, type MbGroup, type MbHistoryEntry,
  type MbIdentity, type MbSavedGroup, type MbSavedTab, type MbSettings, type MbState, type MbTab, type MbTabState, type MbWindowMeta,
};

const CLOSED_LIMIT = 50;

let counter = 0;
export function newId(prefix: string): string {
  counter += 1;
  return `${prefix}-${Date.now().toString(36)}-${counter.toString(36)}`;
}

function looseGroup(): MbGroup {
  return { id: newId('loose'), name: 'Tabs', color: GROUP_COLORS[7], identityId: DEFAULT_IDENTITY_ID, tabIds: [], activeTabId: null, collapsed: false, loose: true };
}

const SEARCH_URLS: Record<MbSettings['searchEngine'], string> = {
  yandex: 'https://yandex.ru/search/?text=',
  google: 'https://www.google.com/search?q=',
  bing: 'https://www.bing.com/search?q=',
  brave: 'https://search.brave.com/search?q=',
  duckduckgo: 'https://duckduckgo.com/?q=',
};

export function searchUrlFor(engine: MbSettings['searchEngine'], query: string): string {
  return `${SEARCH_URLS[engine] ?? SEARCH_URLS.duckduckgo}${encodeURIComponent(query)}`;
}

export function upgradeState(state: MbState): MbState {
  const seenTabs = new Set<string>();
  for (const group of state.groups) {
    group.collapsed ??= false;
    group.loose ??= false;
    group.tabIds = group.tabIds.filter((id) => !!state.tabs[id] && !seenTabs.has(id) && (seenTabs.add(id), true));
    if (group.activeTabId && !group.tabIds.includes(group.activeTabId)) group.activeTabId = group.tabIds[0] ?? null;
  }
  if (!state.groups.some((group) => group.loose)) state.groups.unshift(looseGroup());
  state.savedGroups ??= [];
  state.windows ??= {};
  upgradeBookmarks(state, newId);
  state.history ??= [];
  state.predictor ??= {};
  state.settings = { ...DEFAULT_SETTINGS, ...(state.settings ?? {}) };
  state.oobeCompleted ??= Object.keys(state.tabs).length > 0 || state.history.length > 0 || state.bookmarks.length > 0;
  return state;
}

export function initialState(): MbState {
  const group = looseGroup();
  return {
    version: 1,
    identities: [
      { id: DEFAULT_IDENTITY_ID, name: 'Default', color: '#7c3aed', isPrivate: false },
      { id: PRIVATE_IDENTITY_ID, name: 'Private', color: '#4b5563', isPrivate: true },
    ],
    groups: [group],
    savedGroups: [],
    windows: {},
    tabs: {},
    closed: [],
    bookmarks: [],
    bookmarkFolders: defaultBookmarkFolders(),
    history: [],
    activeGroupId: group.id,
    oobeCompleted: false,
    settings: { ...DEFAULT_SETTINGS },
  };
}

export class MbModel {
  private listeners = new Set<() => void>();

  constructor(public state: MbState, private readonly persist: (state: MbState) => void) {}

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  replace(state: MbState): void {
    this.state = state;
    for (const listener of this.listeners) listener();
  }

  private changed(): void {
    this.persist(this.state);
    for (const listener of this.listeners) listener();
  }

  identity(id: string | null): MbIdentity {
    return this.state.identities.find((identity) => identity.id === id) ?? this.state.identities[0];
  }

  group(id: string | null): MbGroup | undefined {
    return this.state.groups.find((group) => group.id === id);
  }

  tabsOf(group: MbGroup): MbTab[] {
    return group.tabIds.map((id) => this.state.tabs[id]).filter((tab): tab is MbTab => !!tab);
  }

  effectiveIdentity(tab: MbTab, group: MbGroup): MbIdentity {
    return this.identity(tab.identityId ?? group.identityId);
  }

  pageCount(): number {
    return Object.keys(this.state.tabs).length;
  }

  groupsInIdentity(identityId: string): MbGroup[] {
    return this.state.groups.filter(
      (group) => group.identityId === identityId || this.tabsOf(group).some((tab) => tab.identityId === identityId),
    );
  }

  tabsInIdentity(identityId: string): number {
    let count = 0;
    for (const group of this.state.groups) {
      for (const tab of this.tabsOf(group)) {
        if (this.effectiveIdentity(tab, group).id === identityId) count += 1;
      }
    }
    return count;
  }

  createIdentity(name: string, color: string): MbIdentity {
    const identity: MbIdentity = { id: newId('identity'), name, color, isPrivate: false };
    this.state.identities.push(identity);
    this.changed();
    return identity;
  }

  renameIdentity(id: string, name: string): void {
    const identity = this.state.identities.find((item) => item.id === id);
    if (!identity || !name) return;
    identity.name = name;
    this.changed();
  }

  setIdentityColor(id: string, color: string): void {
    const identity = this.state.identities.find((item) => item.id === id);
    if (!identity || !color) return;
    identity.color = color;
    this.changed();
  }

  deleteIdentity(id: string): void {
    if (id === DEFAULT_IDENTITY_ID || id === PRIVATE_IDENTITY_ID) return;
    this.state.identities = this.state.identities.filter((identity) => identity.id !== id);
    for (const group of this.state.groups) {
      if (group.identityId === id) group.identityId = DEFAULT_IDENTITY_ID;
    }
    for (const tab of Object.values(this.state.tabs)) {
      if (tab.identityId === id) tab.identityId = null;
    }
    this.state.history = this.state.history.filter((entry) => entry.identityId !== id);
    if (this.state.predictor) delete this.state.predictor[id];
    this.changed();
  }

  looseGroup(): MbGroup {
    return this.state.groups.find((group) => group.loose)!;
  }

  looseGroupFor(windowId: string, identityId: string): MbGroup {
    const exact = this.state.groups.find((g) => g.loose && g.windowId === windowId);
    if (exact) return exact;
    const legacy = windowId === '1' ? this.state.groups.find((g) => g.loose && !g.windowId) : undefined;
    if (legacy) { legacy.windowId = windowId; legacy.identityId = identityId; return legacy; }
    const created: MbGroup = { id: `loose-w${windowId}-${Date.now().toString(36)}`, name: 'Tabs', color: GROUP_COLORS[7], identityId, windowId, tabIds: [], activeTabId: null, collapsed: false, loose: true };
    this.state.groups.push(created);
    return created;
  }

  saveWindowGroups(windowId: string): void {
    for (const group of this.namedGroups()) if ((group.windowId ?? '1') === windowId && group.tabIds.length > 0) this.saveGroup(group.id, false);
  }

  namedGroups(): MbGroup[] {
    return this.state.groups.filter((group) => !group.loose);
  }

  groupOf(tabId: string): MbGroup | undefined {
    return this.state.groups.find((group) => group.tabIds.includes(tabId));
  }

  createGroup(name: string, identityId = DEFAULT_IDENTITY_ID, windowId?: string): MbGroup {
    const color = GROUP_COLORS[this.namedGroups().length % (GROUP_COLORS.length - 1)];
    const group: MbGroup = { id: newId('group'), name, color, identityId, windowId, tabIds: [], activeTabId: null, collapsed: false, loose: false };
    this.state.groups.push(group);
    this.state.activeGroupId = group.id;
    this.changed();
    return group;
  }

  registerWindow(windowId: string, name: string, identityId: string): void {
    this.state.windows ??= {};
    const prev = this.state.windows[windowId];
    if (prev && prev.name === name && prev.identityId === identityId && Date.now() - prev.lastSeen < 15_000) return;
    this.state.windows[windowId] = { id: windowId, name, identityId, lastSeen: Date.now() };
    this.persist(this.state);
  }

  windowLabel(windowId: string | undefined, currentWindowId: string): string {
    if (!windowId || windowId === currentWindowId) return t('app.thisWindow');
    return this.state.windows?.[windowId]?.name || t('app.windowName', { id: windowId });
  }

  saveGroup(groupId: string, closeAfter = false): MbSavedGroup | undefined {
    const group = this.group(groupId);
    if (!group || group.loose) return undefined;
    const tabs = this.tabsOf(group).map((t) => ({ url: t.url, title: t.title, icon: t.icon }));
    if (!tabs.length) return undefined;
    const activeIndex = group.activeTabId ? Math.max(0, group.tabIds.indexOf(group.activeTabId)) : 0;
    const saved: MbSavedGroup = {
      id: closeAfter ? group.id : newId('saved'),
      name: group.name,
      color: group.color,
      identityId: group.identityId,
      activeIndex,
      tabs,
      savedAt: Date.now(),
    };
    this.state.savedGroups ??= [];
    this.state.savedGroups = this.state.savedGroups.filter((g) => g.id !== saved.id);
    this.state.savedGroups.unshift(saved);
    if (closeAfter) {
      for (const tabId of group.tabIds) delete this.state.tabs[tabId];
      this.state.groups = this.state.groups.filter((item) => item.id !== groupId);
      if (this.state.activeGroupId === groupId) this.state.activeGroupId = this.looseGroup().id;
    }
    this.changed();
    return saved;
  }

  openSavedGroup(savedId: string, windowId: string, targetIdentityId?: string): MbGroup | undefined {
    const saved = this.state.savedGroups?.find((g) => g.id === savedId);
    if (!saved) {
      return this.group(savedId);
    }
    const existing = this.group(saved.id);
    if (existing) {
      this.state.activeGroupId = existing.id;
      this.changed();
      return existing;
    }
    const identityId = targetIdentityId ?? saved.identityId ?? DEFAULT_IDENTITY_ID;
    const isCrossProfile = identityId !== saved.identityId;
    const activeIdx = Math.min(Math.max(0, saved.activeIndex ?? 0), Math.max(0, saved.tabs.length - 1));
    const group: MbGroup = {
      id: isCrossProfile ? newId('group') : saved.id,
      name: saved.name,
      color: saved.color,
      identityId,
      windowId,
      tabIds: [],
      activeTabId: null,
      collapsed: false,
      loose: false,
    };
    for (let i = 0; i < saved.tabs.length; i += 1) {
      const item = saved.tabs[i];
      const tab: MbTab = {
        id: newId('tab'),
        url: item.url,
        title: item.title || item.url,
        icon: item.icon ?? null,
        identityId: null,
        state: i === activeIdx ? 'active' : 'sleeping',
        lastActive: Date.now(),
      };
      this.state.tabs[tab.id] = tab;
      group.tabIds.push(tab.id);
    }
    group.activeTabId = group.tabIds[activeIdx] ?? group.tabIds[0] ?? null;
    this.state.groups.push(group);
    if (!isCrossProfile) {
      this.state.savedGroups = this.state.savedGroups.filter((g) => g.id !== savedId);
    }
    this.state.activeGroupId = group.id;
    this.changed();
    return group;
  }

  deleteSavedGroup(savedId: string): void {
    this.state.savedGroups = (this.state.savedGroups ?? []).filter((g) => g.id !== savedId);
    this.changed();
  }

  renameSavedGroup(savedId: string, name: string): void {
    const trimmed = name.trim();
    const saved = this.state.savedGroups?.find((g) => g.id === savedId);
    if (!saved || !trimmed || saved.name === trimmed) return;
    saved.name = trimmed;
    this.changed();
  }

  moveGroupToWindow(groupId: string, targetWindowId: string): { ok: boolean; reason?: string } {
    const group = this.group(groupId);
    if (!group || group.loose) return { ok: false, reason: 'Group not found' };
    group.windowId = targetWindowId;
    this.changed();
    return { ok: true };
  }

  openLinksInProfile(
    links: { url: string; title: string; icon?: string | null }[],
    groupName: string,
    targetIdentityId: string,
    windowId: string,
  ): MbGroup | undefined {
    if (!links.length) return undefined;
    const color = GROUP_COLORS[this.namedGroups().length % (GROUP_COLORS.length - 1)];
    const group: MbGroup = {
      id: newId('group'),
      name: groupName,
      color,
      identityId: targetIdentityId,
      windowId,
      tabIds: [],
      activeTabId: null,
      collapsed: false,
      loose: false,
    };
    for (let i = 0; i < links.length; i += 1) {
      const item = links[i];
      const tab: MbTab = {
        id: newId('tab'),
        url: item.url,
        title: item.title || item.url,
        icon: item.icon ?? null,
        identityId: null,
        state: i === 0 ? 'active' : 'sleeping',
        lastActive: Date.now(),
      };
      this.state.tabs[tab.id] = tab;
      group.tabIds.push(tab.id);
    }
    group.activeTabId = group.tabIds[0] ?? null;
    this.state.groups.push(group);
    this.state.activeGroupId = group.id;
    this.changed();
    return group;
  }

  settings(): MbSettings {
    return { ...DEFAULT_SETTINGS, ...(this.state.settings ?? {}) };
  }

  updateSettings(patch: Partial<MbSettings>): void {
    this.state.settings = { ...this.settings(), ...patch };
    this.changed();
  }

  completeOobe(): void {
    this.state.oobeCompleted = true;
    this.changed();
  }

  groupTabs(tabIds: string[], name: string, into?: string): MbGroup | undefined {
    if (!tabIds.length) return undefined;
    const first = this.groupOf(tabIds[0]);
    let group = into ? this.group(into) : undefined;
    if (!group) {
      const color = GROUP_COLORS[this.namedGroups().length % (GROUP_COLORS.length - 1)];
      group = { id: newId('group'), name, color, identityId: first?.identityId ?? DEFAULT_IDENTITY_ID, tabIds: [], activeTabId: null, collapsed: false, loose: false };
      const at = first ? this.state.groups.indexOf(first) + 1 : this.state.groups.length;
      this.state.groups.splice(at, 0, group);
    }
    for (const tabId of tabIds) this.detach(tabId);
    group.tabIds.push(...tabIds);
    group.activeTabId = group.activeTabId ?? tabIds[0];
    this.pruneEmptyGroups();
    this.changed();
    return group;
  }

  ungroupTabs(tabIds: string[], targetLooseId?: string): void {
    const loose = (targetLooseId ? this.group(targetLooseId) : undefined) ?? this.looseGroup();
    const wasActive = tabIds.some((id) => this.groupOf(id)?.id === this.state.activeGroupId);
    for (const tabId of tabIds) this.detach(tabId);
    loose.tabIds.push(...tabIds);
    if (wasActive && tabIds[0]) {
      loose.activeTabId = tabIds[0];
      this.state.activeGroupId = loose.id;
    } else {
      loose.activeTabId = loose.activeTabId ?? tabIds[0] ?? null;
    }
    this.pruneEmptyGroups();
    this.changed();
  }

  private pruneEmptyGroups(): void {
    this.state.groups = this.state.groups.filter((group) => group.loose || group.tabIds.length > 0);
    if (!this.group(this.state.activeGroupId)) this.state.activeGroupId = this.looseGroup().id;
  }

  toggleCollapsed(groupId: string): void {
    const group = this.group(groupId);
    if (!group || group.loose) return;
    group.collapsed = !group.collapsed;
    this.changed();
  }

  private detach(tabId: string): void {
    const from = this.groupOf(tabId);
    if (!from) return;
    from.tabIds = from.tabIds.filter((id) => id !== tabId);
    if (from.activeTabId === tabId) from.activeTabId = from.tabIds[0] ?? null;
  }

  renameGroup(id: string, name: string): void {
    const trimmed = name.trim();
    const group = this.group(id);
    if (!group || group.loose || !trimmed || group.name === trimmed) return;
    group.name = trimmed;
    this.changed();
  }

  setGroupColor(id: string, color: string): void {
    const group = this.group(id);
    if (!group || group.loose || !color) return;
    group.color = color;
    this.changed();
  }

  sleepTab(tabId: string): boolean {
    const tab = this.state.tabs[tabId];
    if (!tab || tab.state === 'sleeping') return false;
    tab.state = 'sleeping';
    this.changed();
    return true;
  }

  sleepGroup(groupId: string): string[] {
    const group = this.group(groupId);
    if (!group) return [];
    const slept: string[] = [];
    for (const tab of this.tabsOf(group)) {
      if (tab.state !== 'sleeping') {
        tab.state = 'sleeping';
        slept.push(tab.id);
      }
    }
    if (slept.length) this.changed();
    return slept;
  }

  sleepOtherGroups(exceptGroupId: string | null): string[] {
    const slept: string[] = [];
    for (const group of this.state.groups) {
      if (group.id === exceptGroupId) continue;
      for (const tab of this.tabsOf(group)) {
        if (tab.state !== 'sleeping') {
          tab.state = 'sleeping';
          slept.push(tab.id);
        }
      }
    }
    if (slept.length) this.changed();
    return slept;
  }

  findTabByUrl(url: string, excludeTabId?: string, includePrivate = false): { group: MbGroup; tab: MbTab } | undefined {
    const target = normalizeUrlKey(url);
    if (!target) return undefined;
    for (const group of this.state.groups) {
      for (const tab of this.tabsOf(group)) {
        if (!includePrivate && this.effectiveIdentity(tab, group).isPrivate) continue;
        if (tab.id !== excludeTabId && normalizeUrlKey(tab.url) === target) return { group, tab };
      }
    }
    return undefined;
  }

  duplicateTabIds(includePrivate = false): string[] {
    const seen = new Set<string>();
    const dupes: string[] = [];
    for (const group of this.state.groups) {
      for (const tab of this.tabsOf(group)) {
        if (!includePrivate && this.effectiveIdentity(tab, group).isPrivate) continue;
        const key = normalizeUrlKey(tab.url);
        if (seen.has(key)) dupes.push(tab.id);
        else seen.add(key);
      }
    }
    return dupes;
  }

  setGroupIdentity(id: string, identityId: string): void {
    const group = this.group(id);
    if (!group) return;
    group.identityId = identityId;
    this.changed();
  }

  deleteGroup(id: string): void {
    const group = this.group(id);
    if (!group || group.loose) return;
    for (const tab of this.tabsOf(group)) this.rememberClosed(tab, group);
    for (const tabId of group.tabIds) delete this.state.tabs[tabId];
    this.state.groups = this.state.groups.filter((item) => item.id !== id);
    if (this.state.activeGroupId === id) this.state.activeGroupId = this.state.groups[0]?.id ?? null;
    this.changed();
  }

  activateGroup(id: string): void {
    if (!this.group(id)) return;
    this.state.activeGroupId = id;
    this.changed();
  }

  openTab(groupId: string, url: string, identityId: string | null = null, activate = true): MbTab | undefined {
    const group = this.group(groupId);
    if (!group) return undefined;
    const tab: MbTab = { id: newId('tab'), url, title: url, icon: null, identityId, state: activate ? 'active' : 'loaded', lastActive: Date.now() };
    this.state.tabs[tab.id] = tab;
    group.tabIds.push(tab.id);
    if (activate) this.activate(group, tab);
    else if (!group.activeTabId) group.activeTabId = tab.id;
    this.changed();
    return tab;
  }

  openTabWithId(groupId: string, tabId: string, url: string): MbTab | undefined {
    const group = this.group(groupId);
    if (!group) return undefined;
    this.detach(tabId);
    const tab: MbTab = { id: tabId, url, title: url, icon: null, identityId: null, state: 'active', lastActive: Date.now() };
    this.state.tabs[tab.id] = tab;
    group.tabIds.push(tab.id);
    this.activate(group, tab);
    this.changed();
    return tab;
  }

  openTabAfter(afterTabId: string, url: string, activate: boolean): MbTab | undefined {
    const group = this.groupOf(afterTabId);
    const opener = this.state.tabs[afterTabId];
    if (!group || !opener) return undefined;
    const tab: MbTab = { id: newId('tab'), url, title: url, icon: null, identityId: opener.identityId, state: activate ? 'active' : 'loaded', lastActive: Date.now() };
    this.state.tabs[tab.id] = tab;
    let insertAt = group.tabIds.indexOf(afterTabId) + 1;
    if (opener.pinned) {
      while (insertAt < group.tabIds.length && this.state.tabs[group.tabIds[insertAt]]?.pinned) insertAt += 1;
    }
    group.tabIds.splice(insertAt, 0, tab.id);
    if (activate) this.activate(group, tab);
    this.changed();
    return tab;
  }

  moveTabBy(tabId: string, delta: number): void {
    const group = this.groupOf(tabId);
    if (!group) return;
    const from = group.tabIds.indexOf(tabId);
    const to = from + delta;
    if (to < 0 || to >= group.tabIds.length) return;
    group.tabIds.splice(from, 1);
    group.tabIds.splice(to, 0, tabId);
    this.changed();
  }

  reopenLastClosed(): MbTab | undefined {
    if (!this.state.closed.length) return undefined;
    const id = this.state.closed[0].tab.id;
    this.reopenClosed(0);
    return this.state.tabs[id];
  }

  activateTab(groupId: string, tabId: string): void {
    const group = this.group(groupId);
    const tab = this.state.tabs[tabId];
    if (!group || !tab || !group.tabIds.includes(tabId)) return;
    this.activate(group, tab);
    this.changed();
  }

  private activate(group: MbGroup, tab: MbTab): void {
    const previous = group.activeTabId ? this.state.tabs[group.activeTabId] : undefined;
    if (previous && previous !== tab && previous.state === 'active') previous.state = 'loaded';
    tab.state = 'active';
    tab.lastActive = Date.now();
    group.activeTabId = tab.id;
    this.state.activeGroupId = group.id;
  }

  closeTab(groupId: string, tabId: string): void {
    const group = this.group(groupId);
    const tab = this.state.tabs[tabId];
    if (!group || !tab) return;
    const index = group.tabIds.indexOf(tabId);
    group.tabIds = group.tabIds.filter((id) => id !== tabId);
    delete this.state.tabs[tabId];
    this.rememberClosed(tab, group);
    if (group.activeTabId === tabId) {
      const next = group.tabIds[Math.min(index, group.tabIds.length - 1)];
      group.activeTabId = next ?? null;
      if (next) this.state.tabs[next].state = 'active';
    }
    this.changed();
  }

  setTabIdentity(tabId: string, identityId: string | null): void {
    const tab = this.state.tabs[tabId];
    if (!tab) return;
    tab.identityId = identityId;
    this.changed();
  }

  setTabMuted(tabId: string, muted: boolean): void {
    const tab = this.state.tabs[tabId];
    if (!tab || !!tab.muted === muted) return;
    tab.muted = muted;
    this.changed();
  }

  setTabPinned(tabId: string, pinned: boolean): void {
    const group = this.groupOf(tabId);
    const tab = this.state.tabs[tabId];
    if (!group || !tab || !!tab.pinned === pinned) return;
    tab.pinned = pinned;
    const idx = group.tabIds.indexOf(tabId);
    if (idx >= 0) {
      group.tabIds.splice(idx, 1);
      let target = 0;
      while (target < group.tabIds.length && this.state.tabs[group.tabIds[target]]?.pinned) target += 1;
      group.tabIds.splice(target, 0, tabId);
    }
    this.changed();
  }

  placeTab(tabId: string, toGroupId: string, index: number): void {
    const to = this.group(toGroupId);
    const from = this.groupOf(tabId);
    if (!to || !from) return;
    const before = from.tabIds.indexOf(tabId);
    from.tabIds.splice(before, 1);
    if (from !== to && from.activeTabId === tabId) from.activeTabId = from.tabIds[0] ?? null;
    const at = Math.max(0, Math.min(index, to.tabIds.length));
    to.tabIds.splice(at, 0, tabId);
    if (from !== to) to.activeTabId = tabId;
    if (from === to && at === before) return;
    this.changed();
  }

  moveTab(tabId: string, toGroupId: string): void {
    const to = this.group(toGroupId);
    const from = this.state.groups.find((group) => group.tabIds.includes(tabId));
    if (!to || !from || from === to) return;
    from.tabIds = from.tabIds.filter((id) => id !== tabId);
    if (from.activeTabId === tabId) from.activeTabId = from.tabIds[0] ?? null;
    to.tabIds.push(tabId);
    this.changed();
  }
  updateTab(tabId: string, update: Partial<Pick<MbTab, 'url' | 'title' | 'icon' | 'identityId'>>): void {
    const tab = this.state.tabs[tabId];
    if (!tab) return;
    Object.assign(tab, update);
    this.changed();
  }
  reopenClosed(index: number): void {
    const closed = this.state.closed[index];
    if (!closed) return;
    this.state.closed.splice(index, 1);
    const group = this.group(closed.groupId) ?? this.looseGroup();
    const tab: MbTab = { ...closed.tab, state: 'active', lastActive: Date.now() };
    this.state.tabs[tab.id] = tab;
    group.tabIds.push(tab.id);
    this.activate(group, tab);
    this.changed();
  }
  isBookmarked(url: string): boolean {
    const key = normalizeUrlKey(url);
    return !!key && this.state.bookmarks.some((bm) => normalizeUrlKey(bm.url) === key);
  }
  findBookmark(urlOrId: string): MbBookmark | undefined { return findBookmarkInState(this.state, urlOrId); }
  addBookmark(url: string, title: string, folderId?: string, icon: string | null = null): MbBookmark | undefined {
    const saved = addBookmarkInState(this.state, { url, title, icon, folderId }, newId);
    if (saved) this.changed();
    return saved;
  }
  updateBookmark(idOrUrl: string, patch: Partial<Pick<MbBookmark, 'url' | 'title' | 'icon' | 'folderId'>>): MbBookmark | undefined {
    const updated = updateBookmarkInState(this.state, idOrUrl, patch);
    if (updated) this.changed();
    return updated;
  }
  removeBookmarkById(idOrUrl: string): boolean {
    const removed = removeBookmarkByIdInState(this.state, idOrUrl);
    if (removed) this.changed();
    return removed;
  }
  toggleBookmark(url: string, title: string, icon: string | null = null): boolean {
    if (!normalizeUrlKey(url)) return false;
    if (removeBookmarkByIdInState(this.state, url)) { this.changed(); return false; }
    addBookmarkInState(this.state, { url, title, icon, folderId: BOOKMARKS_BAR_FOLDER_ID }, newId);
    this.changed();
    return true;
  }
  bookmarkFolders(): MbBookmarkFolder[] {
    upgradeBookmarks(this.state, newId);
    return this.state.bookmarkFolders ?? defaultBookmarkFolders();
  }
  createBookmarkFolder(name: string, parentId?: string): MbBookmarkFolder | undefined {
    const folder = createBookmarkFolderInState(this.state, name, newId, parentId);
    if (folder) this.changed();
    return folder;
  }
  renameBookmarkFolder(id: string, name: string): boolean {
    const ok = renameBookmarkFolderInState(this.state, id, name);
    if (ok) this.changed();
    return ok;
  }
  deleteBookmarkFolder(id: string): boolean {
    const ok = deleteBookmarkFolderInState(this.state, id);
    if (ok) this.changed();
    return ok;
  }
  listBookmarks(folderId?: string, query?: string): MbBookmark[] { return listBookmarksInState(this.state, folderId, query); }
  recordHistory(url: string, title: string, icon: string | null = null, identityId?: string): void {
    if (recordHistoryInState(this.state, { url, title, icon, identityId })) this.persist(this.state);
  }
  clearHistoryRange(sinceMs: number): number {
    const count = clearHistoryRangeInState(this.state, sinceMs);
    if (count > 0) this.changed();
    return count;
  }
  removeHistoryEntry(url: string, visitedAt?: number): boolean {
    const removed = removeHistoryEntryInState(this.state, url, visitedAt);
    if (removed) this.changed();
    return removed;
  }

  persistNow(): void { this.persist(this.state); }

  private rememberClosed(tab: MbTab, group: MbGroup): void {
    if (this.effectiveIdentity(tab, group).isPrivate) return;
    this.state.closed.unshift({ tab: { ...tab, state: 'sleeping' }, groupId: group.id, groupName: group.name, closedAt: Date.now() });
    this.state.closed.length = Math.min(this.state.closed.length, CLOSED_LIMIT);
  }
}

export function privateInitialState(): MbState {
  const base = initialState();
  base.identities = [{ id: PRIVATE_IDENTITY_ID, name: 'Private', color: '#6b7280', isPrivate: true }];
  base.groups = [
    {
      id: 'grp-private',
      name: 'Private',
      color: '#6b7280',
      identityId: PRIVATE_IDENTITY_ID,
      tabIds: [],
      activeTabId: null,
      collapsed: false,
      loose: true,
    },
  ];
  base.activeGroupId = 'grp-private';
  base.savedGroups = [];
  base.windows = {};
  base.tabs = {};
  base.closed = [];
  base.history = [];
  base.oobeCompleted = true;
  return base;
}
