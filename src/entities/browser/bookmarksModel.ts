import {
  BOOKMARKS_BAR_FOLDER_ID,
  OTHER_BOOKMARKS_FOLDER_ID,
  PRIVATE_IDENTITY_ID,
  type MbBookmark,
  type MbBookmarkFolder,
  type MbHistoryEntry,
  type MbState,
} from './types.ts';

const HISTORY_LIMIT = 200;

export function normalizeUrlKey(value: string): string {
  try {
    const parsed = new URL(value);
    parsed.hash = '';
    return parsed.href.replace(/\/$/, '');
  } catch {
    return value.trim();
  }
}

export function defaultBookmarkFolders(): MbBookmarkFolder[] {
  return [
    { id: BOOKMARKS_BAR_FOLDER_ID, name: 'Bookmarks Bar', createdAt: 0 },
    { id: OTHER_BOOKMARKS_FOLDER_ID, name: 'Other Bookmarks', createdAt: 0 },
  ];
}

export function isDefaultBookmarkFolder(id: string): boolean {
  return id === BOOKMARKS_BAR_FOLDER_ID || id === OTHER_BOOKMARKS_FOLDER_ID;
}

export function upgradeBookmarks(state: MbState, makeId: (prefix: string) => string): void {
  state.bookmarks ??= [];
  state.bookmarkFolders ??= [];
  const existingIds = new Set(state.bookmarkFolders.map((folder) => folder.id));
  for (const base of defaultBookmarkFolders()) {
    if (!existingIds.has(base.id)) {
      state.bookmarkFolders.push(base);
      existingIds.add(base.id);
    }
  }
  const folderIds = new Set(state.bookmarkFolders.map((folder) => folder.id));
  for (const bm of state.bookmarks) {
    if (!bm.id) bm.id = makeId('bm');
    if (!bm.folderId || !folderIds.has(bm.folderId)) {
      bm.folderId = BOOKMARKS_BAR_FOLDER_ID;
    }
  }
}

export function resolveFolderId(state: MbState, folderId?: string): string {
  if (folderId && (state.bookmarkFolders ?? []).some((folder) => folder.id === folderId)) {
    return folderId;
  }
  return BOOKMARKS_BAR_FOLDER_ID;
}

export function findBookmarkInState(state: MbState, urlOrId: string): MbBookmark | undefined {
  const byId = state.bookmarks.find((bm) => bm.id === urlOrId);
  if (byId) return byId;
  const key = normalizeUrlKey(urlOrId);
  if (!key) return undefined;
  return state.bookmarks.find((bm) => normalizeUrlKey(bm.url) === key);
}

export function addBookmarkInState(
  state: MbState,
  input: { url: string; title: string; icon?: string | null; folderId?: string },
  makeId: (prefix: string) => string,
): MbBookmark | undefined {
  const key = normalizeUrlKey(input.url);
  if (!key) return undefined;
  const targetFolder = resolveFolderId(state, input.folderId);
  const existing = findBookmarkInState(state, input.url);
  if (existing) {
    existing.url = input.url;
    existing.title = input.title || existing.title || input.url;
    if (input.icon !== undefined) existing.icon = input.icon;
    if (input.folderId) existing.folderId = targetFolder;
    if (!existing.id) existing.id = makeId('bm');
    return existing;
  }
  const created: MbBookmark = {
    id: makeId('bm'),
    url: input.url,
    title: input.title || input.url,
    icon: input.icon ?? null,
    folderId: targetFolder,
    createdAt: Date.now(),
  };
  state.bookmarks.unshift(created);
  return created;
}

export function updateBookmarkInState(
  state: MbState,
  idOrUrl: string,
  patch: Partial<Pick<MbBookmark, 'url' | 'title' | 'icon' | 'folderId'>>,
): MbBookmark | undefined {
  const target = findBookmarkInState(state, idOrUrl);
  if (!target) return undefined;
  if (patch.url !== undefined && normalizeUrlKey(patch.url)) target.url = patch.url;
  if (patch.title !== undefined) target.title = patch.title.trim() || target.url;
  if (patch.icon !== undefined) target.icon = patch.icon;
  if (patch.folderId !== undefined) target.folderId = resolveFolderId(state, patch.folderId);
  return target;
}

