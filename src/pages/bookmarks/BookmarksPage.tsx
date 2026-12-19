import { useState } from 'react';
import {
  BOOKMARKS_BAR_FOLDER_ID,
  isDefaultBookmarkFolder,
  type MbBookmark,
  type MbBookmarkFolder,
  type MbModel,
} from '../../entities/browser/model.ts';
import {
  decodeDisplayUrl,
  folderDisplayName,
  useBookmarksT,
} from '../../features/bookmarks/index.ts';
import { hostOf, safeIconUrl } from '../../shared/lib/url.ts';
import { Favicon } from '../../shared/ui/Icons.tsx';
import { confirmAction } from '../../shared/ui/overlayStore.ts';
import '../../features/bookmarks/bookmarks.css';
import './bookmarksPage.css';

export interface BookmarksPageProps {
  model: MbModel;
  faviconUrl?: (url: string) => string | null;
  onOpenBookmark: (url: string, newTab: boolean) => void;
  onClose?: () => void;
}

const ALL_FILTER = '__all__';

function BookmarkFolderSidebar(props: {
  model: MbModel;
  folders: MbBookmarkFolder[];
  selectedFolder: string;
  onSelectFolder: (id: string) => void;
  onRefresh: () => void;
}) {
  const bt = useBookmarksT();
  const { model, folders, selectedFolder, onSelectFolder, onRefresh } = props;
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  const submitNew = () => {
    const created = model.createBookmarkFolder(newName);
    if (!created) return;
    setNewName('');
    setAdding(false);
    onSelectFolder(created.id);
    onRefresh();
  };

  const submitRename = (id: string) => {
    if (model.renameBookmarkFolder(id, renameDraft)) onRefresh();
    setRenamingId(null);
    setRenameDraft('');
  };

  const confirmDelete = async (folder: MbBookmarkFolder, anchor: HTMLElement) => {
    const ok = await confirmAction(
      anchor,
      bt('bookmarks.deleteFolderTitle', { name: folder.name }),
      bt('bookmarks.deleteFolderDetail'),
      bt('bookmarks.delete'),
    );
    if (!ok) return;
    model.deleteBookmarkFolder(folder.id);
    if (selectedFolder === folder.id) onSelectFolder(ALL_FILTER);
    onRefresh();
  };

  return (
    <aside className="bm-sidebar">
      <div className="bm-sidebar-head">
        <h1>{bt('bookmarks.pageTitle')}</h1>
        <button className="bm-inline-link" type="button" onClick={() => setAdding((prev) => !prev)}>
          {bt('bookmarks.newFolder')}
        </button>
      </div>
      {adding ? (
        <div className="bm-new-folder-row">
          <input
            className="bm-input"
            data-testid="bookmarks-new-folder-input"
            placeholder={bt('bookmarks.newFolderPlaceholder')}
            value={newName}
            onChange={(event) => setNewName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') submitNew();
              if (event.key === 'Escape') setAdding(false);
            }}
          />
          <button className="bm-btn primary" type="button" disabled={!newName.trim()} onClick={submitNew}>
            {bt('bookmarks.createFolder')}
          </button>
        </div>
      ) : null}
      <div className="bm-folder-list">
        <div className={`bm-folder-item${selectedFolder === ALL_FILTER ? ' active' : ''}`}>
          <button className="bm-folder-select-btn" type="button" onClick={() => onSelectFolder(ALL_FILTER)}>
            <span className="bm-folder-name">{bt('bookmarks.allFolder')}</span>
            <span className="bm-folder-count">{String(model.state.bookmarks.length)}</span>
          </button>
        </div>
        {folders.map((folder) => {
          const count = model.listBookmarks(folder.id).length;
          const isDefault = isDefaultBookmarkFolder(folder.id);
          if (renamingId === folder.id) {
            return (
              <div key={folder.id} className="bm-new-folder-row">
                <input
                  className="bm-input"
                  value={renameDraft}
                  onChange={(event) => setRenameDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') submitRename(folder.id);
                    if (event.key === 'Escape') setRenamingId(null);
                  }}
                />
                <button className="bm-btn primary" type="button" onClick={() => submitRename(folder.id)}>
                  {bt('bookmarks.save')}
                </button>
              </div>
            );
          }
          return (
            <div key={folder.id} className={`bm-folder-item${selectedFolder === folder.id ? ' active' : ''}`}>
              <button className="bm-folder-select-btn" type="button" onClick={() => onSelectFolder(folder.id)}>
                <span className="bm-folder-name">{folderDisplayName(folder, bt)}</span>
                <span className="bm-folder-count">{String(count)}</span>
              </button>
              {!isDefault ? (
                <div className="bm-folder-tools">
                  <button
                    className="bm-icon-mini"
                    type="button"
                    title={bt('bookmarks.renameFolder')}
                    aria-label={bt('bookmarks.renameFolder')}
                    onClick={() => {
                      setRenamingId(folder.id);
                      setRenameDraft(folder.name);
                    }}
                  >
                    ✎
                  </button>
                  <button
                    className="bm-icon-mini danger"
                    type="button"
                    title={bt('bookmarks.deleteFolder')}
                    aria-label={bt('bookmarks.deleteFolder')}
                    onClick={(event) => void confirmDelete(folder, event.currentTarget)}
                  >
                    ×
                  </button>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </aside>
  );
}

function BookmarkRow(props: {
  model: MbModel;
  item: MbBookmark;
  folders: MbBookmarkFolder[];
  faviconUrl?: (url: string) => string | null;
  onOpenBookmark: (url: string, newTab: boolean) => void;
  onRefresh: () => void;
}) {
  const bt = useBookmarksT();
  const { model, item, folders, faviconUrl, onOpenBookmark, onRefresh } = props;
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(item.title);
  const [url, setUrl] = useState(item.url);
  const [folderId, setFolderId] = useState(item.folderId ?? BOOKMARKS_BAR_FOLDER_ID);
  const key = item.id ?? item.url;
  const icon = safeIconUrl(item.icon) ?? (faviconUrl ? faviconUrl(item.url) : null);

  if (editing) {
    const saveEdit = () => {
      model.updateBookmark(key, { title: title.trim() || url.trim(), url: url.trim(), folderId });
      setEditing(false);
      onRefresh();
    };
    return (
      <div className="bm-row" data-testid="bookmark-row-editing">
        <div className="bm-row-edit">
          <input className="bm-input" value={title} placeholder={bt('bookmarks.namePlaceholder')} onChange={(e) => setTitle(e.target.value)} />
          <input className="bm-input" value={url} placeholder={bt('bookmarks.urlPlaceholder')} onChange={(e) => setUrl(e.target.value)} />
          <select className="bm-select" value={folderId} onChange={(e) => setFolderId(e.target.value)}>
            {folders.map((folder) => (
              <option key={folder.id} value={folder.id}>
                {folderDisplayName(folder, bt)}
              </option>
            ))}
          </select>
          <button className="bm-btn primary" type="button" onClick={saveEdit}>
            {bt('bookmarks.save')}
          </button>
          <button className="bm-btn" type="button" onClick={() => setEditing(false)}>
            {bt('bookmarks.cancel')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="bm-row" data-testid="bookmark-row">
      <button
        className="bm-row-open"
        type="button"
        onClick={(event) => onOpenBookmark(item.url, event.ctrlKey || event.metaKey)}
      >
        <Favicon url={item.url} iconUrl={icon} />
        <div className="bm-row-text">
          <div className="bm-row-title">{item.title || hostOf(item.url)}</div>
          <div className="bm-row-url">{decodeDisplayUrl(item.url)}</div>
        </div>
      </button>
      <div className="bm-row-actions">
        <select
          className="bm-select bm-row-folder-select"
          aria-label={bt('bookmarks.moveTo')}
          value={item.folderId ?? BOOKMARKS_BAR_FOLDER_ID}
          onChange={(event) => {
            model.updateBookmark(key, { folderId: event.target.value });
            onRefresh();
          }}
        >
          {folders.map((folder) => (
            <option key={folder.id} value={folder.id}>
              {folderDisplayName(folder, bt)}
            </option>
          ))}
        </select>
        <button
          className="bm-btn"
          type="button"
          onClick={() => {
            setTitle(item.title);
            setUrl(item.url);
            setFolderId(item.folderId ?? BOOKMARKS_BAR_FOLDER_ID);
            setEditing(true);
          }}
        >
          {bt('bookmarks.edit')}
        </button>
        <button
          className="bm-btn danger"
          type="button"
          onClick={() => {
            model.removeBookmarkById(key);
            onRefresh();
          }}
        >
          {bt('bookmarks.delete')}
        </button>
      </div>
    </div>
  );
}

export function BookmarksPage(props: BookmarksPageProps) {
  const bt = useBookmarksT();
  const { model, faviconUrl, onOpenBookmark, onClose } = props;
  const [selectedFolder, setSelectedFolder] = useState<string>(ALL_FILTER);
  const [query, setQuery] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [, setTick] = useState(0);
  const refresh = () => setTick((n) => n + 1);

  const folders = model.bookmarkFolders();
  const folderArg = selectedFolder === ALL_FILTER ? undefined : selectedFolder;
  const items = model.listBookmarks(folderArg, query);

  const handleAddBookmark = () => {
    const trimmed = newUrl.trim();
    if (!trimmed) return;
    const targetUrl = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    model.addBookmark(targetUrl, newTitle.trim() || targetUrl, folderArg ?? BOOKMARKS_BAR_FOLDER_ID);
    setNewTitle('');
    setNewUrl('');
    setShowAdd(false);
    refresh();
  };

  const emptyMessage = query.trim()
    ? bt('bookmarks.emptySearch')
    : selectedFolder === ALL_FILTER
      ? bt('bookmarks.empty')
      : bt('bookmarks.emptyFolder');

  return (
    <main className="bm-page" data-testid="bookmarks-screen">
      <BookmarkFolderSidebar
        model={model}
        folders={folders}
        selectedFolder={selectedFolder}
        onSelectFolder={setSelectedFolder}
        onRefresh={refresh}
      />
      <section className="bm-main">
        <div className="bm-main-head">
          <input
            className="bm-input bm-search-input"
            type="search"
            data-testid="bookmarks-search-input"
            placeholder={bt('bookmarks.searchPlaceholder')}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <div className="bm-head-actions">
            <button className="bm-btn" type="button" onClick={() => setShowAdd((prev) => !prev)}>
              {bt('bookmarks.addBookmark')}
            </button>
            {onClose ? (
              <button className="bm-btn primary" type="button" data-testid="bookmarks-done-btn" onClick={onClose}>
                {bt('bookmarks.done')}
              </button>
            ) : null}
          </div>
        </div>
        {showAdd ? (
          <div className="bm-add-panel">
            <label className="bm-field">
              <span>{bt('bookmarks.nameLabel')}</span>
              <input className="bm-input" value={newTitle} placeholder={bt('bookmarks.namePlaceholder')} onChange={(e) => setNewTitle(e.target.value)} />
            </label>
            <label className="bm-field">
              <span>{bt('bookmarks.urlLabel')}</span>
              <input
                className="bm-input"
                value={newUrl}
                placeholder={bt('bookmarks.urlPlaceholder')}
                onChange={(e) => setNewUrl(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleAddBookmark();
                }}
              />
            </label>
            <div className="bm-head-actions">
              <button className="bm-btn primary" type="button" disabled={!newUrl.trim()} onClick={handleAddBookmark}>
                {bt('bookmarks.save')}
              </button>
              <button className="bm-btn" type="button" onClick={() => setShowAdd(false)}>
                {bt('bookmarks.cancel')}
              </button>
            </div>
          </div>
        ) : null}
        {items.length > 0 ? (
          <div className="bm-list">
            {items.map((item) => (
              <BookmarkRow
                key={item.id ?? `${item.url}-${item.createdAt}`}
                model={model}
                item={item}
                folders={folders}
                faviconUrl={faviconUrl}
                onOpenBookmark={onOpenBookmark}
                onRefresh={refresh}
              />
            ))}
          </div>
        ) : (
          <div className="bm-empty-state" data-testid="bookmarks-empty">
            {emptyMessage}
          </div>
        )}
      </section>
    </main>
  );
}
