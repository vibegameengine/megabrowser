import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { displayIdentityName, useI18n } from '../../i18n/i18n.tsx';
import type { MbIdentity, MbTab } from '../../entities/browser/model.ts';
import { hostOf } from '../../shared/lib/url.ts';
import { expandOverlayRect, isAnyOverlayOpen, shrinkOverlayRect } from '../../shared/ui/overlayStore.ts';

export interface TabHoverTarget {
  tab: MbTab;
  identity: MbIdentity;
  suspended: boolean;
  trouble?: 'crashed' | 'hung';
  rect: DOMRect;
}

export function TabHoverCard(props: {
  target: TabHoverTarget | null;
  fetchSnapshot?: (tabId: string) => Promise<Blob | null>;
}) {
  const { t } = useI18n();
  const { target, fetchSnapshot } = props;
  const cardRef = useRef<HTMLDivElement | null>(null);
  const wasOpenRef = useRef(false);
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);

  useEffect(() => {
    setThumbUrl(null);
    if (!target || !fetchSnapshot) return;
    let alive = true;
    let created: string | null = null;
    void fetchSnapshot(target.tab.id).then((blob) => {
      if (!alive || !blob || blob.size === 0) return;
      created = URL.createObjectURL(blob);
      setThumbUrl(created);
    });
    return () => {
      alive = false;
      if (created) URL.revokeObjectURL(created);
    };
  }, [target?.tab.id, fetchSnapshot]);

  useLayoutEffect(() => {
    const el = cardRef.current;
    if (!target || !el) return;
    const width = el.offsetWidth || 260;
    const left = Math.max(8, Math.min(Math.round(target.rect.left), window.innerWidth - width - 8));
    const top = Math.round(target.rect.bottom) + 6;
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0 && !isAnyOverlayOpen()) {
      expandOverlayRect({
        x: Math.max(0, Math.floor(r.left) - 2),
        y: Math.max(0, Math.floor(r.top) - 2),
        w: Math.ceil(r.width) + 4,
        h: Math.ceil(r.height) + 6,
      });
    }
  }, [target, thumbUrl]);

  useEffect(() => {
    if (target) {
      wasOpenRef.current = true;
      return;
    }
    if (wasOpenRef.current) {
      wasOpenRef.current = false;
      if (!isAnyOverlayOpen()) shrinkOverlayRect();
    }
  }, [target]);

  if (!target) return null;
  const { tab, identity, suspended, trouble } = target;
  const host = hostOf(tab.url);
  const status =
    trouble === 'crashed'
      ? t('tab.crashedPrefix')
      : trouble === 'hung'
        ? t('tab.hungPrefix')
        : tab.state === 'sleeping'
          ? t('tab.sleepingTag')
          : suspended
            ? t('tab.suspendedSuffix').trim()
            : '';

  return createPortal(
    <div ref={cardRef} className="tab-hover-card" role="tooltip">
      {thumbUrl ? <img className="tab-hover-thumb" src={thumbUrl} alt="" /> : null}
      <div className="tab-hover-body">
        <div className="tab-hover-title">{tab.title || host}</div>
        <div className="tab-hover-meta">
          <span className="dot" style={{ background: identity.color }} />
          <span className="tab-hover-host">{host || tab.url}</span>
          <span className="tab-hover-id">{displayIdentityName(identity)}</span>
          {status ? <span className="tab-hover-badge">{status}</span> : null}
        </div>
      </div>
    </div>,
    document.body,
  );
}
