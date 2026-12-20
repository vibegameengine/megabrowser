import { KeyboardEvent, PointerEvent, useEffect, useRef, useState } from 'react';
import { SiteCopy } from '../content';
import { prefersReducedMotion } from '../hooks/useMotion';
import { BrandMark, WindowChromeControls } from './BrandMark';
import { MineralCanvas } from './MineralCanvas';

interface HeroSectionProps {
  copy: SiteCopy['hero'];
  mediaBase: string;
}

interface LoupeProps {
  pos: { x: number; y: number };
  bounds: { width: number; height: number };
  split: number;
  urls: { before: string; after: string };
}

function clampPercent(value: number): number {
  return Math.max(4, Math.min(96, value));
}

function HeroLoupe({ pos, bounds, split, urls }: LoupeProps) {
  const zoom = 2;
  const bgSize = `${bounds.width * zoom}px ${bounds.height * zoom}px`;
  const bgPos = `${-(pos.x * zoom - 88)}px ${-(pos.y * zoom - 88)}px`;
  const splitPx = (split / 100) * bounds.width;
  const seamInLoupe = 88 + (splitPx - pos.x) * zoom;
  const clipLeft = Math.max(0, Math.min(176, seamInLoupe));

  return (
    <div className="nr-loupe" style={{ left: pos.x, top: pos.y }} aria-hidden="true">
      <div
        className="nr-loupe-layer"
        style={{ backgroundImage: `url(${urls.before})`, backgroundSize: bgSize, backgroundPosition: bgPos }}
      />
      <div
        className="nr-loupe-layer"
        style={{
          backgroundImage: `url(${urls.after})`,
          backgroundSize: bgSize,
          backgroundPosition: bgPos,
          clipPath: `inset(0 0 0 ${clipLeft}px)`,
        }}
      />
      {seamInLoupe > 0 && seamInLoupe < 176 ? (
        <div className="nr-loupe-seam" style={{ left: seamInLoupe }} />
      ) : null}
    </div>
  );
}

function useInitialSweep(onSplit: (value: number) => void) {
  useEffect(() => {
    if (prefersReducedMotion()) return;
    let rafId = 0;
    const start = performance.now();

    const sweep = (now: number) => {
      const t = Math.min(1, (now - start) / 1500);
      onSplit(50 + Math.sin(t * Math.PI * 2) * 14 * (1 - t));
      if (t < 1) rafId = window.requestAnimationFrame(sweep);
    };

    rafId = window.requestAnimationFrame(sweep);
    return () => window.cancelAnimationFrame(rafId);
  }, [onSplit]);
}

function handleSliderKey(event: KeyboardEvent<HTMLButtonElement>, setSplit: (fn: (prev: number) => number) => void) {
  const step = event.shiftKey ? 1 : 4;
  if (event.key === 'ArrowLeft') {
    event.preventDefault();
    setSplit((prev) => clampPercent(prev - step));
  } else if (event.key === 'ArrowRight') {
    event.preventDefault();
    setSplit((prev) => clampPercent(prev + step));
  } else if (event.key === 'Home') {
    event.preventDefault();
    setSplit(() => 10);
  } else if (event.key === 'End') {
    event.preventDefault();
    setSplit(() => 90);
  }
}

interface SetupCalloutProps {
  note: SiteCopy['hero']['setupNote'];
}

function SetupCallout({ note }: SetupCalloutProps) {
  return (
    <div className="nr-setup-bar">
      <div className="nr-setup-copy">
        <span className="nr-setup-badge">{note.badge}</span>
        <div className="nr-setup-title">{note.title}</div>
        <p className="nr-setup-body">{note.body}</p>
      </div>
      <a
        href={note.href}
        target="_blank"
        rel="noreferrer"
        className="nr-setup-link"
      >
        <span>{note.cta}</span>
        <span aria-hidden="true">↗</span>
      </a>
    </div>
  );
}

