import { useRef, useState } from 'react';
import { displayIdentityName, useI18n } from '../../i18n/i18n.tsx';
import type { MbGroup, MbModel, MbTab } from '../../entities/browser/model.ts';
import { askText, showMenu } from '../../shared/ui/overlayStore.ts';
import { hostOf, safeIconUrl } from '../../shared/lib/url.ts';
import { Favicon } from '../../shared/ui/Icons.tsx';

export interface OverviewScreenProps {
  model: MbModel;
  selected: Set<string>;
  onSelectTab: (tabId: string) => void;
  onCloseTab: (group: MbGroup, tab: MbTab) => void;
  onSleepTab: (group: MbGroup, tab: MbTab) => void;
  onSleepOtherGroups: () => void;
  onCloseDuplicates: () => number;
  onOpenGroupInWindow: (group: MbGroup) => void;
  onGroupMenu: (group: MbGroup, anchor: HTMLElement) => void;
  onRender: () => void;
  onClose?: () => void;
}

function normalizeUrlKey(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.hash = '';
    return parsed.href.replace(/\/$/, '');
  } catch {
    return url.trim();
  }
}

export function countDuplicateTabs(model: MbModel): number {
  const seen = new Set<string>();
  let dupes = 0;
  for (const group of model.state.groups) {
    for (const tab of model.tabsOf(group)) {
      const key = normalizeUrlKey(tab.url);
      if (seen.has(key)) dupes += 1;
      else seen.add(key);
    }
  }
  return dupes;
}

function startOverviewMarquee(
  event: React.PointerEvent<HTMLDivElement>,
  grid: HTMLDivElement,
  selected: Set<string>,
  onRender: () => void,
): void {
  if (event.button !== 0) return;
  const target = event.target as HTMLElement | null;
  if (!target || target.closest('.ov-tab, button, input, .ov-col-head')) return;
  event.preventDefault();
  const startX = event.clientX;
  const startY = event.clientY;
  const additive = event.ctrlKey || event.shiftKey;
  const baseSelected = additive ? new Set(selected) : new Set<string>();
  let box: HTMLElement | null = null;
  let moved = false;
  const cards = [...grid.querySelectorAll<HTMLElement>('.ov-tab[data-tab-id]')];

  const hitIds = (x2: number, y2: number): Set<string> => {
    const left = Math.min(startX, x2);
    const top = Math.min(startY, y2);
    const right = Math.max(startX, x2);
    const bottom = Math.max(startY, y2);
    const next = new Set(baseSelected);
    for (const card of cards) {
      const rect = card.getBoundingClientRect();
      if (rect.right >= left && rect.left <= right && rect.bottom >= top && rect.top <= bottom) {
        next.add(card.dataset.tabId!);
      }
    }
    return next;
  };

  const onMove = (moveEvent: PointerEvent) => {
    if (!moved && Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < 4) return;
    moved = true;
    if (!box) {
      box = document.createElement('div');
      box.className = 'ov-marquee';
      document.body.append(box);
    }
    box.style.left = `${Math.min(startX, moveEvent.clientX)}px`;
    box.style.top = `${Math.min(startY, moveEvent.clientY)}px`;
    box.style.width = `${Math.abs(moveEvent.clientX - startX)}px`;
    box.style.height = `${Math.abs(moveEvent.clientY - startY)}px`;
    const live = hitIds(moveEvent.clientX, moveEvent.clientY);
    for (const card of cards) card.classList.toggle('selected', live.has(card.dataset.tabId!));
  };

  const onUp = (upEvent: PointerEvent) => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    box?.remove();
    if (moved) {
      const finalSel = hitIds(upEvent.clientX, upEvent.clientY);
      selected.clear();
      for (const id of finalSel) selected.add(id);
      onRender();
    } else if (!additive && selected.size > 0) {
      selected.clear();
      onRender();
    }
  };

  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
}

