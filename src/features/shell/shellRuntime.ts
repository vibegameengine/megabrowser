import type { FindState } from '../find-in-page/FindBar.tsx';
import { NEWTAB_URL } from '../../shared/lib/url.ts';
import type { ThemeMode } from '../../shared/config/ui.ts';
import { MbHostLink, type MbPageState } from '../../shared/api/hostLink.ts';
import { setLocaleMode as applyLocaleMode, t } from '../../i18n/i18n.tsx';
import type { LocaleMode } from '../../i18n/types.ts';
import { BUILT_IN_LAYERS, compileKeymap, findBinding, modsOf, parseUserLayers, resolveLayers, type KeyContext, type Keymap } from '../../shared/lib/keymap.ts';
import { LoadingSpinnerDelay } from '../../shared/lib/loadingDelay.ts';
import { DEFAULT_IDENTITY_ID, MbModel, PRIVATE_IDENTITY_ID, privateInitialState, searchUrlFor, type MbGroup, type MbIdentity, type MbTab } from '../../entities/browser/model.ts';
import { loadState, saveState } from '../../entities/browser/storage.ts';
import { TabImposterController } from '../../shared/lib/tabImposter.ts';
import { isAllowedNavigationUrl } from '../../shared/lib/url.ts';
import { bindOverlayHost, closeActiveOverlay, copyUrlToClipboard, setTabOverlay, showToastBanner } from '../../shared/ui/overlayStore.ts';
import { ALL_COMMANDS } from './shellCommands.ts';
import { runShellCommand } from './shellCommandContext.ts';
import { DevToolsController } from '../devtools/devtoolsState.ts';
import { GlanceController } from '../glance/glanceState.ts';
import { SplitViewController } from '../split-view/splitState.ts';
import { TabSwitcherController } from '../tab-switcher/switcherStore.ts';
import { ShellDownloads } from '../downloads/shellDownloads.ts';
import { ExtensionsController } from '../extensions/extensionsStore.ts';
import { syncWindowTabsToCdp } from './cdpTabSync.ts';
import { dispatchHostEvent, initShellStartup, sweepShellIdleTabs } from './shellHostEvents.ts';
import { clearIdentityDataInShell, closeDuplicatesInShell, closeTabInShell, detachTabInShell, ensureWindowHasTabInShell, finalizeCloseTabInShell, openAddressInShell, retryTabInShell, sleepGroupInShell, sleepOtherGroupsInShell, sleepTabInShell, suspendInactiveTabsInShell, switchLiveTabProfileInShell } from '../tabs/shellTabActions.ts';
import { isSiteMuted } from '../tabs/mutedSites.ts';
import type { BookmarkPopoverState } from './shellNavigation.ts';

export type ShellView =
  | { kind: 'groups'; selectedId: string | null; query: string }
  | { kind: 'group'; groupId: string }
  | { kind: 'settings' }
  | { kind: 'oobe' }
  | { kind: 'overview' }
  | { kind: 'downloads' }
  | { kind: 'extensions'; tab: 'modules' | 'web'; detailId: string | null }
  | { kind: 'bookmarks' }
  | { kind: 'history' };

const THEME_KEY = 'megabrowser.theme';
const MEMORY_SAVER_KEY = 'megabrowser.memorySaver';

export class ShellRuntime {
  readonly host: MbHostLink;
  readonly model: MbModel;
  readonly currentWindowId: string;
  readonly privateWindow: boolean;
  readonly embedded: boolean;
  readonly downloads: ShellDownloads;
  readonly extensions: ExtensionsController;
  readonly devtools: DevToolsController;
  readonly glance: GlanceController;
  readonly split: SplitViewController;
  readonly tabSwitcher = new TabSwitcherController();
  readonly loadingDelay: LoadingSpinnerDelay;
  readonly imposter: TabImposterController;
  readonly pageStates = new Map<string, MbPageState>();
  readonly pendingLoads = new Set<string>();
  readonly troubled = new Map<string, 'crashed' | 'hung'>();
  readonly waiting = new Set<string>();
  readonly suspended = new Set<string>();
  readonly closingTabs = new Set<string>();
  readonly selected = new Set<string>();
  readonly finds = new Map<string, FindState>();
  readonly newTabTargets = new Map<string, string>();
  readonly newTabDrafts = new Map<string, string>();

