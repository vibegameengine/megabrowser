import type { MbModel } from '../../entities/browser/model.ts';
import { decodeDisplayUrl, useBookmarksT } from '../../features/bookmarks/index.ts';
import { hostOf, safeIconUrl } from '../../shared/lib/url.ts';
import { Favicon } from '../../shared/ui/Icons.tsx';
import '../../features/bookmarks/bookmarks.css';

export function NewTabBookmarksSection(props: {
  model: MbModel;
  faviconUrl?: (url: string) => string | null;
  onOpenUrl: (url: string) => void;
  onOpenBookmarks?: () => void;
}) {
  const bt = useBookmarksT();
  const bookmarks = props.model.state.bookmarks.slice(0, 12);

  return (
    <section className="newtab-groups-section" data-testid="newtab-bookmarks-section">
      <div className="newtab-section-head">
        <h2>{bt('bookmarks.quickSitesHeading')}</h2>
        {props.onOpenBookmarks ? (
          <div className="newtab-section-actions">
            <button className="newtab-link-btn" type="button" onClick={props.onOpenBookmarks}>
              {bt('bookmarks.manage')}
            </button>
          </div>
        ) : null}
      </div>
      {bookmarks.length > 0 ? (
        <div className="nt-bm-grid">
          {bookmarks.map((bm) => {
            const icon = safeIconUrl(bm.icon) ?? (props.faviconUrl ? props.faviconUrl(bm.url) : null);
            return (
              <button
                key={bm.id ?? bm.url}
                className="nt-bm-card"
                type="button"
                title={decodeDisplayUrl(bm.url)}
                onClick={() => props.onOpenUrl(bm.url)}
              >
                <Favicon url={bm.url} iconUrl={icon} />
                <div className="nt-bm-text">
                  <div className="nt-bm-title">{bm.title || hostOf(bm.url)}</div>
                  <div className="nt-bm-host">{hostOf(bm.url)}</div>
                </div>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="nt-empty">
          <p>{bt('bookmarks.emptyQuickSites')}</p>
        </div>
      )}
    </section>
  );
}