export function removeBookmarkByIdInState(state: MbState, idOrUrl: string): boolean {
  const byId = state.bookmarks.findIndex((bm) => bm.id === idOrUrl);
  if (byId >= 0) {
    state.bookmarks.splice(byId, 1);
    return true;
  }
  const key = normalizeUrlKey(idOrUrl);
  if (!key) return false;
  const byUrl = state.bookmarks.findIndex((bm) => normalizeUrlKey(bm.url) === key);
  if (byUrl < 0) return false;
  state.bookmarks.splice(byUrl, 1);
  return true;
}

export function createBookmarkFolderInState(
  state: MbState,
  name: string,
  makeId: (prefix: string) => string,
  parentId?: string,
): MbBookmarkFolder | undefined {
  const trimmed = name.trim();
  if (!trimmed) return undefined;
  state.bookmarkFolders ??= defaultBookmarkFolders();
  const folder: MbBookmarkFolder = {
    id: makeId('bmf'),
    name: trimmed,
    parentId,
    createdAt: Date.now(),
  };
  state.bookmarkFolders.push(folder);
  return folder;
}

export function renameBookmarkFolderInState(state: MbState, id: string, name: string): boolean {
  const trimmed = name.trim();
  if (!trimmed || isDefaultBookmarkFolder(id)) return false;
  const folder = (state.bookmarkFolders ?? []).find((item) => item.id === id);
  if (!folder || folder.name === trimmed) return false;
  folder.name = trimmed;
  return true;
}

export function deleteBookmarkFolderInState(state: MbState, id: string): boolean {
  if (isDefaultBookmarkFolder(id)) return false;
  const folders = state.bookmarkFolders ?? [];
  const nextFolders = folders.filter((item) => item.id !== id);
  if (nextFolders.length === folders.length) return false;
  state.bookmarkFolders = nextFolders;
  for (const bm of state.bookmarks) {
    if (bm.folderId === id) bm.folderId = OTHER_BOOKMARKS_FOLDER_ID;
  }
  return true;
}

export function listBookmarksInState(state: MbState, folderId?: string, query?: string): MbBookmark[] {
  const q = (query ?? '').trim().toLowerCase();
  return state.bookmarks.filter((bm) => {
    if (folderId && (bm.folderId ?? BOOKMARKS_BAR_FOLDER_ID) !== folderId) return false;
    if (!q) return true;
    const hay = `${bm.title} ${bm.url} ${safeDecode(bm.url)}`.toLowerCase();
    return hay.includes(q);
  });
}

function safeDecode(url: string): string {
  try {
    return decodeURI(url);
  } catch {
    return url;
  }
}

export function recordHistoryInState(
  state: MbState,
  entry: { url: string; title: string; icon: string | null; identityId?: string },
): boolean {
  if (!/^https?:\/\//i.test(entry.url) || !entry.identityId || entry.identityId === PRIVATE_IDENTITY_ID) {
    return false;
  }
  const key = normalizeUrlKey(entry.url);
  const existing = state.history.findIndex(
    (item) => normalizeUrlKey(item.url) === key && item.identityId === entry.identityId,
  );
  if (existing >= 0) {
    const [item] = state.history.splice(existing, 1);
    Object.assign(item, {
      url: entry.url,
      title: entry.title || item.title,
      icon: entry.icon ?? item.icon,
      identityId: entry.identityId,
      visitedAt: Date.now(),
      visits: item.visits + 1,
    });
    state.history.unshift(item);
    return true;
  }
  const created: MbHistoryEntry = {
    url: entry.url,
    title: entry.title || entry.url,
    icon: entry.icon,
    identityId: entry.identityId,
    visitedAt: Date.now(),
    visits: 1,
  };
  state.history.unshift(created);
  if (state.history.length > HISTORY_LIMIT) state.history.length = HISTORY_LIMIT;
  return true;
}

export function clearHistoryRangeInState(state: MbState, sinceMs: number): number {
  const before = state.history.length;
  if (sinceMs <= 0) {
    state.history = [];
    return before;
  }
  state.history = state.history.filter((entry) => entry.visitedAt < sinceMs);
  return before - state.history.length;
}

export function removeHistoryEntryInState(state: MbState, url: string, visitedAt?: number): boolean {
  const key = normalizeUrlKey(url);
  const index = state.history.findIndex((entry) => {
    const urlMatch = normalizeUrlKey(entry.url) === key || entry.url === url;
    if (!urlMatch) return false;
    return visitedAt === undefined || entry.visitedAt === visitedAt;
  });
  if (index < 0) return false;
  state.history.splice(index, 1);
  return true;
}
