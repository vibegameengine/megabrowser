import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '../../i18n/i18n.tsx';
import { displayUrl } from '../../shared/lib/url.ts';
import type { OverlayRect } from '../../shared/ui/overlayStore.ts';
import { isSiteMuted, setSiteMuted, siteKeyOfUrl } from '../tabs/mutedSites.ts';

function originOfUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.origin && parsed.origin !== 'null' ? displayUrl(parsed.origin) : displayUrl(url);
  } catch {
    return displayUrl(url);
  }
}

function securityStatusOf(url: string): 'secure' | 'insecure' | 'internal' {
  if (/^https:\/\//i.test(url)) return 'secure';
  if (/^http:\/\//i.test(url)) return 'insecure';
  return 'internal';
}

function computeSiteInfoBox(anchor: HTMLElement): { left: number; top: number } {
  const rect = anchor.getBoundingClientRect();
  const width = 292;
  const left = Math.max(8, Math.min(Math.round(rect.left), window.innerWidth - width - 8));
  const top = Math.max(46, Math.round(rect.bottom) + 6);
  return { left, top };
}

function useSiteInfoDismiss(args: {
  anchor: HTMLElement;
  popRef: React.RefObject<HTMLDivElement | null>;
  closeRef: React.RefObject<HTMLButtonElement | null>;
  onClose: (restoreFocus: boolean) => void;
}) {
  const { anchor, popRef, closeRef, onClose } = args;
  useEffect(() => {
    closeRef.current?.focus();
    const onPointerDown = (ev: PointerEvent) => {
      const target = ev.target as Node | null;
      if (!target || popRef.current?.contains(target) || anchor.contains(target)) return;
      onClose(false);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        onClose(true);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [anchor, popRef, closeRef, onClose]);
}

function useSiteInfoOverlay(args: {
  anchor: HTMLElement;
  popRef: React.RefObject<HTMLDivElement | null>;
  onOverlay: (rect: OverlayRect | null) => void;
  layoutKey: string;
}) {
  const [box, setBox] = useState(() => computeSiteInfoBox(args.anchor));
  const onOverlayRef = useRef(args.onOverlay);
  onOverlayRef.current = args.onOverlay;

  useLayoutEffect(() => {
    const update = () => {
      if (args.anchor.isConnected) setBox(computeSiteInfoBox(args.anchor));
    };
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [args.anchor]);

  useLayoutEffect(() => {
    const el = args.popRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      onOverlayRef.current({
        x: Math.max(0, Math.floor(r.left) - 4),
        y: Math.max(0, Math.floor(r.top) - 4),
        w: Math.ceil(r.width) + 8,
        h: Math.ceil(r.height) + 8,
      });
    }
    return () => onOverlayRef.current(null);
  }, [box, args.layoutKey, args.popRef]);

  return box;
}

export function SiteInfoPopover(props: {
  url: string;
  anchor: HTMLElement;
  onClose: (restoreFocus: boolean) => void;
  onOverlay: (rect: OverlayRect | null) => void;
  onToggleSiteMute?: (url: string, muted: boolean) => void;
  onOpenSiteSettings?: () => void;
}) {
  const { t } = useI18n();
  const popRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const [muted, setMuted] = useState(() => isSiteMuted(props.url));
  const status = securityStatusOf(props.url);
  const hasSite = !!siteKeyOfUrl(props.url);
  const originLabel = originOfUrl(props.url);

  useEffect(() => {
    setMuted(isSiteMuted(props.url));
  }, [props.url]);

  useSiteInfoDismiss({ anchor: props.anchor, popRef, closeRef, onClose: props.onClose });
  const box = useSiteInfoOverlay({
    anchor: props.anchor,
    popRef,
    onOverlay: props.onOverlay,
    layoutKey: `${muted}-${hasSite}-${props.url}`,
  });

  const statusText = status === 'secure'
    ? t('address.statusSecure')
    : status === 'insecure'
      ? t('address.statusNotSecure')
      : t('menu.siteInfoInternal');

  const handleToggleMute = () => {
    const next = !muted;
    if (props.onToggleSiteMute) props.onToggleSiteMute(props.url, next);
    else setSiteMuted(props.url, next);
    setMuted(next);
  };

  return createPortal(
    <div
      ref={popRef}
      className="site-info-popover"
      role="dialog"
      aria-label={t('menu.siteInfo')}
      data-testid="site-info-popover"
      style={{ left: `${box.left}px`, top: `${box.top}px` }}
    >
      <div className="site-info-head">
        <span className={`site-info-status ${status}`}>{statusText}</span>
        <button
          ref={closeRef}
          className="site-info-close"
          type="button"
          aria-label={t('menu.siteInfoClose')}
          onClick={() => props.onClose(true)}
        >
          ×
        </button>
      </div>
      <div className="site-info-row">
        <span className="site-info-label">{t('menu.siteInfoOrigin')}</span>
        <span className="site-info-value" title={originLabel}>{originLabel}</span>
      </div>
      {hasSite ? (
        <button
          className="site-info-action"
          type="button"
          aria-pressed={muted ? 'true' : 'false'}
          onClick={handleToggleMute}
        >
          <span>{t('menu.siteInfoSound')}</span>
          <span className={`site-info-pill${muted ? ' muted' : ''}`}>
            {muted ? t('menu.siteInfoMuteOn') : t('menu.siteInfoMuteOff')}
          </span>
        </button>
      ) : null}
      {props.onOpenSiteSettings ? (
        <button
          className="site-info-action"
          type="button"
          onClick={() => {
            props.onClose(false);
            props.onOpenSiteSettings?.();
          }}
        >
          <span>{t('menu.siteInfoSettings')}</span>
          <span aria-hidden="true">›</span>
        </button>
      ) : null}
    </div>,
    document.body,
  );
}
