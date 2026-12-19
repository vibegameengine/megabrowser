import { useEffect, useState } from 'react';
import { useI18n } from '../../i18n/i18n.tsx';
import type { MbHostLink } from '../../shared/api/hostLink.ts';
import { hostSplitDock } from '../../shared/api/hostPageActions.ts';
import { clampSplitRatio, computeSplitDividerX, startShellDragResize } from '../../shared/ui/shellDragResize.ts';

export function SplitDivider(props: {
  host: MbHostLink;
  secondaryTabId: string;
  ratio: number;
  leftInset: number;
  rightInset: number;
  onRatio: (ratio: number) => void;
  onSwap: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const { host, secondaryTabId, ratio, leftInset, rightInset } = props;
  const [viewportW, setViewportW] = useState(() => window.innerWidth);

  useEffect(() => {
    const onWinResize = () => setViewportW(window.innerWidth);
    window.addEventListener('resize', onWinResize);
    return () => window.removeEventListener('resize', onWinResize);
  }, []);

  useEffect(() => {
    hostSplitDock(host, secondaryTabId, ratio);
  }, [host, secondaryTabId, ratio]);

  useEffect(() => () => hostSplitDock(host, '', 0.5), [host]);

  const leftPx = computeSplitDividerX(viewportW, leftInset, rightInset, ratio, 8);

  return (
    <div
      className="split-divider"
      style={{ left: `${leftPx}px` }}
      title={t('split.dividerTitle')}
      data-testid="split-divider"
      onPointerDown={(ev) => {
        const initial = ratio;
        startShellDragResize({
          event: ev,
          onMove: (clientX) => {
            const avail = Math.max(200, window.innerWidth - leftInset - rightInset - 8);
            props.onRatio(clampSplitRatio((clientX - leftInset - 4) / avail));
          },
          onCancel: () => props.onRatio(initial),
        });
      }}
      onDoubleClick={() => props.onRatio(0.5)}
    >
      <div className="split-pill" onPointerDown={(ev) => ev.stopPropagation()}>
        <button type="button" className="split-pill-btn" title={t('split.swap')} onClick={props.onSwap}>
          ⇄
        </button>
        <button type="button" className="split-pill-btn" title={t('split.close')} onClick={props.onClose}>
          ×
        </button>
      </div>
    </div>
  );
}
