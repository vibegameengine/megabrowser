import {
  BOOKMARKS_BAR_FOLDER_ID,
  OTHER_BOOKMARKS_FOLDER_ID,
  type MbBookmark,
  type MbModel,
} from '../../entities/browser/model.ts';
import { hostOf, safeIconUrl } from '../../shared/lib/url.ts';
import { Favicon } from '../../shared/ui/Icons.tsx';
import { showMenu } from '../../shared/ui/overlayStore.ts';
import { decodeDisplayUrl } from './bookmarkDisplay.ts';
import { useBookmarksT } from './useBookmarksT.ts';
import './bookmarks.css';

export interface BookmarksBarProps {
  model: MbModel;
  offsetLeft?: number;
  faviconUrl?: (url: string) => string | null;
  onOpenBookmark: (url: string, newTab: boolean) => void;
  onEditBookmark?: (bookmark: MbBookmark, anchor: HTMLElement) => void;
  onOpenManager: () => void;
}

export function BookmarksBar(props: BookmarksBarProps) {
  const bt = useBookmarksT();
  const { model, offsetLeft, faviconUrl, onOpenBookmark, onEditBookmark, onOpenManager } = props;
  const barItems = model.listBookmarks(BOOKMARKS_BAR_FOLDER_ID);
  const otherItems = model.listBookmarks(OTHER_BOOKMARKS_FOLDER_ID);

  const openItemMenu = (item: MbBookmark, anchor: HTMLElement) => {
    showMenu(anchor, [
      { label: bt('bookmarks.open'), onSelect: () => onOpenBookmark(item.url, false) },
      ...(onEditBookmark
        ? [{ label: bt('bookmarks.edit'), onSelect: () => onEditBookmark(item, anchor) }]
        : []),
      'separator',
      {
        label: bt('bookmarks.delete'),
        danger: true,
        onSelect: () => model.removeBookmarkById(item.id ?? item.url),
      },
    ]);
  };

  return (
    <nav
      className="bm-bar"
      aria-label={bt('bookmarks.barAria')}
      data-testid="bookmarks-bar"
      style={offsetLeft && offsetLeft > 0 ? { paddingLeft: `${offsetLeft + 10}px` } : undefined}
    >
      <div className="bm-bar-items">
        {barItems.length > 0 ? (
          barItems.map((item) => {
            const label = item.title || hostOf(item.url);
            const icon = safeIconUrl(item.icon) ?? (faviconUrl ? faviconUrl(item.url) : null);
            return (
              <button
                key={item.id ?? item.url}
                className="bm-bar-item"
                type="button"
                title={decodeDisplayUrl(item.url)}
                onClick={(event) => onOpenBookmark(item.url, event.ctrlKey || event.metaKey)}
                onAuxClick={(event) => {
                  if (event.button === 1) {
                    event.preventDefault();
                    onOpenBookmark(item.url, true);
                  }
                }}
                onContextMenu={(event) => {
                  event.preventDefault();
                  openItemMenu(item, event.currentTarget);
                }}
              >
                <Favicon url={item.url} iconUrl={icon} />
                <span className="bm-bar-item-title">{label}</span>
              </button>
            );
          })
        ) : (
          <span className="bm-bar-empty">{bt('bookmarks.emptyBar')}</span>
        )}
      </div>
      <div className="bm-bar-end">
        {otherItems.length > 0 ? (
          <button
            className="bm-bar-action"
            type="button"
            onClick={(event) => {
              showMenu(
                event.currentTarget,
                otherItems.map((item) => ({
                  label: item.title || decodeDisplayUrl(item.url),
                  onSelect: () => onOpenBookmark(item.url, false),
                })),
              );
            }}
          >
            {bt('bookmarks.otherBookmarks')}
          </button>
        ) : null}
        <button
          className="bm-bar-action"
          type="button"
          data-testid="bookmarks-bar-all"
          onClick={onOpenManager}
        >
          {bt('bookmarks.allBookmarks')}
        </button>
      </div>
    </nav>
  );
}
