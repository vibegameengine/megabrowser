# MegaBrowser

Fast, lightweight Windows x64 web browser built on the **Magma** runtime ([Gecko](https://github.com/vibegameengine/firefox) layout/rendering + [V8](https://github.com/vibegameengine/v8) JavaScript engine + [Dawn](https://github.com/vibegameengine/dawn) WebGPU + multi-process e10s + Windows AppContainer sandbox).

Current pre-release: **`0.1.0-alpha.1`** (Windows x64).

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

## Optional / Experimental Native Extensions (`magma-nr`)

Base MegaBrowser releases do **not** bundle neural rendering runtimes or model weights.

The engine exposes an opt-in native extension hook (`MagmaNRAbi.h`) loaded lazily by the GPU process only when installed under:

```text
%LOCALAPPDATA%\Megabrowser\extensions\magma-nr\
  magma_nr.dll
  nr_kernels\
  model\
```

When `magma_nr.dll` is absent, `adapter.features.has('magma-neural-rendering')` returns `false` with zero runtime overhead or binary footprint.

## Licenses

See [release/THIRD_PARTY_NOTICES.txt](release/THIRD_PARTY_NOTICES.txt) for third-party license disclosures (MPL-2.0, BSD-3-Clause, LGPL-2.1+, Unicode/ICU, NCSA, MIT).
