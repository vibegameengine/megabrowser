import { stepSwitcherIndex } from './mruOrder.ts';

export type SwitcherTrigger = 'keyboard' | 'mouse';

export interface TabSwitcherState {
  open: boolean;
  tabIds: string[];
  selectedIndex: number;
  openedBy: SwitcherTrigger;
}

export class TabSwitcherController {
  open = false;
  tabIds: string[] = [];
  selectedIndex = 0;
  openedBy: SwitcherTrigger = 'keyboard';

  step(orderedIds: readonly string[], delta: 1 | -1, openedBy: SwitcherTrigger = 'keyboard'): boolean {
    if (!this.open) {
      const minCount = openedBy === 'mouse' ? 1 : 2;
      if (orderedIds.length < minCount) return false;
      this.open = true;
      this.openedBy = openedBy;
      this.tabIds = [...orderedIds];
      this.selectedIndex = orderedIds.length < 2 ? 0 : (delta > 0 ? 1 : this.tabIds.length - 1);
      return true;
    }
    if (this.tabIds.length === 0) {
      this.open = false;
      return false;
    }
    this.selectedIndex = stepSwitcherIndex(this.selectedIndex, delta, this.tabIds.length);
    return true;
  }

  selectIndex(index: number): boolean {
    if (!this.open || index < 0 || index >= this.tabIds.length || index === this.selectedIndex) return false;
    this.selectedIndex = index;
    return true;
  }

  commit(): string | null {
    if (!this.open) return null;
    const chosen = this.tabIds[this.selectedIndex] ?? null;
    this.open = false;
    this.tabIds = [];
    this.selectedIndex = 0;
    this.openedBy = 'keyboard';
    return chosen;
  }

  cancel(): boolean {
    if (!this.open) return false;
    this.open = false;
    this.tabIds = [];
    this.selectedIndex = 0;
    this.openedBy = 'keyboard';
    return true;
  }
}
