import { isWindowStateEvent } from '../../shared/api/hostLinkTypes.ts';
import type { MbHostEvent, MbPageState } from '../../shared/api/hostLink.ts';
import { getLocaleMode, setLocaleMode, t } from '../../i18n/i18n.tsx';
import { DEFAULT_IDENTITY_ID, PRIVATE_IDENTITY_ID } from '../../entities/browser/model.ts';
import { loadState } from '../../entities/browser/storage.ts';
import { hostOf, isAllowedNavigationUrl } from '../../shared/lib/url.ts';
import { showMenu } from '../../shared/ui/overlayStore.ts';
import { openPageContextMenu } from '../tab-menus/pageContextMenu.ts';
import { handleShaderCacheAlert, handleShaderCacheChanged } from '../shader-cache/shaderCacheAlerts.ts';
import { handlePermissionPrompt } from '../permissions/shellPermissions.ts';
import { isSiteMuted } from '../tabs/mutedSites.ts';
import type { ShellRuntime } from './shellRuntime.ts';

const AUTO_SUSPEND_MS = 120_000;
const AUTO_SLEEP_INACTIVE_GROUP_MS = 900_000;

function normalizeMatchUrl(url: string): string {
  const trimmed = url.trim();
  try {
    const parsed = new URL(trimmed);
    if (parsed.pathname === '/' && !parsed.search && !parsed.hash) {
      return `${parsed.protocol}//${parsed.host}`;
    }
    return parsed.href;
  } catch {
    return trimmed;
  }
}

function findWindowTabByUrl(
  rt: ShellRuntime,
  url: string,
  identityId: string,
): { group: ReturnType<ShellRuntime['visibleStripGroups']>[number]; tab: NonNullable<ShellRuntime['model']['state']['tabs'][string]> } | undefined {
  const wanted = normalizeMatchUrl(url);
  for (const group of rt.visibleStripGroups()) {
    for (const tab of rt.model.tabsOf(group)) {
      if (rt.closingTabs.has(tab.id)) continue;
      if (rt.model.effectiveIdentity(tab, group).id !== identityId) continue;
      if (normalizeMatchUrl(tab.url) === wanted) return { group, tab };
    }
  }
  return undefined;
}

export function initShellStartup(rt: ShellRuntime, params: URLSearchParams): void {
  const urlLang = params.get('lang');
  const savedLocale = rt.model.settings().locale;
  if (savedLocale) setLocaleMode(savedLocale);
  else if (urlLang === 'ru' || urlLang === 'en') setLocaleMode(urlLang);
  if (!rt.privateWindow) {
    if (!params.get('identity')) {
      const savedWinId = rt.model.state.windows?.[rt.currentWindowId]?.identityId;
      if (savedWinId && rt.model.state.identities.some((item) => item.id === savedWinId)) {
        rt.windowIdentityId = savedWinId;
      }
    }
    rt.host.setIdentity(rt.windowIdentityId);
    rt.model.registerWindow(
      rt.currentWindowId,
      rt.model.state.windows?.[rt.currentWindowId]?.name ?? t('app.windowName', { id: rt.currentWindowId }),
      rt.windowIdentityId,
    );
  }
  const openAtStart = params.get('open');
  const identityAtStart = params.get('identity');
  if (openAtStart && isAllowedNavigationUrl(openAtStart, true)) {
    const id = identityAtStart && rt.model.state.identities.some((item) => item.id === identityAtStart)
      ? identityAtStart
      : rt.privateWindow ? PRIVATE_IDENTITY_ID : DEFAULT_IDENTITY_ID;
    rt.windowIdentityId = id;
    rt.host.setIdentity(id);
    if (!rt.privateWindow) rt.model.registerWindow(rt.currentWindowId, t('app.windowName', { id: rt.currentWindowId }), id);
    const existing = findWindowTabByUrl(rt, openAtStart, id);
    if (existing) {
      rt.model.activateTab(existing.group.id, existing.tab.id);
      rt.view = { kind: 'group', groupId: existing.group.id };
    } else {
      const group = rt.looseGroupForWindow();
      rt.model.openTab(group.id, openAtStart);
      rt.view = { kind: 'group', groupId: group.id };
    }
  } else if (rt.privateWindow) {
    rt.newTab(PRIVATE_IDENTITY_ID);
  } else if (rt.pinnedGroupId) {
    const pinned = rt.model.group(rt.pinnedGroupId);
    if (pinned) {
      if (!identityAtStart && pinned.identityId) {
        rt.windowIdentityId = pinned.identityId;
        rt.host.setIdentity(rt.windowIdentityId);
      }
      rt.model.moveGroupToWindow(pinned.id, rt.currentWindowId);
      rt.model.activateGroup(pinned.id);
      const firstTab = pinned.activeTabId ?? pinned.tabIds[0];
      if (firstTab) rt.model.activateTab(pinned.id, firstTab);
      rt.view = { kind: 'group', groupId: pinned.id };
    }
  } else if (!rt.model.state.oobeCompleted) {
    rt.view = { kind: 'oobe' };
  } else {
    const startup = rt.model.settings().startupBehavior;
    const activeG = rt.model.group(rt.model.state.activeGroupId);
    if (startup === 'new-tab') rt.newTab(rt.windowIdentityId);
    else if (startup === 'last-session' && activeG?.activeTabId) rt.view = { kind: 'group', groupId: activeG.id };
    else rt.view = { kind: 'groups', selectedId: rt.model.state.activeGroupId, query: '' };
  }
  const savedTheme = rt.model.settings().theme;
  if (savedTheme) {
    rt.themeMode = savedTheme;
    rt.applyTheme();
  }
}

