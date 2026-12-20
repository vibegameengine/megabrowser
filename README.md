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
