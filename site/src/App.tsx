import { CSSProperties } from 'react';
import { ArchitectureSection } from './components/ArchitectureSection';
import { DownloadSection } from './components/DownloadSection';
import { HeroSection } from './components/HeroSection';
import { Navbar } from './components/Navbar';
import { PerformanceSection } from './components/PerformanceSection';
import { SITE_COPY } from './content';
import { useActiveSection } from './hooks/useMotion';

const SECTION_IDS = ['overview', 'architecture', 'benchmarks', 'download'];

export function App() {
  const activeSection = useActiveSection(SECTION_IDS);
  const mediaBase = `${import.meta.env.BASE_URL}media/`;

  const shellStyle = {
    '--mineral-light-url': `url("${mediaBase}mineral-light.webp")`,
  } as CSSProperties;

  return (
    <div className="site-shell" style={shellStyle}>
      <Navbar copy={SITE_COPY.nav} activeSection={activeSection} />
      <main>
        <HeroSection copy={SITE_COPY.hero} mediaBase={mediaBase} />
        <ArchitectureSection copy={SITE_COPY.architecture} />
        <PerformanceSection copy={SITE_COPY.performance} />
        <DownloadSection copy={SITE_COPY.download} mediaBase={mediaBase} />
      </main>
    </div>
  );
}
