import type { LocaleMode } from '../../i18n/types.ts';
import type { MbPredictorEntry } from '../omnibox/predictor.ts';

export type MbTabState = 'active' | 'loaded' | 'sleeping';

export interface MbIdentity {
  id: string;
  name: string;
  color: string;
  isPrivate: boolean;
}

export interface MbTab {
  id: string;
  url: string;
  title: string;
  icon: string | null;
  identityId: string | null;
  state: MbTabState;
  lastActive: number;
  pinned?: boolean;
  muted?: boolean;
}

export interface MbGroup {
  id: string;
  name: string;
  color: string;
  identityId: string;
  windowId?: string;
  tabIds: string[];
  activeTabId: string | null;
  collapsed: boolean;
  loose: boolean;
}

export interface MbSavedTab {
  url: string;
  title: string;
  icon: string | null;
}

export interface MbSavedGroup {
  id: string;
  name: string;
  color: string;
  identityId: string;
  activeIndex?: number;
  tabs: MbSavedTab[];
  savedAt: number;
}

export interface MbWindowMeta {
  id: string;
  name: string;
  identityId: string;
  lastSeen: number;
}

export interface MbSettings {
  searchEngine: 'duckduckgo' | 'google' | 'bing' | 'brave' | 'yandex';
  startupBehavior: 'last-session' | 'groups' | 'new-tab';
  showBookmarksInOmnibox: boolean;
  showBookmarksBar?: boolean;
  preconnectAddressBar?: boolean;
  compactTabs: boolean;
  tabLayout?: 'horizontal' | 'vertical';
  sidebarWidth?: number;
  sidebarCompact?: boolean;
  theme?: 'auto' | 'dark' | 'light';
  locale?: LocaleMode;
}

export interface MbClosedTab {
  tab: MbTab;
  groupId: string;
  groupName: string;
  closedAt: number;
}

export interface MbBookmarkFolder {
  id: string;
  name: string;
  parentId?: string;
  createdAt: number;
}

export interface MbBookmark {
  id?: string;
  url: string;
  title: string;
  icon: string | null;
  folderId?: string;
  createdAt: number;
}

export interface MbHistoryEntry {
  url: string;
  title: string;
  icon: string | null;
  identityId?: string;
  visitedAt: number;
  visits: number;
}

export interface MbState {
  version: 1;
  identities: MbIdentity[];
  groups: MbGroup[];
  savedGroups: MbSavedGroup[];
  windows: Record<string, MbWindowMeta>;
  tabs: Record<string, MbTab>;
  closed: MbClosedTab[];
  bookmarks: MbBookmark[];
  bookmarkFolders?: MbBookmarkFolder[];
  history: MbHistoryEntry[];
  predictor?: Record<string, MbPredictorEntry[]>;
  activeGroupId: string | null;
  oobeCompleted?: boolean;
  settings?: MbSettings;
}

export const DEFAULT_IDENTITY_ID = 'default';
export const PRIVATE_IDENTITY_ID = 'private';
export const BOOKMARKS_BAR_FOLDER_ID = 'bar';
export const OTHER_BOOKMARKS_FOLDER_ID = 'other';
export const GROUP_COLORS = ['#7c3aed', '#ff6b6b', '#6366f1', '#0ea5e9', '#10b981', '#f59e0b', '#ec4899', '#9ca3af'];
export const DEFAULT_SETTINGS: MbSettings = {
  searchEngine: 'duckduckgo',
  startupBehavior: 'last-session',
  showBookmarksInOmnibox: true,
  showBookmarksBar: false,
  preconnectAddressBar: false,
  compactTabs: false,
  tabLayout: 'horizontal',
  sidebarWidth: 248,
  sidebarCompact: false,
  theme: 'auto',
};
