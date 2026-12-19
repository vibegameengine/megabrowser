import { useEffect } from 'react';
import { BookmarkPopover } from '../features/bookmarks/index.ts';
import { CommandPalette, type PaletteActions } from '../features/command-palette/CommandPalette.tsx';
import { DevToolsPanel } from '../features/devtools/DevToolsPanel.tsx';
import { DownloadConfirmModal, DownloadsPopover } from '../features/downloads/DownloadsPopover.tsx';
import { GlanceModal } from '../features/glance/GlanceModal.tsx';
import { NrSitePanel, NrSplitBar } from '../features/neural-rendering/NrSitePanel.tsx';
import type { ShellRuntime } from '../features/shell/shellRuntime.ts';
import { SplitDivider } from '../features/split-view/SplitDivider.tsx';
import { openSplitWithTabInShell, swapSplitPanesInShell } from '../features/split-view/shellSplitActions.ts';
import { TabSwitcherOverlay } from '../features/tab-switcher/TabSwitcherOverlay.tsx';
import { buildSwitcherClosedItems, buildSwitcherItems, cancelTabSwitcherInShell, commitTabSwitcherInShell, stepTabSwitcherInShell } from '../features/tab-switcher/shellTabSwitcher.ts';
import type { MbIdentity, MbTab } from '../entities/browser/model.ts';
import { displayIdentityName, useI18n } from '../i18n/i18n.tsx';
import { cleanTrackingUrl } from '../shared/lib/cleanUrl.ts';
import { OverlayLayer } from '../shared/ui/OverlayLayer.tsx';
import type { OverlayRect } from '../shared/ui/overlayStore.ts';

function safeOriginOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
}