function OverviewToolbar(props: {
  actions: OverviewScreenProps;
  selectedIds: string[];
  duplicateCount: number;
}) {
  const { t } = useI18n();
  const { actions, selectedIds, duplicateCount } = props;
  const { model, selected } = actions;

  return (
    <div className="overview-bar">
      <div className="overview-title">
        <h2>{t('overview.title')}</h2>
        <span className="overview-count">
          {t('overview.summary', {
            groups: t('count.groups', { count: model.state.groups.length }),
            tabs: t('count.tabs', { count: model.pageCount() }),
          })}
        </span>
      </div>
      <div className="overview-actions">
        {selectedIds.length ? (
          <div className="overview-bulk">
            <span className="bulk-label">{t('overview.selectedCount', { count: selectedIds.length })}</span>
            <button
              className="ov-btn primary"
              onClick={async (event) => {
                const name = await askText(event.currentTarget, t('dialog.newGroupFromSelection'));
                if (!name) return;
                model.groupTabs(selectedIds, name);
                selected.clear();
                actions.onRender();
              }}
            >
              {t('overview.groupSelected')}
            </button>
            <button
              className="ov-btn"
              onClick={(event) => {
                showMenu(
                  event.currentTarget,
                  model.state.groups.map((group) => ({
                    label: group.loose ? t('overview.ungrouped') : group.name,
                    markerColor: group.color,
                    onSelect: () => {
                      if (group.loose) model.ungroupTabs(selectedIds);
                      else model.groupTabs(selectedIds, group.name, group.id);
                      selected.clear();
                      actions.onRender();
                    },
                  })),
                );
              }}
            >
              {t('overview.moveTo')}
            </button>
            <button
              className="ov-btn"
              onClick={() => {
                for (const id of selectedIds) {
                  const owner = model.groupOf(id);
                  const tab = model.state.tabs[id];
                  if (owner && tab) actions.onSleepTab(owner, tab);
                }
                selected.clear();
                actions.onRender();
              }}
            >
              {t('overview.sleepSelected')}
            </button>
            <button
              className="ov-btn danger"
              onClick={() => {
                for (const id of selectedIds) {
                  const owner = model.groupOf(id);
                  const tab = model.state.tabs[id];
                  if (owner && tab) actions.onCloseTab(owner, tab);
                }
                selected.clear();
                actions.onRender();
              }}
            >
              {t('overview.closeSelected')}
            </button>
            <button
              className="ov-btn"
              onClick={() => {
                selected.clear();
                actions.onRender();
              }}
            >
              {t('overview.clear')}
            </button>
          </div>
        ) : null}
        <button
          className="ov-btn"
          disabled={duplicateCount === 0}
          onClick={() => {
            actions.onCloseDuplicates();
            actions.onRender();
          }}
        >
          {duplicateCount > 0 ? t('overview.closeDuplicates', { count: duplicateCount }) : t('overview.noDuplicates')}
        </button>
        <button
          className="ov-btn"
          onClick={() => {
            actions.onSleepOtherGroups();
            actions.onRender();
          }}
        >
          {t('overview.sleepInactive')}
        </button>
        <button
          className="ov-btn primary"
          onClick={async (event) => {
            const name = await askText(event.currentTarget, t('dialog.newGroup'));
            if (name) model.createGroup(name);
          }}
        >
          {t('newtab.newGroup')}
        </button>
        {actions.onClose ? (
          <button
            className="ov-btn"
            type="button"
            data-testid="overview-done-btn"
            onClick={actions.onClose}
          >
            {t('overview.done')}
          </button>
        ) : null}
      </div>
    </div>
  );
}

