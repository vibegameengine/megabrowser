import type { MbHistoryEntry } from '../../entities/browser/model.ts';

export const HISTORY_URL = 'megabrowser://history';

export type HistoryRangeId = 'hour' | 'day' | 'week' | 'all';

export function decodeHistoryUrl(url: string): string {
  try {
    return decodeURI(url);
  } catch {
    return url;
  }
}

export function rangeSinceMs(range: HistoryRangeId, now = Date.now()): number {
  if (range === 'hour') return now - 60 * 60 * 1000;
  if (range === 'day') return now - 24 * 60 * 60 * 1000;
  if (range === 'week') return now - 7 * 24 * 60 * 60 * 1000;
  return 0;
}

export interface HistoryBuckets {
  today: MbHistoryEntry[];
  yesterday: MbHistoryEntry[];
  older: MbHistoryEntry[];
}

export function groupHistoryByDate(entries: MbHistoryEntry[], now = new Date()): HistoryBuckets {
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 24 * 60 * 60 * 1000;
  const buckets: HistoryBuckets = { today: [], yesterday: [], older: [] };
  const sorted = [...entries].sort((a, b) => b.visitedAt - a.visitedAt);
  for (const entry of sorted) {
    if (entry.visitedAt >= startOfToday) buckets.today.push(entry);
    else if (entry.visitedAt >= startOfYesterday) buckets.yesterday.push(entry);
    else buckets.older.push(entry);
  }
  return buckets;
}

export function formatVisitTime(ts: number, locale: string): string {
  try {
    return new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(new Date(ts));
  } catch {
    return '';
  }
}
