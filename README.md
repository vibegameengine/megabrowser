<p align="center">
  <a href="https://vibegameengine.github.io/megabrowser/">
    <img src="docs/assets/readme-banner.webp" alt="MegaBrowser — Fast, lightweight Windows x64 browser built on Magma with DLSS 5 Neural Rendering" width="100%" />
  </a>
</p>

<p align="center">
  <a href="https://vibegameengine.github.io/megabrowser/">
    <img src="https://img.shields.io/badge/Website-vibegameengine.github.io-6214C4?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Official Website" />
  </a>
  <a href="https://github.com/vibegameengine/megabrowser/releases/tag/v0.1.0-alpha.1">
    <img src="https://img.shields.io/badge/Release-0.1.0--alpha.1-FE6665?style=for-the-badge" alt="Latest Release" />
  </a>
  <a href="#neural-rendering-setup">
    <img src="https://img.shields.io/badge/DLSS_5-Setup_Guide-6161F8?style=for-the-badge" alt="Neural Rendering Setup" />
  </a>
  <img src="https://img.shields.io/badge/Platform-Windows_x64-1e1e26?style=for-the-badge" alt="Windows x64" />
</p>

<p align="center">
  <a href="https://vibegameengine.github.io/megabrowser/"><strong>Official Website</strong></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/vibegameengine/megabrowser/releases/download/v0.1.0-alpha.1/MegaBrowser-0.1.0-alpha.1-win-x64-setup.exe"><strong>Download Installer (77 MB)</strong></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/vibegameengine/megabrowser/releases/download/v0.1.0-alpha.1/MegaBrowser-0.1.0-alpha.1-win-x64-portable.zip"><strong>Portable ZIP (110 MB)</strong></a>
  &nbsp;·&nbsp;
  <a href="#neural-rendering-setup"><strong>Neural Rendering Setup</strong></a>
</p>

---

