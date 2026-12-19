import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { MbDownloadItem } from '../../shared/api/hostLink.ts';
import { t, useI18n } from '../../i18n/i18n.tsx';
import type { OverlayRect } from '../../shared/ui/overlayStore.ts';
import { DownloadCard, DownloadIcon, hasSegmentMap, SegmentKey, type DownloadRowAction } from './DownloadCard.tsx';
import { InlineSvg } from '../../shared/ui/Icons.tsx';

export interface DownloadModalSpec {
  title: string;
  copy: string;
  keepLabel: string;
  acceptLabel: string;
  trigger?: HTMLElement | null;
}

const POP_RANK: Record<MbDownloadItem['state'], number> = {
  active: 0,
  retrying: 0,
  paused: 1,
  failed: 2,
  done: 3,
};

export function computeToolbarProgress(items: MbDownloadItem[]): {
  activeCount: number;
  unknown: boolean;
  pct: number;
  ariaLabel: string;
} {
  const active = items.filter((d) => d.state === 'active' || d.state === 'retrying');
  const activeCount = active.length;
  if (activeCount === 0) {
    return { activeCount: 0, unknown: false, pct: 0, ariaLabel: t('downloads.title') };
  }
  const unknown = active.some((d) => d.totalBytes <= 0);
  if (unknown) {
    return {
      activeCount,
      unknown: true,
      pct: 24,
      ariaLabel: t('downloads.toolbarUnknownAria', { count: activeCount }),
    };
  }
  const total = active.reduce((sum, d) => sum + Math.max(0, d.totalBytes), 0);
  const rec = active.reduce((sum, d) => sum + Math.min(d.totalBytes, Math.max(0, d.receivedBytes)), 0);
  const pct = total > 0 ? Math.min(100, Math.round((rec / total) * 100)) : 0;
  return { activeCount, unknown: false, pct, ariaLabel: t('downloads.toolbarPctAria', { count: activeCount, pct }) };
}

export function DownloadsToolButton(props: {
  items: MbDownloadItem[];
  expanded: boolean;
  onToggle: (button: HTMLElement) => void;
}) {
  useI18n();
  const prog = computeToolbarProgress(props.items);
  const dash = prog.activeCount > 0 ? `${prog.pct} 100` : '0 100';
  const ringCls = prog.unknown ? 'dl-ring-arc unknown' : 'dl-ring-arc';
  const ringSvg = `<svg viewBox="0 0 36 36"><circle class="dl-ring-track" cx="18" cy="18" r="15"/><circle class="${ringCls}" cx="18" cy="18" r="15" pathLength="100" style="stroke-dasharray:${dash}"/></svg>`;

  return (
    <button
      className={`dl-tool-btn${prog.activeCount > 0 ? ' has-active' : ''}${props.expanded ? ' expanded' : ''}`}
      type="button"
      data-testid="downloads-toolbar-btn"
      data-focus-key="downloads-toolbar-btn"
      aria-label={prog.ariaLabel}
      aria-haspopup="dialog"
      aria-expanded={props.expanded ? 'true' : 'false'}
      onClick={(ev) => props.onToggle(ev.currentTarget)}
    >
      <span className="dl-ring-wrap" aria-hidden="true">
        <InlineSvg className="dl-ring" raw={ringSvg} />
      </span>
      <DownloadIcon name="download" cls="dl-arrow" />
      {prog.activeCount > 0 ? (
        <span className="dl-active-count" aria-hidden="true">
          {String(prog.activeCount)}
        </span>
      ) : null}
    </button>
  );
}

function computePopoverBox(anchor: HTMLElement): { left: number; top: number; width: number } {
  const rect = anchor.getBoundingClientRect();
  const width = Math.min(460, Math.max(300, window.innerWidth - 20));
  const left = Math.max(10, Math.min(rect.right - width, window.innerWidth - width - 10));
  const top = Math.max(46, rect.bottom + 6);
  return { left: Math.round(left), top: Math.round(top), width };
}

