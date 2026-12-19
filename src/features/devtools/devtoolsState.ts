import type { DevToolsInspectPoint, DevToolsTab } from './DevToolsPanel.tsx';

export class DevToolsController {
  open = false;
  tab: DevToolsTab = 'elements';
  width = 420;
  inspectPoint: DevToolsInspectPoint | null = null;
  private nonce = 1;
  private readonly onChange: () => void;

  constructor(onChange: () => void) {
    this.onChange = onChange;
  }

  toggle(targetTab?: DevToolsTab): void {
    if (this.open && (!targetTab || this.tab === targetTab)) {
      this.open = false;
    } else {
      this.open = true;
      if (targetTab) this.tab = targetTab;
    }
    this.onChange();
  }

  inspectAt(x: number, y: number): void {
    this.open = true;
    this.tab = 'elements';
    this.inspectPoint = { x: Math.max(0, x), y: Math.max(0, y), nonce: this.nonce++ };
    this.onChange();
  }

  close(): void {
    if (!this.open) return;
    this.open = false;
    this.onChange();
  }

  setTab(tab: DevToolsTab): void {
    if (this.tab === tab) return;
    this.tab = tab;
    this.onChange();
  }

  setWidth(width: number): void {
    const clamped = Math.max(260, Math.min(900, Math.round(width)));
    if (this.width === clamped) return;
    this.width = clamped;
    this.onChange();
  }
}
