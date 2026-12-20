import { useRef } from 'react';
import { SiteCopy } from '../content';
import { useInViewOnce } from '../hooks/useMotion';
import { MineralCanvas } from './MineralCanvas';

interface PerformanceSectionProps {
  copy: SiteCopy['performance'];
}

export function PerformanceSection({ copy }: PerformanceSectionProps) {
  const sectionRef = useRef<HTMLElement>(null);
  const visible = useInViewOnce(sectionRef, 0.2);
  const maxBar = 28.1;

  return (
    <section id="benchmarks" ref={sectionRef} className="section-band section-obsidian-soft">
      <MineralCanvas theme="dark" />
      <div className="section-inner">
        <div className={`section-header reveal${visible ? ' is-visible' : ''}`}>
          <span className="eyebrow eyebrow-muted">{copy.eyebrow}</span>
          <h2 className="display-h2">{copy.title}</h2>
        </div>

        <div className={`bento-grid reveal${visible ? ' is-visible' : ''}`}>
          <article className="bento-card">
            <div className="bento-eyebrow">{copy.sp3Label}</div>
            <div className="metric-hero metric-gradient">{copy.sp3Headline}</div>
            <p className="bento-copy">{copy.sp3Sub}</p>

            <div className="bar-list">
              {copy.bars.map((bar) => {
                const widthPct = visible ? (bar.value / maxBar) * 100 : 8;
                return (
                  <div key={bar.label} className="bar-row">
                    <div className="bar-track">
                      <div
                        className={`bar-fill${bar.highlight ? ' is-highlight' : ''}`}
                        style={{ width: `${widthPct.toFixed(1)}%` }}
                      />
                      <span className="bar-label">{bar.label}</span>
                    </div>
                    <span className="bar-val">{bar.value.toFixed(1)}</span>
                  </div>
                );
              })}
            </div>

            <div className="bar-footnote">{copy.sp3Footnote}</div>
          </article>

          <div className="bento-stack">
            <article className="bento-card">
              <div className="bento-eyebrow">{copy.memoryLabel}</div>
              <div className="metric-hero metric-violet">{copy.memoryHeadline}</div>
              <p className="bento-copy">{copy.memoryDetail}</p>
              <div className="mem-track">
                <div className="mem-fill" style={{ width: visible ? '48.6%' : '100%' }} />
              </div>
              <div className="mem-labels">
                <span>{copy.memoryAfter}</span>
                <span>{copy.memoryBefore}</span>
              </div>
            </article>

            <article className="bento-card">
              <div className="bento-eyebrow">{copy.navLabel}</div>
              <div className="metric-hero metric-cobalt">{copy.navHeadline}</div>
              <p className="bento-copy">{copy.navDetail}</p>
              <span className="cef-pill">{copy.navBadge}</span>
            </article>
          </div>

          <article id="security" className="bento-card bento-card-wide">
            <div>
              <div className="metric-hero" style={{ marginBottom: 8 }}>
                {copy.footprintLabel}
              </div>
              <p className="bento-copy">{copy.footprintSub}</p>
            </div>
            <div className="security-chips">
              {copy.securityBadges.map((badge) => (
                <span key={badge} className="security-chip">
                  {badge}
                </span>
              ))}
            </div>
          </article>
        </div>
      </div>
    </section>
  );
}
