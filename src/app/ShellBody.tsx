import type { MbGroup, MbSavedGroup } from '../entities/browser/model.ts';
import { displayIdentityName, t } from '../i18n/i18n.tsx';
import type { PreconnectHooks } from '../entities/omnibox/predictor.ts';
import { openGroupMenu, type ShellMenuContext } from '../features/tab-menus/shellMenus.ts';
import type { ShellRuntime } from '../features/shell/shellRuntime.ts';
import { openBookmarksViewInShell, closeSubPageViewInShell } from '../features/shell/shellNavigation.ts';
import { BookmarksPage } from '../pages/bookmarks/index.ts';
import { DownloadsPage } from '../pages/downloads/DownloadsPage.tsx';
import { ExtensionsPage } from '../pages/extensions/ExtensionsPage.tsx';
import { GroupsScreen } from '../pages/groups/GroupsScreen.tsx';
import { HistoryPage } from '../pages/history/index.ts';
import { NewTabPage } from '../pages/new-tab/NewTabPage.tsx';
import { OobeScreen } from '../pages/oobe/OobeScreen.tsx';
import { OverviewScreen } from '../pages/overview/OverviewScreen.tsx';
import { SettingsScreen } from '../pages/settings/SettingsScreen.tsx';
import { hostOpenDefaultApps } from '../shared/api/hostPageActions.ts';
import { CrashPanel, HungPanel, LoadErrorPanel, LoadingPanel, TabImposterPanel } from '../entities/browser/StatusPanels.tsx';

export interface ShellBodyProps {
  rt: ShellRuntime;
  sync: ReturnType<ShellRuntime['computeEmbeddedView']>;
  menuCtx: ShellMenuContext;
  preconnect: PreconnectHooks;
}

