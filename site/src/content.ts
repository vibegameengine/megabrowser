export type LayerId = 'megabrowser' | 'bedrock' | 'magma';

export interface ModuleItem {
  id: string;
  label: string;
  layers: LayerId[];
}

export interface LayerSpec {
  id: LayerId;
  name: string;
  tagline: string;
  summary: string;
  metric: string;
}

export interface SiteCopy {
  nav: {
    overview: string;
    architecture: string;
    benchmarks: string;
    download: string;
  };
  hero: {
    eyebrow: string;
    title: string;
    subtitle: string;
    primaryCta: string;
    secondaryCta: string;
    tabTitle: string;
    address: string;
    beforePill: string;
    afterPill: string;
    dragHint: string;
    loupeLabel: string;
    loupeActive: string;
    captureNote: string;
    specs: Array<{ title: string; detail: string }>;
    setupNote: {
      badge: string;
      title: string;
      body: string;
      cta: string;
      href: string;
    };
  };
  architecture: {
    eyebrow: string;
    title: string;
    subtitle: string;
    modulesHeading: string;
    activeLabel: string;
    strippedLabel: string;
    layers: LayerSpec[];
    modules: ModuleItem[];
  };
  performance: {
    eyebrow: string;
    title: string;
    sp3Label: string;
    sp3Headline: string;
    sp3Sub: string;
    sp3Footnote: string;
    bars: Array<{ label: string; value: number; highlight?: boolean }>;
    memoryLabel: string;
    memoryHeadline: string;
    memoryDetail: string;
    memoryBefore: string;
    memoryAfter: string;
    navLabel: string;
    navHeadline: string;
    navDetail: string;
    navBadge: string;
    footprintLabel: string;
    footprintSub: string;
    securityBadges: string[];
  };
  download: {
    title: string;
    subtitle: string;
    primaryBtn: string;
    primaryMeta: string;
    secondaryBtn: string;
    secondaryMeta: string;
    releaseNotice: string;
    footerBrand: string;
    footerLinks: {
      github: string;
      setupGuide: string;
      architecture: string;
      benchmarks: string;
      security: string;
    };
  };
}

