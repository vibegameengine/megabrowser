import { useEffect, useRef, useState } from 'react';
import { startGroupsTabDrag } from './groupsDrag.ts';
import { displayIdentityName, t, useI18n } from '../../i18n/i18n.tsx';
import type { MbGroup, MbIdentity, MbModel, MbSavedGroup, MbTab } from '../../entities/browser/model.ts';
import { confirmAction, showMenu, type MenuEntrySpec } from '../../shared/ui/overlayStore.ts';
import { hostOf, NEWTAB_URL, safeIconUrl } from '../../shared/lib/url.ts';
import { Favicon } from '../../shared/ui/Icons.tsx';

export interface GroupsDetailHandlers {
  model: MbModel;
  currentWindowId: string;
  windowIdentityId: string;
  onSelectGroup: (id: string | null) => void;
  onActivateTab: (tabId: string) => void;
  onCloseTab: (group: MbGroup, tab: MbTab) => void;
  onMoveTabToGroup: (tabId: string, targetGroupId: string) => void;
  onOpenTabLinkInGroup: (tab: MbTab, targetGroup: MbGroup) => void;
  onDetachTab: (tabId: string) => void;
  onOpenGroupInNewWindow: (group: MbGroup) => void;
  onSwitchToWindow: (group: MbGroup) => void;
  onGroupMenu: (group: MbGroup, anchor: HTMLElement) => void;
  onCopyUrl: (url: string) => void;
  onOpenSavedGroup: (saved: MbSavedGroup, crossProfile: boolean) => void;
  onMoveGroupHere: (group: MbGroup, crossProfile: boolean) => void;
  onSaveGroup: (group: MbGroup) => void;
  onAddTab?: (group: MbGroup) => void;
}

export function GroupColorDot(props: { color: string; hollow?: boolean }) {
  return (
    <span
      className={`groups-dot${props.hollow ? ' hollow' : ''}`}
      style={props.hollow ? { borderColor: props.color } : { background: props.color }}
    />
  );
}

function EditableGroupTitle(props: {
  name: string;
  editing: boolean;
  onStartEdit: () => void;
  onFinishEdit: (nextName: string | null) => void;
}) {
  const { t: tr } = useI18n();
  const [draft, setDraft] = useState(props.name);
  const inputRef = useRef<HTMLInputElement>(null);
  const doneRef = useRef(false);

  useEffect(() => {
    if (!props.editing) return;
    doneRef.current = false;
    setDraft(props.name);
    const raf = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [props.editing, props.name]);

  const commit = (save: boolean) => {
    if (doneRef.current) return;
    doneRef.current = true;
    const next = draft.trim();
    props.onFinishEdit(save && next ? next : null);
  };

  if (props.editing) {
    return (
      <input
        ref={inputRef}
        className="groups-title-input"
        aria-label={tr('dialog.groupName')}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => commit(true)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            event.stopPropagation();
            commit(true);
          } else if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            commit(false);
          }
        }}
      />
    );
  }

  return (
    <h2 className="editable" title={tr('groups.renameTip')} onDoubleClick={props.onStartEdit}>
      {props.name}
    </h2>
  );
}

function openTabMoveMenu(opts: GroupsDetailHandlers, grp: MbGroup, tab: MbTab, anchor: HTMLElement): void {
  const { model, currentWindowId, windowIdentityId } = opts;
  const loose = model.looseGroupFor(currentWindowId, windowIdentityId);
  const sourceIdentity = model.effectiveIdentity(tab, grp);
  const items: MenuEntrySpec[] = [];
  for (const target of model.namedGroups()) {
    if (target.id === grp.id) continue;
    const tWin = model.windowLabel(target.windowId, currentWindowId);
    const tIdentity = model.identity(target.identityId);
    const tName = displayIdentityName(tIdentity);
    const srcName = displayIdentityName(sourceIdentity);
    const cross = tIdentity.id !== sourceIdentity.id;
    items.push({
      label: cross
        ? t('menu.openLinksInGroup', { count: 1, profile: tName, group: target.name })
        : `${target.name} · ${tWin} · ${tName}`,
      markerColor: target.color,
      onSelect: async () => {
        if (!cross) {
          opts.onMoveTabToGroup(tab.id, target.id);
          return;
        }
        const ok = await confirmAction(
          anchor,
          t('menu.openLinksTitle', { count: 1, profile: tName }),
          t('menu.openLinksInGroupDetail', { count: 1, profile: tName, group: target.name, source: srcName }),
          t('menu.openLinksAction', { count: 1 }),
        );
        if (ok) opts.onOpenTabLinkInGroup(tab, target);
      },
    });
  }
  if (!grp.loose && sourceIdentity.id === model.identity(loose.identityId).id) {
    items.push({
      label: t('groups.noGroupThisWindow'),
      markerColor: 'var(--muted)',
      onSelect: () => opts.onMoveTabToGroup(tab.id, loose.id),
    });
  }
  items.push(
    'separator',
    { label: t('menu.copyAddress'), onSelect: () => opts.onCopyUrl(tab.url) },
    { label: t('menu.moveTabNewWindow'), onSelect: () => opts.onDetachTab(tab.id) },
    { label: t('menu.closeTabs', { count: 1 }), danger: true, onSelect: () => opts.onCloseTab(grp, tab) },
  );
  showMenu(anchor, items);
}

