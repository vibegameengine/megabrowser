import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '../../i18n/i18n.tsx';
import { scoreFuzzyEntry } from './fuzzyScore.ts';
import { buildPaletteEntries, type PaletteActions, type PaletteEntry } from './paletteEntries.ts';

export type { PaletteActions };

export function CommandPalette(props: { actions: PaletteActions; initialQuery?: string; onClose: () => void }) {
  const i18n = useI18n();
  const [query, setQuery] = useState(props.initialQuery ?? '');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const allEntries = useMemo(() => buildPaletteEntries(props.actions), [props.actions, i18n.locale]);

  const filtered = useMemo(() => {
    const q = query.trim();
    const list: PaletteEntry[] = q
      ? allEntries
          .map((entry) => ({ entry, score: scoreFuzzyEntry(entry.title, entry.subtitle, entry.searchText, q, entry.kind) }))
          .filter((item) => item.score > 0)
          .sort((a, b) => b.score - a.score)
          .slice(0, 28)
          .map((item) => item.entry)
      : allEntries.slice(0, 30);
    if (q) {
      list.push({
        key: `web-${q}`,
        kind: 'action',
        title: i18n.t('palette.goToOrSearch', { query: q }),
        subtitle: i18n.t('palette.goToOrSearchSub'),
        searchText: q,
        badge: i18n.t('palette.badgeWeb'),
        onSelect: () => props.actions.openUrl(q),
      });
    }
    if (q && !list.some((entry) => entry.kind === 'group' && entry.title.toLowerCase() === q.toLowerCase())) {
      list.push({
        key: `create-${q}`,
        kind: 'action',
        title: i18n.t('palette.createGroup', { name: q }),
        subtitle: i18n.t('palette.createGroupSub'),
        searchText: q,
        badge: i18n.t('palette.badgeNew'),
        onSelect: () => props.actions.createGroup(q),
      });
    }
    return list;
  }, [allEntries, query, props.actions, i18n]);

  const clampedIndex = Math.min(activeIndex, Math.max(0, filtered.length - 1));
  const focusShellRef = useRef(props.actions.focusShell);
  focusShellRef.current = props.actions.focusShell;

  useEffect(() => {
    focusShellRef.current();
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  useEffect(() => {
    const child = listRef.current?.children[clampedIndex] as HTMLElement | undefined;
    child?.scrollIntoView({ block: 'nearest' });
  }, [clampedIndex]);

  const runSelected = (shiftKey: boolean) => {
    const entry = filtered[clampedIndex];
    if (entry) {
      props.onClose();
      entry.onSelect(shiftKey);
      return;
    }
    const trimmed = query.trim();
    if (trimmed) {
      props.onClose();
      props.actions.createGroup(trimmed);
    }
  };

  return createPortal(
    <div
      className="palette-backdrop"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) props.onClose();
      }}
    >
      <div className="palette" data-testid="command-palette">
        <div className="palette-head">
          <span className="search-glyph">⌕</span>
          <input
            ref={inputRef}
            className="palette-input"
            placeholder={i18n.t('palette.placeholder')}
            value={query}
            data-testid="palette-input"
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                props.onClose();
              } else if (event.key === 'ArrowDown' && filtered.length) {
                event.preventDefault();
                setActiveIndex((clampedIndex + 1) % filtered.length);
              } else if (event.key === 'ArrowUp' && filtered.length) {
                event.preventDefault();
                setActiveIndex((clampedIndex - 1 + filtered.length) % filtered.length);
              } else if (event.key === 'Enter') {
                event.preventDefault();
                runSelected(event.shiftKey);
              }
            }}
          />
          <kbd>Esc</kbd>
        </div>
        <div ref={listRef} className="palette-list" role="listbox">
          {filtered.map((entry, index) => (
            <button
              key={entry.key}
              className={`palette-item${index === clampedIndex ? ' active' : ''}${entry.sleeping ? ' sleeping' : ''}`}
              role="option"
              onMouseEnter={() => {
                if (clampedIndex !== index) setActiveIndex(index);
              }}
              onClick={(event) => {
                props.onClose();
                entry.onSelect(event.shiftKey);
              }}
            >
              {entry.dotColor ? (
                <span className="dot" style={{ background: entry.dotColor }} />
              ) : (
                <span className="palette-kind">
                  {entry.kind === 'closed' ? '⟲' : entry.kind === 'bookmark' ? '★' : entry.kind === 'history' ? '◷' : '›'}
                </span>
              )}
              <div className="palette-text">
                <div className="palette-title">
                  {entry.title}
                  {entry.sleeping ? <span className="palette-tag">{i18n.t('tab.sleepingTag')}</span> : null}
                </div>
                <div className="palette-sub">{entry.subtitle}</div>
              </div>
              <div className="palette-meta">
                {entry.badge ? <span className="palette-badge">{entry.badge}</span> : null}
                {entry.identityName ? (
                  <span className="palette-id">
                    <span className="dot" style={{ background: entry.identityColor }} />
                    {entry.identityName}
                  </span>
                ) : null}
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}
