import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { BookmarksBar } from '../features/bookmarks/index.ts';
import { openBookmarksViewInShell, openOrEditBookmarkInShell } from '../features/shell/shellNavigation.ts';
import { COMPACT_RAIL_WIDTH, DEFAULT_SIDEBAR_WIDTH, VerticalTabSidebar } from '../features/vertical-tabs/VerticalTabSidebar.tsx';
import type { TabStripProps } from '../features/tabs/TabStrip.tsx';
import { MediaHubButton, type MediaHubEntry } from '../features/media-hub/MediaHubButton.tsx';
import { DownloadsToolButton } from '../features/downloads/DownloadsPopover.tsx';
import { NrQuickButton } from '../features/neural-rendering/NrQuickButton.tsx';
import { buildMenuContext, buildPaletteActions } from './shellBuilders.ts';
import { ShellBody } from './ShellBody.tsx';
import { ShellOverlays } from './ShellOverlays.tsx';
import { TopBar } from '../widgets/top-bar/TopBar.tsx';
import { useI18n } from '../i18n/i18n.tsx';
import type { MbGroup, MbTab } from '../entities/browser/model.ts';
import { createHostPreconnectHooks } from '../entities/omnibox/predictor.ts';
import { closeActiveOverlay, isAnyOverlayOpen, setMenuOverlay, setModalOverlayOpen, type OverlayRect } from '../shared/ui/overlayStore.ts';
import { openAppMenu, openGroupMenu, openNewTabIdentityMenu, openProfileMenu, openTabMenu, type ShellMenuContext } from '../features/tab-menus/shellMenus.ts';
import type { ShellRuntime } from '../features/shell/shellRuntime.ts';
import { setSiteMutedInShell, setTabsMutedInShell } from '../features/tabs/shellTabActions.ts';
import { startTabStripDrag } from '../features/tabs/tabDrag.ts';
import { hostOf } from '../shared/lib/url.ts';
import { hostTopBarHeight } from '../shared/api/hostPageActions.ts';

function isDragArea(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el && (el.classList.contains('topbar') || el.classList.contains('tab-strip') || el.classList.contains('sep'));
}

