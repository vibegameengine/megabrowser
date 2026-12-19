import type { MbTab } from '../../entities/browser/model.ts';

export function sortTabsByMru(tabs: readonly MbTab[], activeTabId?: string): MbTab[] {
  return [...tabs].sort((a, b) => {
    if (a.id === activeTabId && b.id !== activeTabId) return -1;
    if (b.id === activeTabId && a.id !== activeTabId) return 1;
    return (b.lastActive ?? 0) - (a.lastActive ?? 0);
  });
}

export function stepSwitcherIndex(current: number, delta: number, count: number): number {
  if (count <= 0) return 0;
  return (((current + delta) % count) + count) % count;
}
