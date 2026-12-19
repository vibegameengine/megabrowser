import type { ShellRuntime } from '../shell/shellRuntime.ts';
import type { SwitcherCardItem, SwitcherClosedItem } from './TabSwitcherOverlay.tsx';
import type { SwitcherTrigger } from './switcherStore.ts';
import { sortTabsByMru } from './mruOrder.ts';

function collectWindowMruIds(rt: ShellRuntime): string[] {
  const tabs = [];
  for (const group of rt.visibleStripGroups()) {
    for (const tab of rt.model.tabsOf(group)) {
      if (!rt.closingTabs.has(tab.id)) tabs.push(tab);
    }
  }
  const activeId = rt.currentTab()?.tab.id;
  return sortTabsByMru(tabs, activeId).map((t) => t.id);
}

export function stepTabSwitcherInShell(rt: ShellRuntime, delta: 1 | -1, openedBy: SwitcherTrigger = 'keyboard'): void {
  const ids = rt.tabSwitcher.open ? rt.tabSwitcher.tabIds : collectWindowMruIds(rt);
  if (rt.tabSwitcher.step(ids, delta, openedBy)) rt.emit();
}

export function openTabSwitcherFromMenuInShell(rt: ShellRuntime): void {
  stepTabSwitcherInShell(rt, 1, 'mouse');
}

export function commitTabSwitcherInShell(rt: ShellRuntime, explicitTabId?: string): void {
  const chosen = rt.tabSwitcher.commit();
  const targetId = explicitTabId ?? chosen;
  if (targetId) rt.selectTab(targetId);
  rt.emit();
}

export function cancelTabSwitcherInShell(rt: ShellRuntime): void {
  if (rt.tabSwitcher.cancel()) rt.emit();
}

export function buildSwitcherItems(rt: ShellRuntime): SwitcherCardItem[] {
  const items: SwitcherCardItem[] = [];
  for (const id of rt.tabSwitcher.tabIds) {
    if (rt.closingTabs.has(id)) continue;
    const tab = rt.model.state.tabs[id];
    const group = tab ? rt.model.groupOf(id) : undefined;
    if (!tab || !group) continue;
    items.push({ tab, group, audible: !!rt.pageStates.get(id)?.audible });
  }
  return items;
}

export function buildSwitcherClosedItems(rt: ShellRuntime): SwitcherClosedItem[] {
  return (rt.model.state.closed ?? []).slice(0, 6).map((entry, index) => ({
    index,
    title: entry.tab.title,
    url: entry.tab.url,
    groupName: entry.groupName,
  }));
}
