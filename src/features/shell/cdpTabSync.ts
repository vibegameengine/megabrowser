import type { ShellRuntime } from './shellRuntime.ts';

const lastPayloads = new WeakMap<ShellRuntime, string>();

export function syncWindowTabsToCdp(rt: ShellRuntime): void {
  if (!rt.host.available) return;
  const tabs: { id: string; url: string; title: string }[] = [];
  for (const group of rt.visibleStripGroups()) {
    for (const tab of rt.model.tabsOf(group)) {
      if (rt.closingTabs.has(tab.id)) continue;
      const state = rt.pageStates.get(tab.id);
      tabs.push({ id: tab.id, url: state?.url || tab.url, title: state?.title || tab.title });
    }
  }
  const serialized = JSON.stringify(tabs);
  if (lastPayloads.get(rt) === serialized) return;
  lastPayloads.set(rt, serialized);
  void rt.host.fetchHostJson(`/cdp-tabs-sync?window=${encodeURIComponent(rt.currentWindowId)}`, {
    method: 'POST',
    body: tabs,
  });
}