  windowIdentityId: string;
  pinnedGroupId: string | null;
  pendingNewTabIdentityId: string | null = null;
  themeMode: ThemeMode;
  memorySaver: boolean;
  windowMaximized = false;
  view: ShellView = { kind: 'groups', selectedId: null, query: '' };
  paletteOpen = false;
  paletteInitialQuery = '';
  bookmarkPopover: BookmarkPopoverState | null = null;
  findFocusNonce = 0;
  dragMoved = false;
  selectionAnchor: string | null = null;
  keymap: Keymap = resolveLayers(BUILT_IN_LAYERS, ALL_COMMANDS);

  private lastFindText = '';
  private historyRequest: { tab: string; direction: -1 | 1 } | null = null;
  private version = 0;
  private readonly listeners = new Set<() => void>();

  constructor(host: MbHostLink, initialState: Awaited<ReturnType<typeof loadState>> | null) {
    this.host = host;
    const params = new URLSearchParams(location.search);
    this.currentWindowId = params.get('window') ?? '1';
    this.privateWindow = params.get('private') === '1';
    this.embedded = params.has('embedded');
    this.windowIdentityId = params.get('identity') ?? (this.privateWindow ? PRIVATE_IDENTITY_ID : DEFAULT_IDENTITY_ID);
    this.pinnedGroupId = params.get('group');
    this.themeMode = (localStorage.getItem(THEME_KEY) as ThemeMode | null) ?? 'auto';
    this.memorySaver = localStorage.getItem(MEMORY_SAVER_KEY) !== 'off';
    this.applyTheme();
    bindOverlayHost((want, rect) => this.host.overlay(want, rect), () => this.host.focusShell());
    this.model = this.privateWindow
      ? new MbModel(privateInitialState(), () => undefined)
      : new MbModel(initialState!, (state) => saveState(this.host, state));
    this.downloads = new ShellDownloads({ host: this.host, getIdentityId: () => this.windowIdentityId, isPrivate: () => this.privateWindow, onUpdate: () => this.emit(), onCopyUrl: (url) => this.copyUrl(url), onToast: (msg) => this.showToast(msg) });
    this.extensions = new ExtensionsController({ host: this.host, getIdentityId: () => this.windowIdentityId, onUpdate: () => this.emit() });
    this.devtools = new DevToolsController(() => this.emit());
    this.glance = new GlanceController(() => this.emit());
    this.split = new SplitViewController(() => this.emit());
    this.loadingDelay = new LoadingSpinnerDelay((tabId) => { if (this.currentTab()?.tab.id === tabId) this.emit(); });
    this.imposter = new TabImposterController(this.host, () => this.emit());
    void this.imposter.hydrate();
    initShellStartup(this, params);
    this.model.subscribe(() => this.emit());
    if (this.host.available) {
      this.host.listen((ev) => dispatchHostEvent(this, ev));
      void this.loadKeymap();
      void this.downloads.refresh();
      void this.extensions.refresh();
    }
    window.setInterval(() => sweepShellIdleTabs(this), 30_000);
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getVersion = (): number => this.version;

  emit(): void {
    this.version += 1;
    for (const fn of this.listeners) fn();
  }

  applyTheme(): void {
    if (this.themeMode === 'auto') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = this.themeMode;
  }

  setThemeMode(mode: ThemeMode): void {
    this.themeMode = mode;
    localStorage.setItem(THEME_KEY, mode);
    this.model.updateSettings({ theme: mode });
    this.applyTheme();
    this.emit();
  }

  cycleTheme(): void {
    this.setThemeMode(this.themeMode === 'auto' ? 'dark' : this.themeMode === 'dark' ? 'light' : 'auto');
  }

  themeLabel(): string {
    return this.themeMode === 'dark'
      ? t('settings.themeDark')
      : this.themeMode === 'light'
        ? t('settings.themeLight')
        : t('settings.themeAuto');
  }

  setLocale(mode: LocaleMode): void {
    applyLocaleMode(mode);
    this.model.updateSettings({ locale: mode });
    this.emit();
  }

  copyUrl(url: string): void {
    if (url) copyUrlToClipboard(url);
  }

  showToast(message: string, undo?: () => void): void {
    const inBarOnly = this.embedded && this.view.kind === 'group' && !this.isNewTab(this.currentTab()?.tab);
    showToastBanner(message, inBarOnly, undo);
  }

  setView(next: ShellView): void {
    this.view = next;
    this.emit();
  }

  isNewTab(tab: MbTab | undefined): boolean {
    return !!tab && tab.url === NEWTAB_URL;
  }

  activeTabOf(group: MbGroup | undefined): MbTab | undefined {
    return group?.activeTabId ? this.model.state.tabs[group.activeTabId] : undefined;
  }

  currentTab(): { group: MbGroup; tab: MbTab } | undefined {
    if (this.view.kind !== 'group') return undefined;
    const group = this.model.group(this.view.groupId);
    const tab = this.activeTabOf(group);
    return group && tab ? { group, tab } : undefined;
  }

  bindingFor(contexts: readonly KeyContext[], device: 'key' | 'click', code: string, event: KeyboardEvent | MouseEvent): string | undefined {
    return findBinding(this.keymap, contexts, device, code, modsOf(event))?.command;
  }

  async loadKeymap(): Promise<void> {
    try {
      const user = await this.host.userKeymap();
      this.keymap = resolveLayers([...BUILT_IN_LAYERS, ...parseUserLayers(user)], ALL_COMMANDS);
    } catch (error) {
      console.warn(`keymap: user layers not loaded: ${(error as Error).message}`);
      this.keymap = resolveLayers(BUILT_IN_LAYERS, ALL_COMMANDS);
    }
    for (const problem of this.keymap.problems) console.warn(`keymap: ${problem}`);
    this.host.publishKeymap(compileKeymap(this.keymap));
  }

  normalizeAddress = (text: string): string => {
    const value = text.trim();
    if (isAllowedNavigationUrl(value, true)) return value;
    if (/^[^\s]+\.[^\s]{2,}(\/.*)?$/.test(value) && !/^[a-z][a-z0-9+.-]*:/i.test(value)) return `https://${value}`;
    return searchUrlFor(this.model.settings().searchEngine, value);
  };

  stripOrder(): string[] {
    return this.model.state.groups.flatMap((group) => (group.collapsed ? [] : group.tabIds));
  }

  visibleStripGroups(): MbGroup[] {
    if (this.pinnedGroupId) {
      const pinned = this.model.group(this.pinnedGroupId);
      if (pinned) return [pinned];
    }
    const all = this.model.state.groups.filter((g) => (!g.windowId && this.currentWindowId === '1') || g.windowId === this.currentWindowId);
    return [...all.filter((g) => !g.loose), ...all.filter((g) => g.loose)];
  }

  looseGroupForWindow(): MbGroup {
    const identityId = this.privateWindow ? PRIVATE_IDENTITY_ID : this.windowIdentityId;
    return this.model.looseGroupFor(this.currentWindowId, identityId);
  }

  targetGroup(): MbGroup {
    if (this.pinnedGroupId) {
      const pinned = this.model.group(this.pinnedGroupId);
      if (pinned) return pinned;
    }
    const active = this.model.group(this.model.state.activeGroupId);
    if (!this.privateWindow) return active ?? this.looseGroupForWindow();
    if (active?.identityId === PRIVATE_IDENTITY_ID) return active;
    return this.looseGroupForWindow();
  }

  wakeTab(tabId: string): void {
    if (this.suspended.delete(tabId)) {
      this.imposter.beginWake(tabId, 'suspend');
      this.host.suspend(tabId, false);
    } else if (!this.host.isStarted(tabId) && !this.imposter.isWaking(tabId)) {
      this.imposter.beginWake(tabId, 'sleep');
    }
  }

  selectTab(tabId: string | undefined): void {
    if (!tabId) return;
    const group = this.model.groupOf(tabId);
    if (!group) return;
    const hadSelected = this.selected.size > 0;
    this.wakeTab(tabId);
    this.selected.clear();
    this.selectionAnchor = tabId;
    this.model.activateTab(group.id, tabId);
    this.setView({ kind: 'group', groupId: group.id });
    if (hadSelected) this.emit();
  }

  newTab(identityId: string | null = null): void {
    const group = this.looseGroupForWindow();
    const targetId = identityId ?? this.windowIdentityId;
    const explicitId = targetId !== group.identityId ? targetId : null;
    const opened = this.model.openTab(group.id, NEWTAB_URL, explicitId);
    if (opened) {
      this.model.updateTab(opened.id, { title: t('app.newTab') });
      this.newTabTargets.set(opened.id, targetId);
      this.newTabDrafts.set(opened.id, '');
    }
    this.setView({ kind: 'group', groupId: group.id });
    window.requestAnimationFrame(() => {
      const input = document.querySelector<HTMLInputElement>('.newtab-input') ?? document.querySelector<HTMLInputElement>('.address');
      if (input) { this.host.focusShell(); input.focus(); input.select(); }
    });
  }

  focusAddress(): void {
    const input = document.querySelector<HTMLInputElement>('.address');
    if (!input) return;
    this.host.focusShell();
    input.focus();
    input.select();
  }

  markTabLoading(tabId: string): void {
    this.pendingLoads.add(tabId);
    this.loadingDelay.start(tabId, true);
    const prev = this.pageStates.get(tabId);
    if (prev) this.pageStates.set(tabId, { ...prev, loading: true, error: '', hasContent: false });
  }

  stopTab(tabId: string): void {
    this.pendingLoads.delete(tabId);
    this.loadingDelay.markStopped(tabId);
    this.imposter.cancelWake(tabId);
    const prev = this.pageStates.get(tabId);
    if (prev) this.pageStates.set(tabId, { ...prev, loading: false, error: '' });
    this.host.page(tabId, 'stop');
    this.emit();
  }

  retryTab(tab: MbTab, bypassCache = false): void { retryTabInShell(this, tab, bypassCache); }

  restartTab(tab: MbTab): void { this.troubled.delete(tab.id); this.markTabLoading(tab.id); this.emit(); }

  releaseTabRuntime(tabId: string, keepSnapshot = false): void {
    this.suspended.delete(tabId);
    this.closingTabs.delete(tabId);
    this.pageStates.delete(tabId);
    this.pendingLoads.delete(tabId);
    this.loadingDelay.release(tabId);
    if (keepSnapshot) this.imposter.cancelWake(tabId);
    else this.imposter.forget(tabId, true);
    this.host.close(tabId, keepSnapshot);
  }

  closeTab(group: MbGroup, tab: MbTab): void { closeTabInShell(this, group, tab); }

  finalizeCloseTab(group: MbGroup, tab: MbTab, closeIfEmpty = false): void { finalizeCloseTabInShell(this, group, tab, closeIfEmpty); }

  ensureWindowHasTab(): void { ensureWindowHasTabInShell(this); }

  closeCurrentWindow(trigger?: HTMLElement | null): void {
    if (this.privateWindow) {
      void this.downloads.confirmClosePrivateWindow(trigger).then((ok) => { if (ok) this.host.window('close'); });
      return;
    }
    if (this.model.settings().startupBehavior === 'last-session') this.model.saveWindowGroups(this.currentWindowId);
    this.host.window('close');
  }

  openDownloadsView(): void {
    this.downloads.closePopover(false);
    this.setView({ kind: 'downloads' });
    void this.downloads.refresh();
  }

  openExtensionsView(tab: 'modules' | 'web' = 'modules', detailId: string | null = null): void {
    this.downloads.closePopover(false);
    this.setView({ kind: 'extensions', tab, detailId });
    void this.extensions.refresh();
  }

  openAddress(text: string, explicitTargetIdentityId?: string): void { openAddressInShell(this, text, explicitTargetIdentityId); }

  openAddressInNewTab(text: string): void {
    const group = this.privateWindow ? this.targetGroup() : this.model.group(this.model.state.activeGroupId) ?? this.model.looseGroup();
    const explicitId = this.windowIdentityId !== group.identityId ? this.windowIdentityId : null;
    const opened = this.model.openTab(group.id, this.normalizeAddress(text), explicitId);
    if (opened) this.markTabLoading(opened.id);
    this.setView({ kind: 'group', groupId: group.id });
  }

  suspendInactiveTabs(): void { suspendInactiveTabsInShell(this); }
  toggleMemorySaver(): void { this.memorySaver = !this.memorySaver; localStorage.setItem(MEMORY_SAVER_KEY, this.memorySaver ? 'on' : 'off'); this.emit(); }
  sleepTab(group: MbGroup, tab: MbTab): void { sleepTabInShell(this, group, tab); }
  sleepGroup(groupId: string): void { sleepGroupInShell(this, groupId); }
  sleepOtherGroups(): void { sleepOtherGroupsInShell(this); }
  closeDuplicates(): number { return closeDuplicatesInShell(this); }
  openGroupInWindow(group: MbGroup): void {
    const id = this.model.identity(group.identityId);
    this.host.openWindow({ group: group.id, identity: id.id, private: id.isPrivate });
  }
  detachTab(tabId: string, screenX?: number, screenY?: number): void { detachTabInShell(this, tabId, screenX, screenY); }
  clearIdentityData(identity: MbIdentity): void { clearIdentityDataInShell(this, identity); }

  setWindowIdentity(id: string): void {
    this.windowIdentityId = id;
    const cur = this.currentTab();
    if (cur && this.isNewTab(cur.tab)) {
      this.newTabTargets.set(cur.tab.id, id);
    }
    this.host.setIdentity(id);
    this.model.registerWindow(this.currentWindowId, t('app.windowName', { id: this.currentWindowId }), id);
    void this.downloads.refresh();
    this.emit();
  }

  activeLiveTab(): { group: MbGroup; tab: MbTab } | undefined {
    const cur = this.currentTab();
    return cur && !this.isNewTab(cur.tab) && cur.tab.url && cur.tab.url !== 'about:blank' ? cur : undefined;
  }

  switchLiveTabProfile(identityId: string): void { switchLiveTabProfileInShell(this, identityId); }

  requestHistory(tab: MbTab, direction: -1 | 1): void { this.historyRequest = { tab: tab.id, direction }; this.host.requestHistory(tab.id); }
  consumeHistoryRequest(): { tab: string; direction: -1 | 1 } | null { const req = this.historyRequest; this.historyRequest = null; return req; }

  findStateOf(tabId: string): FindState {
    let state = this.finds.get(tabId);
    if (!state) { state = { open: false, text: this.lastFindText, found: true, current: 0, total: 0 }; this.finds.set(tabId, state); }
    return state;
  }

  openFind(tabId: string): void { this.findStateOf(tabId).open = true; this.findFocusNonce += 1; this.emit(); }

  runFind(tabId: string, backwards: boolean): void {
    const state = this.findStateOf(tabId);
    this.lastFindText = state.text;
    if (!state.text) { state.found = true; state.current = 0; state.total = 0; this.host.find(tabId, { text: '', close: true }); this.emit(); return; }
    this.host.find(tabId, { text: state.text, backwards });
    this.emit();
  }

  findAgain(tabId: string, backwards: boolean): void {
    const state = this.findStateOf(tabId);
    if (!state.open) { state.open = true; this.findFocusNonce += 1; this.emit(); }
    this.runFind(tabId, backwards);
  }

  closeFind(tabId: string): void {
    const state = this.finds.get(tabId);
    if (!state?.open) return;
    state.open = false;
    this.host.find(tabId, { text: '', close: true });
    this.emit();
  }

  togglePalette(initialQuery = ''): void {
    this.paletteOpen = !this.paletteOpen;
    if (this.paletteOpen) {
      closeActiveOverlay();
      this.paletteInitialQuery = initialQuery;
    }
    this.emit();
  }

  runCommand(command: string, target?: { group: MbGroup; tab: MbTab }): void {
    runShellCommand(this, command, target);
  }

  computeEmbeddedView(): { group?: MbGroup; tab?: MbTab; blocked: boolean; trouble?: 'crashed' | 'hung'; embeddedPanel: ReturnType<TabImposterController['resolveEmbeddedPanel']> | null; loadError: string; isInternalBlank: boolean } {
    const viewed = this.view.kind === 'group' ? this.model.group(this.view.groupId) : undefined;
    const viewedEmpty = !viewed || viewed.tabIds.filter((id) => !this.closingTabs.has(id)).length === 0;
    if (this.view.kind === 'group' && (viewedEmpty || (viewed.windowId && viewed.windowId !== this.currentWindowId))) {
      const local = this.model.state.groups.find(
        (g) => (!g.windowId || g.windowId === this.currentWindowId) && g.tabIds.some((id) => !this.closingTabs.has(id)),
      );
      if (local) this.view = { kind: 'group', groupId: local.id };
      else if (this.closingTabs.size === 0) this.view = { kind: 'groups', selectedId: this.model.state.activeGroupId, query: '' };
    }
    const group = this.view.kind === 'group' ? this.model.group(this.view.groupId) : undefined;
    const tab = this.activeTabOf(group);
    const trouble = tab ? this.troubled.get(tab.id) : undefined;
    const blocked = trouble === 'crashed' || (trouble === 'hung' && !this.waiting.has(tab!.id));
    const isInternalBlank = this.isNewTab(tab) || tab?.url === 'about:blank';
    if (this.embedded && !blocked && this.view.kind === 'group' && tab && !isInternalBlank) {
      const state = this.pageStates.get(tab.id);
      const loadError = !this.loadingDelay.isStopped(tab.id) && state?.error ? state.error : '';
      const isLoading = !loadError && !this.loadingDelay.isStopped(tab.id) && !state?.hasContent && (state ? state.loading : this.pendingLoads.has(tab.id) || !this.host.isStarted(tab.id));
      const res = this.imposter.resolveEmbeddedPanel({
        tabId: tab.id, loadError, isLoading, shouldShowLoading: (l) => this.loadingDelay.shouldShow(tab.id, l),
      });
      return { group, tab, blocked, trouble, embeddedPanel: res, loadError, isInternalBlank };
    }
    return { group, tab, blocked, trouble, embeddedPanel: null, loadError: '', isInternalBlank };
  }

  commitEmbeddedView(sync: ReturnType<ShellRuntime['computeEmbeddedView']>): void {
    const { group, tab, blocked, embeddedPanel, isInternalBlank } = sync;
    const liveIds = new Set(Object.keys(this.model.state.tabs));
    this.host.prune(liveIds);
    this.split.prune(liveIds, tab?.id);
    syncWindowTabsToCdp(this);
    if (group && tab && !blocked && !isInternalBlank) {
      const wasStarted = this.host.isStarted(tab.id);
      this.wakeTab(tab.id);
      if (!this.pageStates.has(tab.id) && !this.loadingDelay.isStopped(tab.id) && tab.url) this.pendingLoads.add(tab.id);
      this.host.showTab(tab, this.model.effectiveIdentity(tab, group), this.embedded && (embeddedPanel?.overlay ?? false));
      const url = this.loadingDelay.committedUrl(tab.id) || this.pageStates.get(tab.id)?.url || tab.url;
      if (!wasStarted && (tab.muted || isSiteMuted(url))) { if (!tab.muted) this.model.setTabMuted(tab.id, true); this.host.page(tab.id, 'mute'); }
      setTabOverlay(embeddedPanel?.overlay ?? false);
    } else {
      setTabOverlay(false);
      this.host.showHome();
    }
  }
}

export async function createShellRuntime(): Promise<ShellRuntime> {
  const params = new URLSearchParams(location.search);
  const privateWindow = params.get('private') === '1';
  const currentWindowId = params.get('window') ?? '1';
  const host = new MbHostLink();
  if (privateWindow) return new ShellRuntime(host, null);
  const state = await loadState(host, currentWindowId === '1');
  return new ShellRuntime(host, state);
}