export function SavedGroupDetail(props: {
  handlers: GroupsDetailHandlers;
  saved: MbSavedGroup;
  windowIdentity: MbIdentity;
}) {
  const { t: tr } = useI18n();
  const { handlers, saved, windowIdentity } = props;
  const [editing, setEditing] = useState(false);
  const savedIdentity = handlers.model.identity(saved.identityId);
  const crossProfile = savedIdentity.id !== windowIdentity.id;

  useEffect(() => {
    setEditing(false);
  }, [saved.id]);

  return (
    <section className="groups-detail">
      <div className="groups-detail-head">
        <div className="groups-detail-title-wrap">
          <div className="groups-detail-title-row">
            <GroupColorDot color={saved.color} />
            <EditableGroupTitle
              name={saved.name}
              editing={editing}
              onStartEdit={() => setEditing(true)}
              onFinishEdit={(next) => {
                setEditing(false);
                if (next) handlers.model.renameSavedGroup(saved.id, next);
              }}
            />
          </div>
          <div className="groups-detail-sub">{`${tr('newtab.savedLabel')} · ${displayIdentityName(savedIdentity)} · ${tr('count.tabs', { count: saved.tabs.length })}`}</div>
        </div>
        <div className="groups-detail-actions">
          <button
            className="groups-action-btn"
            type="button"
            onClick={() => setEditing(true)}
          >
            {tr('groups.rename')}
          </button>
          <button
            className="groups-action-btn primary"
            type="button"
            onClick={async (event) => {
              if (crossProfile) {
                const count = saved.tabs.length;
                const ok = await confirmAction(
                  event.currentTarget,
                  tr('menu.openLinksTitle', { count, profile: displayIdentityName(windowIdentity) }),
                  tr('menu.openLinksInProfileDetail', { count, profile: displayIdentityName(windowIdentity), source: displayIdentityName(savedIdentity) }),
                  tr('menu.openLinksAction', { count }),
                );
                if (!ok) return;
              }
              handlers.onOpenSavedGroup(saved, crossProfile);
            }}
          >
            {crossProfile ? tr('groups.openLinksHere', { name: displayIdentityName(windowIdentity) }) : tr('newtab.openHere')}
          </button>
          <button
            className="groups-action-btn danger"
            type="button"
            onClick={async (event) => {
              const ok = await confirmAction(
                event.currentTarget,
                tr('groups.deleteSavedTitle', { name: saved.name }),
                tr('groups.deleteSavedDetail'),
                tr('groups.delete'),
              );
              if (ok) {
                handlers.model.deleteSavedGroup(saved.id);
                handlers.onSelectGroup(null);
              }
            }}
          >
            {tr('groups.delete')}
          </button>
        </div>
      </div>
      <h3 className="groups-subhead">{tr('groups.tabsHeading')}</h3>
      <div className="groups-tab-list">
        {saved.tabs.map((item, idx) => (
          <div key={`${item.url}-${idx}`} className="groups-tab-row">
            <Favicon url={item.url} iconUrl={safeIconUrl(item.icon)} />
            <div className="groups-tab-meta">
              <div className="groups-tab-title">{item.title || hostOf(item.url)}</div>
              <div className="groups-tab-host">{hostOf(item.url)}</div>
            </div>
            <button
              className="groups-row-more"
              type="button"
              title={tr('menu.copyAddress')}
              onClick={() => handlers.onCopyUrl(item.url)}
            >
              {tr('groups.copyUrl')}
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}

function LiveTabRow(props: { handlers: GroupsDetailHandlers; grp: MbGroup; tab: MbTab }) {
  const { t: tr } = useI18n();
  const rowRef = useRef<HTMLDivElement | null>(null);
  const { handlers, grp, tab } = props;

  return (
    <div
      ref={rowRef}
      className="groups-tab-row"
      data-tab-id={tab.id}
      onClick={() => {
        if (rowRef.current?.dataset.skipNextClick) return;
        handlers.onActivateTab(tab.id);
      }}
      onPointerDown={(event) => {
        if (!rowRef.current) return;
        startGroupsTabDrag(event.nativeEvent, rowRef.current, {
          model: handlers.model,
          sourceGroup: grp,
          tab,
          onMoveTabToGroup: handlers.onMoveTabToGroup,
          onOpenTabLinkInGroup: handlers.onOpenTabLinkInGroup,
        });
      }}
    >
      <Favicon url={tab.url} iconUrl={safeIconUrl(tab.icon)} />
      <div className="groups-tab-meta">
        <div className="groups-tab-title">{tab.title || hostOf(tab.url)}</div>
        <div className="groups-tab-host">{hostOf(tab.url)}</div>
      </div>
      <button
        className="groups-row-more"
        type="button"
        title={tr('groups.moveTabTip', { title: tab.title || tr('groups.tabFallback') })}
        onClick={(event) => {
          event.stopPropagation();
          openTabMoveMenu(handlers, grp, tab, event.currentTarget);
        }}
      >
        ···
      </button>
    </div>
  );
}

export function LiveGroupDetail(props: {
  handlers: GroupsDetailHandlers;
  grp: MbGroup;
  windowIdentity: MbIdentity;
}) {
  const { t: tr } = useI18n();
  const { handlers, grp, windowIdentity } = props;
  const [editing, setEditing] = useState(false);
  const grpIdentity = handlers.model.identity(grp.identityId);
  const winLabel = handlers.model.windowLabel(grp.windowId, handlers.currentWindowId);
  const tabs = handlers.model.tabsOf(grp);
  const isThisWindow = !grp.windowId || grp.windowId === handlers.currentWindowId;
  const crossProfile = grpIdentity.id !== windowIdentity.id;

  useEffect(() => {
    setEditing(false);
  }, [grp.id]);

  return (
    <section className="groups-detail">
      <div className="groups-detail-head">
        <div className="groups-detail-title-wrap">
          <div className="groups-detail-title-row">
            <GroupColorDot color={grp.loose ? 'var(--muted)' : grp.color} hollow={grp.loose} />
            {grp.loose ? (
              <h2>{tr('groups.noGroup')}</h2>
            ) : (
              <EditableGroupTitle
                name={grp.name}
                editing={editing}
                onStartEdit={() => setEditing(true)}
                onFinishEdit={(next) => {
                  setEditing(false);
                  if (next) handlers.model.renameGroup(grp.id, next);
                }}
              />
            )}
          </div>
          <div className="groups-detail-sub">{`${winLabel} · ${displayIdentityName(grpIdentity)}`}</div>
        </div>
        {!grp.loose ? (
          <div className="groups-detail-actions">
            <button
              className="groups-action-btn"
              type="button"
              onClick={() => setEditing(true)}
            >
              {tr('groups.rename')}
            </button>
            {isThisWindow ? (
              <button
                className="groups-action-btn"
                type="button"
                onClick={() => handlers.onOpenGroupInNewWindow(grp)}
              >
                {tr('groups.moveGroupNewWindow')}
              </button>
            ) : (
              <>
                <button
                  className="groups-action-btn"
                  type="button"
                  onClick={() => handlers.onSwitchToWindow(grp)}
                >
                  {tr('groups.switchToWindow')}
                </button>
                <button
                  className="groups-action-btn primary"
                  type="button"
                  onClick={async (event) => {
                    if (crossProfile) {
                      const count = tabs.length;
                      const ok = await confirmAction(
                        event.currentTarget,
                        tr('menu.openLinksTitle', { count, profile: displayIdentityName(windowIdentity) }),
                        tr('menu.openLinksInProfileDetail', { count, profile: displayIdentityName(windowIdentity), source: displayIdentityName(grpIdentity) }),
                        tr('menu.openLinksAction', { count }),
                      );
                      if (!ok) return;
                    }
                    handlers.onMoveGroupHere(grp, crossProfile);
                  }}
                >
                  {crossProfile ? tr('groups.openLinksHere', { name: displayIdentityName(windowIdentity) }) : tr('groups.moveHere')}
                </button>
              </>
            )}
            {tabs.length > 0 ? (
              <button
                className="groups-action-btn"
                type="button"
                title={tr('groups.saveSnapshotTip')}
                onClick={() => handlers.onSaveGroup(grp)}
              >
                {tr('groups.saveSnapshot')}
              </button>
            ) : null}
            <button
              className="groups-action-btn"
              type="button"
              title={tr('groups.groupOptionsTip')}
              onClick={(event) => handlers.onGroupMenu(grp, event.currentTarget)}
            >
              ···
            </button>
          </div>
        ) : null}
      </div>
      <h3 className="groups-subhead">{tr('groups.tabsHeading')}</h3>
      {tabs.length ? (
        <div className="groups-tab-list">
          {tabs.map((tab) => (
            <LiveTabRow key={tab.id} handlers={handlers} grp={grp} tab={tab} />
          ))}
        </div>
      ) : (
        <div className="groups-empty-state">
          <p>{tr('groups.emptyTabs')}</p>
          <button
            className="groups-action-btn primary"
            type="button"
            data-testid="groups-add-tab-btn"
            onClick={() => {
              if (handlers.onAddTab) {
                handlers.onAddTab(grp);
                return;
              }
              const created = handlers.model.openTab(grp.id, NEWTAB_URL);
              if (created) handlers.onActivateTab(created.id);
            }}
          >
            {tr('groups.addTab')}
          </button>
        </div>
      )}
    </section>
  );
}
