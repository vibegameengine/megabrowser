import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '../../i18n/i18n.tsx';
import type { MbTab } from '../../entities/browser/model.ts';
import { hostOf, safeIconUrl } from '../../shared/lib/url.ts';
import { Favicon, MediaNoteIcon, MutedIcon, SpeakerIcon } from '../../shared/ui/Icons.tsx';
import { closeTooltipOverlay, expandOverlayRect, isAnyOverlayOpen, setModalOverlayOpen, shrinkOverlayRect } from '../../shared/ui/overlayStore.ts';
import { tooltipHandlers } from '../../shared/ui/tooltipHandlers.ts';

export interface MediaHubEntry {
  tab: MbTab;
  audible: boolean;
  playing: boolean;
  muted: boolean;
}

function MediaHubRow(props: {
  entry: MediaHubEntry;
  faviconUrl: (url: string) => string | null;
  onSelect: (tabId: string) => void;
  onTogglePlayback: (tab: MbTab) => void;
  onToggleMute: (tab: MbTab) => void;
}) {
  const { t } = useI18n();
  const { entry } = props;
  const { tab, playing, muted } = entry;
  return (
    <div className="media-row">
      <button
        type="button"
        className="media-row-main"
        title={t('mediaHub.jump')}
        onClick={() => props.onSelect(tab.id)}
      >
        <Favicon url={tab.url} iconUrl={safeIconUrl(tab.icon) ?? props.faviconUrl(tab.url)} />
        <div className="media-row-text">
          <div className="media-row-title">{tab.title || hostOf(tab.url)}</div>
          <div className="media-row-sub">
            {hostOf(tab.url)} · {muted ? t('mediaHub.muted') : t('mediaHub.playing')}
          </div>
        </div>
      </button>
      <div className="media-row-ctrls">
        <button
          type="button"
          className="media-ctrl-btn"
          title={playing ? t('mediaHub.pause') : t('mediaHub.play')}
          aria-label={playing ? t('mediaHub.pause') : t('mediaHub.play')}
          onClick={() => props.onTogglePlayback(tab)}
        >
          {playing ? '❚❚' : '▶'}
        </button>
        <button
          type="button"
          className={`media-ctrl-btn${muted ? ' muted' : ''}`}
          title={muted ? t('mediaHub.unmute') : t('mediaHub.mute')}
          aria-label={muted ? t('mediaHub.unmute') : t('mediaHub.mute')}
          onClick={() => props.onToggleMute(tab)}
        >
          {muted ? <MutedIcon /> : <SpeakerIcon />}
        </button>
      </div>
    </div>
  );
}

export function MediaHubButton(props: {
  entries: readonly MediaHubEntry[];
  faviconUrl: (url: string) => string | null;
  onSelectTab: (tabId: string) => void;
  onTogglePlayback: (tab: MbTab) => void;
  onToggleMute: (tab: MbTab) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (open && props.entries.length === 0) setOpen(false);
  }, [open, props.entries.length]);

  useEffect(() => {
    if (!open) return;
    const onDown = (ev: PointerEvent) => {
      const target = ev.target as Node | null;
      if (target && !popRef.current?.contains(target) && !btnRef.current?.contains(target)) setOpen(false);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setOpen(false);
    };
    const onBlur = () => setOpen(false);
    document.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('blur', onBlur);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', onBlur);
    };
  }, [open]);

  useEffect(() => {
    setModalOverlayOpen('media-hub', open);
    return () => setModalOverlayOpen('media-hub', false);
  }, [open]);

  useLayoutEffect(() => {
    const pop = popRef.current;
    const btn = btnRef.current;
    if (open && pop && btn) {
      closeTooltipOverlay();
      wasOpenRef.current = true;
      const br = btn.getBoundingClientRect();
      const width = pop.offsetWidth || 300;
      const left = Math.max(8, Math.min(Math.round(br.right - width), window.innerWidth - width - 8));
      const top = Math.round(br.bottom) + 6;
      pop.style.left = `${left}px`;
      pop.style.top = `${top}px`;
      const r = pop.getBoundingClientRect();
      expandOverlayRect({
        x: Math.max(0, Math.floor(r.left) - 2),
        y: Math.max(0, Math.floor(r.top) - 2),
        w: Math.ceil(r.width) + 4,
        h: Math.ceil(r.height) + 6,
      });
    } else if (wasOpenRef.current) {
      wasOpenRef.current = false;
      if (!isAnyOverlayOpen()) shrinkOverlayRect();
    }
  }, [open, props.entries.length]);

  if (!props.entries.length) return null;
  const anyPlaying = props.entries.some((e) => e.audible && !e.muted);
  const label = t('mediaHub.buttonTitle');

  return (
    <>
      <button
        ref={btnRef}
        className={`chrome-tool media-tool${open ? ' active' : ''}${anyPlaying ? ' playing' : ''}`}
        type="button"
        data-testid="media-hub-button"
        aria-label={label}
        aria-expanded={open ? 'true' : 'false'}
        {...(open ? {} : tooltipHandlers(label))}
        onClick={() => {
          closeTooltipOverlay();
          setOpen((v) => !v);
        }}
      >
        <MediaNoteIcon />
      </button>
      {open
        ? createPortal(
            <div ref={popRef} className="media-popover" role="dialog" aria-label={t('mediaHub.header')}>
              <div className="media-popover-head">{t('mediaHub.header')}</div>
              <div className="media-popover-list">
                {props.entries.map((entry) => (
                  <MediaHubRow
                    key={entry.tab.id}
                    entry={entry}
                    faviconUrl={props.faviconUrl}
                    onSelect={(id) => {
                      setOpen(false);
                      props.onSelectTab(id);
                    }}
                    onTogglePlayback={props.onTogglePlayback}
                    onToggleMute={props.onToggleMute}
                  />
                ))}
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
