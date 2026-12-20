import { useRef, useState } from 'react';
import { useInViewOnce, useSectionProgress } from '../hooks/useMotion';
import { LayerId, SiteCopy } from '../content';
import { MineralCanvas } from './MineralCanvas';

interface ArchitectureSectionProps {
  copy: SiteCopy['architecture'];
}

const LAYER_ORDER: LayerId[] = ['megabrowser', 'bedrock', 'magma'];

function slabTransform(index: number, spread: number, isActive: boolean): string {
  const offset = (index - 1) * (24 + spread * 54);
  const pop = isActive ? -10 : 0;
  return `translate(-50%, -50%) translateY(${(offset + pop).toFixed(1)}px) rotateX(56deg) rotateZ(-45deg)`;
}

export function ArchitectureSection({ copy }: ArchitectureSectionProps) {
  const sectionRef = useRef<HTMLElement>(null);
  const visible = useInViewOnce(sectionRef, 0.16);
  const progress = useSectionProgress(sectionRef);
  const [selected, setSelected] = useState<LayerId>('bedrock');

  const spread = Math.min(1, Math.max(0, (progress - 0.12) * 1.9));

  return (
    <section id="architecture" ref={sectionRef} className="section-band section-mineral">
      <MineralCanvas theme="light" />
      <div className="section-inner">
        <div className={`section-header reveal${visible ? ' is-visible' : ''}`}>
          <span className="eyebrow eyebrow-violet">{copy.eyebrow}</span>
          <h2 className="display-h2">{copy.title}</h2>
          <p className="display-sub">{copy.subtitle}</p>
        </div>

        <div className="arch-layout">
          <div className="iso-stage">
            <div className="iso-stack">
              {LAYER_ORDER.map((layerId, idx) => {
                const layer = copy.layers.find((item) => item.id === layerId);
                const isActive = selected === layerId;
                return (
                  <button
                    key={layerId}
                    type="button"
                    aria-label={layer?.name ?? layerId}
                    className={`iso-slab iso-slab-${layerId}${isActive ? ' is-active' : ' is-dimmed'}`}
                    style={{
                      transform: slabTransform(idx, spread, isActive),
                      zIndex: 3 - idx,
                    }}
                    onClick={() => setSelected(layerId)}
                    onMouseEnter={() => setSelected(layerId)}
                  >
                    <span className="iso-badge">{layer?.name}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="arch-list">
            {copy.layers.map((layer) => {
              const isActive = selected === layer.id;
              return (
                <button
                  key={layer.id}
                  type="button"
                  className={`arch-item${isActive ? ' is-active' : ''}`}
                  onClick={() => setSelected(layer.id)}
                  onMouseEnter={() => setSelected(layer.id)}
                >
                  <div className="arch-item-head">
                    <span className="arch-item-title">
                      <span className={`arch-dot arch-dot-${layer.id}`} />
                      {layer.name}
                    </span>
                    <span className="arch-metric-pill">{layer.metric}</span>
                  </div>
                  <div className="arch-tagline">{layer.tagline}</div>
                  <p className="arch-summary">{layer.summary}</p>
                </button>
              );
            })}
          </div>
        </div>

        <div className="module-matrix">
          <div className="module-matrix-head">
            <span>
              {copy.modulesHeading} · {copy.layers.find((item) => item.id === selected)?.name}
            </span>
            <span>
              {copy.activeLabel} / {copy.strippedLabel}
            </span>
          </div>
          <div className="module-pills">
            {copy.modules.map((mod) => {
              const included = mod.layers.includes(selected);
              return (
                <span
                  key={mod.id}
                  className={`module-pill${included ? '' : ' is-stripped'}`}
                >
                  <span className="module-pill-dot" />
                  {mod.label}
                </span>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