export function sweepShellIdleTabs(rt: ShellRuntime): void {
  if (!rt.memorySaver || !rt.host.available) return;
  const now = Date.now();
  const active = rt.currentTab();
  const splitId = rt.split.secondaryTabId;
  let changed = false;
  for (const group of rt.model.state.groups) {
    const isActiveGroup = active ? group.id === active.group.id : group.id === rt.model.state.activeGroupId;
    for (const tab of rt.model.tabsOf(group)) {
      if ((active && tab.id === active.tab.id) || tab.id === splitId || tab.state === 'sleeping') continue;
      const idle = now - tab.lastActive;
      if (!isActiveGroup && idle >= AUTO_SLEEP_INACTIVE_GROUP_MS) {
        rt.releaseTabRuntime(tab.id, true);
        rt.model.sleepTab(tab.id);
        changed = true;
      } else if (idle >= AUTO_SUSPEND_MS && !rt.suspended.has(tab.id)) {
        rt.suspended.add(tab.id);
        rt.host.suspend(tab.id, true);
        changed = true;
      }
    }
  }
  if (changed) rt.emit();
}

function handlePageStateEvent(rt: ShellRuntime, event: Extract<MbHostEvent, { type: 'state' }>): void {
  const wasStopped = rt.loadingDelay.shouldIgnoreStoppedEvent(event.tab, event.loading);
  if (!wasStopped && rt.loadingDelay.isRepeatAbortEvent(event.tab, event.loading, !!event.hasContent, event.error ?? '')) return;
  const prevState = rt.pageStates.get(event.tab);
  const keepContent = !!prevState?.hasContent && !event.error && !!event.url && prevState.url === event.url && !rt.pendingLoads.has(event.tab);
  const effectiveHasContent = !!event.hasContent || keepContent;
  if (wasStopped) {
    rt.pendingLoads.delete(event.tab);
    rt.loadingDelay.clear(event.tab);
  } else if (event.loading && !effectiveHasContent && !event.error) {
    rt.pendingLoads.add(event.tab);
    rt.loadingDelay.start(event.tab, false);
  } else if (!event.loading || effectiveHasContent || event.error) {
    rt.pendingLoads.delete(event.tab);
    rt.loadingDelay.clear(event.tab);
  }
  const cleanState: MbPageState = wasStopped
    ? { ...event, loading: false, error: '', hasContent: effectiveHasContent }
    : { ...event, hasContent: effectiveHasContent };
  rt.pageStates.set(event.tab, cleanState);
  const tab = rt.model.state.tabs[event.tab];
  const group = tab ? rt.model.groupOf(tab.id) : undefined;
  const isRealDoc = !!event.url && event.url !== 'about:blank' && !event.url.startsWith('about:neterror') && !event.url.startsWith('about:certerror');
  if (cleanState.error || (!isRealDoc && !!event.url && (cleanState.hasContent || !cleanState.loading))) {
    rt.loadingDelay.setCommittedUrl(event.tab, '');
    if (cleanState.error) rt.imposter.cancelWake(event.tab);
  } else if (isRealDoc && cleanState.hasContent) {
    rt.loadingDelay.setCommittedUrl(event.tab, event.url);
    rt.imposter.onTabContentReady(event.tab);
  } else if (isRealDoc && !cleanState.loading) {
    rt.imposter.onTabContentReady(event.tab);
  }
  if (tab && group && isRealDoc && (event.hasContent || !event.loading)) {
    const id = rt.model.effectiveIdentity(tab, group);
    rt.host.noteUrl(tab.id, id, event.url);
    const title = event.title || hostOf(event.url);
    rt.model.updateTab(tab.id, { url: event.url, title });
    if (isSiteMuted(event.url) && !tab.muted) {
      rt.model.setTabMuted(tab.id, true);
      if (rt.host.isStarted(tab.id)) rt.host.page(tab.id, 'mute');
    }
    if (!id.isPrivate && !event.error) rt.model.recordHistory(event.url, title, tab.icon, id.id);
  } else {
    rt.emit();
  }
}

