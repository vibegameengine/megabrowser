import { t } from '../../i18n/i18n.tsx';
import type { MbModel } from '../browser/model.ts';
import { predictorBonus } from './predictor.ts';
import { displayUrl, hostOf, NEWTAB_URL } from '../../shared/lib/url.ts';

export type OmniboxKind = 'tab' | 'bookmark' | 'history';

export interface OmniboxSuggestion {
  kind: OmniboxKind;
  title: string;
  url: string;
  badge: string;
  tabId?: string;
  score: number;
}

export interface CollectOmniboxOptions {
  model: MbModel;
  query: string;
  identityId: string;
  activeTabId?: string;
  isPrivate?: boolean;
  limit?: number;
}

function formatSuggestionTitle(title: string | undefined, url: string): string {
  const trimmed = (title ?? '').trim();
  if (url === NEWTAB_URL || trimmed.toLowerCase() === 'newtab') return t('app.newTab');
  return trimmed || hostOf(displayUrl(url));
}

function matchScore(query: string, title: string, url: string): number {
  const q = query.toLowerCase();
  const decoded = displayUrl(url);
  const host = hostOf(decoded).toLowerCase();
  const lowUrl = decoded.toLowerCase();
  const lowRaw = url.toLowerCase();
  const lowTitle = title.toLowerCase();
  if (host.startsWith(q)) return 100;
  if (lowUrl.startsWith(q) || lowRaw.startsWith(q)) return 90;
  if (lowTitle.startsWith(q)) return 80;
  if (host.includes(q)) return 60;
  if (lowTitle.includes(q)) return 50;
  if (lowUrl.includes(q) || lowRaw.includes(q)) return 40;
  return 0;
}

function pushUnique(list: OmniboxSuggestion[], seen: Set<string>, item: OmniboxSuggestion): void {
  const key = item.url.replace(/\/+$/, '').toLowerCase();
  if (seen.has(key)) return;
  seen.add(key);
  list.push(item);
}

function addOpenTabMatches(opts: CollectOmniboxOptions, q: string, out: OmniboxSuggestion[], seen: Set<string>): void {
  for (const group of opts.model.state.groups) {
    for (const tab of opts.model.tabsOf(group)) {
      if (tab.id === opts.activeTabId || !/^https?:\/\//i.test(tab.url)) continue;
      if (opts.model.effectiveIdentity(tab, group).id !== opts.identityId) continue;
      const base = matchScore(q, tab.title || '', tab.url);
      if (base <= 0) continue;
      const groupLabel = group.loose ? t('vtabs.tabs') : group.name;
      pushUnique(out, seen, {
        kind: 'tab',
        title: formatSuggestionTitle(tab.title, tab.url),
        url: displayUrl(tab.url),
        badge: t('omnibox.badgeSwitch', { group: groupLabel }),
        tabId: tab.id,
        score: base + 30,
      });
    }
  }
}

function addBookmarkMatches(opts: CollectOmniboxOptions, q: string, out: OmniboxSuggestion[], seen: Set<string>): void {
  if (opts.isPrivate || !opts.model.settings().showBookmarksInOmnibox) return;
  for (const bm of opts.model.state.bookmarks) {
    const base = matchScore(q, bm.title || '', bm.url);
    if (base <= 0) continue;
    pushUnique(out, seen, {
      kind: 'bookmark',
      title: formatSuggestionTitle(bm.title, bm.url),
      url: displayUrl(bm.url),
      badge: t('omnibox.badgeBookmark'),
      score: base + 15,
    });
  }
}

function addHistoryMatches(opts: CollectOmniboxOptions, q: string, out: OmniboxSuggestion[], seen: Set<string>): void {
  if (opts.isPrivate) return;
  for (const entry of opts.model.state.history) {
    if (entry.identityId !== opts.identityId) continue;
    const base = matchScore(q, entry.title || '', entry.url);
    if (base <= 0) continue;
    const learned = predictorBonus(opts.model, opts.identityId, q, entry.url);
    pushUnique(out, seen, {
      kind: 'history',
      title: formatSuggestionTitle(entry.title, entry.url),
      url: displayUrl(entry.url),
      badge: t('omnibox.badgeHistory'),
      score: base + Math.min(20, entry.visits * 2) + learned,
    });
  }
}

export function collectOmniboxSuggestions(opts: CollectOmniboxOptions): OmniboxSuggestion[] {
  const q = opts.query.trim();
  if (!q) return [];
  const out: OmniboxSuggestion[] = [];
  const seen = new Set<string>();
  addOpenTabMatches(opts, q, out, seen);
  addBookmarkMatches(opts, q, out, seen);
  addHistoryMatches(opts, q, out, seen);
  out.sort((a, b) => b.score - a.score);
  return out.slice(0, opts.limit ?? 7);
}
