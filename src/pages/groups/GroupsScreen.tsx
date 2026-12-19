import { displayIdentityName, t, useI18n } from '../../i18n/i18n.tsx';
import type { MbGroup, MbIdentity, MbSavedGroup, MbTab } from '../../entities/browser/model.ts';
import { askText, confirmAction, showMenu } from '../../shared/ui/overlayStore.ts';
import { GroupColorDot, LiveGroupDetail, SavedGroupDetail, type GroupsDetailHandlers } from '../../features/groups/GroupDetail.tsx';

export interface GroupsScreenProps extends GroupsDetailHandlers {
  windowIdentityId: string;
  selectedId: string | null;
  query: string;
  onQueryChange: (query: string) => void;
  onClose?: () => void;
}

interface FilteredGroups {
  q: string;
  thisWindow: MbGroup[];
  otherWindows: MbGroup[];
  saved: MbSavedGroup[];
  loose: MbGroup;
  looseTabs: MbTab[];
  showLoose: boolean;
}

interface ResolvedSelection {
  kind: 'live' | 'saved' | 'loose' | null;
  live?: MbGroup;
  saved?: MbSavedGroup;
  activeId: string | null;
}

function matchesQuery(q: string, name: string, tabs: { title: string; url: string }[]): boolean {
  if (!q) return true;
  if (name.toLowerCase().includes(q)) return true;
  return tabs.some((t) => `${t.title} ${t.url}`.toLowerCase().includes(q));
}

function filterGroups(opts: GroupsScreenProps): FilteredGroups {
  const { model, currentWindowId, windowIdentityId } = opts;
  const q = opts.query.trim().toLowerCase();
  const named = model.namedGroups();
  const thisWindow = named.filter(
    (g) => (!g.windowId || g.windowId === currentWindowId) && matchesQuery(q, g.name, model.tabsOf(g)),
  );
  const otherWindows = named.filter(
    (g) => g.windowId && g.windowId !== currentWindowId && matchesQuery(q, g.name, model.tabsOf(g)),
  );
  const saved = (model.state.savedGroups ?? []).filter((g) => matchesQuery(q, g.name, g.tabs));
  const loose = model.looseGroupFor(currentWindowId, windowIdentityId);
  const looseTabs = model.tabsOf(loose);
  const showLoose = looseTabs.length > 0 && matchesQuery(q, t('groups.noGroup'), looseTabs);
  return { q, thisWindow, otherWindows, saved, loose, looseTabs, showLoose };
}

function resolveSelection(selectedId: string | null, data: FilteredGroups): ResolvedSelection {
  const liveAll = [...data.thisWindow, ...data.otherWindows];
  if (selectedId) {
    if (selectedId === data.loose.id && data.showLoose) {
      return { kind: 'loose', live: data.loose, activeId: data.loose.id };
    }
    const foundLive = liveAll.find((g) => g.id === selectedId);
    if (foundLive) return { kind: 'live', live: foundLive, activeId: foundLive.id };
    const foundSaved = data.saved.find((g) => g.id === selectedId);
    if (foundSaved) return { kind: 'saved', saved: foundSaved, activeId: foundSaved.id };
  }
  if (data.thisWindow.length) return { kind: 'live', live: data.thisWindow[0], activeId: data.thisWindow[0].id };
  if (data.otherWindows.length) return { kind: 'live', live: data.otherWindows[0], activeId: data.otherWindows[0].id };
  if (data.saved.length) return { kind: 'saved', saved: data.saved[0], activeId: data.saved[0].id };
  if (data.showLoose) return { kind: 'loose', live: data.loose, activeId: data.loose.id };
  return { kind: null, activeId: null };
}

