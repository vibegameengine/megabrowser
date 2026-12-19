export interface GlanceSession {
  url: string;
  sourceTabId: string;
  identityId: string;
  persistent: boolean;
}

export class GlanceController {
  session: GlanceSession | null = null;

  constructor(private readonly onChange: () => void) {}

  open(session: GlanceSession): void {
    if (!session.url) return;
    this.session = session;
    this.onChange();
  }

  close(): boolean {
    if (!this.session) return false;
    this.session = null;
    this.onChange();
    return true;
  }
}
