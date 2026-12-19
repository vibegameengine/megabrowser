import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { displayIdentityName, formatShortcut, useI18n } from '../../i18n/i18n.tsx';
import type { MbIdentity, MbModel, MbTab } from '../../entities/browser/model.ts';
import { createPreconnectSession, type PreconnectHooks } from '../../entities/omnibox/predictor.ts';
import { collectOmniboxSuggestions, type OmniboxKind, type OmniboxSuggestion } from '../../entities/omnibox/suggestions.ts';
import { displayUrl } from '../../shared/lib/url.ts';
import { closeStatusTooltip, copyUrlToClipboard, showMenuAtPoint, type OverlayRect } from '../../shared/ui/overlayStore.ts';
import type { ShellViewKind } from '../../shared/config/ui.ts';
import { AddressGlyph, BookmarkButton } from './AddressControls.tsx';
import { SiteInfoPopover } from './SiteInfoPopover.tsx';

export type { ShellViewKind };

export interface AddressBarProps {
  model: MbModel;
  viewKind: ShellViewKind;
  activeTab?: MbTab;
  committedUrl: string;
  compactDisplay: string;
  fullDisplay: string;
  omniboxIdentity: MbIdentity;
  isPrivate: boolean;
  newTabTarget: MbIdentity | null;
  preconnect?: PreconnectHooks;
  normalizeAddress: (raw: string) => string;
  onOpenAddress: (raw: string) => void;
  onSelectTab: (tabId: string) => void;
  onToggleSiteMute?: (url: string, muted: boolean) => void;
  onOpenSiteSettings?: () => void;
  onOpenBookmark?: (url: string, title: string, icon: string | null, anchor: HTMLElement) => void;
  onOverlay: (rect: OverlayRect | null) => void;
  onShortcut: (event: KeyboardEvent) => void;
  inputRef?: React.RefObject<HTMLInputElement | null>;
}

function glyphFor(kind: OmniboxKind): string {
  if (kind === 'tab') return '↗';
  if (kind === 'bookmark') return '★';
  return '↺';
}

function computePopupBox(anchor: HTMLElement): { left: number; top: number; width: number } {
  const rect = anchor.getBoundingClientRect();
  const width = Math.max(Math.round(rect.width), 360);
  const left = Math.max(8, Math.min(Math.round(rect.left), window.innerWidth - width - 8));
  return { left, top: Math.round(rect.bottom) + 4, width };
}