function useGlobalWindowListeners(rt: ShellRuntime): void {
  useEffect(() => {
    const onMouseDown = (event: MouseEvent) => {
      if (!rt.host.available || event.button !== 0 || event.detail !== 1 || !isDragArea(event.target)) return;
      const startX = event.screenX;
      const startY = event.screenY;
      const cleanup = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', cleanup);
        window.removeEventListener('blur', cleanup);
      };
      const onMove = (moveEv: MouseEvent) => {
        if ((moveEv.buttons & 1) === 0) { cleanup(); return; }
        if (Math.abs(moveEv.screenX - startX) + Math.abs(moveEv.screenY - startY) >= 4) {
          cleanup();
          rt.host.window('drag');
        }
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', cleanup);
      window.addEventListener('blur', cleanup);
    };
    const onDblClick = (event: MouseEvent) => {
      if (rt.host.available && isDragArea(event.target)) rt.host.window('maximize');
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey && !event.altKey && event.key.toLowerCase() === 'l') || (event.altKey && !event.ctrlKey && event.key.toLowerCase() === 'd')) {
        event.preventDefault();
        rt.focusAddress();
        return;
      }
      if (event.key === 'F12' || (event.ctrlKey && event.shiftKey && !event.altKey && (event.key.toLowerCase() === 'i' || event.key.toLowerCase() === 'j'))) {
        event.preventDefault();
        rt.devtools.toggle(event.key.toLowerCase() === 'j' ? 'console' : undefined);
        return;
      }
      if (event.key === 'Escape') {
        if (rt.downloads.isModalOpen()) return;
        if (rt.downloads.isPopoverOpen()) { event.preventDefault(); rt.downloads.closePopover(true); return; }
        if (isAnyOverlayOpen()) { event.preventDefault(); closeActiveOverlay(); return; }
        if (rt.selected.size > 0) { event.preventDefault(); rt.selected.clear(); rt.emit(); return; }
        if (rt.view.kind === 'groups' || rt.view.kind === 'settings' || rt.view.kind === 'overview' || rt.view.kind === 'downloads' || rt.view.kind === 'extensions' || rt.view.kind === 'bookmarks' || rt.view.kind === 'history') {
          event.preventDefault();
          const activeG = rt.model.group(rt.model.state.activeGroupId);
          if (activeG?.activeTabId) rt.setView({ kind: 'group', groupId: activeG.id });
          return;
        }
      }
      if (!rt.host.available) {
        const editable = event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement;
        const cmd = rt.bindingFor(editable ? ['editable', 'anywhere'] : ['page', 'anywhere'], 'key', String(event.keyCode), event);
        if (cmd) { event.preventDefault(); rt.runCommand(cmd); }
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('dblclick', onDblClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('dblclick', onDblClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [rt]);
}

function buildTabStripProps(args: {
  rt: ShellRuntime;
  menuCtx: ShellMenuContext;
  clearSelected: () => void;
  faviconUrl: (url: string) => string | null;
  fetchSnapshot: (id: string) => Promise<Blob | null>;
}): TabStripProps {
  const { rt, menuCtx, clearSelected, faviconUrl, fetchSnapshot } = args;
  return {
    model: rt.model, groups: rt.visibleStripGroups(),
    pinnedGroup: rt.pinnedGroupId ? rt.model.group(rt.pinnedGroupId) : undefined,
    activeGroupId: rt.view.kind === 'group' ? rt.view.groupId : null,
    selected: rt.selected, suspended: rt.suspended, closingTabs: rt.closingTabs, troubled: rt.troubled,
    shouldShowWakeSpinner: (id) => rt.imposter.shouldShowSpinner(id),
    faviconUrl,
    fetchSnapshot,
    onUnpin: () => { rt.pinnedGroupId = null; rt.emit(); },
    onToggleGroup: (id) => rt.model.toggleCollapsed(id),
    onRenameGroup: (id, name) => rt.model.renameGroup(id, name),
    onFocusShell: () => rt.host.focusShell(),
    onGroupContextMenu: (g, anchor) => openGroupMenu(menuCtx, g, anchor),
    onClickTab: (ev, g, t) => handleTabStripClick(rt, ev, g, t),
    onSelectTab: (id) => rt.selectTab(id),
    onClearSelection: clearSelected,
    onCloseTab: (g, t) => rt.closeTab(g, t),
    onToggleMute: (t) => setTabsMutedInShell(rt, [t.id], !t.muted),
    isTabAudible: (id) => !!rt.pageStates.get(id)?.audible,
    onMiddleClickTab: (ev, g, t) => {
      const cmd = ev.button === 1 ? rt.bindingFor(['tabStrip'], 'click', '1', ev.nativeEvent) : undefined;
      if (cmd) { ev.preventDefault(); rt.runCommand(cmd, { group: g, tab: t }); }
    },
    onTabContextMenu: (g, t, anchor) => openTabMenu(menuCtx, g, t, anchor),
    onStartTabDrag: (ev, tabId) =>
      startTabStripDrag(ev, tabId, {
        model: rt.model, currentWindowId: rt.currentWindowId,
        getActiveTabId: () => rt.currentTab()?.tab.id,
        onActivateGroupTab: (gid, tid) => { rt.model.activateTab(gid, tid); rt.setView({ kind: 'group', groupId: gid }); },
        onShowGroup: (gid) => rt.setView({ kind: 'group', groupId: gid }),
        onShowGroups: (sel) => rt.setView({ kind: 'groups', selectedId: sel, query: '' }),
        onDetachTab: (id, sx, sy) => rt.detachTab(id, sx, sy),
        onShowToast: (m, u) => rt.showToast(m, u),
        onDragMoved: () => {
          rt.dragMoved = true;
          window.setTimeout(() => { rt.dragMoved = false; }, 120);
        },
      }),
  };
}

function handleTabStripClick(rt: ShellRuntime, event: React.MouseEvent, grp: MbGroup, tab: MbTab): void {
  if (rt.dragMoved) { rt.dragMoved = false; return; }
  if (event.ctrlKey) {
    if (rt.selected.size === 0) {
      const cur = rt.currentTab()?.tab.id;
      if (cur && cur !== tab.id) rt.selected.add(cur);
    }
    if (rt.selected.has(tab.id)) rt.selected.delete(tab.id);
    else rt.selected.add(tab.id);
    rt.selectionAnchor = tab.id;
    rt.emit();
    return;
  }
  if (event.shiftKey && rt.selectionAnchor) {
    const order = rt.stripOrder();
    const [a, b] = [order.indexOf(rt.selectionAnchor), order.indexOf(tab.id)].sort((x, y) => x - y);
    rt.selected.clear();
    for (const id of order.slice(a, b + 1)) rt.selected.add(id);
    rt.emit();
    return;
  }
  const hadSelected = rt.selected.size > 0;
  const sameActive = rt.view.kind === 'group' && rt.view.groupId === grp.id && grp.activeTabId === tab.id;
  rt.wakeTab(tab.id);
  rt.selected.clear();
  rt.selectionAnchor = tab.id;
  rt.model.activateTab(grp.id, tab.id);
  rt.setView({ kind: 'group', groupId: grp.id });
  if (hadSelected && sameActive) rt.emit();
}

function collectMediaEntries(rt: ShellRuntime): MediaHubEntry[] {
  const out: MediaHubEntry[] = [];
  for (const group of rt.visibleStripGroups()) {
    for (const tab of rt.model.tabsOf(group)) {
      const ps = rt.pageStates.get(tab.id);
      if (ps?.audible || ps?.mediaPlaying || tab.muted) {
        out.push({ tab, audible: !!ps?.audible, playing: !!ps?.mediaPlaying, muted: !!tab.muted });
      }
    }
  }
  return out;
}

function useSyncModalOverlays(rt: ShellRuntime): void {
  const downloadsModalOpen = rt.downloads.isModalOpen();
  useEffect(() => {
    setModalOverlayOpen('palette', rt.paletteOpen);
    setModalOverlayOpen('switcher', rt.tabSwitcher.open);
    setModalOverlayOpen('glance', !!rt.glance.session);
    setModalOverlayOpen('downloads-modal', downloadsModalOpen);
  }, [rt.paletteOpen, rt.tabSwitcher.open, rt.glance.session, downloadsModalOpen]);
}

export function App(props: { runtime: ShellRuntime }) {
  const rt = props.runtime;
  const { t } = useI18n();
  useSyncExternalStore(rt.subscribe, rt.getVersion);
  useGlobalWindowListeners(rt);
  useSyncModalOverlays(rt);
  const addressInputRef = useRef<HTMLInputElement | null>(null);
  const preconnect = useMemo(() => createHostPreconnectHooks(rt.host), [rt.host]);
  const menuCtx = useMemo(() => buildMenuContext(rt), [rt]);
  const faviconUrl = useCallback((url: string) => rt.host.faviconUrl(url), [rt.host]);
  const fetchSnapshot = useCallback((id: string) => rt.host.fetchSnapshot(id), [rt.host]);

  const sync = rt.computeEmbeddedView();
  useLayoutEffect(() => {
    rt.commitEmbeddedView(sync);
  });
  const activeGroup = rt.view.kind === 'group' ? rt.model.group(rt.view.groupId) : undefined;
  const activeTab = rt.activeTabOf(activeGroup);
  const windowIdentity = rt.model.identity(rt.windowIdentityId);
  const pageState = activeTab ? rt.pageStates.get(activeTab.id) : undefined;
  const committedUrl = activeTab ? rt.loadingDelay.committedUrl(activeTab.id) : '';
  const stateUrl = pageState?.url && pageState.url !== 'about:blank' ? pageState.url : '';
  const confirmedUrl = committedUrl || stateUrl || activeTab?.url || '';
  const isRealUrl = !!confirmedUrl && confirmedUrl !== 'about:blank' && !rt.isNewTab(activeTab);
  const compactDisplay =
    rt.view.kind === 'groups' ? t('address.labelGroups')
    : rt.view.kind === 'bookmarks' ? 'megabrowser://bookmarks'
    : rt.view.kind === 'history' ? 'megabrowser://history'
    : rt.view.kind === 'downloads' ? 'megabrowser://downloads'
    : rt.view.kind === 'extensions' ? 'megabrowser://extensions'
    : rt.view.kind === 'settings' ? t('address.labelSettings')
    : rt.view.kind === 'oobe' ? t('address.labelWelcome')
    : isRealUrl ? hostOf(confirmedUrl) : '';
  const fullDisplay = rt.view.kind === 'group' && isRealUrl ? confirmedUrl : '';
  const activeNewTabTargetId = activeTab && rt.isNewTab(activeTab) ? (rt.newTabTargets.get(activeTab.id) ?? rt.windowIdentityId) : rt.windowIdentityId;
  const activeNewTabTarget = activeNewTabTargetId !== rt.windowIdentityId ? rt.model.identity(activeNewTabTargetId) : null;
  const omniboxIdentity =
    activeTab && rt.isNewTab(activeTab)
      ? rt.model.identity(activeNewTabTargetId)
      : activeTab && activeGroup
        ? rt.model.effectiveIdentity(activeTab, activeGroup)
        : windowIdentity;
  const isLoading = !!activeTab && rt.view.kind === 'group' && !rt.loadingDelay.isStopped(activeTab.id) && (!!pageState?.loading || rt.pendingLoads.has(activeTab.id));
  const handleOverlay = useCallback(
    (rect: OverlayRect | null) => {
      if (rect) setMenuOverlay(true, rect);
      else if (!isAnyOverlayOpen() && !rt.downloads.isPopoverOpen() && !rt.downloads.isModalOpen() && !rt.paletteOpen && !rt.tabSwitcher.open && !rt.glance.session) {
        setMenuOverlay(false);
      }
    },
    [rt],
  );
  const focusShell = useCallback(() => rt.host.focusShell(), [rt]);
  const clearSelectedTabs = () => {
    if (!rt.selected.size) return;
    rt.selected.clear();
    rt.emit();
  };
  const mediaEntries = collectMediaEntries(rt);
  const settings = rt.model.settings();
  const verticalTabs = settings.tabLayout === 'vertical' && rt.view.kind !== 'oobe';
  const sidebarWidth = settings.sidebarWidth ?? DEFAULT_SIDEBAR_WIDTH;
  const sidebarCompact = !!settings.sidebarCompact;
  const dockedSidebarW = verticalTabs ? (sidebarCompact ? COMPACT_RAIL_WIDTH : sidebarWidth) : 0;
  const showBookmarksBar = rt.model.settings().showBookmarksBar && !rt.privateWindow && rt.view.kind !== 'oobe';
  const tabStripProps = buildTabStripProps({ rt, menuCtx, clearSelected: clearSelectedTabs, faviconUrl, fetchSnapshot });

  useEffect(() => {
    document.documentElement.style.setProperty('--sidebar-w', `${dockedSidebarW}px`);
  }, [dockedSidebarW]);

  useEffect(() => {
    if (rt.host.available) hostTopBarHeight(rt.host, showBookmarksBar ? 75 : 45);
  }, [rt.host, showBookmarksBar]);

  useEffect(() => {
    if (rt.privateWindow) document.documentElement.dataset.private = '1';
    else delete document.documentElement.dataset.private;
  }, [rt.privateWindow]);

  return (
    <>
      <TopBar
        model={rt.model} viewKind={rt.view.kind} activeTab={activeTab} pageState={pageState}
        isLoading={isLoading} isCrashed={!!activeTab && rt.troubled.get(activeTab.id) === 'crashed'}
        committedUrl={committedUrl} compactDisplay={compactDisplay} fullDisplay={fullDisplay}
        omniboxIdentity={omniboxIdentity} windowIdentity={windowIdentity} isPrivate={rt.privateWindow}
        newTabTarget={activeNewTabTarget} preconnect={preconnect} hostAvailable={rt.host.available}
        windowMaximized={rt.windowMaximized} verticalTabs={verticalTabs}
        mediaHubButton={
          <MediaHubButton
            entries={mediaEntries}
            faviconUrl={(url) => rt.host.faviconUrl(url)}
            onSelectTab={(id) => rt.selectTab(id)}
            onTogglePlayback={(tab) => rt.host.page(tab.id, 'mediaToggle')}
            onToggleMute={(tab) => setTabsMutedInShell(rt, [tab.id], !tab.muted)}
          />
        }
        downloadsButton={
          <DownloadsToolButton
            items={rt.downloads.items}
            expanded={rt.downloads.isPopoverOpen()}
            onToggle={(btn) => rt.downloads.togglePopover(btn)}
          />
        }
        nrButton={
          rt.extensions.status?.nr.pinned ||
          (!rt.extensions.status && rt.extensions.lastKnownPinned) ||
          rt.extensions.status?.nr.enabled ||
          (rt.extensions.status?.nr.runtimeInstalled && rt.extensions.status?.nr.modelValid) ? (
            <NrQuickButton
              nrState={rt.extensions.status?.nr.state ?? 'unsupported_gpu'}
              tabMode={activeTab ? rt.extensions.tabModeFor(activeTab.id, confirmedUrl) : 'ordinary'}
              onClick={() => {
                rt.extensions.setSitePanelOpen(!rt.extensions.sitePanelOpen);
              }}
            />
          ) : null
        }
        findState={activeTab ? rt.finds.get(activeTab.id) : undefined}
        findFocusNonce={rt.findFocusNonce} addressInputRef={addressInputRef} normalizeAddress={rt.normalizeAddress}
        onAppMenu={(anchor) => openAppMenu(menuCtx, anchor)}
        onNavigateHistory={(t, dir) => { rt.markTabLoading(t.id); rt.host.page(t.id, dir < 0 ? 'back' : 'forward'); }}
        onRequestHistory={(t, dir) => rt.requestHistory(t, dir)}
        onStopTab={(id) => rt.stopTab(id)}
        onReloadTab={(t, bypass) => { if (rt.troubled.get(t.id) === 'crashed') rt.restartTab(t); else rt.retryTab(t, bypass); }}
        onOpenAddress={(raw) => rt.openAddress(raw)} onSelectTab={(id) => rt.selectTab(id)}
        onToggleSiteMute={(url, muted) => setSiteMutedInShell(rt, url, muted)}
        onOpenSiteSettings={() => rt.setView({ kind: 'settings' })}
        onOpenBookmark={(url, title, icon, anchor) => openOrEditBookmarkInShell(rt, url, title, icon, anchor)}
        onOverlay={handleOverlay}
        onAddressShortcut={(ev) => {
          const cmd = rt.bindingFor(['addressBar'], 'key', String(ev.keyCode), ev);
          if (cmd) { ev.preventDefault(); rt.runCommand(cmd); }
        }}
        onFindChange={(text) => { if (activeTab) { rt.findStateOf(activeTab.id).text = text; rt.runFind(activeTab.id, false); } }}
        onFindPrev={() => { if (activeTab) rt.findAgain(activeTab.id, true); }}
        onFindNext={() => { if (activeTab) rt.findAgain(activeTab.id, false); }}
        onFindClose={() => { if (activeTab) rt.closeFind(activeTab.id); }}
        onFindKeyDown={(ev) => {
          const cmd = rt.bindingFor(['findBar', 'anywhere'], 'key', String(ev.keyCode), ev);
          if (cmd) { ev.preventDefault(); rt.runCommand(cmd); }
        }}
        onFocusShell={focusShell} onNewTab={() => rt.newTab()}
        onNewTabMiddleDown={(ev) => {
          const cmd = ev.button === 1 ? rt.bindingFor(['newTabButton'], 'click', '1', ev) : undefined;
          if (cmd) { ev.preventDefault(); rt.runCommand(cmd); }
        }}
        onNewTabContextMenu={(anchor) => openNewTabIdentityMenu(menuCtx, anchor)}
        onToggleGroups={() =>
          rt.setView(
            rt.view.kind === 'groups' && rt.model.state.activeGroupId && rt.model.group(rt.model.state.activeGroupId)?.activeTabId
              ? { kind: 'group', groupId: rt.model.state.activeGroupId }
              : { kind: 'groups', selectedId: rt.model.state.activeGroupId, query: '' },
          )
        }
        onProfileMenu={(anchor) => openProfileMenu(menuCtx, anchor)}
        onMinimize={() => rt.host.window('minimize')} onMaximizeRestore={() => rt.host.window('maximize')}
        onCloseWindow={(el) => rt.closeCurrentWindow(el)}
        tabStrip={tabStripProps}
      />
      {showBookmarksBar ? (
        <BookmarksBar
          model={rt.model}
          offsetLeft={dockedSidebarW}
          faviconUrl={faviconUrl}
          onOpenBookmark={(url, newTab) => {
            if (newTab) rt.newTab(rt.windowIdentityId);
            rt.openAddress(url);
          }}
          onEditBookmark={(bm, anchor) => {
            rt.bookmarkPopover = { bookmark: bm, isNew: false, anchor };
            rt.emit();
          }}
          onOpenManager={() => openBookmarksViewInShell(rt)}
        />
      ) : null}
      {verticalTabs ? (
        <VerticalTabSidebar
          host={rt.host}
          width={sidebarWidth}
          compact={sidebarCompact}
          strip={tabStripProps}
          onNewTab={() => rt.newTab()}
          onNewTabContextMenu={(anchor) => openNewTabIdentityMenu(menuCtx, anchor)}
          onToggleCompact={() => rt.model.updateSettings({ sidebarCompact: !sidebarCompact })}
          onSwitchHorizontal={() => rt.model.updateSettings({ tabLayout: 'horizontal' })}
          onResizeWidth={(w) => rt.model.updateSettings({ sidebarWidth: w })}
        />
      ) : null}
      <div className="shell-main" style={dockedSidebarW > 0 ? { paddingLeft: `${dockedSidebarW}px` } : undefined}>
        <ShellBody rt={rt} sync={sync} menuCtx={menuCtx} preconnect={preconnect} />
      </div>
      <ShellOverlays
        rt={rt}
        activeTab={activeTab}
        isInternalBlank={sync.isInternalBlank}
        dockedSidebarW={dockedSidebarW}
        windowIdentity={windowIdentity}
        paletteActions={buildPaletteActions(rt)}
        faviconUrl={faviconUrl}
        fetchSnapshot={fetchSnapshot}
        onOverlay={handleOverlay}
      />
    </>
  );
}