export function DownloadsPopover(props: {
  items: MbDownloadItem[];
  ownerName: string;
  anchor: HTMLElement;
  hasModal: boolean;
  onAction: (action: DownloadRowAction, item: MbDownloadItem, trigger: HTMLElement) => void;
  onShowAll: () => void;
  onClose: (restoreFocus: boolean) => void;
  onOverlay: (rect: OverlayRect | null) => void;
}) {
  const { t: tr } = useI18n();
  const popRef = useRef<HTMLElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const [box, setBox] = useState(() => computePopoverBox(props.anchor));

  const ranked = [...props.items]
    .sort((a, b) => POP_RANK[a.state] - POP_RANK[b.state] || b.createdAtMs - a.createdAtMs)
    .slice(0, 4);

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  useEffect(() => {
    const onPointerDown = (ev: PointerEvent) => {
      if (props.hasModal) return;
      const target = ev.target as HTMLElement | null;
      if (!target) return;
      if (popRef.current?.contains(target) || target.closest('[data-testid="downloads-toolbar-btn"]')) return;
      props.onClose(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [props.hasModal, props.onClose]);

  useLayoutEffect(() => {
    const update = () => {
      if (props.anchor.isConnected) setBox(computePopoverBox(props.anchor));
    };
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [props.anchor]);

  const onOverlayRef = useRef(props.onOverlay);
  onOverlayRef.current = props.onOverlay;

  useLayoutEffect(() => {
    const el = popRef.current;
    if (!el || props.hasModal) return;
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      onOverlayRef.current({
        x: Math.max(0, Math.floor(r.left) - 4),
        y: Math.max(0, Math.floor(r.top) - 4),
        w: Math.ceil(r.width) + 8,
        h: Math.ceil(r.height) + 10,
      });
    }
    return () => onOverlayRef.current(null);
  }, [box, ranked.length, props.hasModal]);

  return createPortal(
    <section
      ref={popRef}
      className="dl-popover"
      role="dialog"
      aria-label={tr('downloads.recentAria')}
      data-testid="downloads-popover"
      style={{ width: `${box.width}px`, left: `${box.left}px`, top: `${box.top}px` }}
    >
      <div className="dl-pop-head">
        <div className="dl-title-line">
          <h2>{tr('downloads.title')}</h2>
          <span className="dl-owner">
            <i />
            {props.ownerName}
          </span>
        </div>
        <button
          ref={closeRef}
          className="dl-pop-close"
          type="button"
          data-testid="downloads-pop-close"
          aria-label={tr('downloads.closePopoverAria')}
          title={tr('downloads.closePopoverTip')}
          onClick={() => props.onClose(true)}
        >
          <DownloadIcon name="close" />
        </button>
      </div>
      <div className="dl-pop-list">
        {ranked.length ? (
          ranked.map((item) => (
            <DownloadCard key={item.id} item={item} compact={true} onAction={props.onAction} />
          ))
        ) : (
          <p className="dl-empty">{tr('downloads.empty')}</p>
        )}
      </div>
      <button
        className="dl-show-all"
        type="button"
        data-testid="downloads-show-all"
        onClick={() => {
          props.onClose(false);
          props.onShowAll();
        }}
      >
        {tr('downloads.showAll')}
        <span aria-hidden="true">→</span>
      </button>
      {ranked.some(hasSegmentMap) ? <SegmentKey extraClass="dl-pop-key" /> : null}
    </section>,
    document.body,
  );
}

export function DownloadConfirmModal(props: {
  spec: DownloadModalSpec;
  onResolve: (accepted: boolean) => void;
}) {
  const keepRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    keepRef.current?.focus();
  }, []);

  return createPortal(
    <div
      className="dl-modal-backdrop"
      onClick={(ev) => {
        if (ev.target === ev.currentTarget) props.onResolve(false);
      }}
      onKeyDown={(ev) => {
        if (ev.key === 'Escape') {
          ev.preventDefault();
          props.onResolve(false);
        }
      }}
    >
      <div
        className="dl-modal"
        role="alertdialog"
        aria-modal="true"
        aria-label={props.spec.title}
        data-testid="dl-confirm-modal"
      >
        <h2>{props.spec.title}</h2>
        <p>{props.spec.copy}</p>
        <div className="dl-modal-actions">
          <button
            ref={keepRef}
            className="dl-modal-keep"
            type="button"
            data-testid="dl-modal-keep"
            onClick={() => props.onResolve(false)}
          >
            {props.spec.keepLabel}
          </button>
          <button
            className="dl-modal-accept"
            type="button"
            data-testid="dl-modal-accept"
            onClick={() => props.onResolve(true)}
          >
            {props.spec.acceptLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