function OmniboxPopup(props: {
  items: OmniboxSuggestion[];
  selected: number;
  anchorEl: HTMLElement | null;
  onPick: (item: OmniboxSuggestion) => void;
  onOverlay: (rect: OverlayRect | null) => void;
}) {
  const popupRef = useRef<HTMLDivElement | null>(null);
  const [box, setBox] = useState({ left: 8, top: 44, width: 360 });

  useLayoutEffect(() => {
    const updatePos = () => {
      if (props.anchorEl) setBox(computePopupBox(props.anchorEl));
    };
    updatePos();
    window.addEventListener('resize', updatePos);
    return () => window.removeEventListener('resize', updatePos);
  }, [props.anchorEl, props.items.length]);

  const onOverlayRef = useRef(props.onOverlay);
  onOverlayRef.current = props.onOverlay;

  useLayoutEffect(() => {
    const el = popupRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    onOverlayRef.current({
      x: Math.floor(r.left) - 4,
      y: Math.floor(r.top) - 4,
      w: Math.ceil(r.width) + 8,
      h: Math.ceil(r.height) + 8,
    });
    return () => onOverlayRef.current(null);
  }, [box, props.items.length]);

  return createPortal(
    <div
      ref={popupRef}
      className="omnibox-popup"
      role="listbox"
      data-testid="omnibox-popup"
      style={{ left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px` }}
    >
      {props.items.map((item, index) => {
        const isSelected = index === props.selected;
        return (
          <button
            key={`${item.kind}-${item.url}-${item.tabId ?? ''}`}
            className={`omnibox-item${isSelected ? ' active' : ''}`}
            type="button"
            role="option"
            aria-selected={isSelected ? 'true' : 'false'}
            data-kind={item.kind}
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => {
              event.preventDefault();
              props.onPick(item);
            }}
          >
            <span className="omnibox-glyph">{glyphFor(item.kind)}</span>
            <span className="omnibox-text">
              <span className="omnibox-title">{item.title}</span>
              <span className="omnibox-url">{displayUrl(item.url)}</span>
            </span>
            <span className="omnibox-badge">{item.badge}</span>
          </button>
        );
      })}
    </div>,
    document.body,
  );
}

interface AddressKeyContext {
  items: OmniboxSuggestion[];
  selected: number;
  draft: string;
  onSelectIndex: (idx: number) => void;
  onActivate: (item: OmniboxSuggestion) => void;
  onCommitDraft: () => void;
  onEscape: () => void;
  onShortcut: (event: KeyboardEvent) => void;
}

function handleAddressKeyDown(event: React.KeyboardEvent<HTMLInputElement>, ctx: AddressKeyContext): void {
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    ctx.onEscape();
    return;
  }
  if (ctx.items.length > 0 && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
    event.preventDefault();
    const delta = event.key === 'ArrowDown' ? 1 : -1;
    const nextIdx = event.key === 'ArrowUp' && ctx.selected <= 0
      ? ctx.items.length - 1
      : (ctx.selected + delta + ctx.items.length) % ctx.items.length;
    ctx.onSelectIndex(nextIdx);
    return;
  }
  if (event.key === 'Enter') {
    event.preventDefault();
    if (ctx.selected >= 0 && ctx.items[ctx.selected]) ctx.onActivate(ctx.items[ctx.selected]);
    else ctx.onCommitDraft();
    return;
  }
  ctx.onShortcut(event.nativeEvent);
}

function useAddressBarController(props: AddressBarProps, inputRef: React.RefObject<HTMLInputElement | null>) {
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState('');
  const [items, setItems] = useState<OmniboxSuggestion[]>([]);
  const [selected, setSelected] = useState(-1);

  const preconnect = useMemo(
    () =>
      createPreconnectSession({
        model: props.model,
        identityId: props.omniboxIdentity.id,
        isPrivate: props.isPrivate,
        hooks: props.preconnect ?? {},
      }),
    [props.model, props.omniboxIdentity.id, props.isPrivate, props.preconnect],
  );

  useEffect(() => () => preconnect.cancel('unmount'), [preconnect]);

  useEffect(() => {
    const onWinBlur = () => {
      preconnect.cancel('blur');
      setItems([]);
      setSelected(-1);
    };
    window.addEventListener('blur', onWinBlur);
    return () => window.removeEventListener('blur', onWinBlur);
  }, [preconnect]);

  const closePopup = (reason: string) => {
    preconnect.cancel(reason);
    setItems([]);
    setSelected(-1);
  };

  const activateSuggestion = (item: OmniboxSuggestion) => {
    if (item.tabId) preconnect.cancel('switch_tab');
    else preconnect.commit(item.url, draft);
    setItems([]);
    setSelected(-1);
    inputRef.current?.blur();
    if (item.tabId) props.onSelectTab(item.tabId);
    else props.onOpenAddress(item.url);
  };

  const handleInputChange = (val: string) => {
    setDraft(val);
    closeStatusTooltip();
    const next = collectOmniboxSuggestions({
      model: props.model,
      query: val,
      identityId: props.omniboxIdentity.id,
      activeTabId: props.activeTab?.id,
      isPrivate: props.isPrivate,
    });
    setItems(next);
    setSelected(-1);
    preconnect.evaluate(val, next, -1);
  };

  return {
    focused,
    setFocused,
    draft,
    setDraft,
    items,
    selected,
    setSelected,
    preconnect,
    closePopup,
    activateSuggestion,
    handleInputChange,
  };
}

function readClipboardSafe(): Promise<string> {
  if (!navigator.clipboard?.readText) return Promise.resolve('');
  return navigator.clipboard.readText().catch(() => '');
}

function writeClipboardSafe(text: string): void {
  if (!text) return;
  copyUrlToClipboard(text);
}

function openAddressContextMenu(args: {
  event: React.MouseEvent<HTMLInputElement>;
  input: HTMLInputElement;
  focused: boolean;
  value: string;
  tr: ReturnType<typeof useI18n>['t'];
  onReplaceText: (next: string) => void;
  onPasteAndGo: (text: string) => void;
}): void {
  const { event, input, focused, value, tr, onReplaceText, onPasteAndGo } = args;
  event.preventDefault();
  event.stopPropagation();
  const start = focused ? (input.selectionStart ?? 0) : 0;
  const end = focused ? (input.selectionEnd ?? value.length) : value.length;
  const hasSelection = end > start;
  const selectedText = hasSelection ? value.slice(start, end) : '';
  const replaceSelection = (text: string) => {
    const next = `${value.slice(0, start)}${text}${value.slice(end)}`;
    onReplaceText(next);
    window.requestAnimationFrame(() => {
      input.focus();
      const caret = start + text.length;
      input.setSelectionRange(caret, caret);
    });
  };
  showMenuAtPoint(event.clientX, event.clientY, [
    {
      label: tr('pageMenu.cut'),
      icon: 'cut',
      shortcut: formatShortcut('Ctrl+X'),
      disabled: !hasSelection,
      onSelect: () => {
        writeClipboardSafe(selectedText);
        replaceSelection('');
      },
    },
    {
      label: tr('pageMenu.copy'),
      icon: 'copy',
      shortcut: formatShortcut('Ctrl+C'),
      disabled: !hasSelection,
      onSelect: () => writeClipboardSafe(selectedText),
    },
    {
      label: tr('pageMenu.paste'),
      icon: 'paste',
      shortcut: formatShortcut('Ctrl+V'),
      onSelect: () => {
        void readClipboardSafe().then((text) => {
          if (text) replaceSelection(text);
        });
      },
    },
    {
      label: tr('pageMenu.pasteAndGo'),
      icon: 'search',
      onSelect: () => {
        void readClipboardSafe().then((text) => {
          if (text.trim()) onPasteAndGo(text.trim());
        });
      },
    },
    'separator',
    {
      label: tr('pageMenu.selectAll'),
      icon: 'selectAll',
      shortcut: formatShortcut('Ctrl+A'),
      disabled: !value.length,
      onSelect: () => {
        window.requestAnimationFrame(() => {
          input.focus();
          input.select();
        });
      },
    },
  ]);
}

export function AddressBar(props: AddressBarProps) {
  const { t } = useI18n();
  const boxRef = useRef<HTMLLabelElement | null>(null);
  const localInputRef = useRef<HTMLInputElement | null>(null);
  const inputRef = props.inputRef ?? localInputRef;
  const ctrl = useAddressBarController(props, inputRef);
  const [siteInfoAnchor, setSiteInfoAnchor] = useState<HTMLElement | null>(null);

  useEffect(() => {
    setSiteInfoAnchor(null);
  }, [props.committedUrl, props.viewKind]);

  const dupMatch = useMemo(() => {
    if (!ctrl.focused || !ctrl.draft.trim()) return undefined;
    const candidate = props.normalizeAddress(ctrl.draft.trim());
    return candidate ? props.model.findTabByUrl(candidate, props.activeTab?.id) : undefined;
  }, [ctrl.focused, ctrl.draft, props.normalizeAddress, props.model, props.activeTab?.id]);

  const popupOpen = ctrl.focused && ctrl.items.length > 0;
  const currentValue = ctrl.focused ? ctrl.draft : props.compactDisplay;

  return (
    <>
      <label ref={boxRef} className={`address-box${props.viewKind === 'groups' ? ' is-builtin' : ''}`}>
        <AddressGlyph
          viewKind={props.viewKind}
          confirmedUrl={props.committedUrl}
          siteInfoOpen={!!siteInfoAnchor}
          onToggleSiteInfo={(anchor) => setSiteInfoAnchor((prev) => (prev ? null : anchor))}
        />
        {props.newTabTarget ? (
          <span
            className="addr-target-pill"
            style={{ color: props.newTabTarget.color, borderColor: props.newTabTarget.color }}
          >
            {`→ ${displayIdentityName(props.newTabTarget)}`}
          </span>
        ) : null}
        <input
          ref={inputRef}
          className={`address${!ctrl.focused && props.viewKind !== 'group' ? ' builtin-label' : ''}`}
          data-focus-key="address"
          placeholder={t('address.placeholder')}
          value={currentValue}
          onFocus={(event) => {
            ctrl.setFocused(true);
            ctrl.setDraft(props.fullDisplay);
            window.requestAnimationFrame(() => event.target.select());
          }}
          onBlur={() => {
            ctrl.setFocused(false);
            ctrl.closePopup('blur');
          }}
          onContextMenu={(event) => {
            openAddressContextMenu({
              event,
              input: event.currentTarget,
              focused: ctrl.focused,
              value: currentValue,
              tr: t,
              onReplaceText: (next) => {
                ctrl.setFocused(true);
                ctrl.handleInputChange(next);
              },
              onPasteAndGo: (text) => {
                ctrl.closePopup('commit');
                ctrl.setFocused(false);
                inputRef.current?.blur();
                props.onOpenAddress(text);
              },
            });
          }}
          onChange={(event) => ctrl.handleInputChange(event.target.value)}
          onKeyDown={(event) =>
            handleAddressKeyDown(event, {
              items: ctrl.items,
              selected: ctrl.selected,
              draft: ctrl.draft,
              onSelectIndex: (idx) => {
                ctrl.setSelected(idx);
                ctrl.preconnect.evaluate(ctrl.draft, ctrl.items, idx);
              },
              onActivate: ctrl.activateSuggestion,
              onCommitDraft: () => {
                ctrl.preconnect.commit(props.normalizeAddress(ctrl.draft), ctrl.draft);
                ctrl.closePopup('commit');
                inputRef.current?.blur();
                props.onOpenAddress(ctrl.draft);
              },
              onEscape: () => {
                const hadItems = ctrl.items.length > 0;
                ctrl.closePopup('escape');
                if (!hadItems) {
                  ctrl.setFocused(false);
                  inputRef.current?.blur();
                }
              },
              onShortcut: props.onShortcut,
            })
          }
        />
        {dupMatch ? (
          <button
            className="dup-switch"
            type="button"
            title={t('address.switchExistingTip')}
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => {
              event.preventDefault();
              ctrl.closePopup('switch_tab');
              inputRef.current?.blur();
              props.onSelectTab(dupMatch.tab.id);
            }}
          >
            {t('address.switchExisting', { group: dupMatch.group.name })}
          </button>
        ) : null}
        <BookmarkButton
          model={props.model}
          viewKind={props.viewKind}
          activeTab={props.activeTab}
          confirmedUrl={props.committedUrl}
          onOpenBookmark={props.onOpenBookmark}
        />
      </label>
      {popupOpen ? (
        <OmniboxPopup
          items={ctrl.items}
          selected={ctrl.selected}
          anchorEl={boxRef.current}
          onPick={ctrl.activateSuggestion}
          onOverlay={props.onOverlay}
        />
      ) : null}
      {siteInfoAnchor ? (
        <SiteInfoPopover
          url={props.committedUrl}
          anchor={siteInfoAnchor}
          onClose={(restore) => {
            const anchor = siteInfoAnchor;
            setSiteInfoAnchor(null);
            if (restore && anchor.isConnected) anchor.focus();
          }}
          onOverlay={props.onOverlay}
          onToggleSiteMute={props.onToggleSiteMute}
          onOpenSiteSettings={props.onOpenSiteSettings}
        />
      ) : null}
    </>
  );
}
