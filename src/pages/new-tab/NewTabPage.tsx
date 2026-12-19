import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { displayIdentityName, useI18n } from '../../i18n/i18n.tsx';
import type { MbGroup, MbModel, MbSavedGroup, MbTab } from '../../entities/browser/model.ts';
import { createPreconnectSession, type PreconnectHooks } from '../../entities/omnibox/predictor.ts';
import { collectOmniboxSuggestions, type OmniboxKind, type OmniboxSuggestion } from '../../entities/omnibox/suggestions.ts';
import { askText, confirmAction, showMenu } from '../../shared/ui/overlayStore.ts';
import { hostOf, NEWTAB_URL, safeIconUrl } from '../../shared/lib/url.ts';
import { Favicon } from '../../shared/ui/Icons.tsx';
import { NewTabBookmarksSection } from './NewTabBookmarks.tsx';

export { NEWTAB_URL };

export interface NewTabPageProps {
  model: MbModel;
  tab: MbTab;
  currentWindowId: string;
  windowIdentityId: string;
  targetIdentityId: string;
  draft: string;
  onDraftChange: (text: string) => void;
  onTargetIdentityChange: (identityId: string) => void;
  onSubmitAddress: (text: string, targetIdentityId: string) => void;
  onSelectTab?: (tabId: string) => void;
  normalizeAddress?: (raw: string) => string;
  preconnect?: PreconnectHooks;
  onOpenThisWindowGroup: (group: MbGroup) => void;
  onOpenOtherWindowGroup: (group: MbGroup) => void;
  onOpenSavedGroup: (saved: MbSavedGroup, crossProfile: boolean) => void;
  onCreateGroup: (name: string) => void;
  onOpenGroupsManager: () => void;
  onOpenBookmarks?: () => void;
  onGroupMenu?: (group: MbGroup, anchor: HTMLElement) => void;
  faviconUrl?: (pageUrl: string) => string | null;
  isPrivate?: boolean;
}

function glyphFor(kind: OmniboxKind): string {
  if (kind === 'tab') return '↗';
  if (kind === 'bookmark') return '★';
  return '↺';
}

