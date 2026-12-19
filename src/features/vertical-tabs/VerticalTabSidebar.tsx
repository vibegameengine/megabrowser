import { useEffect, useRef, useState } from 'react';
import type { MbGroup, MbTab } from '../../entities/browser/model.ts';
import { useI18n } from '../../i18n/i18n.tsx';
import type { MbHostLink } from '../../shared/api/hostLink.ts';
import { hostSidebarDock } from '../../shared/api/hostPageActions.ts';
import { safeIconUrl } from '../../shared/lib/url.ts';
import { Favicon, MutedIcon, SpeakerIcon } from '../../shared/ui/Icons.tsx';
import { expandOverlayRect, isAnyOverlayOpen, shrinkOverlayRect } from '../../shared/ui/overlayStore.ts';
import { clampSidebarWidth, startShellDragResize } from '../../shared/ui/shellDragResize.ts';
import type { TabStripProps } from '../tabs/TabStrip.tsx';

export const COMPACT_RAIL_WIDTH = 52;
export const DEFAULT_SIDEBAR_WIDTH = 248;

function PinnedTile(props: { group: MbGroup; tab: MbTab; strip: TabStripProps }) {
  const { t } = useI18n();
  const { group, tab, strip } = props;
  const current = strip.activeGroupId === group.id && group.activeTabId === tab.id;
  const audible = !!strip.isTabAudible?.(tab.id);
  return (
    <button
      type="button"
      className={`vtab-pin-tile${current ? ' current' : ''}${strip.selected.has(tab.id) ? ' selected' : ''}`}
      title={tab.title || tab.url}
      data-tab={tab.id}
      onClick={(ev) => strip.onClickTab(ev, group, tab)}
      onMouseDown={(ev) => strip.onMiddleClickTab(ev, group, tab)}
      onContextMenu={(ev) => {
        ev.preventDefault();
        strip.onTabContextMenu(group, tab, ev.currentTarget);
      }}
    >
      <Favicon url={tab.url} iconUrl={safeIconUrl(tab.icon) ?? strip.faviconUrl(tab.url)} />
      {tab.muted || audible ? (
        <span
          className={`vtab-pin-audio${tab.muted ? ' muted' : ' audible'}`}
          title={tab.muted ? t('mediaHub.unmute') : t('mediaHub.mute')}
          onClick={(ev) => {
            ev.stopPropagation();
            strip.onToggleMute?.(tab);
          }}
        >
          {tab.muted ? <MutedIcon /> : <SpeakerIcon />}
        </span>
      ) : null}
    </button>
  );
}

function VerticalTabRow(props: { group: MbGroup; tab: MbTab; strip: TabStripProps; expanded: boolean }) {
  const { t } = useI18n();
  const { group, tab, strip, expanded } = props;
  const current = strip.activeGroupId === group.id && group.activeTabId === tab.id;
  const trouble = strip.troubled.get(tab.id);
  const audible = !!strip.isTabAudible?.(tab.id);
  const iconUrl = safeIconUrl(tab.icon) ?? strip.faviconUrl(tab.url);

  return (
    <div
      className={`vtab-row${current ? ' current' : ''}${strip.selected.has(tab.id) ? ' selected' : ''}${tab.state === 'sleeping' ? ' sleeping' : ''}${trouble ? ` ${trouble}` : ''}`}
      role="tab"
      aria-selected={current ? 'true' : 'false'}
      title={tab.title || tab.url}
      data-tab={tab.id}
      onClick={(ev) => strip.onClickTab(ev, group, tab)}
      onMouseDown={(ev) => strip.onMiddleClickTab(ev, group, tab)}
      onContextMenu={(ev) => {
        ev.preventDefault();
        strip.onTabContextMenu(group, tab, ev.currentTarget);
      }}
    >
      <Favicon url={tab.url} iconUrl={iconUrl} />
      {expanded ? <span className="vtab-title">{tab.title || tab.url}</span> : null}
      {expanded && (tab.muted || audible) ? (
        <button
          type="button"
          className={`tab-mute-btn${tab.muted ? ' muted' : ' audible'}`}
          title={tab.muted ? t('mediaHub.unmute') : t('mediaHub.mute')}
          aria-label={tab.muted ? t('mediaHub.unmute') : t('mediaHub.mute')}
          onMouseDown={(ev) => ev.stopPropagation()}
          onClick={(ev) => {
            ev.stopPropagation();
            strip.onToggleMute?.(tab);
          }}
        >
          {tab.muted ? <MutedIcon /> : <SpeakerIcon />}
        </button>
      ) : null}
      {expanded ? (
        <button
          type="button"
          className="tab-close"
          title={t('tab.close')}
          aria-label={t('tab.close')}
          onMouseDown={(ev) => ev.stopPropagation()}
          onClick={(ev) => {
            ev.stopPropagation();
            strip.onCloseTab(group, tab);
          }}
        >
          ×
        </button>
      ) : null}
    </div>
  );
}

