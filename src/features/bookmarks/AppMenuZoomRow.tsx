import { useBookmarksT } from './useBookmarksT.ts';
import './bookmarks.css';

export interface AppMenuZoomRowProps {
  zoomPercent: number;
  onZoomOut: () => void;
  onZoomReset: () => void;
  onZoomIn: () => void;
}

export function AppMenuZoomRow(props: AppMenuZoomRowProps) {
  const bt = useBookmarksT();
  return (
    <div className="bm-zoom-row" data-testid="app-menu-zoom-row">
      <span>{bt('bookmarks.zoomLabel')}</span>
      <div className="bm-zoom-controls">
        <button
          className="bm-zoom-btn"
          type="button"
          aria-label={bt('bookmarks.zoomOut')}
          title={bt('bookmarks.zoomOut')}
          onClick={props.onZoomOut}
        >
          −
        </button>
        <button
          className="bm-zoom-btn bm-zoom-pct"
          type="button"
          aria-label={bt('bookmarks.zoomReset')}
          title={bt('bookmarks.zoomReset')}
          onClick={props.onZoomReset}
        >
          {`${Math.round(props.zoomPercent)}%`}
        </button>
        <button
          className="bm-zoom-btn"
          type="button"
          aria-label={bt('bookmarks.zoomIn')}
          title={bt('bookmarks.zoomIn')}
          onClick={props.onZoomIn}
        >
          +
        </button>
      </div>
    </div>
  );
}
