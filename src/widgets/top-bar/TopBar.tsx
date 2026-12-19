import { useRef } from 'react';
import type { MbPageState } from '../../shared/api/hostLink.ts';
import { displayIdentityName, useI18n } from '../../i18n/i18n.tsx';
import type { MbIdentity, MbModel, MbTab } from '../../entities/browser/model.ts';
import type { PreconnectHooks } from '../../entities/omnibox/predictor.ts';
import type { OverlayRect } from '../../shared/ui/overlayStore.ts';
import { AddressBar, type ShellViewKind } from '../../features/address-bar/AddressBar.tsx';
import { NewTabButton, ToolbarActions, WindowControls } from './ChromeControls.tsx';
import { FindBar, type FindState } from '../../features/find-in-page/FindBar.tsx';
import { BrandMark } from '../../shared/ui/Icons.tsx';
import { TabStrip, type TabStripProps } from '../../features/tabs/TabStrip.tsx';

export interface TopBarProps {
  model: MbModel;
  viewKind: ShellViewKind;
  activeTab?: MbTab;
  pageState?: MbPageState;
  isLoading: boolean;
  isCrashed: boolean;
  committedUrl: string;
  compactDisplay: string;
  fullDisplay: string;
  omniboxIdentity: MbIdentity;
  windowIdentity: MbIdentity;
  isPrivate: boolean;
  newTabTarget: MbIdentity | null;
  preconnect?: PreconnectHooks;
  hostAvailable: boolean;
  windowMaximized: boolean;
  verticalTabs?: boolean;
  mediaHubButton?: React.ReactNode;
  downloadsButton: React.ReactNode;
  nrButton?: React.ReactNode;
  findState?: FindState;
  findFocusNonce: number;
  addressInputRef: React.RefObject<HTMLInputElement | null>;
  tabStrip: TabStripProps;
  normalizeAddress: (raw: string) => string;
  onAppMenu: (anchor: HTMLElement) => void;
  onNavigateHistory: (tab: MbTab, direction: -1 | 1) => void;
  onRequestHistory: (tab: MbTab, direction: -1 | 1) => void;
  onStopTab: (tabId: string) => void;
  onReloadTab: (tab: MbTab, bypassCache: boolean) => void;
  onOpenAddress: (raw: string) => void;
  onSelectTab: (tabId: string) => void;
  onToggleSiteMute?: (url: string, muted: boolean) => void;
  onOpenSiteSettings?: () => void;
  onOpenBookmark?: (url: string, title: string, icon: string | null, anchor: HTMLElement) => void;
  onOverlay: (rect: OverlayRect | null) => void;
  onAddressShortcut: (event: KeyboardEvent) => void;
  onFindChange: (text: string) => void;
  onFindPrev: () => void;
  onFindNext: () => void;
  onFindClose: () => void;
  onFindKeyDown: (event: KeyboardEvent) => void;
  onFocusShell: () => void;
  onNewTab: () => void;
  onNewTabMiddleDown: (event: MouseEvent) => void;
  onNewTabContextMenu: (anchor: HTMLElement) => void;
  onToggleGroups: () => void;
  onProfileMenu: (anchor: HTMLElement) => void;
  onMinimize: () => void;
  onMaximizeRestore: () => void;
  onCloseWindow: (anchor: HTMLElement) => void;
}

function HistoryButton(props: {
  tab?: MbTab;
  direction: -1 | 1;
  enabled: boolean;
  onNavigate: (tab: MbTab, dir: -1 | 1) => void;
  onRequestHistory: (tab: MbTab, dir: -1 | 1) => void;
}) {
  const { t } = useI18n();
  const pressRef = useRef(0);
  const shownRef = useRef(false);
  const command = props.direction < 0 ? 'back' : 'forward';
  const cancel = () => window.clearTimeout(pressRef.current);

  return (
    <button
      className="icon-button"
      title={props.direction < 0 ? t('chrome.back') : t('chrome.forward')}
      data-nav={command}
      disabled={!props.enabled}
      onClick={() => {
        if (shownRef.current) {
          shownRef.current = false;
          return;
        }
        if (props.tab) props.onNavigate(props.tab, props.direction);
      }}
      onPointerDown={(event) => {
        if (event.button !== 0 || !props.tab) return;
        cancel();
        const t = props.tab;
        pressRef.current = window.setTimeout(() => {
          shownRef.current = true;
          props.onRequestHistory(t, props.direction);
        }, 500);
      }}
      onPointerUp={cancel}
      onPointerLeave={cancel}
      onContextMenu={(event) => {
        event.preventDefault();
        if (props.tab) props.onRequestHistory(props.tab, props.direction);
      }}
    >
      {props.direction < 0 ? '‹' : '›'}
    </button>
  );
}

