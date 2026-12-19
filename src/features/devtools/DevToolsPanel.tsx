import { useEffect, useState } from 'react';
import { useI18n } from '../../i18n/i18n.tsx';
import type { MbHostLink } from '../../shared/api/hostLink.ts';
import { hostDevtoolsAttach, hostDevtoolsDock } from '../../shared/api/hostPageActions.ts';
import { clampDevtoolsWidth, startShellDragResize } from '../../shared/ui/shellDragResize.ts';

export type DevToolsTab = 'elements' | 'console' | 'network';

export interface DevToolsInspectPoint {
  x: number;
  y: number;
  nonce: number;
}

const DEFAULT_DEVTOOLS_WIDTH = 420;

export function DevToolsPanel(props: {
  host: MbHostLink;
  tabId: string | null;
  activeTab: DevToolsTab;
  width: number;
  sidebarWidth?: number;
  inspectPoint: DevToolsInspectPoint | null;
  onChangeTab: (tab: DevToolsTab) => void;
  onResize: (width: number) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const { host, tabId, width, sidebarWidth = 0, onResize, onClose } = props;
  const [frontendUrl, setFrontendUrl] = useState<string | null>(null);
  const [viewportW, setViewportW] = useState(() => window.innerWidth);
  const clampedW = clampDevtoolsWidth(width, viewportW, sidebarWidth);

  useEffect(() => {
    const onWinResize = () => setViewportW(window.innerWidth);
    window.addEventListener('resize', onWinResize);
    return () => window.removeEventListener('resize', onWinResize);
  }, []);

  useEffect(() => {
    hostDevtoolsDock(host, clampedW);
  }, [host, clampedW]);

  useEffect(() => () => hostDevtoolsDock(host, 0), [host]);

  useEffect(() => {
    setFrontendUrl(null);
    if (!tabId || !host.available) return;
    let alive = true;
    void hostDevtoolsAttach(host, tabId).then((info) => {
      if (alive && info?.frontendUrl) setFrontendUrl(info.frontendUrl);
    });
    return () => {
      alive = false;
    };
  }, [host, tabId]);

  return (
    <aside className="dt-panel" style={{ width: `${clampedW}px` }} aria-label={t('devtools.title')} data-testid="devtools-panel">
      <div
        className="dt-resizer"
        data-testid="devtools-resizer"
        onPointerDown={(ev) => {
          const initial = clampedW;
          startShellDragResize({
            event: ev,
            onMove: (_x, deltaX) => onResize(clampDevtoolsWidth(initial - deltaX, window.innerWidth, sidebarWidth)),
            onCancel: () => onResize(initial),
          });
        }}
        onDoubleClick={() => onResize(clampDevtoolsWidth(DEFAULT_DEVTOOLS_WIDTH, window.innerWidth, sidebarWidth))}
      />
      <button type="button" className="dt-close-float" title={t('devtools.close')} onClick={onClose}>
        ×
      </button>
      {!tabId ? (
        <div className="dt-empty">{t('devtools.unavailable')}</div>
      ) : !frontendUrl ? (
        <div className="dt-empty">{t('devtools.connecting')}</div>
      ) : (
        <iframe className="dt-iframe" src={frontendUrl} title={t('devtools.title')} />
      )}
    </aside>
  );
}
