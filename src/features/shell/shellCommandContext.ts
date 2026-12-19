import type { MbGroup, MbTab } from '../../entities/browser/model.ts';
import { copyCleanUrlInShell, savePageAsInShell, viewPageSourceInShell } from '../tabs/shellTabActions.ts';
import { commitTabSwitcherInShell, stepTabSwitcherInShell } from '../tab-switcher/shellTabSwitcher.ts';
import { executeShellCommand } from './shellCommands.ts';
import type { ShellRuntime } from './shellRuntime.ts';

function toggleNeuralRenderingInShell(rt: ShellRuntime): void {
  const c = rt.currentTab();
  if (!c) return;
  const url = rt.loadingDelay.committedUrl(c.tab.id) || c.tab.url;
  let origin = '';
  try { origin = new URL(url).origin; } catch { return; }
  const st = rt.extensions.status;
  if (!st?.gpu.supported || !st.nr.runtimeInstalled || !st.nr.modelValid) return;
  if (!rt.extensions.isOriginAllowed(c.tab.id, origin)) {
    rt.extensions.allowOriginInTab(c.tab.id, origin);
  }
  const on = rt.extensions.isAutoBoundTo(c.tab.id, url);
  void rt.extensions.setAutoNrConfig({ enabled: !on, splitEnabled: false }, c.tab.id, url);
}

function toggleNrCompareInShell(rt: ShellRuntime): void {
  const c = rt.currentTab();
  if (!c) return;
  const url = rt.loadingDelay.committedUrl(c.tab.id) || c.tab.url;
  if (!rt.extensions.isAutoBoundTo(c.tab.id, url)) return;
  const split = !rt.extensions.status?.nr.autoNr?.splitEnabled;
  void rt.extensions.setAutoNrConfig({ splitEnabled: split }, c.tab.id, url);
}

export function runShellCommand(
  rt: ShellRuntime,
  command: string,
  target?: { group: MbGroup; tab: MbTab },
): void {
  executeShellCommand(
    {
      model: rt.model,
      host: rt.host,
      pageStates: rt.pageStates,
      currentTab: () => rt.currentTab(),
      stripOrder: () => rt.stripOrder(),
      selectTab: (id) => rt.selectTab(id),
      newTab: (id) => rt.newTab(id),
      closeTab: (g, t) => rt.closeTab(g, t),
      closeCurrentWindow: () => rt.closeCurrentWindow(),
      stopTab: (id) => rt.stopTab(id),
      retryTab: (t, b) => rt.retryTab(t, b),
      markTabLoading: (id) => rt.markTabLoading(id),
      focusAddress: () => rt.focusAddress(),
      openCommandPalette: () => rt.togglePalette(),
      openGroups: () => rt.setView({ kind: 'groups', selectedId: rt.model.state.activeGroupId, query: '' }),
      openAddressInNewTab: (text) => rt.openAddressInNewTab(text),
      loadKeymap: () => rt.loadKeymap(),
      openFind: (id) => rt.openFind(id),
      findAgain: (id, back) => rt.findAgain(id, back),
      closeFind: (id) => rt.closeFind(id),
      committedUrl: (id) => rt.loadingDelay.committedUrl(id),
      openDownloadsView: () => rt.openDownloadsView(),
      toggleDevTools: () => rt.devtools.toggle(),
      openDevToolsConsole: () => rt.devtools.toggle('console'),
      viewPageSource: (tab) => viewPageSourceInShell(rt, tab),
      savePageAs: (tab) => savePageAsInShell(rt, tab),
      copyCleanUrl: (tab) => copyCleanUrlInShell(rt, tab),
      stepTabSwitcher: (delta) => stepTabSwitcherInShell(rt, delta),
      commitTabSwitcher: () => commitTabSwitcherInShell(rt),
      toggleSidebar: () => {
        const s = rt.model.settings();
        if (s.tabLayout === 'vertical') rt.model.updateSettings({ sidebarCompact: !s.sidebarCompact });
        else rt.model.updateSettings({ tabLayout: 'vertical' });
      },
      closeGlance: () => { rt.glance.close(); },
      toggleNeuralRendering: () => toggleNeuralRenderingInShell(rt),
      toggleNrCompare: () => toggleNrCompareInShell(rt),
    },
    command,
    target,
  );
}