**MegaBrowser** is a fast, lightweight Windows x64 web browser built on the modular **Magma** runtime — combining [Gecko](https://github.com/vibegameengine/firefox) layout and WebRender with [V8 15.7](https://github.com/vibegameengine/v8), [Google Dawn](https://github.com/vibegameengine/dawn) WebGPU, multi-process e10s isolation, and the Windows AppContainer sandbox.

> **Interactive site & benchmarks:** Visit **[vibegameengine.github.io/megabrowser](https://vibegameengine.github.io/megabrowser/)** for the interactive DLSS 5 before/after comparison slider, 2× loupe, and modular architecture explorer.

## Why MegaBrowser

| Metric | Result | Details |
| :--- | :---: | :--- |
| **Speedometer 3.1** | **+10% faster** | `28.1` desktop median (peak `28.7`) vs. Firefox `27.1` and Chrome `25.7` |
| **Background Tabs RAM** | **2× less RAM** | Inactive tabs shrink from `85.6 MB` to `41.6 MB` Private Bytes in 4 s |
| **Page Navigation** | **1.8× faster** | `18.7 ms` vs. Chrome `33.8 ms`, `34 ms` new tab, zero white flash frames |
| **Windows Download** | **77 MB** | Compact installer with Windows Sandbox, V8 isolation & zero telemetry |

## Built-in DLSS 5 Neural Rendering

Run automatic neural rendering on WebGPU and WebGL 3D scenes with zero-copy GPU interop, optical-flow stability, and an isolated GPU process. Base releases ship lean with zero bundled proprietary DLLs or model weights — see **[Neural Rendering Setup](#neural-rendering-setup)** below to enable it.

<p align="center">
  <a href="https://vibegameengine.github.io/megabrowser/">
    <img src="docs/assets/neural-rendering-compare.webp" alt="MegaBrowser WebGPU portrait comparing Standard WebGPU (left) and DLSS 5 Neural Rendering (right)" width="100%" />
  </a>
</p>
<p align="center">
  <sub>Single frozen WebGPU frame captured in MegaBrowser. <a href="https://vibegameengine.github.io/megabrowser/">Drag the interactive slider &amp; 2× loupe on the website →</a></sub>
</p>

## One Core. Three Focused Forms.

| Layer | Role | Size / Stack |
| :--- | :--- | :--- |
| **MegaBrowser** | Full multi-process browser with isolated profiles, Windows Sandbox, extensions, and automatic tab memory saving | `77 MB` installer |
| **Bedrock** | Stripped native game & desktop app runtime (CEF / Electron alternative) with instant cold start | `54–62 MB` runtime |
| **Magma** | Modular web runtime pairing Gecko layout & WebRender with V8 15.7, Dawn WebGPU, HTTP/3, and sandboxing | Gecko + V8 15.7 + Dawn |

## Highlights

- **Minimal RAM & Fast Startup**: shared GPU/network processes, per-tab e10s content isolation, tab sleep/imposter snapshots, and aggressive WebGPU/V8 reclaim.
- **Modern WebGPU**: Google Dawn (D3D12) with bundled retail DirectX 12 Agility SDK `1.621.0`, `atomic-vec2u-min-max`, inline ray-query (`magma-ray-query`), `shader-f16`, `subgroups`, persistent shader caching, and `HTMLVideoElement`/`VideoFrame` `copyExternalImageToTexture` support.
- **Modern Shell UX**: workspace profiles & identities, tab groups, vertical tabs, Compact Mode, Split View, Glance (`Alt+Click`), MRU switcher (`Ctrl+Tab`), Bookmarks manager & bar, History, Media Hub, private windows, RU/EN localization, and integrated Chrome DevTools (CDP).
- **Drop-in Modular Runtime**: WebGPU (`magma_webgpu.dll`), DXR ray-tracing (`magma_rt.dll`), and media codecs are isolated drop-in DLLs; heavy experimental capabilities stay outside the base binary.

## Stack Repositories

- [vibegameengine/magma](https://github.com/vibegameengine/magma) — umbrella build configuration & patches
- [vibegameengine/firefox](https://github.com/vibegameengine/firefox) (`vge/bedrock-runtime`) — Gecko/Magma runtime fork
- [vibegameengine/v8](https://github.com/vibegameengine/v8) (`vge/bedrock-v8-15.7`) — V8 15.7 fork
- [vibegameengine/dawn](https://github.com/vibegameengine/dawn) (`main`) — Dawn WebGPU fork

## Build & Package (Windows x64)

```powershell
npm install
npm run build
$env:MAGMA_BIN_DIR = "<path-to-gecko-obj>\dist\bin"
python scripts/package_magma.py --src $env:MAGMA_BIN_DIR
python scripts/build_installer.py --version 0.1.0 --out build/release
```

## Verification & Tests

```powershell
npm run check
npm run test:i18n
npm run test:ux
npm run test:e2e
```

## Neural Rendering Setup

Base MegaBrowser releases do **not** bundle proprietary NVIDIA DLLs or neural model weights.

The engine exposes an opt-in native extension hook (`MagmaNRAbi.h`) loaded lazily by the GPU process only when installed. When `magma_nr.dll` is absent, `adapter.features.has('magma-neural-rendering')` returns `false` with zero runtime overhead or binary footprint.

### Option 1: Official NVIDIA DLSS 5 / NGX DLLs (RTX 50 & NVIDIA NGX)

NVIDIA distributes its official neural rendering and DLSS DLLs through NVIDIA game-enhancement toolkits and driver runtimes — specifically **NVIDIA RTX Remix**, the **NVIDIA Streamline SDK**, and the **NVIDIA GeForce driver / NVIDIA App NGX** runtime.

MegaBrowser automatically scans the standard Windows NGX locations (`host/extensions.h`):

- `%ProgramData%\NVIDIA\NGX\models` (`dlssnr` / `sl_dlss_nr_0`)
- `%SystemRoot%\System32\DriverStore\FileRepository\nv_disp*\_nvngx.dll`
- `%ProgramFiles%\NVIDIA Corporation\NVIDIA NGX`

On RTX 50 GPUs with a valid system NGX installation, open `megabrowser://extensions` → **MegaBrowser Modules → Neural Rendering** to run automatic setup.

### Option 2: OpenDLSS-NR (RTX 40 & Compatible Vulkan FP8 GPUs)

For RTX 40 and other compatible GPUs with Vulkan FP8 / cooperative-matrix support, `magma_nr.dll` runs together with compiled `nr_kernels\` (`shaders\*.spv` and `ptx\*.ptx`).

- **Model weights are not bundled and must be obtained independently.**
- **Any open-source weights from third-party or open developers compatible with the OpenDLSS-NR `manifest.json` format** (packed E4M3 stage files + `manifest.json` listing `stages[]` and `tensors[]`) work directly.

### Managed Install Layout

Place or import the runtime, kernels, and model directory under:

```text
%LOCALAPPDATA%\Megabrowser\extensions\magma-nr\
  magma_nr.dll
  nr_kernels\
    shaders\
    ptx\
  model\
    manifest.json
    <packed E4M3 stage files>
```

Optional environment variable overrides for local development or automated agents:

- `MAGMA_NR_MODEL_DIR` — path to a directory containing `manifest.json` and stage files
- `MAGMA_NR_KERNEL_DIR` — path to the compiled `nr_kernels` directory

### Agent Setup Checklist

1. Install or copy `magma_nr.dll` and `nr_kernels\` into `%LOCALAPPDATA%\Megabrowser\extensions\magma-nr\`.
2. Place a compatible model weights folder (containing `manifest.json` and all referenced stage files) into `%LOCALAPPDATA%\Megabrowser\extensions\magma-nr\model\`, or import it via `megabrowser://extensions` → **Connect model**.
3. Open `megabrowser://extensions` → **MegaBrowser Modules → Neural Rendering** and enable the module.
4. Verify `adapter.features.has('magma-neural-rendering') === true` on a WebGPU page, or enable Auto Neural Rendering from the toolbar icon on any WebGPU/WebGL page.

## Licenses

See [release/THIRD_PARTY_NOTICES.txt](release/THIRD_PARTY_NOTICES.txt) for third-party license disclosures (MPL-2.0, BSD-3-Clause, LGPL-2.1+, Unicode/ICU, NCSA, MIT).
