import { useRef } from 'react';
import { SiteCopy } from '../content';
import { useInViewOnce } from '../hooks/useMotion';
import { BrandMark } from './BrandMark';
import { MineralCanvas } from './MineralCanvas';

interface DownloadSectionProps {
  copy: SiteCopy['download'];
  mediaBase: string;
}

const REPO_URL = 'https://github.com/vibegameengine/megabrowser';
const SETUP_GUIDE_URL = `${REPO_URL}#neural-rendering-setup`;

export function DownloadSection({ copy, mediaBase }: DownloadSectionProps) {
  const sectionRef = useRef<HTMLElement>(null);
  const visible = useInViewOnce(sectionRef, 0.2);

  return (
    <section id="download" ref={sectionRef} className="section-band section-mineral download-section">
      <MineralCanvas theme="light" />
      <div className="section-inner">
        <div className={`reveal${visible ? ' is-visible' : ''}`}>
          <div className="monolith-frame">
            <img
              className="monolith-img"
              src={`${mediaBase}brand-monolith.webp`}
              alt="MegaBrowser 3D mark"
            />
          </div>

          <h2 className="display-h2">{copy.title}</h2>
          <p className="display-sub">{copy.subtitle}</p>

          <div className="cta-row">
            <div className="cta-item">
              <a
                href={`${REPO_URL}/releases`}
                target="_blank"
                rel="noreferrer"
                className="pill-obsidian"
              >
                {copy.primaryBtn}
              </a>
              <span className="cta-meta">{copy.primaryMeta}</span>
            </div>

            <div className="cta-item">
              <a href="#architecture" className="pill-light">
                {copy.secondaryBtn}
              </a>
              <span className="cta-meta">{copy.secondaryMeta}</span>
            </div>
          </div>

          <p className="release-notice">{copy.releaseNotice}</p>
        </div>

        <footer className="site-footer">
          <div className="footer-brand">
            <BrandMark size={18} />
            <span>{copy.footerBrand}</span>
          </div>

          <div className="footer-links">
            <a href={REPO_URL} target="_blank" rel="noreferrer">
              {copy.footerLinks.github}
            </a>
            <a href={SETUP_GUIDE_URL} target="_blank" rel="noreferrer">
              {copy.footerLinks.setupGuide}
            </a>
            <a href="#architecture">{copy.footerLinks.architecture}</a>
            <a href="#benchmarks">{copy.footerLinks.benchmarks}</a>
            <a href="#security">{copy.footerLinks.security}</a>
          </div>
        </footer>
      </div>
    </section>
  );
}
