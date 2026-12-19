MegaBrowser 0.1.0-alpha.1 (Windows x64 Alpha)
===============================================

System Requirements
-------------------
- Windows 10 (1909+) or Windows 11 (64-bit / x64)
- Direct3D 11 / DirectX 12 capable GPU (recommended)

Highlights
----------
- Magma modular web runtime (Gecko + V8 + Google Dawn WebGPU)
- Bundled retail DirectX 12 Agility SDK 1.621.0 with WebGPU
  atomic-vec2u-min-max, ray-query, shader-f16, and subgroups
- Optional Neural Rendering (DLSS 5) module for compatible NVIDIA RTX GPUs
- MV3 extensions manager, Bookmarks manager & bar, History, Spaces,
  Vertical Tabs, Split View, private windows, and RU/EN interface

How to Run (Portable ZIP)
-------------------------
1. Extract the entire ZIP archive to a local folder (for example,
   C:\MegaBrowser). Do not run MegaBrowser.exe directly from inside the ZIP.
2. Double-click MegaBrowser.exe.

Profile & Data Location
-----------------------
User profiles, tabs, groups, settings, and cache are stored locally under:
  %LOCALAPPDATA%\Megabrowser

Known Limitations (0.1.0-alpha.1)
---------------------------------
- Alpha release: report bugs or regressions before public beta.
- No automatic updates yet (download newer builds manually).
- Unsigned Windows binary: Windows SmartScreen may show a warning on first
  launch.
- One-click Neural Rendering installation requires a compatible RTX GPU.

Licenses & Third-Party Notices
------------------------------
See THIRD_PARTY_NOTICES.txt in this folder for full third-party license
disclosures (MPL-2.0, BSD-3-Clause, LGPL-2.1, Unicode/ICU, MIT/Apache-2.0).
