import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useI18n } from '../../i18n/i18n.tsx';
import type { MbGroup, MbModel, MbTab } from '../../entities/browser/model.ts';
import { safeIconUrl } from '../../shared/lib/url.ts';
import { isAnyOverlayOpen } from '../../shared/ui/overlayStore.ts';
import { GroupChip, GroupCluster } from './GroupControls.tsx';
import { Favicon, MutedIcon, SpeakerIcon } from '../../shared/ui/Icons.tsx';
import { TabHoverCard, type TabHoverTarget } from './TabHoverCard.tsx';
import { applyStripFlip, getActiveDragTabId } from './tabFlip.ts';

export interface TabStripProps {
  model: MbModel;
  groups: MbGroup[];
  pinnedGroup?: MbGroup;
  activeGroupId: string | null;
  selected: ReadonlySet<string>;
  suspended: ReadonlySet<string>;
  closingTabs?: ReadonlySet<string>;
  troubled: ReadonlyMap<string, 'crashed' | 'hung'>;
  shouldShowWakeSpinner: (tabId: string) => boolean;
  faviconUrl: (url: string) => string | null;
  onUnpin: () => void;
  onToggleGroup: (groupId: string) => void;
  onRenameGroup?: (groupId: string, name: string) => void;
  onFocusShell?: () => void;
  onGroupContextMenu: (group: MbGroup, anchor: HTMLElement) => void;
  onClickTab: (event: React.MouseEvent, group: MbGroup, tab: MbTab) => void;
  onSelectTab: (tabId: string) => void;
  onClearSelection?: () => void;
  onCloseTab: (group: MbGroup, tab: MbTab) => void;
  onToggleMute?: (tab: MbTab) => void;
  isTabAudible?: (tabId: string) => boolean;
  onMiddleClickTab: (event: React.MouseEvent, group: MbGroup, tab: MbTab) => void;
  onTabContextMenu: (group: MbGroup, tab: MbTab, anchor: HTMLElement) => void;
  onStartTabDrag: (event: PointerEvent, tabId: string) => void;
  fetchSnapshot?: (tabId: string) => Promise<Blob | null>;
}

function TabItem(props: {
  group: MbGroup;
  tab: MbTab;
  strip: TabStripProps;
  onHoverEnter: (target: TabHoverTarget) => void;
  onHoverLeave: () => void;
}) {
  const { t } = useI18n();
  const { group, tab, strip, onHoverEnter, onHoverLeave } = props;
  const identity = strip.model.effectiveIdentity(tab, group);
  const current = strip.activeGroupId === group.id && group.activeTabId === tab.id;
  const trouble = strip.troubled.get(tab.id);
  const isSuspended = strip.suspended.has(tab.id);

  return (
    <div
      className={`tab${tab.pinned ? ' pinned' : ''}${current ? ' current' : ''}${strip.selected.has(tab.id) ? ' selected' : ''}${tab.state === 'sleeping' ? ' sleeping' : ''}${isSuspended ? ' suspended' : ''}${trouble ? ` ${trouble}` : ''}`}
      tabIndex={current ? 0 : -1}
      role="tab"
      aria-selected={current ? 'true' : 'false'}
      data-tab={tab.id}
      data-focus-key={`tab-${tab.id}`}
      onMouseEnter={(event) => {
        if (getActiveDragTabId() || isAnyOverlayOpen()) return;
        onHoverEnter({ tab, identity, suspended: isSuspended, trouble, rect: event.currentTarget.getBoundingClientRect() });
      }}
      onMouseLeave={onHoverLeave}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          strip.onSelectTab(tab.id);
        } else if (event.key === 'Delete') {
          event.preventDefault();
          strip.onCloseTab(group, tab);
        }
      }}
      onClick={(event) => { onHoverLeave(); strip.onClickTab(event, group, tab); }}
      onMouseDown={(event) => {
        onHoverLeave();
        if (event.button === 1) event.preventDefault();
        else if (event.button === 0 && !(event.target as HTMLElement).closest('.tab-close, .tab-mute-btn')) {
          event.preventDefault();
        }
      }}
      onPointerDown={(event) => {
        onHoverLeave();
        if (event.button === 0 && !event.ctrlKey && !event.shiftKey && !(event.target as HTMLElement).closest('.tab-close, .tab-mute-btn')) {
          strip.onStartTabDrag(event.nativeEvent, tab.id);
        }
      }}
      onAuxClick={(event) => strip.onMiddleClickTab(event, group, tab)}
      onContextMenu={(event) => {
        event.preventDefault();
        onHoverLeave();
        strip.onTabContextMenu(group, tab, event.currentTarget);
      }}
    >
      {strip.shouldShowWakeSpinner(tab.id) ? (
        <span className="tab-wake-spinner" aria-hidden="true" />
      ) : (
        <Favicon url={tab.url} iconUrl={safeIconUrl(tab.icon) ?? strip.faviconUrl(tab.url)} />
      )}
      <span className="tab-title">{tab.title}</span>
      {tab.muted || strip.isTabAudible?.(tab.id) ? (
        <button
          className={`tab-mute-btn${!tab.muted ? ' audible' : ''}`}
          type="button"
          title={tab.muted ? t('menu.unmuteTab') : t('mediaHub.mute')}
          onClick={(event) => {
            event.stopPropagation();
            strip.onToggleMute?.(tab);
          }}
        >
          {tab.muted ? <MutedIcon /> : <SpeakerIcon />}
        </button>
      ) : null}
      <button
        className="tab-close"
        type="button"
        data-focus-key={`tab-close-${tab.id}`}
        title={t('tab.close')}
        onPointerDown={(event) => event.stopPropagation()}
        onMouseDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          strip.onCloseTab(group, tab);
        }}
      >
        ×
      </button>
    </div>
  );
}

