import type { MbHostLink, MbPageCommand, MbPageState } from '../../shared/api/hostLink.ts';
import type { MbGroup, MbModel, MbTab } from '../../entities/browser/model.ts';

export const PAGE_COMMANDS: readonly MbPageCommand[] = [
  'back',
  'forward',
  'reload',
  'reloadBypassingCache',
  'stop',
  'zoomIn',
  'zoomOut',
  'zoomReset',
];

const LINK_COMMANDS = ['openLinkInBackgroundTab', 'openLinkInForegroundTab', 'openLinkInNewWindow', 'peekLink'];

const SHELL_COMMANDS = [
  'newTab',
  'newTabFromClipboard',
  'closeTab',
  'closeWindow',
  'restoreTab',
  'nextTab',
  'previousTab',
  'mruNextTab',
  'mruPreviousTab',
  'mruCommit',
  ...Array.from({ length: 8 }, (_, index) => `selectTab${index + 1}`),
  'selectLastTab',
  'moveTabNext',
  'moveTabPrevious',
  'focusAddress',
  'focusSearch',
  'home',
  'fullscreen',
  'reloadKeymap',
  'newWindow',
  'newPrivateWindow',
  'find',
  'findNext',
  'findPrevious',
  'closeFind',
  'toggleBookmark',
  'openDownloads',
  'toggleDevTools',
  'openDevToolsConsole',
  'viewPageSource',
  'printPage',
  'savePageAs',
  'copyCleanUrl',
  'toggleSidebar',
  'closeGlance',
  'toggleNeuralRendering',
  'toggleNrCompare',
];

export const ALL_COMMANDS: ReadonlySet<string> = new Set([...PAGE_COMMANDS, ...LINK_COMMANDS, ...SHELL_COMMANDS]);

export interface CommandRunnerContext {
  model: MbModel;
  host: MbHostLink;
  pageStates: ReadonlyMap<string, MbPageState>;
  currentTab: () => { group: MbGroup; tab: MbTab } | undefined;
  stripOrder: () => string[];
  selectTab: (tabId: string | undefined) => void;
  newTab: (identityId?: string | null) => void;
  closeTab: (group: MbGroup, tab: MbTab) => void;
  closeCurrentWindow: () => void;
  stopTab: (tabId: string) => void;
  retryTab: (tab: MbTab, bypassCache?: boolean) => void;
  markTabLoading: (tabId: string) => void;
  focusAddress: () => void;
  openCommandPalette: () => void;
  openGroups: () => void;
  openAddressInNewTab: (text: string) => void;
  loadKeymap: () => Promise<void>;
  openFind: (tabId: string) => void;
  findAgain: (tabId: string, backwards: boolean) => void;
  closeFind: (tabId: string) => void;
  committedUrl: (tabId: string) => string;
  openDownloadsView: () => void;
  toggleDevTools: () => void;
  openDevToolsConsole: () => void;
  viewPageSource: (tab: MbTab) => void;
  savePageAs: (tab: MbTab) => void;
  copyCleanUrl: (tab: MbTab) => void;
  stepTabSwitcher: (delta: 1 | -1) => void;
  commitTabSwitcher: () => void;
  toggleSidebar: () => void;
  closeGlance: () => void;
  toggleNeuralRendering: () => void;
  toggleNrCompare: () => void;
}

function runPageCommand(ctx: CommandRunnerContext, command: string, current: { group: MbGroup; tab: MbTab } | undefined): void {
  if (!current) return;
  if (command === 'stop') {
    ctx.stopTab(current.tab.id);
    return;
  }
  if (command === 'reload' || command === 'reloadBypassingCache') {
    ctx.retryTab(current.tab, command === 'reloadBypassingCache');
    return;
  }
  if (command === 'back' || command === 'forward') {
    const canNav = ctx.pageStates.get(current.tab.id)?.[command === 'back' ? 'canGoBack' : 'canGoForward'];
    if (!canNav) return;
    ctx.markTabLoading(current.tab.id);
  }
  ctx.host.page(current.tab.id, command as MbPageCommand);
}

