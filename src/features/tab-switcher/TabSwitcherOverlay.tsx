import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { MbGroup, MbTab } from '../../entities/browser/model.ts';
import { useI18n } from '../../i18n/i18n.tsx';
import { displayUrl, hostOf, NEWTAB_URL, safeIconUrl } from '../../shared/lib/url.ts';
import { Favicon } from '../../shared/ui/Icons.tsx';
import type { SwitcherTrigger } from './switcherStore.ts';

export interface SwitcherCardItem {
  tab: MbTab;
  group: MbGroup;
  audible: boolean;
}

export interface SwitcherClosedItem {
  index: number;
  title: string;
  url: string;
  groupName: string;
}

function formatSwitcherLabel(
  title: string,
  url: string,
  newTabLabel: string,
): { title: string; host: string; urlText: string } {
  const isNew = url === NEWTAB_URL || title.trim().toLowerCase() === 'newtab';
  if (isNew) return { title: newTabLabel, host: newTabLabel, urlText: newTabLabel };
  const decoded = displayUrl(url);
  const host = hostOf(decoded);
  return { title: title || host, host: host || title, urlText: decoded };
}

function SwitcherCard(props: {
  item: SwitcherCardItem;
  selected: boolean;
  faviconUrl: (url: string) => string | null;
  fetchSnapshot?: (tabId: string) => Promise<Blob | null>;
  onHover: () => void;
  onChoose: () => void;
}) {
  const { t } = useI18n();
  const { item, selected, fetchSnapshot } = props;
  const { tab, group, audible } = item;
  const cardRef = useRef<HTMLButtonElement | null>(null);
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!fetchSnapshot) return;
    let alive = true;
    let created: string | null = null;
    void fetchSnapshot(tab.id).then((blob) => {
      if (!alive || !blob || blob.size === 0) return;
      created = URL.createObjectURL(blob);
      setThumbUrl(created);
    });
    return () => {
      alive = false;
      if (created) URL.revokeObjectURL(created);
    };
  }, [tab.id, fetchSnapshot]);

  useEffect(() => {
    if (selected) cardRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [selected]);

  const label = formatSwitcherLabel(tab.title, tab.url, t('app.newTab'));
  const status = tab.muted
    ? t('switcher.muted')
    : audible
      ? t('switcher.audible')
      : tab.state === 'sleeping'
        ? t('switcher.sleeping')
        : '';

  return (
    <button
      ref={cardRef}
      type="button"
      className={`switcher-card${selected ? ' selected' : ''}${tab.state === 'sleeping' ? ' sleeping' : ''}`}
      onMouseEnter={props.onHover}
      onClick={props.onChoose}
    >
      <div className="switcher-thumb">
        {thumbUrl ? (
          <img src={thumbUrl} alt="" />
        ) : (
          <div className="switcher-thumb-fallback">
            <Favicon url={tab.url} iconUrl={safeIconUrl(tab.icon) ?? props.faviconUrl(tab.url)} />
            <span>{label.host}</span>
          </div>
        )}
        {status ? <span className="switcher-status-pill">{status}</span> : null}
      </div>
      <div className="switcher-card-foot">
        <span className="dot" style={{ background: group.color }} />
        <Favicon url={tab.url} iconUrl={safeIconUrl(tab.icon) ?? props.faviconUrl(tab.url)} />
        <span className="switcher-card-title">{label.title}</span>
      </div>
    </button>
  );
}

export function TabSwitcherOverlay(props: {
  items: readonly SwitcherCardItem[];
  selectedIndex: number;
  openedBy?: SwitcherTrigger;
  closedItems?: readonly SwitcherClosedItem[];
  faviconUrl: (url: string) => string | null;
  fetchSnapshot?: (tabId: string) => Promise<Blob | null>;
  onStep: (delta: 1 | -1) => void;
  onHoverIndex: (index: number) => void;
  onCommit: (tabId?: string) => void;
  onReopenClosed?: (index: number) => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const { items, selectedIndex, onStep, onCommit, onCancel } = props;
  const isMouse = props.openedBy === 'mouse';

  useEffect(() => {
    const onKeyUp = (ev: KeyboardEvent) => {
      if (!isMouse && ev.key === 'Control') {
        ev.preventDefault();
        onCommit();
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        onCancel();
      } else if (ev.key === 'Enter') {
        ev.preventDefault();
        onCommit();
      } else if (ev.key === 'ArrowRight') {
        ev.preventDefault();
        onStep(1);
      } else if (ev.key === 'ArrowLeft') {
        ev.preventDefault();
        onStep(-1);
      } else if (ev.key === 'Tab' && !ev.ctrlKey && !ev.metaKey) {
        ev.preventDefault();
        onStep(ev.shiftKey ? -1 : 1);
      }
    };
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [isMouse, onStep, onCommit, onCancel]);

  if (!items.length) return null;
  const clampedIndex = Math.max(0, Math.min(selectedIndex, items.length - 1));
  const active = items[clampedIndex] ?? items[0];
  const activeLabel = formatSwitcherLabel(active.tab.title, active.tab.url, t('app.newTab'));
  const closed = props.closedItems ?? [];

  return createPortal(
    <div className="switcher-backdrop" role="dialog" aria-label={t('switcher.title')} onMouseDown={onCancel}>
      <div className="switcher-panel" onMouseDown={(e) => e.stopPropagation()}>
        {isMouse ? (
          <div className="switcher-head">
            <span className="switcher-head-title">{t('switcher.title')}</span>
            <button
              type="button"
              className="switcher-close-btn"
              aria-label={t('switcher.close')}
              title={t('switcher.close')}
              onClick={onCancel}
            >
              ×
            </button>
          </div>
        ) : null}
        <div className="switcher-strip">
          {items.map((item, idx) => (
            <SwitcherCard
              key={item.tab.id}
              item={item}
              selected={idx === clampedIndex}
              faviconUrl={props.faviconUrl}
              fetchSnapshot={props.fetchSnapshot}
              onHover={() => props.onHoverIndex(idx)}
              onChoose={() => onCommit(item.tab.id)}
            />
          ))}
        </div>
        {closed.length > 0 && props.onReopenClosed ? (
          <div className="switcher-closed">
            <div className="switcher-closed-label">{t('switcher.recentlyClosed')}</div>
            <div className="switcher-closed-list">
              {closed.map((item) => {
                const label = formatSwitcherLabel(item.title, item.url, t('app.newTab'));
                return (
                  <button
                    key={`${item.index}-${item.url}`}
                    type="button"
                    className="switcher-closed-item"
                    onClick={() => {
                      onCancel();
                      props.onReopenClosed?.(item.index);
                    }}
                  >
                    <Favicon url={item.url} iconUrl={props.faviconUrl(item.url)} />
                    <span className="switcher-closed-title">{label.title}</span>
                    <span className="switcher-closed-url">{label.host}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}
        <div className="switcher-meta">
          <div className="switcher-meta-main">
            <span className="switcher-meta-title">{activeLabel.title}</span>
            <span className="switcher-meta-url">{activeLabel.urlText}</span>
          </div>
          <span className="switcher-meta-hint">{t(isMouse ? 'switcher.hintMouse' : 'switcher.hint')}</span>
        </div>
      </div>
    </div>,
    document.body,
  );
}