function OverviewColumn(props: {
  group: MbGroup;
  actions: OverviewScreenProps;
  draggedTabRef: React.MutableRefObject<string | null>;
  onToggleSelect: (event: React.MouseEvent, tabId: string) => void;
}) {
  const { t } = useI18n();
  const { group, actions, draggedTabRef, onToggleSelect } = props;
  const { model, selected } = actions;
  const [dropOver, setDropOver] = useState(false);
  const tabs = model.tabsOf(group);
  const groupIdentity = model.identity(group.identityId);

  return (
    <section
      className={`ov-col${group.id === model.state.activeGroupId ? ' current' : ''}${dropOver ? ' drop-target' : ''}`}
      onDragOver={(event) => {
        event.preventDefault();
        setDropOver(true);
      }}
      onDragLeave={() => setDropOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setDropOver(false);
        const id = draggedTabRef.current ?? event.dataTransfer.getData('text/plain');
        draggedTabRef.current = null;
        if (!id) return;
        const ids = selected.has(id) ? [...selected] : [id];
        if (group.loose) model.ungroupTabs(ids);
        else model.groupTabs(ids, group.name, group.id);
        selected.clear();
        actions.onRender();
      }}
    >
      <header className="ov-col-head" style={{ borderTopColor: group.color }}>
        <span className="dot" style={{ background: group.color }} />
        <h3
          title={group.loose ? undefined : t('groups.renameTip')}
          onDoubleClick={
            group.loose
              ? undefined
              : async (event) => {
                  const name = await askText(event.currentTarget, t('dialog.groupName'), group.name);
                  if (name) model.renameGroup(group.id, name);
                }
          }
        >
          {group.loose ? t('overview.ungrouped') : group.name}
        </h3>
        <span className="ov-col-count">{String(tabs.length)}</span>
        <span className="ov-col-id" title={t('overview.identityTip', { name: displayIdentityName(groupIdentity) })}>
          <span className="dot" style={{ background: groupIdentity.color }} />
          {displayIdentityName(groupIdentity)}
        </span>
        {!group.loose ? (
          <button
            className="icon-button"
            title={t('overview.openGroupWindowTip')}
            onClick={() => actions.onOpenGroupInWindow(group)}
          >
            ↗
          </button>
        ) : null}
        {!group.loose ? (
          <button
            className="card-menu"
            title={t('groups.groupOptionsTip')}
            onClick={(event) => actions.onGroupMenu(group, event.currentTarget)}
          >
            ···
          </button>
        ) : null}
      </header>
      <div className="ov-cards">
        {tabs.length ? (
          tabs.map((tab) => {
            const id = model.effectiveIdentity(tab, group);
            const isSelected = selected.has(tab.id);
            return (
              <article
                key={tab.id}
                className={`ov-tab${isSelected ? ' selected' : ''}${tab.state === 'sleeping' ? ' sleeping' : ''}${group.activeTabId === tab.id ? ' active' : ''}`}
                data-tab-id={tab.id}
                draggable={true}
                onDragStart={(event) => {
                  draggedTabRef.current = tab.id;
                  event.dataTransfer.setData('text/plain', tab.id);
                }}
                onClick={(event) => {
                  if (event.ctrlKey || event.shiftKey) {
                    onToggleSelect(event, tab.id);
                    return;
                  }
                  actions.onSelectTab(tab.id);
                }}
              >
                <button
                  className={`ov-check${isSelected ? ' checked' : ''}`}
                  title={t('overview.selectTabTip')}
                  onClick={(event) => onToggleSelect(event, tab.id)}
                >
                  {isSelected ? '✓' : ''}
                </button>
                <Favicon url={tab.url} iconUrl={safeIconUrl(tab.icon)} />
                <div className="ov-tab-info">
                  <div className="ov-tab-title">{tab.title || hostOf(tab.url)}</div>
                  <div className="ov-tab-meta">
                    <span>{hostOf(tab.url)}</span>
                    {id.id !== groupIdentity.id ? (
                      <span className="ov-tab-id">
                        <span className="dot" style={{ background: id.color }} />
                        {displayIdentityName(id)}
                      </span>
                    ) : null}
                    {tab.state === 'sleeping' ? <span className="palette-tag">{t('tab.sleepingTag')}</span> : null}
                  </div>
                </div>
                <button
                  className="tab-close"
                  title={t('overview.closeTabTip')}
                  onClick={(event) => {
                    event.stopPropagation();
                    actions.onCloseTab(group, tab);
                  }}
                >
                  ×
                </button>
              </article>
            );
          })
        ) : (
          <div className="ov-empty">{t('overview.dropHere')}</div>
        )}
      </div>
    </section>
  );
}

export function OverviewScreen(props: OverviewScreenProps) {
  const { model, selected } = props;
  const gridRef = useRef<HTMLDivElement | null>(null);
  const anchorRef = useRef<string | null>(null);
  const draggedTabRef = useRef<string | null>(null);
  const duplicateCount = countDuplicateTabs(model);
  const allTabIds = model.state.groups.flatMap((group) => group.tabIds);
  const selectedIds = [...selected].filter((id) => !!model.state.tabs[id]);

  const toggleSelect = (event: React.MouseEvent, tabId: string) => {
    event.stopPropagation();
    if (event.shiftKey && anchorRef.current) {
      const a = allTabIds.indexOf(anchorRef.current);
      const b = allTabIds.indexOf(tabId);
      if (a !== -1 && b !== -1) {
        const [start, end] = a < b ? [a, b] : [b, a];
        for (const id of allTabIds.slice(start, end + 1)) selected.add(id);
        props.onRender();
        return;
      }
    }
    if (selected.has(tabId)) selected.delete(tabId);
    else selected.add(tabId);
    anchorRef.current = tabId;
    props.onRender();
  };

  return (
    <main className="overview">
      <OverviewToolbar actions={props} selectedIds={selectedIds} duplicateCount={duplicateCount} />
      <div
        ref={gridRef}
        className="ov-grid"
        onPointerDown={(event) => {
          if (gridRef.current) startOverviewMarquee(event, gridRef.current, selected, props.onRender);
        }}
      >
        {model.state.groups.map((group) => (
          <OverviewColumn
            key={group.id}
            group={group}
            actions={props}
            draggedTabRef={draggedTabRef}
            onToggleSelect={toggleSelect}
          />
        ))}
      </div>
    </main>
  );
}