function NewTabSearchBar(props: {
  model: MbModel;
  tabId: string;
  targetIdentityId: string;
  isPrivate: boolean;
  draft: string;
  onDraftChange: (text: string) => void;
  onSubmitAddress: (text: string, targetIdentityId: string) => void;
  onSelectTab?: (tabId: string) => void;
  normalizeAddress?: (raw: string) => string;
  preconnect?: PreconnectHooks;
}) {
  const { t } = useI18n();
  const barRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [items, setItems] = useState<OmniboxSuggestion[]>([]);
  const [selected, setSelected] = useState(-1);

  const preconnect = useMemo(
    () =>
      createPreconnectSession({
        model: props.model,
        identityId: props.targetIdentityId,
        isPrivate: props.isPrivate,
        hooks: props.preconnect ?? {},
      }),
    [props.model, props.targetIdentityId, props.isPrivate, props.preconnect],
  );

  useEffect(() => () => preconnect.cancel('unmount'), [preconnect]);

  useEffect(() => {
    setItems([]);
    setSelected(-1);
    preconnect.cancel('profile_change');
  }, [props.targetIdentityId, preconnect]);

  const activate = (item: OmniboxSuggestion) => {
    if (item.tabId) preconnect.cancel('switch_tab');
    else preconnect.commit(item.url, props.draft);
    setItems([]);
    setSelected(-1);
    inputRef.current?.blur();
    if (item.tabId) props.onSelectTab?.(item.tabId);
    else props.onSubmitAddress(item.url, props.targetIdentityId);
  };

  const rect = items.length && barRef.current ? barRef.current.getBoundingClientRect() : null;
  const popupWidth = rect ? Math.max(Math.round(rect.width), 360) : 360;
  const popupLeft = rect ? Math.max(8, Math.min(Math.round(rect.left), window.innerWidth - popupWidth - 8)) : 8;
  const popupTop = rect ? Math.round(rect.bottom) + 4 : 44;

  return (
    <>
      <div ref={barRef} className="newtab-search-bar">
        <span className="search-glyph">⌕</span>
        <input
          ref={inputRef}
          className="newtab-input"
          data-focus-key="newtab-input"
          data-testid="newtab-input"
          placeholder={t('newtab.placeholder')}
          value={props.draft}
          onChange={(event) => {
            const val = event.target.value;
            props.onDraftChange(val);
            const next = collectOmniboxSuggestions({
              model: props.model,
              query: val,
              identityId: props.targetIdentityId,
              activeTabId: props.tabId,
              isPrivate: props.isPrivate,
            });
            setItems(next);
            setSelected(-1);
            preconnect.evaluate(val, next, -1);
          }}
          onBlur={() => {
            preconnect.cancel('blur');
            setItems([]);
            setSelected(-1);
          }}
          onKeyDown={(event) => {
            if (items.length > 0 && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
              event.preventDefault();
              const nextIdx =
                event.key === 'ArrowDown'
                  ? (selected + 1) % items.length
                  : selected <= 0
                    ? items.length - 1
                    : selected - 1;
              setSelected(nextIdx);
              preconnect.evaluate(props.draft, items, nextIdx);
              return;
            }
            if (event.key === 'Escape') {
              preconnect.cancel('escape');
              setItems([]);
              setSelected(-1);
              return;
            }
            if (event.key === 'Enter') {
              event.preventDefault();
              if (selected >= 0 && items[selected]) {
                activate(items[selected]);
                return;
              }
              const val = props.draft.trim();
              if (!val) return;
              const resolved = props.normalizeAddress ? props.normalizeAddress(val) : val;
              preconnect.commit(resolved, val);
              setItems([]);
              setSelected(-1);
              props.onSubmitAddress(val, props.targetIdentityId);
            }
          }}
        />
      </div>
      {rect
        ? createPortal(
            <div
              className="omnibox-popup"
              role="listbox"
              data-testid="omnibox-popup"
              style={{ left: `${popupLeft}px`, top: `${popupTop}px`, width: `${popupWidth}px` }}
            >
              {items.map((item, idx) => (
                <button
                  key={`${item.kind}-${item.url}-${item.tabId ?? ''}`}
                  className={`omnibox-item${idx === selected ? ' active' : ''}`}
                  type="button"
                  role="option"
                  aria-selected={idx === selected ? 'true' : 'false'}
                  data-kind={item.kind}
                  onMouseDown={(ev) => ev.preventDefault()}
                  onClick={(ev) => {
                    ev.preventDefault();
                    activate(item);
                  }}
                >
                  <span className="omnibox-glyph">{glyphFor(item.kind)}</span>
                  <span className="omnibox-text">
                    <span className="omnibox-title">{item.title}</span>
                    <span className="omnibox-url">{item.url}</span>
                  </span>
                  <span className="omnibox-badge">{item.badge}</span>
                </button>
              ))}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

function LiveGroupCard(props: {
  model: MbModel;
  group: MbGroup;
  currentWindowId: string;
  faviconUrl?: (url: string) => string | null;
  onOpen: () => void;
  onContextMenu?: (anchor: HTMLElement) => void;
}) {
  const { t } = useI18n();
  const tabs = props.model.tabsOf(props.group);
  const id = props.model.identity(props.group.identityId);
  const winLabel = props.model.windowLabel(props.group.windowId, props.currentWindowId);
  return (
    <article
      className="nt-card"
      onClick={props.onOpen}
      onContextMenu={(event) => {
        if (!props.onContextMenu) return;
        event.preventDefault();
        props.onContextMenu(event.currentTarget);
      }}
    >
      <div className="nt-card-head">
        <span className="groups-dot" style={{ background: props.group.color }} />
        <h3>{props.group.name}</h3>
      </div>
      <div className="nt-card-sub">{`${displayIdentityName(id)} · ${t('count.tabs', { count: tabs.length })} · ${winLabel}`}</div>
      <ul className="nt-card-tabs">
        {tabs.length ? (
          tabs.slice(0, 2).map((tItem) => (
            <li key={tItem.id}>
              <Favicon url={tItem.url} iconUrl={safeIconUrl(tItem.icon) ?? (props.faviconUrl ? props.faviconUrl(tItem.url) : null)} />
              <span>{tItem.title || hostOf(tItem.url)}</span>
            </li>
          ))
        ) : (
          <li className="nt-card-empty">{t('newtab.noTabsYet')}</li>
        )}
      </ul>
    </article>
  );
}

function SavedGroupCard(props: {
  model: MbModel;
  saved: MbSavedGroup;
  windowIdentityId: string;
  faviconUrl?: (url: string) => string | null;
  onOpen: (cross: boolean) => void;
}) {
  const { t } = useI18n();
  const id = props.model.identity(props.saved.identityId);
  const cross = id.id !== props.windowIdentityId;
  return (
    <article
      className="nt-card saved"
      onClick={() => props.onOpen(cross)}
      onContextMenu={(event) => {
        event.preventDefault();
        const anchor = event.currentTarget;
        showMenu(anchor, [
          {
            label: t('menu.rename'),
            icon: 'edit',
            onSelect: async () => {
              const name = await askText(anchor, t('dialog.groupName'), props.saved.name);
              if (name) props.model.renameSavedGroup(props.saved.id, name);
            },
          },
          {
            label: t('groups.delete'),
            danger: true,
            onSelect: async () => {
              const ok = await confirmAction(
                anchor,
                t('groups.deleteSavedTitle', { name: props.saved.name }),
                t('groups.deleteSavedDetail'),
                t('groups.delete'),
              );
              if (ok) props.model.deleteSavedGroup(props.saved.id);
            },
          },
        ]);
      }}
    >
      <div className="nt-card-head">
        <span className="groups-dot" style={{ background: props.saved.color }} />
        <h3>{props.saved.name}</h3>
        <span className="nt-card-action">{cross ? t('newtab.openInProfile', { name: displayIdentityName(id) }) : t('newtab.openHere')}</span>
      </div>
      <div className="nt-card-sub">{`${displayIdentityName(id)} · ${t('count.tabs', { count: props.saved.tabs.length })} · ${t('newtab.savedLabel')}`}</div>
      <ul className="nt-card-tabs">
        {props.saved.tabs.slice(0, 2).map((t, idx) => (
          <li key={`${t.url}-${idx}`}>
            <Favicon url={t.url} iconUrl={safeIconUrl(t.icon) ?? (props.faviconUrl ? props.faviconUrl(t.url) : null)} />
            <span>{t.title || hostOf(t.url)}</span>
          </li>
        ))}
      </ul>
    </article>
  );
}

export function NewTabPage(props: NewTabPageProps) {
  const { t } = useI18n();
  const { model, currentWindowId, windowIdentityId, targetIdentityId } = props;
  const isPrivate = !!props.isPrivate;
  const targetIdentity = model.identity(targetIdentityId);
  const isCrossProfile = !isPrivate && targetIdentity.id !== windowIdentityId;

  const namedGroups = isPrivate ? [] : model.namedGroups();
  const thisWindowGroups = namedGroups.filter((g) => !g.windowId || g.windowId === currentWindowId);
  const otherWindowGroups = namedGroups.filter((g) => g.windowId && g.windowId !== currentWindowId);
  const savedGroups = isPrivate ? [] : (model.state.savedGroups ?? []);
  const totalGroups = thisWindowGroups.length + otherWindowGroups.length + savedGroups.length;
  const nonPrivateIdentities = model.state.identities.filter((id) => !id.isPrivate);
  const showOpenInPicker = !isPrivate && (nonPrivateIdentities.length > 1 || isCrossProfile);

  return (
    <main className="newtab-page" data-testid="newtab-page">
      <div className="newtab-inner">
        <section className="newtab-hero">
          <h1 className="newtab-heading">{t('newtab.heading')}</h1>
          <NewTabSearchBar
            model={model}
            tabId={props.tab.id}
            targetIdentityId={targetIdentity.id}
            isPrivate={isPrivate || targetIdentity.isPrivate}
            draft={props.draft}
            onDraftChange={props.onDraftChange}
            onSubmitAddress={props.onSubmitAddress}
            onSelectTab={props.onSelectTab}
            normalizeAddress={props.normalizeAddress}
            preconnect={props.preconnect}
          />
          {isPrivate ? (
            <div className="newtab-open-in">
              <span className="groups-dot" style={{ background: targetIdentity.color }} />
              <span className="newtab-open-in-label">{t('newtab.privateNotice')}</span>
            </div>
          ) : showOpenInPicker ? (
            <div className={`newtab-open-in${isCrossProfile ? ' cross' : ''}`}>
              <span className="groups-dot" style={{ background: targetIdentity.color }} />
              <span className="newtab-open-in-label">{t('newtab.openIn')}</span>
              <select
                className="newtab-profile-select"
                data-testid="newtab-profile-select"
                aria-label={t('newtab.openInAria')}
                value={targetIdentity.id}
                onChange={(event) => props.onTargetIdentityChange(event.target.value)}
              >
                {model.state.identities.map((id) => (
                  <option key={id.id} value={id.id}>
                    {displayIdentityName(id)}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          {isCrossProfile ? (
            <div className="newtab-cross-hint">
              {t('newtab.crossHint', { target: displayIdentityName(targetIdentity), current: displayIdentityName(model.identity(windowIdentityId)) })}
            </div>
          ) : null}
        </section>
        {!isPrivate ? (
          <NewTabBookmarksSection
            model={model}
            faviconUrl={props.faviconUrl}
            onOpenUrl={(url) => props.onSubmitAddress(url, targetIdentity.id)}
            onOpenBookmarks={props.onOpenBookmarks}
          />
        ) : null}
        {!isPrivate && totalGroups > 0 ? (
          <section className="newtab-groups-section">
            <div className="newtab-section-head">
              <h2>{t('newtab.groupsHeading')}</h2>
              <div className="newtab-section-actions">
                <button
                  className="newtab-link-btn"
                  type="button"
                  onClick={async (event) => {
                    const name = await askText(event.currentTarget, t('dialog.newGroup'));
                    if (name) props.onCreateGroup(name);
                  }}
                >
                  {t('newtab.newGroup')}
                </button>
                <button className="newtab-link-btn" type="button" onClick={props.onOpenGroupsManager}>
                  {t('newtab.manageGroups')}
                </button>
              </div>
            </div>
            <div className="nt-grid">
              {thisWindowGroups.map((g) => (
                <LiveGroupCard
                  key={g.id}
                  model={model}
                  group={g}
                  currentWindowId={currentWindowId}
                  faviconUrl={props.faviconUrl}
                  onOpen={() => props.onOpenThisWindowGroup(g)}
                  onContextMenu={props.onGroupMenu ? (anchor) => props.onGroupMenu!(g, anchor) : undefined}
                />
              ))}
              {otherWindowGroups.map((g) => (
                <LiveGroupCard
                  key={g.id}
                  model={model}
                  group={g}
                  currentWindowId={currentWindowId}
                  faviconUrl={props.faviconUrl}
                  onOpen={() => props.onOpenOtherWindowGroup(g)}
                  onContextMenu={props.onGroupMenu ? (anchor) => props.onGroupMenu!(g, anchor) : undefined}
                />
              ))}
              {savedGroups.map((s) => (
                <SavedGroupCard
                  key={s.id}
                  model={model}
                  saved={s}
                  windowIdentityId={windowIdentityId}
                  faviconUrl={props.faviconUrl}
                  onOpen={(cross) => props.onOpenSavedGroup(s, cross)}
                />
              ))}
            </div>
          </section>
        ) : null}
      </div>
    </main>
  );
}
