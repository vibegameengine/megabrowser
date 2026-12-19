import { useState } from 'react';
import type { MbHistoryEntry, MbModel } from '../../entities/browser/model.ts';
import {
  decodeHistoryUrl,
  formatVisitTime,
  groupHistoryByDate,
  rangeSinceMs,
  useHistoryT,
  type HistoryRangeId,
} from '../../features/history/index.ts';
import { useI18n } from '../../i18n/i18n.tsx';
import { hostOf, safeIconUrl } from '../../shared/lib/url.ts';
import { Favicon } from '../../shared/ui/Icons.tsx';
import '../../features/history/history.css';

export interface HistoryPageProps {
  model: MbModel;
  isPrivate?: boolean;
  faviconUrl?: (url: string) => string | null;
  onOpenUrl: (url: string, newTab: boolean) => void;
  onClose?: () => void;
}

function HistorySection(props: {
  title: string;
  entries: MbHistoryEntry[];
  faviconUrl?: (url: string) => string | null;
  onOpenUrl: (url: string, newTab: boolean) => void;
  onRemove: (entry: MbHistoryEntry) => void;
}) {
  const ht = useHistoryT();
  const { locale } = useI18n();
  if (props.entries.length === 0) return null;

  return (
    <section className="hist-group">
      <h2>{props.title}</h2>
      {props.entries.map((entry) => {
        const icon = safeIconUrl(entry.icon) ?? (props.faviconUrl ? props.faviconUrl(entry.url) : null);
        return (
          <div key={`${entry.url}-${entry.visitedAt}`} className="hist-row" data-testid="history-row">
            <span className="hist-time">{formatVisitTime(entry.visitedAt, locale)}</span>
            <button
              className="hist-open"
              type="button"
              onClick={(event) => props.onOpenUrl(entry.url, event.ctrlKey || event.metaKey)}
            >
              <Favicon url={entry.url} iconUrl={icon} />
              <div className="hist-text">
                <div className="hist-title">{entry.title || hostOf(entry.url)}</div>
                <div className="hist-url">{decodeHistoryUrl(entry.url)}</div>
              </div>
            </button>
            {entry.visits > 1 ? (
              <span className="hist-visits">{ht('history.visits', { count: entry.visits })}</span>
            ) : null}
            <button
              className="hist-delete"
              type="button"
              aria-label={ht('history.delete')}
              title={ht('history.delete')}
              onClick={() => props.onRemove(entry)}
            >
              ×
            </button>
          </div>
        );
      })}
    </section>
  );
}

export function HistoryPage(props: HistoryPageProps) {
  const ht = useHistoryT();
  const { model, isPrivate, faviconUrl, onOpenUrl, onClose } = props;
  const [query, setQuery] = useState('');
  const [clearOpen, setClearOpen] = useState(false);
  const [range, setRange] = useState<HistoryRangeId>('hour');
  const [, setTick] = useState(0);
  const refresh = () => setTick((n) => n + 1);

  const q = query.trim().toLowerCase();
  const filtered = model.state.history.filter((entry) => {
    if (!q) return true;
    const hay = `${entry.title} ${entry.url} ${decodeHistoryUrl(entry.url)}`.toLowerCase();
    return hay.includes(q);
  });
  const buckets = groupHistoryByDate(filtered);
  const hasAny = buckets.today.length > 0 || buckets.yesterday.length > 0 || buckets.older.length > 0;

  const handleRemove = (entry: MbHistoryEntry) => {
    model.removeHistoryEntry(entry.url, entry.visitedAt);
    refresh();
  };

  const handleClear = () => {
    model.clearHistoryRange(rangeSinceMs(range));
    setClearOpen(false);
    refresh();
  };

  return (
    <main className="hist-page" data-testid="history-screen">
      <div className="hist-inner">
        <header className="hist-head">
          <h1>{ht('history.pageTitle')}</h1>
          <div className="hist-head-actions">
            <button
              className="hist-btn danger"
              type="button"
              data-testid="history-clear-toggle"
              disabled={model.state.history.length === 0}
              onClick={() => setClearOpen((prev) => !prev)}
            >
              {ht('history.clear')}
            </button>
            {onClose ? (
              <button className="hist-btn primary" type="button" data-testid="history-done-btn" onClick={onClose}>
                {ht('history.done')}
              </button>
            ) : null}
          </div>
        </header>
        {isPrivate ? <div className="hist-private-banner">{ht('history.privateNotice')}</div> : null}
        {clearOpen ? (
          <div className="hist-clear-bar" data-testid="history-clear-bar">
            <span>{ht('history.clearPrompt')}</span>
            <select
              className="hist-select"
              data-testid="history-clear-range"
              value={range}
              onChange={(event) => setRange(event.target.value as HistoryRangeId)}
            >
              <option value="hour">{ht('history.rangeHour')}</option>
              <option value="day">{ht('history.rangeDay')}</option>
              <option value="week">{ht('history.rangeWeek')}</option>
              <option value="all">{ht('history.rangeAll')}</option>
            </select>
            <button className="hist-btn danger" type="button" data-testid="history-clear-confirm" onClick={handleClear}>
              {ht('history.clearConfirm')}
            </button>
            <button className="hist-btn" type="button" onClick={() => setClearOpen(false)}>
              {ht('history.clearCancel')}
            </button>
          </div>
        ) : null}
        <input
          className="hist-search"
          type="search"
          data-testid="history-search-input"
          placeholder={ht('history.searchPlaceholder')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {hasAny ? (
          <>
            <HistorySection
              title={ht('history.today')}
              entries={buckets.today}
              faviconUrl={faviconUrl}
              onOpenUrl={onOpenUrl}
              onRemove={handleRemove}
            />
            <HistorySection
              title={ht('history.yesterday')}
              entries={buckets.yesterday}
              faviconUrl={faviconUrl}
              onOpenUrl={onOpenUrl}
              onRemove={handleRemove}
            />
            <HistorySection
              title={ht('history.older')}
              entries={buckets.older}
              faviconUrl={faviconUrl}
              onOpenUrl={onOpenUrl}
              onRemove={handleRemove}
            />
          </>
        ) : (
          <div className="hist-empty" data-testid="history-empty">
            {q ? ht('history.emptySearch') : ht('history.empty')}
          </div>
        )}
      </div>
    </main>
  );
}