export function ShellOverlays(props: {
  rt: ShellRuntime;
  activeTab?: MbTab;
  isInternalBlank: boolean;
  dockedSidebarW: number;
  windowIdentity: MbIdentity;
  paletteActions: PaletteActions;
  faviconUrl: (url: string) => string | null;
  fetchSnapshot: (id: string) => Promise<Blob | null>;
  onOverlay: (rect: OverlayRect | null) => void;
}) {
  const { t } = useI18n();
  const { rt, activeTab, isInternalBlank, dockedSidebarW, windowIdentity, paletteActions, faviconUrl, fetchSnapshot, onOverlay } = props;
  const activeUrl = activeTab?.url ?? '';
  const activeOrigin = activeUrl ? safeOriginOf(activeUrl) : '';

  useEffect(() => {
    rt.extensions.syncActiveTabContext(
      activeTab?.id ?? '',
      activeUrl,
      rt.view.kind === 'group' && !isInternalBlank && !!activeOrigin,
    );
  }, [rt, activeTab?.id, activeUrl, activeOrigin, rt.view.kind, isInternalBlank]);
  const showSplit =
    !!rt.split.secondaryTabId &&
    rt.view.kind === 'group' &&
    !!activeTab &&
    !isInternalBlank &&
    rt.split.secondaryTabId !== activeTab.id &&
    !!rt.model.state.tabs[rt.split.secondaryTabId];

  return (
    <>
      {showSplit && rt.split.secondaryTabId ? (
        <SplitDivider
          host={rt.host}
          secondaryTabId={rt.split.secondaryTabId}
          ratio={rt.split.ratio}
          leftInset={dockedSidebarW}
          rightInset={rt.devtools.open ? rt.devtools.width : 0}
          onRatio={(r) => rt.split.setRatio(r)}
          onSwap={() => swapSplitPanesInShell(rt)}
          onClose={() => rt.split.close()}
        />
      ) : null}
      {rt.devtools.open && rt.view.kind === 'group' && activeTab && !isInternalBlank ? (
        <DevToolsPanel
          host={rt.host}
          tabId={activeTab.id}
          activeTab={rt.devtools.tab}
          width={rt.devtools.width}
          sidebarWidth={dockedSidebarW}
          inspectPoint={rt.devtools.inspectPoint}
          onChangeTab={(tab) => rt.devtools.setTab(tab)}
          onResize={(w) => rt.devtools.setWidth(w)}
          onClose={() => rt.devtools.close()}
        />
      ) : null}
      <OverlayLayer />
      {rt.bookmarkPopover ? (
        <BookmarkPopover
          model={rt.model}
          bookmark={rt.bookmarkPopover.bookmark}
          isNew={rt.bookmarkPopover.isNew}
          anchor={rt.bookmarkPopover.anchor}
          onClose={() => { rt.bookmarkPopover = null; rt.emit(); }}
          onOverlay={onOverlay}
        />
      ) : null}
      {rt.extensions.sitePanelOpen ? (
        <NrSitePanel
          origin={activeOrigin}
          mode={activeTab ? rt.extensions.tabModeFor(activeTab.id, activeUrl) : 'ordinary'}
          nativeActive={
            !!activeTab &&
            rt.extensions.tabModeFor(activeTab.id, activeUrl) === 'working' &&
            !rt.extensions.isAutoBoundTo(activeTab.id, activeUrl)
          }
          autoBound={!!activeTab && rt.extensions.isAutoBoundTo(activeTab.id, activeUrl)}
          originAllowed={!!activeTab && !!activeOrigin && rt.extensions.isOriginAllowed(activeTab.id, activeOrigin)}
          isPrivate={rt.privateWindow}
          isInternalPage={rt.view.kind !== 'group' || isInternalBlank || !activeOrigin}
          autoNr={rt.extensions.status?.nr.autoNr}
          onUpdateAuto={(patch) => {
            if (activeTab) void rt.extensions.setAutoNrConfig(patch, activeTab.id, activeUrl);
          }}
          onAllowTab={() => {
            if (activeTab && activeOrigin) rt.extensions.allowOriginInTab(activeTab.id, activeOrigin);
          }}
          onAllowAlways={() => {
            if (activeOrigin) void rt.extensions.allowOriginAlways(activeOrigin);
          }}
          onRefresh={() => {
            void rt.extensions.refresh();
          }}
          onOpenSettings={() => {
            rt.extensions.setSitePanelOpen(false);
            rt.openExtensionsView('modules', 'magma-nr');
          }}
          onOpenDemo={rt.extensions.status?.nr.demoUrl ? () => {
            rt.extensions.setSitePanelOpen(false);
            rt.openAddress(rt.extensions.status!.nr.demoUrl);
          } : undefined}
          onClose={() => rt.extensions.setSitePanelOpen(false)}
          onOverlay={onOverlay}
        />
      ) : null}
      {!rt.extensions.sitePanelOpen &&
      rt.extensions.splitBarVisible &&
      rt.view.kind === 'group' &&
      activeTab &&
      !isInternalBlank &&
      rt.extensions.isAutoBoundTo(activeTab.id, activeUrl) &&
      rt.extensions.status?.nr.autoNr?.enabled &&
      rt.extensions.status?.nr.autoNr?.splitEnabled ? (
        <NrSplitBar
          splitPos={rt.extensions.status.nr.autoNr.splitPos}
          onChangePos={(pos) => {
            void rt.extensions.setAutoNrConfig({ splitPos: pos }, activeTab.id, activeUrl);
          }}
          onClose={() => {
            void rt.extensions.setAutoNrConfig({ splitEnabled: false }, activeTab.id, activeUrl);
          }}
          onOverlay={onOverlay}
        />
      ) : null}
      {rt.downloads.popoverAnchor ? (
        <DownloadsPopover
          items={rt.downloads.items}
          ownerName={displayIdentityName(windowIdentity)}
          anchor={rt.downloads.popoverAnchor}
          hasModal={rt.downloads.isModalOpen()}
          onAction={(a, item, tr) => void rt.downloads.handleAction(a, item, tr)}
          onShowAll={() => rt.openDownloadsView()}
          onClose={(restore) => rt.downloads.closePopover(restore)}
          onOverlay={onOverlay}
        />
      ) : null}
      {rt.downloads.modal ? (
        <DownloadConfirmModal spec={rt.downloads.modal.spec} onResolve={(ok) => rt.downloads.resolveModal(ok)} />
      ) : null}
      {rt.paletteOpen ? (
        <CommandPalette
          actions={paletteActions}
          initialQuery={rt.paletteInitialQuery}
          onClose={() => { rt.paletteOpen = false; rt.emit(); }}
        />
      ) : null}
      {rt.tabSwitcher.open ? (
        <TabSwitcherOverlay
          items={buildSwitcherItems(rt)}
          selectedIndex={rt.tabSwitcher.selectedIndex}
          openedBy={rt.tabSwitcher.openedBy}
          closedItems={buildSwitcherClosedItems(rt)}
          faviconUrl={faviconUrl}
          fetchSnapshot={fetchSnapshot}
          onStep={(delta) => stepTabSwitcherInShell(rt, delta)}
          onHoverIndex={(idx) => { if (rt.tabSwitcher.selectIndex(idx)) rt.emit(); }}
          onCommit={(id) => commitTabSwitcherInShell(rt, id)}
          onReopenClosed={(idx) => {
            rt.model.reopenClosed(idx);
            if (rt.model.state.activeGroupId) rt.setView({ kind: 'group', groupId: rt.model.state.activeGroupId });
          }}
          onCancel={() => cancelTabSwitcherInShell(rt)}
        />
      ) : null}
      {rt.glance.session ? (
        <GlanceModal
          host={rt.host}
          session={rt.glance.session}
          faviconUrl={(url) => rt.host.faviconUrl(url)}
          onCopyClean={(url) => { rt.copyUrl(cleanTrackingUrl(url)); rt.showToast(t('menu.copiedUrlToast')); }}
          onExpandTab={(s) => {
            rt.glance.close();
            const g = rt.model.groupOf(s.sourceTabId) ?? rt.looseGroupForWindow();
            const opened = rt.model.openTabAfter(s.sourceTabId, s.url, true) ?? rt.model.openTab(g.id, s.url);
            if (opened) { rt.markTabLoading(opened.id); rt.setView({ kind: 'group', groupId: g.id }); }
          }}
          onOpenSplit={(s) => {
            rt.glance.close();
            const g = rt.model.groupOf(s.sourceTabId) ?? rt.looseGroupForWindow();
            const opened = rt.model.openTabAfter(s.sourceTabId, s.url, false) ?? rt.model.openTab(g.id, s.url);
            if (opened) openSplitWithTabInShell(rt, opened.id);
          }}
          onClose={() => rt.glance.close()}
        />
      ) : null}
    </>
  );
}
