import { SiteCopy } from '../content';
import { BrandMark } from './BrandMark';

interface NavbarProps {
  copy: SiteCopy['nav'];
  activeSection: string;
}

const LIGHT_SECTIONS = new Set(['architecture', 'download']);

export function Navbar({ copy, activeSection }: NavbarProps) {
  const onLight = LIGHT_SECTIONS.has(activeSection);
  const links = [
    { id: 'overview', label: copy.overview },
    { id: 'architecture', label: copy.architecture },
    { id: 'benchmarks', label: copy.benchmarks },
  ];

  return (
    <header className="nav-wrap">
      <nav className={`nav-bar${onLight ? ' on-light' : ''}`} aria-label="Primary">
        <a href="#overview" className="nav-brand">
          <BrandMark size={20} />
          <span>MegaBrowser</span>
        </a>

        <div className="nav-links">
          {links.map((item) => (
            <a
              key={item.id}
              href={`#${item.id}`}
              className={`nav-link${activeSection === item.id ? ' active' : ''}`}
            >
              {item.label}
            </a>
          ))}
        </div>

        <div className="nav-actions">
          <a href="#download" className="nav-cta">
            {copy.download}
          </a>
        </div>
      </nav>
    </header>
  );
}