export const SITE_COPY: SiteCopy = {
  nav: {
    overview: 'Overview',
    architecture: 'Architecture',
    benchmarks: 'Benchmarks',
    download: 'Download',
  },
  hero: {
    eyebrow: 'BUILT-IN DLSS 5 NEURAL RENDERING',
    title: 'MegaBrowser.',
    subtitle: 'The web runtime rebuilt from the metal up — with automatic neural rendering on any WebGPU or WebGL 3D scene.',
    primaryCta: 'Download for Windows',
    secondaryCta: 'See Benchmarks',
    tabTitle: 'Eva · WebGPU Portrait',
    address: 'eva-portrait.local',
    beforePill: 'Standard WebGPU',
    afterPill: 'Neural Rendering',
    dragHint: 'Drag, click, or use arrow keys to compare before and after',
    loupeLabel: 'Inspect 2×',
    loupeActive: '2× Loupe On',
    captureNote: 'Single frozen WebGPU frame captured in MegaBrowser — drag across the face or enable 2× Loupe.',
    specs: [
      { title: 'Zero-Copy GPU', detail: 'Direct D3D11 ↔ Vulkan' },
      { title: 'Sandboxed', detail: 'Isolated GPU process' },
      { title: 'Motion-Stable', detail: 'Real-time optical flow' },
      { title: 'Any 3D Site', detail: 'WebGPU & WebGL' },
    ],
    setupNote: {
      badge: 'FOR USERS & AGENTS',
      title: 'Installing DLSS 5 & OpenDLSS-NR',
      body: 'MegaBrowser ships lean with zero bundled weights. Use official NVIDIA DLSS 5 / NGX DLLs from NVIDIA RTX Remix, Streamline, or GeForce drivers — or run OpenDLSS-NR with any compatible open-source weights.',
      cta: 'Read Setup Guide on GitHub',
      href: 'https://github.com/vibegameengine/megabrowser#neural-rendering-setup',
    },
  },
  architecture: {
    eyebrow: 'MODULAR ARCHITECTURE',
    title: 'One core. Three focused forms.',
    subtitle: 'Include only the modules you need. Zero browser bloat.',
    modulesHeading: 'Active Magma Modules',
    activeLabel: 'Included',
    strippedLabel: 'Stripped',
    layers: [
      {
        id: 'megabrowser',
        name: 'MegaBrowser',
        tagline: 'Multi-Process · Windows Sandbox · Isolated Profiles · Extensions',
        summary: 'Full next-generation browser with isolated identities, shared GPU and network processes, Tab Overview, and automatic memory saving.',
        metric: '77 MB download',
      },
      {
        id: 'bedrock',
        name: 'Bedrock',
        tagline: '54–62 MB Game & App Runtime · CEF / Electron Alternative',
        summary: 'Strips browser chrome, history, and unneeded subsystems for native desktop apps and games with instant cold start.',
        metric: '54–62 MB runtime',
      },
      {
        id: 'magma',
        name: 'Magma',
        tagline: 'Modular Gecko + V8 Core · WebGPU Dawn · Networking · Sandbox',
        summary: 'Clean opt-in web runtime pairing Gecko layout and WebRender with V8 15.7 and zero-copy WebGPU.',
        metric: 'Gecko + V8 15.7',
      },
    ],
    modules: [
      { id: 'core', label: 'Core JS & DOM (V8 + Gecko)', layers: ['magma', 'bedrock', 'megabrowser'] },
      { id: 'gpu', label: 'WebRender + WebGPU', layers: ['magma', 'bedrock', 'megabrowser'] },
      { id: 'ipc', label: 'Multi-Process Tabs', layers: ['magma', 'megabrowser'] },
      { id: 'sandbox', label: 'Windows OS Sandbox', layers: ['magma', 'megabrowser'] },
      { id: 'sop', label: 'Cross-Origin Isolation', layers: ['magma', 'megabrowser'] },
      { id: 'net', label: 'HTTP/3 & TLS Networking', layers: ['magma', 'bedrock', 'megabrowser'] },
      { id: 'profiles', label: 'Isolated Profiles', layers: ['magma', 'megabrowser'] },
      { id: 'media', label: 'Media & WebAudio', layers: ['magma', 'bedrock', 'megabrowser'] },
    ],
  },
  performance: {
    eyebrow: 'PERFORMANCE & EFFICIENCY',
    title: 'Built for speed. Engineered to stay light.',
    sp3Label: 'SPEEDOMETER 3.1',
    sp3Headline: '+10% faster',
    sp3Sub: 'Faster than Chrome on modern web apps — with full hardware protection enabled.',
    sp3Footnote: 'Measured on Speedometer 3.1 desktop median (MegaBrowser 28.1, up to 28.7 peak, vs. Firefox 27.1 and Chrome 25.7).',
    bars: [
      { label: 'MegaBrowser', value: 28.1, highlight: true },
      { label: 'Firefox', value: 27.05 },
      { label: 'Chrome', value: 25.74 },
    ],
    memoryLabel: 'BACKGROUND TABS',
    memoryHeadline: '2× less RAM',
    memoryDetail: 'Inactive tabs automatically cut their memory usage in half within 4 seconds.',
    memoryBefore: '85.6 MB active',
    memoryAfter: '41.6 MB idle',
    navLabel: 'PAGE NAVIGATION',
    navHeadline: '1.8× faster',
    navDetail: 'Faster page loads than Chrome (18.7 ms vs. 33.8 ms), with 34 ms new tabs.',
    navBadge: 'Zero white flash frames',
    footprintLabel: '77 MB',
    footprintSub: 'Complete Windows browser download — compact, fast to install, and hardened by default.',
    securityBadges: ['Windows Sandbox', 'V8 Memory Isolation', 'Isolated Profiles', 'Zero Telemetry'],
  },
  download: {
    title: 'Experience the next web.',
    subtitle: 'Windows 10 & 11 (x64) · Portable & Installer · Full Hardware Protection',
    primaryBtn: 'Download MegaBrowser',
    primaryMeta: '77 MB · Windows x64 Alpha',
    secondaryBtn: 'Explore Bedrock Runtime',
    secondaryMeta: '54 MB · For Games & Native Apps',
    releaseNotice: 'Native Windows build with isolated shader caches and zero telemetry.',
    footerBrand: 'MegaBrowser · Built on Magma',
    footerLinks: {
      github: 'GitHub',
      setupGuide: 'Setup Guide',
      architecture: 'Architecture',
      benchmarks: 'Benchmarks',
      security: 'Security',
    },
  },
};