export function HeroSection({ copy, mediaBase }: HeroSectionProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [split, setSplit] = useState(50);
  const [dragging, setDragging] = useState(false);
  const [loupeOn, setLoupeOn] = useState(false);
  const [loupeState, setLoupeState] = useState<{ x: number; y: number; width: number; height: number } | null>(null);

  useInitialSweep(setSplit);

  const updateFromClientX = (clientX: number) => {
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    setSplit(clampPercent(((clientX - rect.left) / rect.width) * 100));
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
    updateFromClientX(event.clientX);
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (dragging) updateFromClientX(event.clientX);
    if (!loupeOn) return;
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect) return;
    setLoupeState({ x: event.clientX - rect.left, y: event.clientY - rect.top, width: rect.width, height: rect.height });
  };

  const handlePointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    event.currentTarget.releasePointerCapture(event.pointerId);
    setDragging(false);
  };

  const beforeUrl = `${mediaBase}eva-before.webp`;
  const afterUrl = `${mediaBase}eva-after.webp`;

  return (
    <section id="overview" className="hero-section">
      <MineralCanvas theme="dark" />

      <div className="hero-header">
        <span className="eyebrow eyebrow-gradient">{copy.eyebrow}</span>
        <h1 className="hero-title">{copy.title}</h1>
        <p className="hero-subtitle">{copy.subtitle}</p>
        <div className="hero-actions">
          <a href="#download" className="pill-primary">
            {copy.primaryCta}
          </a>
          <a href="#benchmarks" className="pill-secondary">
            <span>{copy.secondaryCta}</span>
            <span aria-hidden="true">→</span>
          </a>
        </div>
      </div>

      <div className="hero-stage">
        <div className="browser-window">
          <div className="browser-chrome">
            <div className="chrome-left">
              <BrandMark size={16} />
              <div className="chrome-tab">
                <span>{copy.tabTitle}</span>
              </div>
              <div className="chrome-address">{copy.address}</div>
            </div>
            <WindowChromeControls />
          </div>

          <div
            ref={viewportRef}
            className="nr-viewport"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerLeave={() => setLoupeState(null)}
          >
            <img className="nr-img" src={beforeUrl} alt={copy.beforePill} />
            <img
              className="nr-img"
              src={afterUrl}
              alt={copy.afterPill}
              style={{ clipPath: `inset(0 0 0 ${split.toFixed(2)}%)` }}
            />

            <div className="nr-divider" style={{ left: `${split.toFixed(2)}%` }}>
              <button
                type="button"
                className="nr-handle"
                role="slider"
                aria-label={copy.dragHint}
                aria-valuemin={4}
                aria-valuemax={96}
                aria-valuenow={Math.round(split)}
                onKeyDown={(event) => handleSliderKey(event, setSplit)}
              >
                ‹›
              </button>
            </div>

            <div className="nr-pill nr-pill-left">{copy.beforePill}</div>
            <div className="nr-pill nr-pill-right">{copy.afterPill}</div>

            {loupeOn && loupeState ? (
              <HeroLoupe
                pos={{ x: loupeState.x, y: loupeState.y }}
                bounds={{ width: loupeState.width, height: loupeState.height }}
                split={split}
                urls={{ before: beforeUrl, after: afterUrl }}
              />
            ) : null}
          </div>
        </div>

        <div className="nr-hud">
          <div className="nr-hud-meta">{copy.captureNote}</div>
          <button
            type="button"
            className={`hud-chip${loupeOn ? ' active' : ''}`}
            onClick={() => setLoupeOn((prev) => !prev)}
          >
            {loupeOn ? copy.loupeActive : copy.loupeLabel}
          </button>
        </div>

        <div className="spec-strip">
          {copy.specs.map((spec) => (
            <div key={spec.title} className="spec-cell">
              <div className="spec-title">{spec.title}</div>
              <div className="spec-detail">{spec.detail}</div>
            </div>
          ))}
        </div>

        <SetupCallout note={copy.setupNote} />
      </div>
    </section>
  );
}