export function TopBar(props: TopBarProps) {
  const { t } = useI18n();
  const { activeTab, pageState, isLoading, isCrashed } = props;

  return (
    <header className={`topbar${props.verticalTabs ? ' vertical-tabs' : ''}`}>
      <button
        className="brand-btn"
        type="button"
        title={t('app.menuTitle')}
        onClick={(event) => props.onAppMenu(event.currentTarget)}
      >
        <BrandMark />
      </button>
      <HistoryButton
        tab={activeTab}
        direction={-1}
        enabled={props.viewKind === 'group' && !!pageState?.canGoBack}
        onNavigate={props.onNavigateHistory}
        onRequestHistory={props.onRequestHistory}
      />
      <HistoryButton
        tab={activeTab}
        direction={1}
        enabled={props.viewKind === 'group' && !!pageState?.canGoForward}
        onNavigate={props.onNavigateHistory}
        onRequestHistory={props.onRequestHistory}
      />
      {isLoading && activeTab ? (
        <button
          className="icon-button"
          title={t('chrome.stop')}
          data-nav="stop"
          onClick={() => props.onStopTab(activeTab.id)}
        >
          ×
        </button>
      ) : (
        <button
          className="icon-button"
          title={t('chrome.reload')}
          data-nav="reload"
          disabled={!pageState && !(activeTab && isCrashed)}
          onClick={(event) => {
            if (activeTab) props.onReloadTab(activeTab, event.shiftKey || event.ctrlKey);
          }}
        >
          ↻
        </button>
      )}
      <AddressBar
        model={props.model}
        viewKind={props.viewKind}
        activeTab={activeTab}
        committedUrl={props.committedUrl}
        compactDisplay={props.compactDisplay}
        fullDisplay={props.fullDisplay}
        omniboxIdentity={props.omniboxIdentity}
        isPrivate={props.isPrivate || props.omniboxIdentity.isPrivate}
        newTabTarget={props.newTabTarget}
        preconnect={props.preconnect}
        normalizeAddress={props.normalizeAddress}
        onOpenAddress={props.onOpenAddress}
        onSelectTab={props.onSelectTab}
        onToggleSiteMute={props.onToggleSiteMute}
        onOpenSiteSettings={props.onOpenSiteSettings}
        onOpenBookmark={props.onOpenBookmark}
        onOverlay={props.onOverlay}
        onShortcut={props.onAddressShortcut}
        inputRef={props.addressInputRef}
      />
      {props.viewKind === 'group' && activeTab && props.findState ? (
        <FindBar
          state={props.findState}
          focusNonce={props.findFocusNonce}
          onChange={props.onFindChange}
          onPrevious={props.onFindPrev}
          onNext={props.onFindNext}
          onClose={props.onFindClose}
          onKeyDown={props.onFindKeyDown}
          onFocusShell={props.onFocusShell}
        />
      ) : null}
      {props.verticalTabs ? (
        <div className="topbar-spacer" />
      ) : (
        <>
          <TabStrip {...props.tabStrip} />
          <NewTabButton
            onNewTab={props.onNewTab}
            onMiddleDown={(event) => props.onNewTabMiddleDown(event.nativeEvent)}
            onContextMenu={props.onNewTabContextMenu}
          />
        </>
      )}
      <ToolbarActions
        groupsActive={props.viewKind === 'groups'}
        isPrivate={props.isPrivate || props.windowIdentity.isPrivate}
        profileName={displayIdentityName(props.windowIdentity)}
        mediaHubButton={props.mediaHubButton}
        downloadsButton={props.downloadsButton}
        nrButton={props.nrButton}
        onGroups={props.onToggleGroups}
        onProfile={props.onProfileMenu}
        onAppMenu={props.onAppMenu}
      />
      {props.hostAvailable ? (
        <WindowControls
          maximized={props.windowMaximized}
          onMinimize={props.onMinimize}
          onMaximizeRestore={props.onMaximizeRestore}
          onClose={props.onCloseWindow}
        />
      ) : null}
    </header>
  );
}
