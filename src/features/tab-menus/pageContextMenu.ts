import type { MbHostEvent } from '../../shared/api/hostLink.ts';
import { hostCopyImage, hostSaveAs } from '../../shared/api/hostPageActions.ts';
import { formatShortcut, t } from '../../i18n/i18n.tsx';
import { cleanTrackingUrl, hasTrackingParams } from '../../shared/lib/cleanUrl.ts';
import { displayUrl, isAllowedNavigationUrl } from '../../shared/lib/url.ts';
import { showMenuAtPoint, type MenuEntrySpec } from '../../shared/ui/overlayStore.ts';
import type { ShellRuntime } from '../shell/shellRuntime.ts';

type PageContextEvent = Extract<MbHostEvent, { type: 'contextMenu' }>;

function openUrlInTab(rt: ShellRuntime, tabId: string, url: string, foreground = false): void {
  const group = rt.model.groupOf(tabId);
  if (!group || !isAllowedNavigationUrl(url, true)) return;
  const opened = rt.model.openTabAfter(tabId, url, foreground);
  if (!opened) return;
  rt.markTabLoading(opened.id);
  if (foreground) {
    rt.setView({ kind: 'group', groupId: group.id });
  } else {
    rt.host.startInBackground(opened, rt.model.effectiveIdentity(opened, group));
  }
}

function appendLinkEntries(rt: ShellRuntime, ev: PageContextEvent, entries: MenuEntrySpec[]): void {
  if (!ev.linkUrl || !isAllowedNavigationUrl(ev.linkUrl, false)) return;
  const tab = rt.model.state.tabs[ev.tab];
  const group = tab ? rt.model.groupOf(ev.tab) : undefined;
  entries.push(
    { label: t('pageMenu.openLinkTab'), icon: 'plus', onSelect: () => openUrlInTab(rt, ev.tab, ev.linkUrl, false) },
    {
      label: t('glance.peekLink'),
      icon: 'search',
      shortcut: formatShortcut('Alt+Click'),
      onSelect: () => {
        const id = tab && group ? rt.model.effectiveIdentity(tab, group) : rt.model.identity(rt.windowIdentityId);
        rt.glance.open({ url: ev.linkUrl, sourceTabId: ev.tab, identityId: id.id, persistent: !id.isPrivate && !rt.privateWindow });
      },
    },
    { label: t('pageMenu.openLinkWindow'), icon: 'window', onSelect: () => rt.host.openWindow({ open: ev.linkUrl, private: rt.privateWindow }) },
    { label: t('pageMenu.openLinkPrivate'), icon: 'private', onSelect: () => rt.host.openWindow({ open: ev.linkUrl, private: true }) },
    { label: t('pageMenu.saveLinkAs'), icon: 'save', onSelect: () => hostSaveAs(rt.host, ev.linkUrl, rt.windowIdentityId, rt.privateWindow, 'link.html') },
    { label: t('pageMenu.copyLink'), icon: 'link', onSelect: () => { rt.copyUrl(displayUrl(ev.linkUrl)); rt.showToast(t('menu.copiedUrlToast')); } },
  );
  if (hasTrackingParams(ev.linkUrl)) {
    entries.push({
      label: t('pageMenu.copyCleanLink'),
      icon: 'cleanLink',
      onSelect: () => { rt.copyUrl(displayUrl(cleanTrackingUrl(ev.linkUrl))); rt.showToast(t('menu.copiedUrlToast')); },
    });
  }
  entries.push('separator');
}

function appendImageEntries(rt: ShellRuntime, ev: PageContextEvent, entries: MenuEntrySpec[]): void {
  if (!ev.imageUrl || !isAllowedNavigationUrl(ev.imageUrl, false)) return;
  entries.push(
    { label: t('pageMenu.openImageTab'), icon: 'image', onSelect: () => openUrlInTab(rt, ev.tab, ev.imageUrl, false) },
    { label: t('pageMenu.saveImageAs'), icon: 'save', onSelect: () => hostSaveAs(rt.host, ev.imageUrl, rt.windowIdentityId, rt.privateWindow, 'image.png') },
    { label: t('pageMenu.copyImageBitmap'), icon: 'copy', onSelect: () => hostCopyImage(rt.host, ev.imageUrl) },
    { label: t('pageMenu.copyImage'), icon: 'link', onSelect: () => { rt.copyUrl(displayUrl(ev.imageUrl)); rt.showToast(t('menu.copiedUrlToast')); } },
    'separator',
  );
}

