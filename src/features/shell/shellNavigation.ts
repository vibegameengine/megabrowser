import type { MbBookmark } from '../../entities/browser/model.ts';
import type { ShellRuntime } from './shellRuntime.ts';

export type BookmarkPopoverState = {
  bookmark: MbBookmark;
  isNew: boolean;
  anchor: HTMLElement | null;
};

export function openBookmarksViewInShell(rt: ShellRuntime): void {
  rt.downloads.closePopover(false);
  rt.setView({ kind: 'bookmarks' });
}

export function openHistoryViewInShell(rt: ShellRuntime): void {
  rt.downloads.closePopover(false);
  rt.setView({ kind: 'history' });
}

export function closeSubPageViewInShell(rt: ShellRuntime): void {
  const g = rt.model.group(rt.model.state.activeGroupId);
  rt.setView(
    g?.activeTabId
      ? { kind: 'group', groupId: g.id }
      : { kind: 'groups', selectedId: rt.model.state.activeGroupId, query: '' },
  );
}

export function openOrEditBookmarkInShell(
  rt: ShellRuntime,
  url: string,
  title: string,
  icon: string | null,
  anchor: HTMLElement | null,
): void {
  const existing = rt.model.findBookmark(url);
  if (existing) {
    rt.bookmarkPopover = { bookmark: existing, isNew: false, anchor };
  } else {
    const added = rt.model.addBookmark(url, title, undefined, icon);
    if (!added) return;
    rt.bookmarkPopover = { bookmark: added, isNew: true, anchor };
  }
  rt.emit();
}