function showHistoryEvent(rt: ShellRuntime, event: Extract<MbHostEvent, { type: 'history' }>): void {
  const request = rt.consumeHistoryRequest();
  if (!request || request.tab !== event.tab) return;
  const anchor = document.querySelector<HTMLElement>(`[data-nav="${request.direction < 0 ? 'back' : 'forward'}"]`);
  if (!anchor) return;
  const indexes: number[] = [];
  for (let i = event.current + request.direction; i >= 0 && i < event.entries.length && indexes.length < 15; i += request.direction) {
    indexes.push(i);
  }
  if (!indexes.length) return;
  showMenu(
    anchor,
    indexes.map((index) => ({
      label: event.entries[index].title || event.entries[index].url,
      onSelect: () => {
        rt.markTabLoading(request.tab);
        rt.host.go(request.tab, index - event.current);
      },
    })),
  );
}

function handleOpenFromPage(rt: ShellRuntime, event: Extract<MbHostEvent, { type: 'openTab' }>): void {
  if (!isAllowedNavigationUrl(event.url, false)) return;
  const source = rt.model.state.tabs[event.tab];
  const group = rt.model.groupOf(event.tab);
  if (!source || !group) return;
  if (event.disposition === 'glance') {
    const id = rt.model.effectiveIdentity(source, group);
    rt.glance.open({ url: event.url, sourceTabId: event.tab, identityId: id.id, persistent: !id.isPrivate && !rt.privateWindow });
    return;
  }
  if (event.disposition === 'window') {
    rt.host.openWindow({ open: event.url, private: rt.privateWindow });
    return;
  }
  const tab = rt.model.openTabAfter(event.tab, event.url, event.disposition !== 'background');
  if (!tab) return;
  rt.markTabLoading(tab.id);
  if (event.disposition === 'background') rt.host.startInBackground(tab, rt.model.effectiveIdentity(tab, group));
  else rt.setView({ kind: 'group', groupId: group.id });
}

function handleCdpTabEvent(rt: ShellRuntime, event: MbHostEvent): boolean {
  if (event.type === 'cdpOpenTab') {
    const group = rt.looseGroupForWindow();
    const url = event.url || 'about:blank';
    rt.model.openTabWithId(group.id, event.tab, url);
    rt.setView({ kind: 'group', groupId: group.id });
    return true;
  }
  if (event.type === 'cdpCloseTab') {
    const group = rt.model.groupOf(event.tab);
    if (group) {
      rt.releaseTabRuntime(event.tab, false);
      rt.model.closeTab(group.id, event.tab);
      rt.emit();
    }
    return true;
  }
  if (event.type === 'cdpActivateTab') {
    const group = rt.model.groupOf(event.tab);
    if (group) {
      rt.model.activateTab(group.id, event.tab);
      rt.setView({ kind: 'group', groupId: group.id });
    }
    return true;
  }
  return false;
}

