export type MbPageCommand = 'back' | 'forward' | 'reload' | 'reloadBypassingCache' | 'stop' | 'zoomIn' | 'zoomOut' | 'zoomReset' | 'copy' | 'cut' | 'paste' | 'selectAll' | 'mute' | 'unmute' | 'print' | 'undo' | 'redo' | 'mediaPlay' | 'mediaPause' | 'mediaToggle';

export interface MbDevToolsAttach {
  port: number;
  targetId: string;
  wsUrl: string;
  frontendUrl: string;
}

export interface MbHostTabRef {
  id: string;
  url: string;
  title: string;
}

export interface MbHostIdentityRef {
  id: string;
  isPrivate: boolean;
}

export function isWindowStateEvent(event: unknown): event is { type: 'windowState'; maximized: boolean } {
  if (!event || typeof event !== 'object') return false;
  const candidate = event as { type?: unknown; maximized?: unknown };
  return candidate.type === 'windowState' && typeof candidate.maximized === 'boolean';
}

export interface MbPageState {
  url: string;
  title: string;
  canGoBack: boolean;
  canGoForward: boolean;
  loading: boolean;
  zoom: number;
  error?: string;
  hasContent?: boolean;
  audible?: boolean;
  mediaPlaying?: boolean;
}

export type MbHostEvent =
  | ({ type: 'state'; tab: string } & MbPageState)
  | { type: 'command'; tab: string; command: string }
  | { type: 'openTab'; tab: string; url: string; disposition: 'background' | 'foreground' | 'window' | 'glance' }
  | { type: 'fullscreen'; value: boolean }
  | { type: 'crashed'; tab: string; code: number }
  | { type: 'hung' | 'responding'; tab: string }
  | { type: 'stateChanged'; tab: string }
  | { type: 'history'; tab: string; current: number; entries: { title: string; url: string }[] }
  | { type: 'findResult'; tab: string; found: boolean; current: number; total: number }
  | { type: 'attachTab'; tab: string; url: string; title: string; identity: string }
  | { type: 'openTabInProfile'; url: string; identity: string }
  | { type: 'focusGroup'; group: string }
  | { type: 'downloadsChanged'; tab: string }
  | { type: 'snapshot'; tab: string; rev: number }
  | { type: 'permissionPrompt'; tab: string; reqId: string; permission: string; origin: string }
  | { type: 'contextMenu'; tab: string; x: number; y: number; linkUrl: string; imageUrl: string; selection: string; editable: boolean }
  | { type: 'cdpOpenTab'; tab: string; url: string }
  | { type: 'cdpCloseTab'; tab: string }
  | { type: 'cdpActivateTab'; tab: string }
  | { type: 'shaderCacheChanged'; identity: string; autoCleanedCount?: number; autoCleanedBytes?: number }
  | { type: 'dismissOverlay' }
  | {
      type: 'shaderCacheAlert';
      kind: 'quota' | 'stale';
      identity: string;
      origin?: string;
      totalBytes?: number;
      limitBytes?: number;
      limitMb?: number;
      staleCount?: number;
      staleBytes?: number;
      staleDays?: number;
    };

export interface MbFindRequest {
  text: string;
  backwards?: boolean;
  matchCase?: boolean;
  close?: boolean;
}

export interface MbImportSource {
  id: string;
  browser: string;
  label: string;
  profile: string;
  hasTabs: boolean;
  hasBookmarks: boolean;
}

export interface MbImportItem {
  url: string;
  title: string;
}

export interface MbImportResult {
  ok: boolean;
  browser: string;
  error: string;
  warnings: string[];
  tabs: MbImportItem[];
  bookmarks: MbImportItem[];
}

export interface MbDownloadSegment {
  start: number;
  end: number;
  written: number;
}

export interface MbDownloadItem {
  id: string;
  url: string;
  filename: string;
  sourceDomain: string;
  mime: string;
  kind: 'archive' | 'film' | 'file';
  identityId: string;
  isPrivate: boolean;
  state: 'active' | 'paused' | 'retrying' | 'done' | 'failed';
  totalBytes: number;
  receivedBytes: number;
  supportsRanges: boolean;
  speedBps: number;
  etaSec: number;
  error: string;
  notice: string;
  createdAtMs: number;
  completedAtMs: number;
  fileExists: boolean;
  segments: MbDownloadSegment[];
}

export interface MbDownloadsResponse {
  speedLimit: number;
  downloads: MbDownloadItem[];
}

export type MbShaderStaleMode = 'remind' | 'auto' | 'manual';

export interface MbShaderCachePolicy {
  limitMb: number;
  perOriginLimitMb: number;
  staleDays: number;
  staleMode: MbShaderStaleMode;
  lastReminderAt: number;
}

export interface MbShaderCacheSite {
  prefix: string;
  origin: string;
  bytes: number;
  entries: number;
  createdAt: number;
  lastUsedAt: number;
  idleDays: number;
  isStale: boolean;
}

export interface MbShaderCacheQuotaExceeded {
  origin: string;
  totalBytes: number;
  limitBytes: number;
  requestedBytes: number;
  timestamp: number;
}

export interface MbShaderCacheStatus {
  identity: string;
  policy: MbShaderCachePolicy;
  totalBytes: number;
  totalEntries: number;
  staleCount: number;
  staleBytes: number;
  quotaExceeded: MbShaderCacheQuotaExceeded | null;
  sites: MbShaderCacheSite[];
}

export interface MbShaderCachePolicyPatch {
  limitMb?: number;
  staleDays?: number;
  staleMode?: MbShaderStaleMode;
  dismissQuota?: boolean;
  snoozeReminder?: boolean;
}
