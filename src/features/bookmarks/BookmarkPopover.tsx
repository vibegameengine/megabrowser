import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  BOOKMARKS_BAR_FOLDER_ID,
  type MbBookmark,
  type MbModel,
} from '../../entities/browser/model.ts';
import type { OverlayRect } from '../../shared/ui/overlayStore.ts';
import { folderDisplayName } from './bookmarkDisplay.ts';
import { useBookmarksT } from './useBookmarksT.ts';
import './bookmarks.css';

export interface BookmarkPopoverProps {
  model: MbModel;
  bookmark: MbBookmark;
  isNew: boolean;
  anchor: HTMLElement | null;
  onClose: () => void;
  onOverlay?: (rect: OverlayRect | null) => void;
}

function computePopoverStyle(anchor: HTMLElement | null): React.CSSProperties {
  const width = Math.min(310, Math.max(240, window.innerWidth - 16));
  if (!anchor) {
    return { top: '48px', right: '12px', width: `${width}px` };
  }
  const rect = anchor.getBoundingClientRect();
  const left = Math.max(8, Math.min(Math.round(rect.right - width), window.innerWidth - width - 8));
  const top = Math.max(48, Math.min(Math.round(rect.bottom + 6), window.innerHeight - 280));
  return { left: `${left}px`, top: `${top}px`, width: `${width}px` };
}

export function BookmarkPopover(props: BookmarkPopoverProps) {
  const bt = useBookmarksT();
  const { model, bookmark, isNew, anchor, onClose, onOverlay } = props;
  const panelRef = useRef<HTMLDivElement | null>(null);
  const titleRef = useRef<HTMLInputElement | null>(null);
  const [title, setTitle] = useState(bookmark.title);
  const [folderId, setFolderId] = useState(bookmark.folderId ?? BOOKMARKS_BAR_FOLDER_ID);
  const [addingFolder, setAddingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const folders = model.bookmarkFolders();

  useEffect(() => {
    setTitle(bookmark.title);
    setFolderId(bookmark.folderId ?? BOOKMARKS_BAR_FOLDER_ID);
    setAddingFolder(false);
    setNewFolderName('');
  }, [bookmark.id, bookmark.url, bookmark.title, bookmark.folderId]);

  useEffect(() => {
    const raf = window.requestAnimationFrame(() => {
      titleRef.current?.focus();
      titleRef.current?.select();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [bookmark.id, bookmark.url]);

  useLayoutEffect(() => {
    if (!onOverlay || !panelRef.current) return;
    const rect = panelRef.current.getBoundingClientRect();
    onOverlay({ x: rect.left, y: rect.top, w: rect.width, h: rect.height });
    return () => onOverlay(null);
  }, [onOverlay, addingFolder]);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target || panelRef.current?.contains(target) || anchor?.contains(target)) return;
      onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [anchor, onClose]);

  const handleSave = () => {
    model.updateBookmark(bookmark.id ?? bookmark.url, {
      title: title.trim() || bookmark.url,
      folderId,
    });
    onClose();
  };

  const handleRemove = () => {
    model.removeBookmarkById(bookmark.id ?? bookmark.url);
    onClose();
  };

  const handleCreateFolder = () => {
    const created = model.createBookmarkFolder(newFolderName);
    if (!created) return;
    setFolderId(created.id);
    setNewFolderName('');
    setAddingFolder(false);
  };

  return (
    <div
      ref={panelRef}
      className="bm-popover"
      role="dialog"
      aria-label={isNew ? bt('bookmarks.addTitle') : bt('bookmarks.editTitle')}
      data-testid="bookmark-popover"
      style={computePopoverStyle(anchor)}
    >
      <div className="bm-popover-head">
        <h3>{isNew ? bt('bookmarks.addTitle') : bt('bookmarks.editTitle')}</h3>
        <button className="bm-popover-close" type="button" aria-label={bt('bookmarks.cancel')} onClick={onClose}>
          ×
        </button>
      </div>
      <label className="bm-field">
        <span>{bt('bookmarks.nameLabel')}</span>
        <input
          ref={titleRef}
          className="bm-input"
          data-testid="bookmark-title-input"
          placeholder={bt('bookmarks.namePlaceholder')}
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              handleSave();
            }
          }}
        />
      </label>
      <div className="bm-field">
        <span>{bt('bookmarks.folderLabel')}</span>
        <div className="bm-folder-row">
          <select
            className="bm-select"
            data-testid="bookmark-folder-select"
            value={folderId}
            onChange={(event) => setFolderId(event.target.value)}
          >
            {folders.map((folder) => (
              <option key={folder.id} value={folder.id}>
                {folderDisplayName(folder, bt)}
              </option>
            ))}
          </select>
          <button
            className="bm-inline-link"
            type="button"
            data-testid="bookmark-new-folder-toggle"
            onClick={() => setAddingFolder((prev) => !prev)}
          >
            {bt('bookmarks.newFolder')}
          </button>
        </div>
      </div>
      {addingFolder ? (
        <div className="bm-new-folder-row">
          <input
            className="bm-input"
            data-testid="bookmark-new-folder-input"
            placeholder={bt('bookmarks.newFolderPlaceholder')}
            value={newFolderName}
            onChange={(event) => setNewFolderName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                handleCreateFolder();
              }
            }}
          />
          <button
            className="bm-btn primary"
            type="button"
            disabled={!newFolderName.trim()}
            onClick={handleCreateFolder}
          >
            {bt('bookmarks.createFolder')}
          </button>
        </div>
      ) : null}
      <div className="bm-popover-actions">
        <button className="bm-btn danger" type="button" data-testid="bookmark-remove-btn" onClick={handleRemove}>
          {bt('bookmarks.remove')}
        </button>
        <button className="bm-btn primary" type="button" data-testid="bookmark-done-btn" onClick={handleSave}>
          {bt('bookmarks.done')}
        </button>
      </div>
    </div>
  );
}