function handleTabLifecycleEvent(rt: ShellRuntime, event: MbHostEvent): boolean {
  if (handleCdpTabEvent(rt, event)) return true;
  if (event.type === 'attachTab') {
    const group = rt.looseGroupForWindow();
    const idParam = event.identity && event.identity !== group.identityId ? event.identity : null;
    const tab = rt.model.openTab(group.id, event.url, idParam);
    if (tab && event.title) rt.model.updateTab(tab.id, { title: event.title });
    rt.setView({ kind: 'group', groupId: group.id });
    return true;
  }
  if (event.type === 'openTabInProfile') {
    const group = rt.looseGroupForWindow();
    const targetIdentity = event.identity || group.identityId;
    const existing = findWindowTabByUrl(rt, event.url, targetIdentity);
    if (existing) {
      rt.selectTab(existing.tab.id);
      return true;
    }
    const idParam = event.identity && event.identity !== group.identityId ? event.identity : null;
    const tab = rt.model.openTab(group.id, event.url, idParam);
    if (tab) rt.markTabLoading(tab.id);
    rt.setView({ kind: 'group', groupId: group.id });
    return true;
  }
  if (event.type === 'focusGroup') {
    const group = rt.model.group(event.group);
    if (group) {
      if (group.collapsed) rt.model.toggleCollapsed(group.id);
      rt.model.activateGroup(group.id);
      rt.setView({ kind: 'group', groupId: group.id });
    }
    return true;
  }
  return false;
}

export function dispatchHostEvent(rt: ShellRuntime, event: MbHostEvent): void {
  const rawEvent: unknown = event;
  if (isWindowStateEvent(rawEvent)) {
    if (rt.windowMaximized !== rawEvent.maximized) {
      rt.windowMaximized = rawEvent.maximized;
      rt.emit();
    }
    return;
  }
  if (handleTabLifecycleEvent(rt, event)) return;
  switch (event.type) {
    case 'state': handlePageStateEvent(rt, event); break;
    case 'dismissOverlay':
      rt.extensions.dismissTransientOverlays();
      rt.downloads.closePopover(false);
      break;
    case 'crashed':
      rt.host.forget(event.tab);
      rt.suspended.delete(event.tab);
      rt.waiting.delete(event.tab);
      rt.pageStates.delete(event.tab);
      rt.pendingLoads.delete(event.tab);
      rt.loadingDelay.release(event.tab);
      rt.imposter.cancelWake(event.tab);
      if (rt.split.secondaryTabId === event.tab) rt.split.close();
      if (rt.currentTab()?.tab.id === event.tab) {
        rt.troubled.set(event.tab, 'crashed');
      } else {
        rt.troubled.delete(event.tab);
      }
      rt.emit();
      break;
    case 'hung':
      rt.imposter.cancelWake(event.tab);
      rt.troubled.set(event.tab, 'hung');
      rt.emit();
      break;
    case 'responding':
      rt.troubled.delete(event.tab);
      rt.waiting.delete(event.tab);
      rt.emit();
      break;
    case 'command': rt.runCommand(event.command); break;
    case 'openTab': handleOpenFromPage(rt, event); break;
    case 'history': showHistoryEvent(rt, event); break;
    case 'stateChanged':
      if (!rt.privateWindow) {
        void loadState(rt.host).then((state) => {
          rt.model.replace(state);
          const savedTheme = rt.model.settings().theme;
          if (savedTheme && savedTheme !== rt.themeMode) {
            rt.themeMode = savedTheme;
            rt.applyTheme();
          }
          const savedLocale = rt.model.settings().locale;
          if (savedLocale && savedLocale !== getLocaleMode()) {
            setLocaleMode(savedLocale);
          }
        });
      }
      break;
    case 'findResult': {
      const st = rt.finds.get(event.tab);
      if (!st?.open) return;
      st.found = event.found;
      st.current = event.current;
      st.total = event.total;
      rt.emit();
      break;
    }
    case 'downloadsChanged': void rt.downloads.refresh(); break;
    case 'snapshot': rt.imposter.onSnapshotStored(event.tab, event.rev); break;
    case 'permissionPrompt': handlePermissionPrompt(rt, event); break;
    case 'contextMenu': openPageContextMenu(rt, event); break;
    case 'shaderCacheAlert': handleShaderCacheAlert(rt, event); break;
    case 'shaderCacheChanged': handleShaderCacheChanged(rt, event); break;
  }
}
