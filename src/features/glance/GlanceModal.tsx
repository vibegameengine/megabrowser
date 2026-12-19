import { useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '../../i18n/i18n.tsx';
import type { MbHostLink } from '../../shared/api/hostLink.ts';
import { hostGlanceClose, hostGlanceOpen } from '../../shared/api/hostPageActions.ts';
import { hostOf } from '../../shared/lib/url.ts';
import { Favicon } from '../../shared/ui/Icons.tsx';
import type { GlanceSession } from './glanceState.ts';

export function GlanceModal(props: {
  host: MbHostLink;
  session: GlanceSession;
  faviconUrl: (url: string) => string | null;
  onExpandTab: (session: GlanceSession) => void;
  onOpenSplit: (session: GlanceSession) => void;
  onCopyClean: (url: string) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const { host, session, onClose } = props;
  const bodyRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const syncRect = () => {
      const el = bodyRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      if (r.width > 40 && r.height > 40) {
        hostGlanceOpen(host, session.url, session.identityId, session.persistent, {
          x: Math.round(r.left),
          y: Math.round(r.top),
          w: Math.round(r.width),
          h: Math.round(r.height),
        });
      }
    };
    syncRect();
    window.addEventListener('resize', syncRect);
    return () => {
      window.removeEventListener('resize', syncRect);
    };
  }, [host, session.url, session.identityId, session.persistent]);

  useEffect(() => () => hostGlanceClose(host), [host]);

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const hostName = hostOf(session.url);

  return createPortal(
    <div className="glance-backdrop" role="dialog" aria-label={t('glance.dialogLabel')} onMouseDown={onClose}>
      <div className="glance-card" data-testid="glance-modal" onMouseDown={(ev) => ev.stopPropagation()}>
        <div className="glance-bar">
          <div className="glance-url-wrap">
            <Favicon url={session.url} iconUrl={props.faviconUrl(session.url)} />
            <span className="glance-host">{hostName}</span>
            <span className="glance-url">{session.url}</span>
          </div>
          <div className="glance-actions">
            <button type="button" className="glance-btn" onClick={() => props.onCopyClean(session.url)}>
              {t('glance.copyClean')}
            </button>
            <button type="button" className="glance-btn" onClick={() => props.onOpenSplit(session)}>
              {t('glance.openSplit')}
            </button>
            <button type="button" className="glance-btn primary" onClick={() => props.onExpandTab(session)}>
              {t('glance.expandTab')}
            </button>
            <button type="button" className="glance-close" title={t('glance.close')} onClick={onClose}>
              ×
            </button>
          </div>
        </div>
        <div ref={bodyRef} className="glance-body" />
      </div>
    </div>,
    document.body,
  );
}
