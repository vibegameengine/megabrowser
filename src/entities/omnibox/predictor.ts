import type { MbHostLink } from '../../shared/api/hostLink.ts';
import type { MbModel } from '../browser/model.ts';
import type { OmniboxSuggestion } from './suggestions.ts';
import { hostOf } from '../../shared/lib/url.ts';

export interface MbPredictorEntry {
  prefix: string;
  url: string;
  hits: number;
  misses: number;
  updatedAt: number;
}

const PRIVATE_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.lan',
  '.home',
  '.arpa',
  '.intranet',
  '.corp',
  '.localdomain',
];

const PREDICTOR_LIMIT = 200;
const DEBOUNCE_MS = 120;
const TTL_MS = 8000;
const MIN_MARGIN = 15;

export interface PreconnectMetrics {
  identityId: string;
  kind: string;
  matched?: boolean;
  reused?: boolean;
  leadMs?: number;
  url?: string;
}

export interface PreconnectHooks {
  onPreconnect?: (identityId: string, persistent: boolean, url: string) => void;
  onCancelPreconnect?: (identityId: string, url: string) => void;
  onPreconnectMetric?: (metric: PreconnectMetrics) => void;
}

export interface PreconnectSessionOptions {
  model: MbModel;
  identityId: string;
  isPrivate: boolean;
  hooks: PreconnectHooks;
}

export interface PreconnectSession {
  evaluate: (query: string, items: OmniboxSuggestion[], selected: number) => void;
  commit: (chosenUrl: string, typedQuery: string) => void;
  cancel: (reason: string) => void;
}

function isIpv4OrIpv6(host: string): boolean {
  if (host.includes(':') || host.startsWith('[') || host.endsWith(']')) return true;
  return /^[0-9.]+$/.test(host);
}

export function publicHttpsOrigin(raw: string): string | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase();
    if (!host || host.startsWith('.') || host.endsWith('.') || !host.includes('.')) return null;
    if (isIpv4OrIpv6(host)) return null;
    if (PRIVATE_SUFFIXES.some((s) => host.endsWith(s))) return null;
    const port = parsed.port && parsed.port !== '443' ? `:${parsed.port}` : '';
    return `https://${host}${port}/`;
  } catch {
    return null;
  }
}

export function normalizePrefix(raw: string): string {
  return raw.trim().toLowerCase();
}

export function predictorBonus(model: MbModel, identityId: string, query: string, url: string): number {
  const list = model.state.predictor?.[identityId];
  if (!list?.length) return 0;
  const q = normalizePrefix(query);
  if (q.length < 2) return 0;
  const targetOrigin = publicHttpsOrigin(url) ?? url.toLowerCase();
  let best = 0;
  for (const rec of list) {
    if (rec.prefix !== q) continue;
    const recOrigin = publicHttpsOrigin(rec.url) ?? rec.url.toLowerCase();
    if (recOrigin !== targetOrigin) continue;
    const total = rec.hits + rec.misses;
    if (total <= 0) continue;
    const rate = rec.hits / total;
    if (rate >= 0.7) best = Math.max(best, Math.min(35, Math.round(rate * 25 + rec.hits * 3)));
  }
  return best;
}

function hasStrongLearning(model: MbModel, identityId: string, query: string, url: string): boolean {
  const list = model.state.predictor?.[identityId];
  if (!list?.length) return false;
  const q = normalizePrefix(query);
  const target = publicHttpsOrigin(url) ?? url.toLowerCase();
  for (const rec of list) {
    if (rec.prefix !== q) continue;
    const recOrigin = publicHttpsOrigin(rec.url) ?? rec.url.toLowerCase();
    if (recOrigin !== target) continue;
    const total = rec.hits + rec.misses;
    if (rec.hits >= 1 && total > 0 && rec.hits / total >= 0.7) return true;
  }
  return false;
}

function historyVisitsFor(model: MbModel, identityId: string, url: string): number {
  for (const entry of model.state.history) {
    if (entry.identityId === identityId && entry.url === url) return entry.visits;
  }
  return 0;
}

