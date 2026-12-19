export class SplitViewController {
  secondaryTabId: string | null = null;
  ratio = 0.5;

  constructor(private readonly onChange: () => void) {}

  open(tabId: string): void {
    if (!tabId) return;
    this.secondaryTabId = tabId;
    this.onChange();
  }

  setRatio(next: number): void {
    const clamped = Math.max(0.2, Math.min(0.8, Math.round(next * 1000) / 1000));
    if (clamped === this.ratio) return;
    this.ratio = clamped;
    this.onChange();
  }

  close(): void {
    if (!this.secondaryTabId) return;
    this.secondaryTabId = null;
    this.onChange();
  }

  prune(liveIds: ReadonlySet<string>, primaryTabId?: string): void {
    if (!this.secondaryTabId) return;
    if (!liveIds.has(this.secondaryTabId) || this.secondaryTabId === primaryTabId) {
      this.secondaryTabId = null;
    }
  }
}
