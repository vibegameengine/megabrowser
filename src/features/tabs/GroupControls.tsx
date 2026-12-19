import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { t, useI18n } from '../../i18n/i18n.tsx';
import type { MbGroup } from '../../entities/browser/model.ts';
import { closeTooltipOverlay } from '../../shared/ui/overlayStore.ts';
import { tooltipHandlers } from '../../shared/ui/tooltipHandlers.ts';

export function groupChipTooltip(group: MbGroup): string {
  const count = t('count.tabs', { count: group.tabIds.length });
  return group.collapsed
    ? t('chrome.groupCollapsedTip', { name: group.name, count })
    : t('chrome.groupExpandedTip', { name: group.name, count });
}

export function GroupChip(props: {
  group: MbGroup;
  onToggle: () => void;
  onRename?: (name: string) => void;
  onFocusShell?: () => void;
  onContextMenu: (anchor: HTMLElement) => void;
}) {
  useI18n();
  const { group } = props;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(group.name);
  const inputRef = useRef<HTMLInputElement>(null);
  const doneRef = useRef(false);
  const focusShellRef = useRef(props.onFocusShell);
  focusShellRef.current = props.onFocusShell;
  const tip = groupChipTooltip(group);

  useEffect(() => {
    if (!editing) return;
    doneRef.current = false;
    focusShellRef.current?.();
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [editing]);

  const commit = (save: boolean) => {
    if (doneRef.current) return;
    doneRef.current = true;
    const next = draft.trim();
    setEditing(false);
    if (save && next && next !== group.name) props.onRename?.(next);
  };

  if (editing) {
    return (
      <span
        className={`group-chip editing${group.collapsed ? ' collapsed' : ''}`}
        data-group-id={group.id}
        style={{ '--group': group.color } as CSSProperties}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <input
          ref={inputRef}
          className="group-chip-input"
          aria-label={t('dialog.groupName')}
          value={draft}
          size={Math.max(4, Math.min(20, draft.length + 1))}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => commit(true)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              e.stopPropagation();
              commit(true);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              commit(false);
            }
          }}
        />
      </span>
    );
  }

  return (
    <button
      className={`group-chip${group.collapsed ? ' collapsed' : ''}`}
      type="button"
      data-group-id={group.id}
      data-focus-key={`group-${group.id}`}
      aria-expanded={group.collapsed ? 'false' : 'true'}
      title={tip}
      style={{ '--group': group.color } as CSSProperties}
      {...tooltipHandlers(tip)}
      onClick={() => {
        closeTooltipOverlay();
        props.onToggle();
      }}
      onDoubleClick={(e) => {
        if (!props.onRename) return;
        e.preventDefault();
        e.stopPropagation();
        closeTooltipOverlay();
        setDraft(group.name);
        setEditing(true);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        closeTooltipOverlay();
        props.onContextMenu(e.currentTarget);
      }}
    >
      <span className="group-chip-name">{group.name}</span>
      {group.collapsed ? (
        <span className="group-chip-count" aria-hidden="true">
          {group.tabIds.length}
        </span>
      ) : null}
    </button>
  );
}

export function GroupCluster(props: { group: MbGroup; chip: ReactNode; children: ReactNode }) {
  return (
    <div
      className={`group-cluster${props.group.collapsed ? ' collapsed' : ''}`}
      data-group-cluster={props.group.id}
      style={{ '--group': props.group.color } as CSSProperties}
    >
      {props.chip}
      {!props.group.collapsed ? <div className="group-cluster-tabs">{props.children}</div> : null}
    </div>
  );
}
