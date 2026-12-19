import type { ReactNode } from 'react';
import newTabPlusSvg from '../../shared/assets/window-chrome/new-tab-plus.svg?raw';
import windowCloseSvg from '../../shared/assets/window-chrome/window-close.svg?raw';
import windowMaximizeSvg from '../../shared/assets/window-chrome/window-maximize.svg?raw';
import windowMinimizeSvg from '../../shared/assets/window-chrome/window-minimize.svg?raw';
import windowRestoreSvg from '../../shared/assets/window-chrome/window-restore.svg?raw';
import { useI18n } from '../../i18n/i18n.tsx';
import { closeTooltipOverlay } from '../../shared/ui/overlayStore.ts';
import { tooltipHandlers } from '../../shared/ui/tooltipHandlers.ts';
import { GroupsIcon, InlineSvg, ProfileIcon } from '../../shared/ui/Icons.tsx';

export function NewTabButton(props: {
  onNewTab: () => void;
  onMiddleDown: (event: React.MouseEvent<HTMLButtonElement>) => void;
  onContextMenu: (anchor: HTMLElement) => void;
}) {
  const { t: tr } = useI18n();
  const label = tr('chrome.newTabTooltip');
  return (
    <button
      className="icon-button plus"
      type="button"
      data-focus-key="plus-btn"
      data-testid="new-tab-button"
      title={label}
      aria-label={tr('chrome.newTabAria')}
      {...tooltipHandlers(label)}
      onClick={() => {
        closeTooltipOverlay();
        props.onNewTab();
      }}
      onMouseDown={props.onMiddleDown}
      onContextMenu={(e) => {
        e.preventDefault();
        closeTooltipOverlay();
        props.onContextMenu(e.currentTarget);
      }}
    >
      <InlineSvg raw={newTabPlusSvg} className="chrome-icon-svg new-tab-svg" />
    </button>
  );
}

export function WindowControls(props: {
  maximized: boolean;
  onMinimize: () => void;
  onMaximizeRestore: () => void;
  onClose: (trigger: HTMLElement) => void;
}) {
  const { t: tr } = useI18n();
  const maxLabel = props.maximized ? tr('chrome.restore') : tr('chrome.maximize');
  const maxClass = props.maximized ? 'restore' : 'maximize';
  const maxSvg = props.maximized ? windowRestoreSvg : windowMaximizeSvg;
  const minLabel = tr('chrome.minimize');
  const closeLabel = tr('chrome.close');
  return (
    <div className="window-controls" data-maximized={props.maximized ? 'true' : 'false'}>
      <button
        className="window-button minimize"
        type="button"
        data-focus-key="win-minimize"
        data-testid="window-minimize"
        title={minLabel}
        aria-label={minLabel}
        {...tooltipHandlers(minLabel)}
        onClick={() => {
          closeTooltipOverlay();
          props.onMinimize();
        }}
      >
        <InlineSvg raw={windowMinimizeSvg} className="chrome-icon-svg window-svg" />
      </button>
      <button
        className={`window-button ${maxClass}`}
        type="button"
        data-focus-key="win-maximize"
        data-testid="window-maximize"
        title={maxLabel}
        aria-label={maxLabel}
        {...tooltipHandlers(maxLabel)}
        onClick={() => {
          closeTooltipOverlay();
          props.onMaximizeRestore();
        }}
      >
        <InlineSvg raw={maxSvg} className="chrome-icon-svg window-svg" />
      </button>
      <button
        className="window-button close"
        type="button"
        data-focus-key="win-close"
        data-testid="window-close"
        title={closeLabel}
        aria-label={closeLabel}
        {...tooltipHandlers(closeLabel)}
        onClick={(e) => {
          closeTooltipOverlay();
          props.onClose(e.currentTarget);
        }}
      >
        <InlineSvg raw={windowCloseSvg} className="chrome-icon-svg window-svg" />
      </button>
    </div>
  );
}

export function ToolbarActions(props: {
  groupsActive: boolean;
  isPrivate: boolean;
  profileName: string;
  mediaHubButton?: ReactNode;
  downloadsButton?: ReactNode;
  nrButton?: ReactNode;
  onGroups: () => void;
  onProfile: (anchor: HTMLElement) => void;
  onAppMenu?: (anchor: HTMLElement) => void;
}) {
  const { t: tr } = useI18n();
  const groupsLabel = tr('chrome.groups');
  const menuLabel = tr('app.menuTitle');
  const profileLabel = props.isPrivate ? tr('chrome.private') : tr('chrome.profile', { name: props.profileName });
  return (
    <div className="toolbar-actions" aria-label={groupsLabel}>
      <button
        className={`chrome-tool groups-tool${props.groupsActive ? ' active' : ''}`}
        type="button"
        data-testid="groups-button"
        data-focus-key="groups-btn"
        aria-label={groupsLabel}
        aria-pressed={props.groupsActive ? 'true' : 'false'}
        {...tooltipHandlers(groupsLabel)}
        onClick={() => {
          closeTooltipOverlay();
          props.onGroups();
        }}
      >
        <GroupsIcon />
      </button>
      {props.mediaHubButton ?? null}
      {props.downloadsButton ?? null}
      {props.nrButton ?? null}
      <button
        className={`chrome-tool profile-tool${props.isPrivate ? ' private' : ''}`}
        type="button"
        data-testid="profile-button"
        data-focus-key="profile-btn"
        aria-label={profileLabel}
        {...tooltipHandlers(profileLabel)}
        onClick={(e) => {
          closeTooltipOverlay();
          props.onProfile(e.currentTarget);
        }}
      >
        <ProfileIcon isPrivate={props.isPrivate} />
      </button>
      {props.onAppMenu ? (
        <button
          className="chrome-tool menu-more-tool"
          type="button"
          data-testid="app-menu-right-button"
          aria-label={menuLabel}
          {...tooltipHandlers(menuLabel)}
          onClick={(e) => {
            closeTooltipOverlay();
            props.onAppMenu?.(e.currentTarget);
          }}
        >
          ⋮
        </button>
      ) : null}
    </div>
  );
}
