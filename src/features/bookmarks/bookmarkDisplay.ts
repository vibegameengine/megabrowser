import {
  BOOKMARKS_BAR_FOLDER_ID,
  OTHER_BOOKMARKS_FOLDER_ID,
  type MbBookmarkFolder,
} from '../../entities/browser/model.ts';
import type { BookmarkKey } from './i18n.ts';

export const BOOKMARKS_URL = 'megabrowser://bookmarks';

export function decodeDisplayUrl(url: string): string {
  try {
    return decodeURI(url);
  } catch {
    return url;
  }
}

export function folderDisplayName(
  folder: MbBookmarkFolder,
  bt: (key: BookmarkKey) => string,
): string {
  if (folder.id === BOOKMARKS_BAR_FOLDER_ID) return bt('bookmarks.folderBar');
  if (folder.id === OTHER_BOOKMARKS_FOLDER_ID) return bt('bookmarks.folderOther');
  return folder.name;
}
