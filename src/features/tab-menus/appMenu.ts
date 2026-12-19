import { formatShortcut, t } from '../../i18n/i18n.tsx';
import { showMenu, type MenuEntrySpec } from '../../shared/ui/overlayStore.ts';
import type { ShellMenuContext } from './shellMenus.ts';

function pushAppNavigationEntries(ctx: ShellMenuContext, entries: MenuEntrySpec[]): void {
  if (ctx.canReopenClosedTab?.() && ctx.reopenClosedTab) {
    entries.push({ label: t('menu.reopenClosedTab'), shortcut: formatShortcut('Ctrl+Shift+T'), onSelect: ctx.reopenClosedTab });
  }
  entries.push({ label: t('menu.groups'), onSelect: ctx.openGroups });
  if (ctx.openBookmarks) entries.push({ label: t('menu.bookmarks'), icon: 'bookmark', onSelect: ctx.openBookmarks });
  if (ctx.openHistory) entries.push({ label: t('menu.history'), onSelect: ctx.openHistory });
  if (ctx.toggleBookmarksBar) {
    entries.push({ label: t('menu.bookmarksBar'), checked: !!ctx.model.settings().showBookmarksBar, onSelect: ctx.toggleBookmarksBar });
  }
  entries.push(
    { label: t('menu.downloads', { shortcut: formatShortcut('Ctrl+J') }), onSelect: ctx.openDownloads },
    { label: t('menu.tabOverview'), onSelect: ctx.openOverview },
    { label: t('switcher.menuItem', { shortcut: formatShortcut('Ctrl+Tab') }), onSelect: ctx.openTabSwitcher },
    { label: t(ctx.model.settings().tabLayout === 'vertical' ? 'vtabs.showHorizontally' : 'vtabs.showVertically'), onSelect: ctx.toggleTabLayout },
  );
}

function pushAppToolEntries(ctx: ShellMenuContext, entries: MenuEntrySpec[]): void {
  if (ctx.findInPage) entries.push({ label: t('menu.findInPage'), icon: 'search', shortcut: formatShortcut('Ctrl+F'), onSelect: ctx.findInPage });
  if (ctx.zoomOut && ctx.zoomReset && ctx.zoomIn) {
    const pct = ctx.zoomPercent ? `${ctx.zoomPercent()}%` : '100%';
    entries.push({
      zoomBar: {
        label: t('menu.zoomLabel'),
        percent: pct,
        outLabel: t('menu.zoomOut'),
        resetLabel: t('menu.zoomReset'),
        inLabel: t('menu.zoomIn'),
        onOut: ctx.zoomOut,
        onReset: ctx.zoomReset,
        onIn: ctx.zoomIn,
      },
    });
  }
  if (ctx.printPage) entries.push({ label: t('pageMenu.print'), icon: 'print', shortcut: formatShortcut('Ctrl+P'), onSelect: ctx.printPage });
  entries.push({ label: t('menu.commandPalette', { shortcut: formatShortcut('Ctrl+K') }), onSelect: ctx.openPalette });
}

export function openAppMenu(ctx: ShellMenuContext, anchor: HTMLElement): void {
  const entries: MenuEntrySpec[] = [
    { label: t('menu.newWindow'), onSelect: () => ctx.host.openWindow() },
    { label: t('menu.newPrivateWindow'), onSelect: () => ctx.host.openWindow({ private: true }) },
    'separator',
  ];
  pushAppNavigationEntries(ctx, entries);
  entries.push('separator');
  pushAppToolEntries(ctx, entries);
  entries.push(
    'separator',
    { label: t('menu.theme', { theme: ctx.themeLabel() }), onSelect: ctx.cycleTheme },
    { label: t('ext.menuItem'), onSelect: ctx.openExtensions },
    { label: t('menu.settings'), onSelect: ctx.openSettings },
  );
  showMenu(anchor, entries);
}