export function ShellBody(props: ShellBodyProps) {
  const { rt, sync, menuCtx, preconnect } = props;
  const { group, tab, blocked, trouble, embeddedPanel, loadError } = sync;

  if (blocked && tab && group) {
    return trouble === 'crashed' ? (
      <CrashPanel tab={tab} onRestart={() => rt.restartTab(tab)} />
    ) : (
      <HungPanel tab={tab} onWait={() => { rt.waiting.add(tab.id); rt.emit(); }} onClose={() => rt.closeTab(group, tab)} />
    );
  }
  if (embeddedPanel && tab) {
    if (embeddedPanel.kind === 'error') return <LoadErrorPanel tab={tab} code={loadError} onRetry={() => rt.retryTab(tab)} />;
    if (embeddedPanel.kind === 'imposter') return <TabImposterPanel tabId={tab.id} snapshotUrl={embeddedPanel.snapshotUrl ?? null} />;
    if (embeddedPanel.kind === 'loading') return <LoadingPanel tab={tab} />;
    return null;
  }
  if (rt.view.kind === 'oobe') {
    return (
      <OobeScreen
        model={rt.model}
        host={rt.host}
        currentWindowId={rt.currentWindowId}
        windowIdentityId={rt.windowIdentityId}
        themeMode={rt.themeMode}
        onSetTheme={(m) => rt.setThemeMode(m)}
        onSetLocale={(l) => rt.setLocale(l)}
        onFinish={(gid) => {
          if (gid && rt.model.group(gid)) { rt.model.activateGroup(gid); rt.setView({ kind: 'group', groupId: gid }); }
          else rt.newTab(rt.windowIdentityId);
        }}
      />
    );
  }
  if (rt.view.kind === 'downloads') {
    return (
      <DownloadsPage
        items={rt.downloads.items}
        ownerName={displayIdentityName(rt.model.identity(rt.windowIdentityId))}
        isPrivate={rt.privateWindow}
        speedLimit={rt.downloads.speedLimit}
        state={rt.downloads.pageState}
        onStatePatch={(patch) => rt.downloads.patchPageState(patch)}
        onAction={(a, item, tr) => void rt.downloads.handleAction(a, item, tr)}
        onBulk={(a, tr) => void rt.downloads.handleBulk(a, tr)}
        onSpeedLimit={(l) => rt.downloads.setSpeedLimit(l)}
        onClose={() => closeSubPageViewInShell(rt)}
      />
    );
  }
  if (rt.view.kind === 'bookmarks') {
    return (
      <BookmarksPage
        model={rt.model}
        faviconUrl={(url) => rt.host.faviconUrl(url)}
        onOpenBookmark={(url, newTab) => {
          if (newTab) rt.newTab(rt.windowIdentityId);
          rt.openAddress(url);
        }}
        onClose={() => closeSubPageViewInShell(rt)}
      />
    );
  }
  if (rt.view.kind === 'history') {
    return (
      <HistoryPage
        model={rt.model}
        isPrivate={rt.privateWindow}
        faviconUrl={(url) => rt.host.faviconUrl(url)}
        onOpenUrl={(url, newTab) => {
          if (newTab) rt.newTab(rt.windowIdentityId);
          rt.openAddress(url);
        }}
        onClose={() => closeSubPageViewInShell(rt)}
      />
    );
  }
  if (rt.view.kind === 'extensions') {
    const extView = rt.view;
    return (
      <ExtensionsPage
        controller={rt.extensions}
        activeTab={extView.tab}
        detailId={extView.detailId}
        onChangeTab={(tab) => rt.setView({ kind: 'extensions', tab, detailId: null })}
        onSelectDetail={(detailId) => rt.setView({ kind: 'extensions', tab: extView.tab, detailId })}
        onOpenDemo={(url) => rt.openAddress(url)}
        onToast={(msg) => rt.showToast(msg)}
        onClose={() => {
          const g = rt.model.group(rt.model.state.activeGroupId);
          rt.setView(g?.activeTabId ? { kind: 'group', groupId: g.id } : { kind: 'groups', selectedId: rt.model.state.activeGroupId, query: '' });
        }}
      />
    );
  }
  if (rt.view.kind === 'settings') {
    return (
      <SettingsScreen
        model={rt.model}
        host={rt.host}
        identityId={rt.windowIdentityId}
        themeMode={rt.themeMode}
        memorySaver={rt.memorySaver}
        onSetTheme={(m) => rt.setThemeMode(m)}
        onSetLocale={(l) => rt.setLocale(l)}
        onToggleMemorySaver={() => rt.toggleMemorySaver()}
        onSuspendInactiveNow={() => rt.suspendInactiveTabs()}
        onClearIdentity={(id) => rt.clearIdentityData(id)}
        onReopenOobe={() => rt.setView({ kind: 'oobe' })}
        onOpenExtensions={() => rt.openExtensionsView('modules', null)}
        onOpenDefaultApps={() => hostOpenDefaultApps(rt.host)}
        onBack={() => closeSubPageViewInShell(rt)}
        onClose={() => closeSubPageViewInShell(rt)}
      />
    );
  }
  if (rt.view.kind === 'groups') {
    const groupsView = rt.view;
    return (
      <GroupsScreen
        model={rt.model}
        currentWindowId={rt.currentWindowId}
        windowIdentityId={rt.windowIdentityId}
        selectedId={groupsView.selectedId}
        query={groupsView.query}
        onSelectGroup={(id) => rt.setView({ ...groupsView, selectedId: id })}
        onQueryChange={(query) => rt.setView({ ...groupsView, query })}
        onActivateTab={(tabId) => {
          const owner = rt.model.groupOf(tabId);
          if (owner?.windowId && owner.windowId !== rt.currentWindowId) rt.host.focusWindow(owner.windowId, owner.id);
          else rt.selectTab(tabId);
        }}
        onCloseTab={(owner, item) => rt.closeTab(owner, item)}
        onMoveTabToGroup={(tabId, targetGroupId) => { rt.model.moveTab(tabId, targetGroupId); rt.emit(); }}
        onOpenTabLinkInGroup={(item, target) => { rt.model.openTab(target.id, item.url, null, false); rt.showToast(t('menu.openedInGroupToast', { group: target.name })); }}
        onDetachTab={(tabId) => rt.detachTab(tabId)}
        onOpenGroupInNewWindow={(g) => rt.openGroupInWindow(g)}
        onSwitchToWindow={(g) => { if (g.windowId) rt.host.focusWindow(g.windowId, g.id); }}
        onGroupMenu={(g, anchor) => openGroupMenu(menuCtx, g, anchor)}
        onCopyUrl={(url) => rt.copyUrl(url)}
        onSaveGroup={(g) => rt.model.saveGroup(g.id, false)}
        onOpenSavedGroup={(saved: MbSavedGroup, crossProfile: boolean) => {
          const opened = rt.model.openSavedGroup(saved.id, rt.currentWindowId, crossProfile ? rt.windowIdentityId : saved.identityId);
          if (opened) rt.setView({ kind: 'group', groupId: opened.id });
        }}
        onMoveGroupHere={(g: MbGroup, crossProfile: boolean) => {
          if (crossProfile) {
            const links = rt.model.tabsOf(g).map((t) => ({ url: t.url, title: t.title, icon: t.icon }));
            const created = rt.model.openLinksInProfile(links, g.name, rt.windowIdentityId, rt.currentWindowId);
            if (created) rt.setView({ kind: 'group', groupId: created.id });
          } else {
            const res = rt.model.moveGroupToWindow(g.id, rt.currentWindowId);
            if (res.ok) rt.setView({ kind: 'group', groupId: g.id });
          }
        }}
        onClose={() => closeSubPageViewInShell(rt)}
      />
    );
  }
  if (rt.view.kind === 'overview') {
    return (
      <OverviewScreen
        model={rt.model}
        selected={rt.selected}
        onSelectTab={(id) => rt.selectTab(id)}
        onCloseTab={(o, i) => rt.closeTab(o, i)}
        onSleepTab={(o, i) => rt.sleepTab(o, i)}
        onSleepOtherGroups={() => rt.sleepOtherGroups()}
        onCloseDuplicates={() => rt.closeDuplicates()}
        onOpenGroupInWindow={(g) => rt.openGroupInWindow(g)}
        onGroupMenu={(g, anchor) => openGroupMenu(menuCtx, g, anchor)}
        onRender={() => rt.emit()}
        onClose={() => closeSubPageViewInShell(rt)}
      />
    );
  }
  if (group && tab && rt.isNewTab(tab)) {
    const chosenIdentity = rt.newTabTargets.get(tab.id) ?? rt.windowIdentityId;
    return (
      <NewTabPage
        model={rt.model}
        tab={tab}
        currentWindowId={rt.currentWindowId}
        windowIdentityId={rt.windowIdentityId}
        targetIdentityId={chosenIdentity}
        draft={rt.newTabDrafts.get(tab.id) ?? ''}
        onDraftChange={(text) => { rt.newTabDrafts.set(tab.id, text); rt.emit(); }}
        onTargetIdentityChange={(id) => { rt.newTabTargets.set(tab.id, id); rt.emit(); }}
        onSubmitAddress={(text, targetId) => rt.openAddress(text, targetId)}
        onSelectTab={(id) => rt.selectTab(id)}
        normalizeAddress={rt.normalizeAddress}
        preconnect={preconnect}
        onOpenThisWindowGroup={(g) => {
          if (g.collapsed) rt.model.toggleCollapsed(g.id);
          rt.model.activateGroup(g.id);
          const targetTabId = g.activeTabId ?? g.tabIds[0];
          if (targetTabId) { rt.pendingLoads.delete(targetTabId); rt.model.activateTab(g.id, targetTabId); }
          rt.setView({ kind: 'group', groupId: g.id });
        }}
        onOpenOtherWindowGroup={(g) => rt.setView({ kind: 'groups', selectedId: g.id, query: '' })}
        onOpenSavedGroup={(saved, cross) => {
          if (cross) {
            const owner = rt.model.identity(saved.identityId);
            if (rt.host.available && saved.tabs[0]) {
              rt.host.openWindow({ open: saved.tabs[0].url, identity: owner.id, private: owner.isPrivate, reuse: !owner.isPrivate });
              return;
            }
          }
          const opened = rt.model.openSavedGroup(saved.id, rt.currentWindowId, saved.identityId);
          if (opened) rt.setView({ kind: 'group', groupId: opened.id });
        }}
        onCreateGroup={(name) => {
          const created = rt.model.createGroup(name, rt.windowIdentityId, rt.currentWindowId);
          rt.setView({ kind: 'groups', selectedId: created.id, query: '' });
        }}
        onOpenGroupsManager={() => rt.setView({ kind: 'groups', selectedId: rt.model.state.activeGroupId, query: '' })}
        onOpenBookmarks={() => openBookmarksViewInShell(rt)}
        onGroupMenu={(g, anchor) => openGroupMenu(menuCtx, g, anchor)}
        faviconUrl={(url) => rt.host.faviconUrl(url)}
        isPrivate={rt.privateWindow}
      />
    );
  }
  if (group && tab && tab.url === 'about:blank') return <main className="blank-tab-screen" />;
  return (
    <main className="group-view">
      <section className="page-area" data-group={group?.id ?? ''} />
    </main>
  );
}