function GroupsSidebar(props: {
  opts: GroupsScreenProps;
  data: FilteredGroups;
  activeId: string | null;
  windowIdentity: MbIdentity;
}) {
  const { t: tr } = useI18n();
  const { opts, data, activeId, windowIdentity } = props;
  const { model, currentWindowId } = opts;

  return (
    <aside className="groups-sidebar">
      <div className="groups-sidebar-head">
        <h1 className="groups-title">{tr('groups.title')}</h1>
        <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
          <button
            className="groups-new-btn"
            type="button"
            title={tr('groups.newButtonTip')}
            onClick={async (event) => {
              const name = await askText(event.currentTarget, tr('dialog.newGroup'));
              if (name) {
                const created = model.createGroup(name, opts.windowIdentityId, currentWindowId);
                opts.onSelectGroup(created.id);
              }
            }}
          >
            {tr('groups.newButton')}
          </button>
          {opts.onClose ? (
            <button
              className="groups-action-btn"
              type="button"
              data-testid="groups-done-btn"
              onClick={opts.onClose}
            >
              {tr('groups.done')}
            </button>
          ) : null}
        </div>
      </div>
      <label className="groups-search-box">
        <span className="search-glyph">⌕</span>
        <input
          className="groups-search-input"
          data-focus-key="groups-search"
          placeholder={tr('groups.searchPlaceholder')}
          value={opts.query}
          onChange={(event) => opts.onQueryChange(event.target.value)}
        />
      </label>
      <details className="groups-section" open>
        <summary className="groups-section-head">{tr('groups.thisWindowSection', { name: displayIdentityName(windowIdentity) })}</summary>
        <div className="groups-section-list">
          {data.thisWindow.map((g) => (
            <button
              key={g.id}
              className={`groups-nav-item${activeId === g.id ? ' active' : ''}`}
              type="button"
              data-drop-group={g.id}
              onClick={() => opts.onSelectGroup(g.id)}
              onContextMenu={(event) => {
                event.preventDefault();
                opts.onGroupMenu(g, event.currentTarget);
              }}
            >
              <GroupColorDot color={g.color} />
              <span className="groups-nav-name">{g.name}</span>
              <span className="groups-nav-count">{String(g.tabIds.length)}</span>
            </button>
          ))}
          {data.showLoose ? (
            <button
              className={`groups-nav-item${activeId === data.loose.id ? ' active' : ''}`}
              type="button"
              data-drop-group={data.loose.id}
              onClick={() => opts.onSelectGroup(data.loose.id)}
            >
              <GroupColorDot color="var(--muted)" hollow />
              <span className="groups-nav-name">{t('groups.noGroup')}</span>
              <span className="groups-nav-count">{String(data.looseTabs.length)}</span>
            </button>
          ) : null}
          {!data.thisWindow.length && !data.showLoose ? (
            <div className="groups-empty-hint">{data.q ? t('groups.noMatchesInWindow') : t('groups.noGroupsYet')}</div>
          ) : null}
        </div>
      </details>
      <details className="groups-section" open>
        <summary className="groups-section-head">{t('groups.otherWindowsSection')}</summary>
        <div className="groups-section-list">
          {data.otherWindows.map((g) => {
            const winLabel = model.windowLabel(g.windowId, currentWindowId);
            const idName = displayIdentityName(model.identity(g.identityId));
            return (
              <button
                key={g.id}
                className={`groups-nav-item has-sub${activeId === g.id ? ' active' : ''}`}
                type="button"
                title={`${winLabel} · ${idName}`}
                data-drop-group={g.id}
                onClick={() => opts.onSelectGroup(g.id)}
                onContextMenu={(event) => {
                  event.preventDefault();
                  opts.onGroupMenu(g, event.currentTarget);
                }}
              >
                <GroupColorDot color={g.color} />
                <span className="groups-nav-text">
                  <span className="groups-nav-name">{g.name}</span>
                  <span className="groups-nav-meta">{`${winLabel} · ${idName}`}</span>
                </span>
                <span className="groups-nav-count">{String(g.tabIds.length)}</span>
              </button>
            );
          })}
          {!data.otherWindows.length ? <div className="groups-empty-hint">{t('groups.noGroupsOtherWindows')}</div> : null}
        </div>
      </details>
      <details className="groups-section" open>
        <summary className="groups-section-head">{t('groups.savedSection')}</summary>
        <div className="groups-section-list">
          {data.saved.map((g) => (
            <button
              key={g.id}
              className={`groups-nav-item${activeId === g.id ? ' active' : ''}`}
              type="button"
              onClick={() => opts.onSelectGroup(g.id)}
              onContextMenu={(event) => {
                event.preventDefault();
                const anchor = event.currentTarget;
                showMenu(anchor, [
                  {
                    label: tr('menu.rename'),
                    icon: 'edit',
                    onSelect: async () => {
                      const name = await askText(anchor, tr('dialog.groupName'), g.name);
                      if (name) model.renameSavedGroup(g.id, name);
                    },
                  },
                  {
                    label: tr('groups.delete'),
                    danger: true,
                    onSelect: async () => {
                      const ok = await confirmAction(
                        anchor,
                        tr('groups.deleteSavedTitle', { name: g.name }),
                        tr('groups.deleteSavedDetail'),
                        tr('groups.delete'),
                      );
                      if (ok) {
                        model.deleteSavedGroup(g.id);
                        if (activeId === g.id) opts.onSelectGroup(null);
                      }
                    },
                  },
                ]);
              }}
            >
              <span className="groups-bookmark-glyph" style={{ color: g.color }}>
                🔖
              </span>
              <span className="groups-nav-name">{g.name}</span>
              <span className="groups-nav-count">{String(g.tabs.length)}</span>
            </button>
          ))}
          {!data.saved.length ? <div className="groups-empty-hint">{t('groups.noSavedGroups')}</div> : null}
        </div>
      </details>
    </aside>
  );
}

export function GroupsScreen(props: GroupsScreenProps) {
  const { t } = useI18n();
  const windowIdentity = props.model.identity(props.windowIdentityId);
  const data = filterGroups(props);
  const sel = resolveSelection(props.selectedId, data);

  return (
    <main className="groups-screen">
      <GroupsSidebar opts={props} data={data} activeId={sel.activeId} windowIdentity={windowIdentity} />
      {sel.kind === 'saved' && sel.saved ? (
        <SavedGroupDetail handlers={props} saved={sel.saved} windowIdentity={windowIdentity} />
      ) : sel.live ? (
        <LiveGroupDetail handlers={props} grp={sel.live} windowIdentity={windowIdentity} />
      ) : (
        <section className="groups-detail groups-detail-empty">
          <h2>{data.q ? t('groups.noMatchingTitle') : t('groups.noGroupsYet')}</h2>
          <p>{data.q ? t('groups.noMatchingSub') : t('groups.emptySub')}</p>
        </section>
      )}
    </main>
  );
}
