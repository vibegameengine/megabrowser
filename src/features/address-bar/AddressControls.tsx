import connectionHttpsSvg from '../../shared/assets/omnibox-icons/connection-https.svg?raw';
import connectionHttpSvg from '../../shared/assets/omnibox-icons/connection-http.svg?raw';
import bookmarkOutlineSvg from '../../shared/assets/omnibox-icons/bookmark-outline.svg?raw';
import bookmarkFilledSvg from '../../shared/assets/omnibox-icons/bookmark-filled.svg?raw';
import groupsIconSvg from '../../shared/assets/omnibox-icons/groups-icon.svg?raw';
import { useI18n } from '../../i18n/i18n.tsx';
import type { MbModel, MbTab } from '../../entities/browser/model.ts';
import type { ShellViewKind } from '../../shared/config/ui.ts';
import { closeTooltipOverlay, showTooltipOverlay } from '../../shared/ui/overlayStore.ts';
import { InlineSvg } from '../../shared/ui/Icons.tsx';

export function AddressGlyph(props: {
  viewKind: ShellViewKind;
  confirmedUrl: string;
  siteInfoOpen?: boolean;
  onToggleSiteInfo?: (anchor: HTMLElement) => void;
}) {
  const { t: tr } = useI18n();
  if (props.viewKind === 'groups') {
    const label = tr('address.statusGroups');
    return (
      <span className="addr-glyph" title={label} role="img" aria-label={label}>
        <InlineSvg raw={groupsIconSvg} className="addr-svg" />
      </span>
    );
  }
  if (props.viewKind === 'downloads') {
    const label = tr('address.statusDownloads');
    return (
      <span className="addr-glyph" title={label} role="img" aria-label={label}>
        ↓
      </span>
    );
  }
  if (props.viewKind === 'extensions') {
    const label = tr('ext.pageTitle');
    return (
      <span className="addr-glyph" title={label} role="img" aria-label={label}>
        ⊞
      </span>
    );
  }
  if (props.viewKind === 'group' && /^https:\/\//i.test(props.confirmedUrl)) {
    const label = tr('address.statusSecure');
    return (
      <button
        type="button"
        className={`addr-glyph addr-glyph-btn secure${props.siteInfoOpen ? ' open' : ''}`}
        title={label}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={props.siteInfoOpen ? 'true' : 'false'}
        data-testid="connection-https"
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          closeTooltipOverlay();
          props.onToggleSiteInfo?.(e.currentTarget);
        }}
      >
        <InlineSvg raw={connectionHttpsSvg} className="addr-svg" />
      </button>
    );
  }
  if (props.viewKind === 'group' && /^http:\/\//i.test(props.confirmedUrl)) {
    const label = tr('address.statusNotSecure');
    return (
      <button
        type="button"
        className={`addr-glyph addr-glyph-btn insecure${props.siteInfoOpen ? ' open' : ''}`}
        title={label}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={props.siteInfoOpen ? 'true' : 'false'}
        data-testid="connection-http"
        onMouseDown={(e) => e.preventDefault()}
        onMouseEnter={(e) => {
          if (!props.siteInfoOpen) showTooltipOverlay(e.currentTarget, label);
        }}
        onMouseLeave={() => closeTooltipOverlay()}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          closeTooltipOverlay();
          props.onToggleSiteInfo?.(e.currentTarget);
        }}
      >
        <InlineSvg raw={connectionHttpSvg} className="addr-svg" />
      </button>
    );
  }
  return null;
}

export function BookmarkButton(props: {
  model: MbModel;
  viewKind: ShellViewKind;
  activeTab: MbTab | undefined;
  confirmedUrl: string;
  onOpenBookmark?: (url: string, title: string, icon: string | null, anchor: HTMLElement) => void;
}) {
  const { t: tr } = useI18n();
  const show =
    props.model.settings().showBookmarksInOmnibox &&
    props.viewKind === 'group' &&
    props.activeTab &&
    /^https?:\/\//i.test(props.confirmedUrl);
  if (!show || !props.activeTab) return null;
  const active = props.model.isBookmarked(props.confirmedUrl);
  const label = active ? tr('address.bookmarkRemove') : tr('address.bookmarkAdd');
  const tab = props.activeTab;
  return (
    <button
      className={`bookmark-btn${active ? ' active' : ''}`}
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active ? 'true' : 'false'}
      data-focus-key="bookmark"
      data-testid="bookmark-button"
      onClick={(e) => {
        e.preventDefault();
        if (props.onOpenBookmark) props.onOpenBookmark(props.confirmedUrl, tab.title, tab.icon, e.currentTarget);
        else props.model.toggleBookmark(props.confirmedUrl, tab.title, tab.icon);
      }}
    >
      <InlineSvg raw={active ? bookmarkFilledSvg : bookmarkOutlineSvg} className="addr-svg" />
    </button>
  );
}