function SidebarHeader(props: {
  expanded: boolean;
  compact: boolean;
  onToggleCompact: () => void;
  onSwitchHorizontal: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="vtab-head">
      {props.expanded ? <span className="vtab-head-label">{t('vtabs.tabs')}</span> : null}
      <div className="vtab-head-actions">
        <button
          type="button"
          className="vtab-head-btn"
          title={props.compact ? t('vtabs.compactOff') : t('vtabs.compactOn')}
          aria-label={props.compact ? t('vtabs.compactOff') : t('vtabs.compactOn')}
          onClick={props.onToggleCompact}
        >
          {props.compact ? '»' : '«'}
        </button>
        {props.expanded ? (
          <button
            type="button"
            className="vtab-head-btn"
            title={t('vtabs.showHorizontally')}
            aria-label={t('vtabs.showHorizontally')}
            onClick={props.onSwitchHorizontal}
          >
            ⊟
          </button>
        ) : null}
      </div>
    </div>
  );
}

function VerticalGroupHead(props: { group: MbGroup; tabCount: number; strip: TabStripProps }) {
  const { t } = useI18n();
  const { group, tabCount, strip } = props;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(group.name);
  const inputRef = useRef<HTMLInputElement>(null);
  const doneRef = useRef(false);

  useEffect(() => {
    if (!editing) return;
    doneRef.current = false;
    strip.onFocusShell?.();
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [editing, strip]);

  const commit = (save: boolean) => {
    if (doneRef.current) return;
    doneRef.current = true;
    const next = draft.trim();
    setEditing(false);
    if (save && next && next !== group.name) strip.onRenameGroup?.(group.id, next);
  };

  if (editing) {
    return (
      <div className="vtab-group-head editing">
        <span className="dot" style={{ background: group.color }} />
        <input
          ref={inputRef}
          className="vtab-group-input"
          aria-label={t('dialog.groupName')}
          value={draft}
          onChange={(ev) => setDraft(ev.target.value)}
          onBlur={() => commit(true)}
          onKeyDown={(ev) => {
            if (ev.key === 'Enter') {
              ev.preventDefault();
              ev.stopPropagation();
              commit(true);
            } else if (ev.key === 'Escape') {
              ev.preventDefault();
              ev.stopPropagation();
              commit(false);
            }
          }}
        />
      </div>
    );
  }

  return (
    <button
      type="button"
      className="vtab-group-head"
      title={t('groups.renameTip')}
      onClick={() => strip.onToggleGroup(group.id)}
      onDoubleClick={(ev) => {
        if (!strip.onRenameGroup) return;
        ev.preventDefault();
        ev.stopPropagation();
        setDraft(group.name);
        setEditing(true);
      }}
      onContextMenu={(ev) => {
        ev.preventDefault();
        strip.onGroupContextMenu(group, ev.currentTarget);
      }}
    >
      <span className="dot" style={{ background: group.color }} />
      <span className="vtab-group-name">{group.name}</span>
      <span className="vtab-group-count">{tabCount}</span>
      <span className="vtab-group-caret">{group.collapsed ? '▸' : '▾'}</span>
    </button>
  );
}

function SidebarSections(props: { strip: TabStripProps; expanded: boolean }) {
  const { t } = useI18n();
  const { strip, expanded } = props;
  const pinned: { group: MbGroup; tab: MbTab }[] = [];
  const sections: { group: MbGroup; tabs: MbTab[] }[] = [];
  for (const group of strip.groups) {
    const visible = strip.model.tabsOf(group).filter((tab) => !strip.closingTabs?.has(tab.id));
    const regular: MbTab[] = [];
    for (const tab of visible) {
      if (tab.pinned) pinned.push({ group, tab });
      else regular.push(tab);
    }
    if (!group.loose || regular.length > 0) sections.push({ group, tabs: regular });
  }

  return (
    <>
      {pinned.length > 0 ? (
        <div className="vtab-pinned-wrap">
          {expanded ? <div className="vtab-section-label">{t('vtabs.pinned')}</div> : null}
          <div className={`vtab-pinned-grid${expanded ? '' : ' rail'}`}>
            {pinned.map(({ group, tab }) => (
              <PinnedTile key={tab.id} group={group} tab={tab} strip={strip} />
            ))}
          </div>
        </div>
      ) : null}
      <div className="vtab-list" role="tablist">
        {sections.map(({ group, tabs }) => (
          <div key={group.id} className="vtab-group">
            {!group.loose && expanded ? (
              <VerticalGroupHead group={group} tabCount={tabs.length} strip={strip} />
            ) : null}
            {!group.collapsed
              ? tabs.map((tab) => (
                  <VerticalTabRow key={tab.id} group={group} tab={tab} strip={strip} expanded={expanded} />
                ))
              : null}
          </div>
        ))}
      </div>
    </>
  );
}

export function VerticalTabSidebar(props: {
  host: MbHostLink;
  width: number;
  compact: boolean;
  strip: TabStripProps;
  onNewTab: () => void;
  onNewTabContextMenu: (anchor: HTMLElement) => void;
  onToggleCompact: () => void;
  onSwitchHorizontal: () => void;
  onResizeWidth: (width: number) => void;
}) {
  const { t } = useI18n();
  const { host, width, compact, strip } = props;
  const [hoverOpen, setHoverOpen] = useState(false);
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const [viewportW, setViewportW] = useState(() => window.innerWidth);
  const hoverTimerRef = useRef(0);
  const effectiveWidth = dragWidth ?? width;
  const clampedW = clampSidebarWidth(effectiveWidth, viewportW);
  const dockedWidth = compact ? COMPACT_RAIL_WIDTH : clampedW;
  const expanded = !compact || hoverOpen;
  const visualWidth = expanded ? clampedW : COMPACT_RAIL_WIDTH;

  useEffect(() => {
    const onWinResize = () => setViewportW(window.innerWidth);
    window.addEventListener('resize', onWinResize);
    return () => window.removeEventListener('resize', onWinResize);
  }, []);

  useEffect(() => {
    hostSidebarDock(host, dockedWidth);
  }, [host, dockedWidth]);

  useEffect(() => () => hostSidebarDock(host, 0), [host]);

  useEffect(() => {
    if (!compact) setHoverOpen(false);
  }, [compact]);

  useEffect(() => {
    if (!compact || !hoverOpen) return undefined;
    if (!isAnyOverlayOpen()) {
      expandOverlayRect({ x: 0, y: 45, w: clampedW + 6, h: Math.max(200, window.innerHeight - 45) });
    }
    return () => {
      if (!isAnyOverlayOpen()) shrinkOverlayRect();
    };
  }, [compact, hoverOpen, clampedW]);

  const scheduleHover = (next: boolean, delay: number) => {
    if (!compact) return;
    window.clearTimeout(hoverTimerRef.current);
    hoverTimerRef.current = window.setTimeout(() => {
      hoverTimerRef.current = 0;
      setHoverOpen(next);
    }, delay);
  };

  return (
    <aside
      className={`vtab-sidebar${compact ? ' compact' : ''}${hoverOpen ? ' hover-open' : ''}`}
      style={{ width: `${visualWidth}px` }}
      aria-label={t('vtabs.sidebarLabel')}
      data-testid="vertical-tab-sidebar"
      onMouseEnter={() => scheduleHover(true, 130)}
      onMouseMove={() => {
        if (compact && !hoverOpen && !hoverTimerRef.current) scheduleHover(true, 130);
      }}
      onMouseLeave={() => scheduleHover(false, 160)}
    >
      <SidebarHeader
        expanded={expanded}
        compact={compact}
        onToggleCompact={props.onToggleCompact}
        onSwitchHorizontal={props.onSwitchHorizontal}
      />
      <SidebarSections strip={strip} expanded={expanded} />
      <div className="vtab-foot">
        <button
          type="button"
          className={`vtab-new-btn${expanded ? '' : ' rail'}`}
          title={t('vtabs.newTab')}
          aria-label={t('vtabs.newTab')}
          data-testid="vtab-new-btn"
          onClick={props.onNewTab}
          onContextMenu={(ev) => {
            ev.preventDefault();
            props.onNewTabContextMenu(ev.currentTarget);
          }}
        >
          <span className="vtab-new-plus" aria-hidden="true">+</span>
          {expanded ? <span className="vtab-new-label">{t('vtabs.newTab')}</span> : null}
        </button>
      </div>
      {!compact ? (
        <div
          className="vtab-resizer"
          data-testid="sidebar-resizer"
          onPointerDown={(ev) => {
            const initial = clampedW;
            let latest = initial;
            startShellDragResize({
              event: ev,
              onMove: (_x, deltaX) => {
                latest = clampSidebarWidth(initial + deltaX, window.innerWidth);
                setDragWidth(latest);
              },
              onCancel: () => {
                latest = initial;
                setDragWidth(null);
              },
              onEnd: () => {
                setDragWidth(null);
                if (latest !== initial) props.onResizeWidth(latest);
              },
            });
          }}
          onDoubleClick={() => props.onResizeWidth(DEFAULT_SIDEBAR_WIDTH)}
        />
      ) : null}
    </aside>
  );
}