function useStripOverflow(navRef: React.RefObject<HTMLElement | null>, signature: string) {
  const [overflow, setOverflow] = useState({ left: false, right: false });

  useLayoutEffect(() => {
    const el = navRef.current;
    if (!el) return;
    const sync = () => {
      const left = el.scrollLeft > 1;
      const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      setOverflow((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
    };
    sync();
    const raf = window.requestAnimationFrame(sync);
    el.addEventListener('scroll', sync, { passive: true });
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(sync) : null;
    ro?.observe(el);
    window.addEventListener('resize', sync);
    return () => {
      window.cancelAnimationFrame(raf);
      el.removeEventListener('scroll', sync);
      ro?.disconnect();
      window.removeEventListener('resize', sync);
    };
  }, [navRef, signature]);

  return overflow;
}

export function TabStrip(props: TabStripProps) {
  const { t } = useI18n();
  const navRef = useRef<HTMLElement | null>(null);
  const hoverTimerRef = useRef(0);
  const [hoverTarget, setHoverTarget] = useState<TabHoverTarget | null>(null);
  const stripSignature = props.groups
    .map((g) => `${g.id}:${g.collapsed ? 'c' : 'o'}:${g.tabIds.filter((id) => !props.closingTabs?.has(id)).join(',')}`)
    .join('|');
  const overflow = useStripOverflow(navRef, stripSignature);
  const hasOverflow = overflow.left || overflow.right;

  const scrollStrip = (dir: -1 | 1) => {
    const el = navRef.current;
    if (!el) return;
    clearHover();
    el.scrollBy({ left: dir * Math.max(180, Math.round(el.clientWidth * 0.6)), behavior: 'smooth' });
  };

  const clearHover = () => {
    window.clearTimeout(hoverTimerRef.current);
    hoverTimerRef.current = 0;
    setHoverTarget(null);
  };

  const scheduleHover = (target: TabHoverTarget) => {
    window.clearTimeout(hoverTimerRef.current);
    if (hoverTarget) {
      setHoverTarget(target);
      return;
    }
    hoverTimerRef.current = window.setTimeout(() => {
      if (!getActiveDragTabId() && !isAnyOverlayOpen()) setHoverTarget(target);
    }, 340);
  };

  useEffect(() => () => window.clearTimeout(hoverTimerRef.current), []);

  useLayoutEffect(() => {
    if (navRef.current) applyStripFlip(navRef.current);
  }, [stripSignature]);

  useEffect(() => {
    setHoverTarget(null);
  }, [stripSignature]);

  useEffect(() => {
    const active = document.activeElement as HTMLElement | null;
    if (active?.classList.contains('tab') && !active.classList.contains('current')) {
      active.blur();
    }
    if (getActiveDragTabId()) return;
    const activeEl = navRef.current?.querySelector<HTMLElement>('.tab.current');
    activeEl?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [props.activeGroupId, props.groups]);

  return (
    <>
    <div className="tab-strip-shell">
      {hasOverflow ? (
        <button
          type="button"
          className="tab-scroll-btn"
          disabled={!overflow.left}
          title={t('menu.scrollTabsLeft')}
          aria-label={t('menu.scrollTabsLeft')}
          onClick={() => scrollStrip(-1)}
        >
          ‹
        </button>
      ) : null}
      <nav
        ref={navRef}
        className="tab-strip"
        onMouseLeave={clearHover}
        onClick={(event) => {
          if (event.target === navRef.current) props.onClearSelection?.();
        }}
        onWheel={(event) => {
          clearHover();
          if (navRef.current && Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
            navRef.current.scrollLeft += event.deltaY;
            event.preventDefault();
          }
        }}
      >
        {props.pinnedGroup ? (
          <button
            className="pinned-badge"
            title={t('chrome.pinnedBadgeTip')}
            onClick={props.onUnpin}
          >
            {t('chrome.pinnedBadge')}
          </button>
        ) : null}
        {props.groups.map((group) => {
          const tabs = props.model
            .tabsOf(group)
            .filter((tab) => !props.closingTabs?.has(tab.id))
            .map((tab) => (
              <TabItem key={tab.id} group={group} tab={tab} strip={props} onHoverEnter={scheduleHover} onHoverLeave={clearHover} />
            ));
          if (group.loose) return tabs;
          const chip = (
            <GroupChip
              key={`chip-${group.id}`}
              group={group}
              onToggle={() => props.onToggleGroup(group.id)}
              onRename={props.onRenameGroup ? (name) => props.onRenameGroup!(group.id, name) : undefined}
              onFocusShell={props.onFocusShell}
              onContextMenu={(anchor) => props.onGroupContextMenu(group, anchor)}
            />
          );
          return (
            <GroupCluster key={`cluster-${group.id}`} group={group} chip={chip}>
              {tabs}
            </GroupCluster>
          );
        })}
      </nav>
      {hasOverflow ? (
        <button
          type="button"
          className="tab-scroll-btn"
          disabled={!overflow.right}
          title={t('menu.scrollTabsRight')}
          aria-label={t('menu.scrollTabsRight')}
          onClick={() => scrollStrip(1)}
        >
          ›
        </button>
      ) : null}
    </div>
    <TabHoverCard target={hoverTarget} fetchSnapshot={props.fetchSnapshot} />
    </>
  );
}