function appendEditOrSelectionEntries(rt: ShellRuntime, ev: PageContextEvent, entries: MenuEntrySpec[]): void {
  if (ev.editable) {
    entries.push(
      { label: t('pageMenu.undo'), icon: 'undo', shortcut: formatShortcut('Ctrl+Z'), onSelect: () => rt.host.page(ev.tab, 'undo') },
      { label: t('pageMenu.redo'), icon: 'redo', shortcut: formatShortcut('Ctrl+Y'), onSelect: () => rt.host.page(ev.tab, 'redo') },
      'separator',
      { label: t('pageMenu.cut'), icon: 'cut', shortcut: formatShortcut('Ctrl+X'), onSelect: () => rt.host.page(ev.tab, 'cut') },
      { label: t('pageMenu.copy'), icon: 'copy', shortcut: formatShortcut('Ctrl+C'), onSelect: () => rt.host.page(ev.tab, 'copy') },
      { label: t('pageMenu.paste'), icon: 'paste', shortcut: formatShortcut('Ctrl+V'), onSelect: () => rt.host.page(ev.tab, 'paste') },
      { label: t('pageMenu.selectAll'), icon: 'selectAll', shortcut: formatShortcut('Ctrl+A'), onSelect: () => rt.host.page(ev.tab, 'selectAll') },
      'separator',
    );
    return;
  }
  if (ev.selection) {
    const short = ev.selection.length > 28 ? `${ev.selection.slice(0, 28)}…` : ev.selection;
    entries.push(
      { label: t('pageMenu.copy'), icon: 'copy', shortcut: formatShortcut('Ctrl+C'), onSelect: () => rt.host.page(ev.tab, 'copy') },
      { label: t('pageMenu.searchSelection', { text: short }), icon: 'search', onSelect: () => rt.openAddressInNewTab(ev.selection) },
      'separator',
    );
  }
}

export function openPageContextMenu(rt: ShellRuntime, ev: PageContextEvent): void {
  const tab = rt.model.state.tabs[ev.tab];
  if (!tab) return;
  const pageState = rt.pageStates.get(ev.tab);
  const pageUrl = rt.loadingDelay.committedUrl(tab.id) || pageState?.url || tab.url;
  const canSaveOrSource = /^https?:\/\//i.test(pageUrl);
  const bookmarked = canSaveOrSource && rt.model.isBookmarked(pageUrl);
  const entries: MenuEntrySpec[] = [
    {
      iconBar: [
        { icon: 'back', label: t('pageMenu.back'), shortcut: formatShortcut('Alt+Left'), disabled: !pageState?.canGoBack, onSelect: () => { rt.markTabLoading(ev.tab); rt.host.page(ev.tab, 'back'); } },
        { icon: 'forward', label: t('pageMenu.forward'), shortcut: formatShortcut('Alt+Right'), disabled: !pageState?.canGoForward, onSelect: () => { rt.markTabLoading(ev.tab); rt.host.page(ev.tab, 'forward'); } },
        { icon: 'reload', label: t('pageMenu.reload'), shortcut: formatShortcut('Ctrl+R'), onSelect: () => rt.retryTab(tab, false) },
        { icon: bookmarked ? 'bookmarkFilled' : 'bookmark', label: t(bookmarked ? 'pageMenu.removeBookmark' : 'pageMenu.bookmark'), shortcut: formatShortcut('Ctrl+D'), disabled: !canSaveOrSource, active: bookmarked, onSelect: () => rt.model.toggleBookmark(pageUrl, tab.title, tab.icon) },
      ],
    },
    'separator',
  ];
  appendLinkEntries(rt, ev, entries);
  appendImageEntries(rt, ev, entries);
  appendEditOrSelectionEntries(rt, ev, entries);
  entries.push(
    { label: t('pageMenu.savePageAs'), icon: 'save', shortcut: formatShortcut('Ctrl+S'), disabled: !canSaveOrSource, onSelect: () => hostSaveAs(rt.host, pageUrl, rt.windowIdentityId, rt.privateWindow, 'page.html') },
    { label: t('pageMenu.print'), icon: 'print', shortcut: formatShortcut('Ctrl+P'), onSelect: () => rt.host.page(ev.tab, 'print') },
    { label: t(hasTrackingParams(pageUrl) ? 'menu.copyCleanAddress' : 'menu.copyAddress'), icon: hasTrackingParams(pageUrl) ? 'cleanLink' : 'link', shortcut: formatShortcut('Ctrl+Shift+C'), onSelect: () => { rt.copyUrl(displayUrl(cleanTrackingUrl(pageUrl))); rt.showToast(t('menu.copiedUrlToast')); } },
    'separator',
    { label: t('pageMenu.viewSource'), icon: 'code', shortcut: formatShortcut('Ctrl+U'), disabled: !canSaveOrSource, onSelect: () => openUrlInTab(rt, ev.tab, `view-source:${pageUrl}`, true) },
    { label: t('pageMenu.inspect'), icon: 'inspect', shortcut: formatShortcut('Ctrl+Shift+I'), onSelect: () => rt.devtools.inspectAt(ev.x, Math.max(0, ev.y - 45)) },
  );
  rt.host.focusShell();
  showMenuAtPoint(ev.x, ev.y, entries);
}