function runTabNavigationCommand(
  ctx: CommandRunnerContext,
  command: string,
  current: { group: MbGroup; tab: MbTab } | undefined,
): boolean {
  const order = ctx.stripOrder();
  const index = current ? order.indexOf(current.tab.id) : -1;
  const selectMatch = /^selectTab([1-8])$/.exec(command);
  if (selectMatch) {
    ctx.selectTab(order[Number(selectMatch[1]) - 1]);
    return true;
  }
  if (command === 'nextTab') {
    if (order.length) ctx.selectTab(order[(index + 1) % order.length]);
    return true;
  }
  if (command === 'previousTab') {
    if (order.length) ctx.selectTab(order[(index - 1 + order.length) % order.length]);
    return true;
  }
  if (command === 'selectLastTab') {
    ctx.selectTab(order[order.length - 1]);
    return true;
  }
  if (command === 'moveTabNext' && current) {
    ctx.model.moveTabBy(current.tab.id, 1);
    return true;
  }
  if (command === 'moveTabPrevious' && current) {
    ctx.model.moveTabBy(current.tab.id, -1);
    return true;
  }
  return false;
}

export function executeShellCommand(
  ctx: CommandRunnerContext,
  command: string,
  target?: { group: MbGroup; tab: MbTab },
): void {
  const current = target ?? ctx.currentTab();
  if ((PAGE_COMMANDS as readonly string[]).includes(command)) {
    runPageCommand(ctx, command, current);
    return;
  }
  if (runTabNavigationCommand(ctx, command, current)) return;
  switch (command) {
    case 'newTab': ctx.newTab(); break;
    case 'closeTab': if (current) ctx.closeTab(current.group, current.tab); break;
    case 'closeWindow': ctx.closeCurrentWindow(); break;
    case 'restoreTab': ctx.selectTab(ctx.model.reopenLastClosed()?.id); break;
    case 'focusAddress': ctx.focusAddress(); break;
    case 'focusSearch': ctx.openCommandPalette(); break;
    case 'home': ctx.openGroups(); break;
    case 'fullscreen': ctx.host.window('fullscreen'); break;
    case 'newTabFromClipboard': {
      const read = ctx.host.available ? ctx.host.clipboardText() : navigator.clipboard.readText();
      void read.then((text) => text.trim() && ctx.openAddressInNewTab(text)).catch(() => undefined);
      break;
    }
    case 'newWindow': ctx.host.openWindow(); break;
    case 'newPrivateWindow': ctx.host.openWindow({ private: true }); break;
    case 'reloadKeymap': void ctx.loadKeymap(); break;
    case 'find': if (current) ctx.openFind(current.tab.id); break;
    case 'findNext':
    case 'findPrevious': if (current) ctx.findAgain(current.tab.id, command === 'findPrevious'); break;
    case 'closeFind': if (current) ctx.closeFind(current.tab.id); break;
    case 'toggleBookmark': {
      const url = current ? ctx.committedUrl(current.tab.id) : '';
      if (current && /^https?:\/\//i.test(url)) ctx.model.toggleBookmark(url, current.tab.title, current.tab.icon);
      break;
    }
    case 'openDownloads': ctx.openDownloadsView(); break;
    case 'toggleDevTools': ctx.toggleDevTools(); break;
    case 'openDevToolsConsole': ctx.openDevToolsConsole(); break;
    case 'viewPageSource': if (current) ctx.viewPageSource(current.tab); break;
    case 'printPage': if (current) ctx.host.page(current.tab.id, 'print'); break;
    case 'savePageAs': if (current) ctx.savePageAs(current.tab); break;
    case 'copyCleanUrl': if (current) ctx.copyCleanUrl(current.tab); break;
    case 'mruNextTab': ctx.stepTabSwitcher(1); break;
    case 'mruPreviousTab': ctx.stepTabSwitcher(-1); break;
    case 'mruCommit': ctx.commitTabSwitcher(); break;
    case 'toggleSidebar': ctx.toggleSidebar(); break;
    case 'closeGlance': ctx.closeGlance(); break;
    case 'toggleNeuralRendering': ctx.toggleNeuralRendering(); break;
    case 'toggleNrCompare': ctx.toggleNrCompare(); break;
  }
}
