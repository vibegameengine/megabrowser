import type { ShellRuntime } from '../shell/shellRuntime.ts';
import { sortTabsByMru } from '../tab-switcher/mruOrder.ts';

export function openSplitWithTabInShell(rt: ShellRuntime, tabId: string): void {
  const primary = rt.currentTab();
  if (!primary || primary.tab.id === tabId) return;
  const tab = rt.model.state.tabs[tabId];
  const group = tab ? rt.model.groupOf(tabId) : undefined;
  if (!tab || !group) return;
  rt.wakeTab(tab.id);
  rt.host.startInBackground(tab, rt.model.effectiveIdentity(tab, group));
  rt.split.open(tab.id);
}

export function openSplitWithRecentInShell(rt: ShellRuntime): void {
  const primary = rt.currentTab();
  if (!primary) return;
  const tabs = [];
  for (const group of rt.visibleStripGroups()) {
    for (const tab of rt.model.tabsOf(group)) {
      if (!rt.closingTabs.has(tab.id)) tabs.push(tab);
    }
  }
  const ordered = sortTabsByMru(tabs, primary.tab.id);
  const second = ordered.find((t) => t.id !== primary.tab.id);
  if (second) openSplitWithTabInShell(rt, second.id);
}

export function swapSplitPanesInShell(rt: ShellRuntime): void {
  const primary = rt.currentTab();
  const secondaryId = rt.split.secondaryTabId;
  if (!primary || !secondaryId || primary.tab.id === secondaryId) return;
  rt.split.open(primary.tab.id);
  rt.selectTab(secondaryId);
}