export function recordPredictorOutcome(
  model: MbModel,
  opts: { identityId: string; isPrivate: boolean; prefix: string; chosenUrl: string; shownTopUrl?: string },
): void {
  if (opts.isPrivate || !opts.identityId) return;
  const q = normalizePrefix(opts.prefix);
  if (q.length < 2 || /\s/.test(q) || !/^https?:\/\//i.test(opts.chosenUrl)) return;
  const map = (model.state.predictor ??= {});
  const list: MbPredictorEntry[] = (map[opts.identityId] ??= []);
  const now = Date.now();
  const chosenKey = opts.chosenUrl.replace(/\/+$/, '').toLowerCase();
  const hitIdx = list.findIndex((e) => e.prefix === q && e.url.replace(/\/+$/, '').toLowerCase() === chosenKey);
  if (hitIdx >= 0) {
    const [item] = list.splice(hitIdx, 1);
    item.hits += 1;
    item.url = opts.chosenUrl;
    item.updatedAt = now;
    list.unshift(item);
  } else {
    list.unshift({ prefix: q, url: opts.chosenUrl, hits: 1, misses: 0, updatedAt: now });
  }
  if (opts.shownTopUrl) {
    const topKey = opts.shownTopUrl.replace(/\/+$/, '').toLowerCase();
    if (topKey !== chosenKey) {
      const miss = list.find((e) => e.prefix === q && e.url.replace(/\/+$/, '').toLowerCase() === topKey);
      if (miss) {
        miss.misses += 1;
        miss.updatedAt = now;
      }
    }
  }
  if (list.length > PREDICTOR_LIMIT) list.length = PREDICTOR_LIMIT;
  model.persistNow();
}

interface CandidateDecision {
  origin: string;
  url: string;
}

interface PreconnectRuntime {
  debounceTimer: number;
  ttlTimer: number;
  pendingOrigin: string | null;
  warmedOrigin: string | null;
  shownTopUrl: string | null;
  shownAt: number;
}

function pickCandidate(
  opts: PreconnectSessionOptions,
  query: string,
  items: OmniboxSuggestion[],
  selected: number,
): CandidateDecision | null {
  if (!opts.model.settings().preconnectAddressBar || opts.isPrivate || !items.length) return null;
  const q = normalizePrefix(query);
  if (q.length < 2 || /\s/.test(q)) return null;
  const chosen = selected >= 0 ? items[selected] : items[0];
  if (!chosen || chosen.kind === 'tab') return null;
  const origin = publicHttpsOrigin(chosen.url);
  if (!origin) return null;
  if (selected >= 0) return { origin, url: chosen.url };
  const host = hostOf(chosen.url).toLowerCase();
  const confident =
    host.startsWith(q) ||
    hasStrongLearning(opts.model, opts.identityId, q, chosen.url) ||
    historyVisitsFor(opts.model, opts.identityId, chosen.url) >= 2;
  if (!confident) return null;
  const runnerUp = items.slice(1).find((item) => publicHttpsOrigin(item.url) !== origin);
  if (runnerUp && chosen.score - runnerUp.score < MIN_MARGIN) return null;
  return { origin, url: chosen.url };
}

function clearTimers(rt: PreconnectRuntime): void {
  window.clearTimeout(rt.debounceTimer);
  window.clearTimeout(rt.ttlTimer);
  rt.debounceTimer = 0;
  rt.ttlTimer = 0;
}

function cancelActive(opts: PreconnectSessionOptions, rt: PreconnectRuntime, reason: string): void {
  clearTimers(rt);
  const target = rt.warmedOrigin ?? rt.pendingOrigin;
  rt.pendingOrigin = null;
  if (rt.warmedOrigin) {
    const origin = rt.warmedOrigin;
    rt.warmedOrigin = null;
    opts.hooks.onCancelPreconnect?.(opts.identityId, origin);
    opts.hooks.onPreconnectMetric?.({ identityId: opts.identityId, kind: reason, url: origin });
  } else if (target && reason !== 'replaced') {
    opts.hooks.onPreconnectMetric?.({ identityId: opts.identityId, kind: `aborted_${reason}`, url: target });
  }
}

function schedulePreconnect(opts: PreconnectSessionOptions, rt: PreconnectRuntime, targetOrigin: string): void {
  rt.pendingOrigin = targetOrigin;
  rt.debounceTimer = window.setTimeout(() => {
    rt.debounceTimer = 0;
    if (rt.pendingOrigin !== targetOrigin) return;
    rt.pendingOrigin = null;
    rt.warmedOrigin = targetOrigin;
    opts.hooks.onPreconnect?.(opts.identityId, !opts.isPrivate, targetOrigin);
    rt.ttlTimer = window.setTimeout(() => {
      if (rt.warmedOrigin === targetOrigin) cancelActive(opts, rt, 'expired');
    }, TTL_MS);
  }, DEBOUNCE_MS);
}

function commitState(
  opts: PreconnectSessionOptions,
  rt: PreconnectRuntime,
  chosenUrl: string,
  typedQuery: string,
): void {
  const leadMs = rt.shownAt > 0 ? Math.max(0, performance.now() - rt.shownAt) : 0;
  const chosenOrigin = publicHttpsOrigin(chosenUrl);
  const matched =
    !!rt.shownTopUrl &&
    chosenUrl.replace(/\/+$/, '').toLowerCase() === rt.shownTopUrl.replace(/\/+$/, '').toLowerCase();
  const reused = !!rt.warmedOrigin && rt.warmedOrigin === chosenOrigin;
  recordPredictorOutcome(opts.model, {
    identityId: opts.identityId,
    isPrivate: opts.isPrivate,
    prefix: typedQuery,
    chosenUrl,
    shownTopUrl: rt.shownTopUrl ?? undefined,
  });
  if (!opts.isPrivate) {
    opts.hooks.onPreconnectMetric?.({ identityId: opts.identityId, kind: 'commit', matched, reused, leadMs, url: chosenOrigin ?? '' });
  }
  clearTimers(rt);
  rt.pendingOrigin = null;
  if (rt.warmedOrigin && !reused) opts.hooks.onCancelPreconnect?.(opts.identityId, rt.warmedOrigin);
  rt.warmedOrigin = null;
  rt.shownTopUrl = null;
  rt.shownAt = 0;
}

export function createHostPreconnectHooks(host: MbHostLink): PreconnectHooks {
  return {
    onPreconnect: (id, persistent, url) => host.preconnect(id, persistent, url),
    onCancelPreconnect: (id, url) => host.cancelPreconnect(id, url),
    onPreconnectMetric: (m) => host.preconnectMetric(m),
  };
}

export function clearIdentityHistoryAndPredictor(model: MbModel, identityId: string): void {
  model.state.history = model.state.history.filter((entry) => entry.identityId !== identityId);
  if (model.state.predictor) delete model.state.predictor[identityId];
  model.persistNow();
}

export function createPreconnectSession(opts: PreconnectSessionOptions): PreconnectSession {
  const rt: PreconnectRuntime = {
    debounceTimer: 0,
    ttlTimer: 0,
    pendingOrigin: null,
    warmedOrigin: null,
    shownTopUrl: null,
    shownAt: 0,
  };
  return {
    evaluate: (query, items, selected) => {
      const top = selected >= 0 ? items[selected] : items[0];
      if (top?.url !== rt.shownTopUrl) {
        rt.shownTopUrl = top?.url ?? null;
        rt.shownAt = rt.shownTopUrl ? performance.now() : 0;
      }
      const next = pickCandidate(opts, query, items, selected);
      if (!next) {
        cancelActive(opts, rt, 'ineligible');
        return;
      }
      if (next.origin === rt.warmedOrigin || next.origin === rt.pendingOrigin) return;
      cancelActive(opts, rt, 'replaced');
      schedulePreconnect(opts, rt, next.origin);
    },
    commit: (chosenUrl, typedQuery) => commitState(opts, rt, chosenUrl, typedQuery),
    cancel: (reason) => {
      cancelActive(opts, rt, reason);
      rt.shownTopUrl = null;
      rt.shownAt = 0;
    },
  };
}
