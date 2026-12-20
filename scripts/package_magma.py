#!/usr/bin/env python3
"""Package clean standalone Magma bundles (zero recompilation, drop-in modules).

Profiles:
  bedrock-ui   - Core HTML/CSS/V8/WebRender/ANGLE + shared icudtl.dat (no WebGPU, no extra media codecs)
  bedrock-game - bedrock-ui + drop-in WebGPU (magma_webgpu.dll + dxcompiler.dll)
  megabrowser  - bedrock-game + drop-in Media pack (gkcodecs/mozavcodec/mozavutil/lgpllibs) + plugin-container
"""
import argparse
import os
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

CORE_FILES = [
    "VgeBedrockTest.exe",
    "xul.dll",
    "mozglue.dll",
    "nss3.dll",
    "freebl3.dll",
    "softokn3.dll",
    "libGLESv2.dll",
    "libEGL.dll",
    "icudtl.dat",
    "dependentlibs.list",
    "application.ini",
]

FLAT_RESOURCE_FILES = [
    "chrome.manifest",
    "greprefs.js",
]

WEBGPU_DROPIN = [
    "magma_webgpu.dll",
    "dxcompiler.dll",
]

RT_DROPIN = [
    "magma_rt.dll",
]

MEDIA_DROPIN = [
    "gkcodecs.dll",
    "mozavcodec.dll",
    "mozavutil.dll",
    "lgpllibs.dll",
]

BROWSER_EXTRA = [
    "plugin-container.exe",
]

VCRT_DLLS = [
    "vcruntime140.dll",
    "vcruntime140_1.dll",
    "msvcp140.dll",
    "msvcp140_atomic_wait.dll",
]


def find_vcrt_dir() -> Path | None:
    roots = [
        Path(r"C:\Program Files\Microsoft Visual Studio\2022\Community\VC\Redist\MSVC"),
        Path(r"C:\Program Files\Microsoft Visual Studio\2022\Professional\VC\Redist\MSVC"),
        Path(r"C:\Program Files\Microsoft Visual Studio\2022\Enterprise\VC\Redist\MSVC"),
        Path(r"C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Redist\MSVC"),
    ]
    for root in roots:
        if not root.is_dir():
            continue
        candidates = sorted(root.glob("*/x64/Microsoft.VC143.CRT"), reverse=True)
        for cand in candidates:
            if (cand / "vcruntime140.dll").is_file():
                return cand
    return None


def copy_file(src: Path, dst: Path):
    if src.exists():
        dst.parent.mkdir(parents=True, exist_ok=True)
        try:
            shutil.copy2(src, dst)
        except OSError:
            pass


def copy_tree_filtered(src: Path, dst: Path, exclude_dirs: set[str] = ()):
    if not src.exists():
        return
    for root, dirs, files in os.walk(src):
        rel = Path(root).relative_to(src)
        dirs[:] = [d for d in dirs if d not in exclude_dirs]
        for f in files:
            s = Path(root) / f
            d = dst / rel / f
            d.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(s, d)


def dir_size_mb(path: Path) -> float:
    return sum(p.stat().st_size for p in path.rglob("*") if p.is_file()) / 1048576.0


def zstd_size_mb(path: Path) -> float | None:
    found = shutil.which("7zz") or shutil.which("7z")
    sevenz = Path(found) if found else (Path.home() / ".mozbuild" / "7zz" / "7zz.exe")
    if not sevenz.exists():
        return None
    archive = path.with_suffix(".7z")
    if archive.exists():
        archive.unlink()
    rc = subprocess.run(
        [str(sevenz), "a", "-t7z", "-mx=5", "-mmt=on", str(archive), str(path)],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    ).returncode
    if rc != 0 or not archive.exists():
        return None
    mb = archive.stat().st_size / 1048576.0
    archive.unlink()
    return mb


def collect_tree_entries(
    src: Path,
    arc_prefix: str,
    exclude_top_dirs: set[str] = (),
    exclude_files: set[str] = (".mkdir.done",),
    exclude_top_files: set[str] = (),
) -> list[tuple[str, Path]]:
    entries: list[tuple[str, Path]] = []
    if not src.exists():
        return entries
    for root, dirs, files in os.walk(src):
        rel = Path(root).relative_to(src)
        is_top = rel == Path(".")
        if is_top and exclude_top_dirs:
            dirs[:] = sorted(d for d in dirs if d not in exclude_top_dirs)
        else:
            dirs.sort()
        for fname in sorted(files):
            if fname in exclude_files or (is_top and fname in exclude_top_files):
                continue
            full = Path(root) / fname
            arc = (Path(arc_prefix) / rel / fname).as_posix()
            entries.append((arc, full))
    return entries


def filter_root_manifest(src_manifest: Path, included_arcs: set[str]) -> bytes:
    lines: list[str] = []
    for raw in src_manifest.read_text(encoding="utf-8").splitlines():
        stripped = raw.strip()
        if not stripped or stripped.startswith("#"):
            lines.append(raw)
            continue
        parts = stripped.split()
        if len(parts) >= 2 and parts[0] == "manifest":
            if parts[1].replace("\\", "/") not in included_arcs:
                continue
        lines.append(raw)
    return ("\n".join(lines) + "\n").encode("utf-8")


def build_omnijar(src_bin: Path, omni_path: Path, out_dir: Path) -> int:
    """Pack MegaBrowser GRE/chrome resources into an uncompressed mmap-friendly omni.ja."""
    entries: list[tuple[str, Path]] = []

    greprefs = src_bin / "greprefs.js"
    if greprefs.is_file():
        entries.append(("greprefs.js", greprefs))

    # defaults/pref/*.js go into omni.ja (except channel-prefs.js per Preferences.cpp)
    pref_dir = src_bin / "defaults" / "pref"
    if pref_dir.is_dir():
        for arc, full in collect_tree_entries(pref_dir, "defaults/pref"):
            if full.name == "channel-prefs.js":
                copy_file(full, out_dir / "defaults" / "pref" / full.name)
            else:
                entries.append((arc, full))

    # chrome/ (only exclude top-level pdfjs/devtools/devtools-startup/icons so nested toolkit icons stay intact)
    chrome_entries = collect_tree_entries(
        src_bin / "chrome",
        "chrome",
        exclude_top_dirs={"pdfjs", "devtools", "devtools-startup", "icons"},
        exclude_files={".mkdir.done"},
        exclude_top_files={"pdfjs.manifest", "devtools.manifest", "devtools-startup.manifest"},
    )
    chrome_manifests = [e for e in chrome_entries if e[0].count("/") == 1 and e[0].endswith(".manifest")]
    chrome_rest = [e for e in chrome_entries if not (e[0].count("/") == 1 and e[0].endswith(".manifest"))]
    chrome_icons = src_bin / "chrome" / "icons"
    if chrome_icons.is_dir():
        copy_tree_filtered(chrome_icons, out_dir / "chrome" / "icons")

    # res/ (exclude platform-external top-level subdirs per OmniJarSubFormatter)
    res_entries = collect_tree_entries(
        src_bin / "res",
        "res",
        exclude_top_dirs={"cursors", "touchbar", "MainMenu.nib"},
    )
    for ext_res in ("cursors", "touchbar", "MainMenu.nib"):
        if (src_bin / "res" / ext_res).exists():
            copy_tree_filtered(src_bin / "res" / ext_res, out_dir / "res" / ext_res)

    modules_entries = collect_tree_entries(
        src_bin / "modules",
        "modules",
        exclude_top_dirs={"translations"},
    )
    moz_src_entries = collect_tree_entries(
        src_bin / "moz-src",
        "moz-src",
        exclude_top_dirs={"devtools"},
    )
    content_acc_entries = collect_tree_entries(
        src_bin / "contentaccessible",
        "contentaccessible",
    )
    actors_entries = collect_tree_entries(src_bin / "actors", "actors")
    l10n_entries = collect_tree_entries(src_bin / "localization", "localization")
    default_locale = src_bin / "default.locale"
    if default_locale.is_file():
        entries.append(("default.locale", default_locale))

    ordered = (
        entries
        + chrome_manifests
        + res_entries
        + chrome_rest
        + content_acc_entries
        + modules_entries
        + moz_src_entries
        + actors_entries
        + l10n_entries
    )
    included_arcs = {arc for arc, _ in ordered}

    manifest_bytes: bytes | None = None
    root_manifest = src_bin / "chrome.manifest"
    if root_manifest.is_file():
        manifest_bytes = filter_root_manifest(root_manifest, included_arcs)

    fixed_time = (2026, 1, 1, 0, 0, 0)
    brand_ftl_arc = "localization/en-US/branding/brand.ftl"
    brand_ftl_bytes = (
        b"-brand-shorter-name = MegaBrowser\n"
        b"-brand-short-name = MegaBrowser\n"
        b"-brand-shortcut-name = MegaBrowser\n"
        b"-brand-full-name = MegaBrowser\n"
        b"-brand-product-name = MegaBrowser\n"
        b"-vendor-short-name = Vibe Game Engine\n"
        b"trademarkInfo = { \" \" }\n"
    )
    count = 0
    with zipfile.ZipFile(omni_path, "w", compression=zipfile.ZIP_STORED, allowZip64=False) as zf:
        if manifest_bytes is not None:
            zi = zipfile.ZipInfo("chrome.manifest", date_time=fixed_time)
            zi.compress_type = zipfile.ZIP_STORED
            zi.external_attr = 0o644 << 16
            zf.writestr(zi, manifest_bytes)
            count += 1
        for arc, full in ordered:
            zi = zipfile.ZipInfo(arc, date_time=fixed_time)
            zi.compress_type = zipfile.ZIP_STORED
            zi.external_attr = 0o644 << 16
            zf.writestr(zi, full.read_bytes())
            count += 1
        if brand_ftl_arc not in included_arcs:
            zi = zipfile.ZipInfo(brand_ftl_arc, date_time=fixed_time)
            zi.compress_type = zipfile.ZIP_STORED
            zi.external_attr = 0o644 << 16
            zf.writestr(zi, brand_ftl_bytes)
            count += 1
    return count


def copy_nr_runtime(src_bin: Path, out_dir: Path, nr_kernels_dir: Path | None):
    nr_dll = src_bin / "magma_nr.dll"
    if not nr_dll.is_file():
        return
    nr_dst = out_dir / "extensions" / "magma-nr"
    copy_file(nr_dll, nr_dst / "magma_nr.dll")
    if nr_kernels_dir is None or not nr_kernels_dir.is_dir():
        return
    for sub, ext in (("shaders", ".spv"), ("ptx", ".ptx")):
        sub_src = nr_kernels_dir / sub
        if not sub_src.is_dir():
            continue
        for item in sorted(sub_src.iterdir()):
            if item.is_file() and item.suffix.lower() == ext:
                copy_file(item, nr_dst / "nr_kernels" / sub / item.name)


def package_profile(
    src_bin: Path,
    out_dir: Path,
    profile: str,
    measure_compressed: bool,
    use_omnijar: bool = True,
    nr_kernels_dir: Path | None = None,
):
    if out_dir.exists():
        shutil.rmtree(out_dir, ignore_errors=True)
    out_dir.mkdir(parents=True, exist_ok=True)

    pack_omni = profile == "megabrowser" and use_omnijar

    files = list(CORE_FILES)
    if not pack_omni:
        files += FLAT_RESOURCE_FILES
    if profile in ("bedrock-game", "megabrowser"):
        files += WEBGPU_DROPIN + RT_DROPIN
    if profile == "megabrowser":
        files += MEDIA_DROPIN + BROWSER_EXTRA

    for name in files:
        copy_file(src_bin / name, out_dir / name)

    if profile in ("bedrock-game", "megabrowser"):
        d3d12_src = src_bin / "D3D12" / "D3D12Core.dll"
        if not d3d12_src.is_file():
            dawn_dist = os.environ.get("DAWN_DIST_DIR", "")
            if dawn_dist:
                d3d12_src = Path(dawn_dist) / "Bin" / "D3D12" / "D3D12Core.dll"
        copy_file(d3d12_src, out_dir / "D3D12" / "D3D12Core.dll")

    vcrt_dir = find_vcrt_dir()
    if vcrt_dir:
        for dll in VCRT_DLLS:
            copy_file(vcrt_dir / dll, out_dir / dll)

    omni_entries = 0
    if pack_omni:
        try:
            omni_entries = build_omnijar(src_bin, out_dir / "omni.ja", out_dir)
        except OSError:
            omni_entries = -1
    else:
        # Minimal required runtime data
        copy_tree_filtered(src_bin / "res", out_dir / "res")
        copy_tree_filtered(src_bin / "defaults" / "pref", out_dir / "defaults" / "pref")

    if profile == "megabrowser":
        if not pack_omni:
            copy_tree_filtered(
                src_bin / "chrome",
                out_dir / "chrome",
                exclude_dirs={"pdfjs", "devtools", "devtools-startup"},
            )
            copy_tree_filtered(src_bin / "modules", out_dir / "modules", exclude_dirs={"translations"})
            copy_tree_filtered(src_bin / "moz-src", out_dir / "moz-src", exclude_dirs={"devtools"})
            copy_tree_filtered(src_bin / "contentaccessible", out_dir / "contentaccessible")
            copy_tree_filtered(src_bin / "actors", out_dir / "actors")
            copy_tree_filtered(src_bin / "localization", out_dir / "localization")
            copy_file(src_bin / "default.locale", out_dir / "default.locale")

        repo_root = Path(__file__).resolve().parent.parent
        host_dir = repo_root / "host"
        copy_file(host_dir / "MegaBrowser.exe", out_dir / "MegaBrowser.exe")
        devtools_src = repo_root / "node_modules" / "chii" / "public" / "front_end"
        if devtools_src.is_dir():
            devtools_dst = out_dir / "devtools"
            keep_locales = {"en-US.json", "ru.json"}
            skip_dirs = {"legacy_test_runner"}
            skip_files = {"Tests.js", "integration_test_runner.html"}
            for root, dirs, filenames in os.walk(devtools_src):
                dirs[:] = [d for d in dirs if d not in skip_dirs]
                rpath = Path(root)
                rel_dir = rpath.relative_to(devtools_src)
                in_locales = rel_dir.name == "locales"
                for fn in filenames:
                    if fn in skip_files or fn.endswith(".map") or (in_locales and fn not in keep_locales):
                        continue
                    copy_file(rpath / fn, devtools_dst / rel_dir / fn)
        copy_file(host_dir / "vge_bedrock.dll", out_dir / "vge_bedrock.dll")
        copy_tree_filtered(repo_root / "dist", out_dir / "dist")
        copy_nr_runtime(src_bin, out_dir, nr_kernels_dir)

        app_ini = out_dir / "application.ini"
        if app_ini.is_file():
            ini_lines = []
            for ln in app_ini.read_text(encoding="utf-8", errors="replace").splitlines():
                if ln.startswith("Vendor="):
                    ini_lines.append("Vendor=Vibe Game Engine")
                elif ln.startswith("Name="):
                    ini_lines.append("Name=MegaBrowser")
                elif ln.startswith("RemotingName="):
                    ini_lines.append("RemotingName=megabrowser")
                elif ln.startswith("CodeName="):
                    continue
                elif ln.startswith("Profile="):
                    ini_lines.append("Profile=MegaBrowser")
                else:
                    ini_lines.append(ln)
            app_ini.write_text("\n".join(ini_lines) + "\n", encoding="utf-8")

        old_rt = out_dir / "VgeBedrockTest.exe"
        new_rt = out_dir / "MegaBrowserRuntime.exe"
        if old_rt.exists():
            try:
                if new_rt.exists():
                    new_rt.unlink()
                old_rt.rename(new_rt)
            except OSError:
                copy_file(old_rt, new_rt)

        copy_file(repo_root / "tests" / "neural-rendering-demo.html", out_dir / "neural-rendering-demo.html")
        dep_list = out_dir / "dependentlibs.list"
        if dep_list.exists():
            lines = [ln.strip() for ln in dep_list.read_text(encoding="utf-8").splitlines() if ln.strip()]
            changed = False
            for preload_dll in ("lgpllibs.dll", "gkcodecs.dll"):
                if (out_dir / preload_dll).exists() and preload_dll not in lines:
                    idx = lines.index("xul.dll") if "xul.dll" in lines else len(lines)
                    lines.insert(idx, preload_dll)
                    changed = True
            if changed:
                dep_list.write_text("\n".join(lines) + "\n", encoding="utf-8")

        packer = host_dir / "fsapp_pack.exe"
        icon = host_dir / "megabrowser.ico"
        if packer.exists() and icon.exists():
            for child_exe, desc in (
                ("MegaBrowserRuntime.exe", "MegaBrowser Runtime"),
                ("plugin-container.exe", "MegaBrowser Web Content"),
            ):
                target = out_dir / child_exe
                if target.exists():
                    subprocess.run(
                        [
                            str(packer),
                            f"--exe={target}",
                            f"--out={target}",
                            f"--icon={icon}",
                            "--name=MegaBrowser",
                            f"--description={desc}",
                            "--company=Vibe Game Engine",
                            "--version=0.1.0.0",
                            "--copyright=Copyright (c) 2026 Vibe Game Engine",
                        ],
                        check=False,
                        stdout=subprocess.DEVNULL,
                    )
    else:
        # Slim Bedrock: only chrome/toolkit/res + chrome/en-US + chrome.manifest (UA styles & strings)
        copy_file(src_bin / "chrome" / "chrome.manifest", out_dir / "chrome" / "chrome.manifest")
        copy_file(src_bin / "chrome" / "toolkit.manifest", out_dir / "chrome" / "toolkit.manifest")
        copy_file(src_bin / "chrome" / "en-US.manifest", out_dir / "chrome" / "en-US.manifest")
        copy_tree_filtered(src_bin / "chrome" / "toolkit" / "res", out_dir / "chrome" / "toolkit" / "res")
        copy_tree_filtered(src_bin / "chrome" / "toolkit" / "skin", out_dir / "chrome" / "toolkit" / "skin")
        copy_tree_filtered(
            src_bin / "chrome" / "toolkit" / "content" / "global",
            out_dir / "chrome" / "toolkit" / "content" / "global",
            exclude_dirs={"certviewer", "aboutGlean", "aboutTelemetry", "aboutProcesses", "aboutMemory"},
        )
        copy_tree_filtered(src_bin / "chrome" / "en-US", out_dir / "chrome" / "en-US")
        # Keep only tiny core JS modules required by XPCOM/ServiceWorker startup (~2 MB)
        copy_tree_filtered(
            src_bin / "modules",
            out_dir / "modules",
            exclude_dirs={
                "translations",
                "addons",
                "services-sync",
                "services-settings",
                "places",
                "passwordmgr",
                "formautofill",
                "ml",
                "nimbus",
                "normandy",
                "backgroundtasks",
                "sessionstore",
                "uniffi",
            },
        )

    raw_mb = dir_size_mb(out_dir)
    n_files = sum(1 for p in out_dir.rglob("*") if p.is_file())
    comp = zstd_size_mb(out_dir) if measure_compressed else None
    comp_str = f" | 7z(LZMA2)={comp:.2f} MB" if comp is not None else ""
    omni_str = f" | omni.ja={omni_entries} entries" if omni_entries else ""
    print(f"[{profile:<12}] {raw_mb:6.2f} MB uncompressed ({n_files} files){omni_str}{comp_str} -> {out_dir}")


def main():
    repo_root = Path(__file__).resolve().parent.parent
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", default=os.environ.get("MAGMA_BIN_DIR", str(repo_root / "runtime" / "bin")))
    ap.add_argument("--out", default=str(repo_root / "build"))
    ap.add_argument("--compress", action="store_true")
    ap.add_argument("--flat", action="store_true", help="Disable omni.ja packing for megabrowser")
    ap.add_argument(
        "--nr-kernels",
        default=os.environ.get("MAGMA_NR_KERNELS_DIR", ""),
        help="Optional directory containing nr_kernels/shaders/*.spv and ptx/*.ptx",
    )
    ap.add_argument(
        "--profiles",
        nargs="+",
        default=["megabrowser"],
        choices=["bedrock-ui", "bedrock-game", "megabrowser"],
    )
    args = ap.parse_args()

    src_bin = Path(args.src)
    out_root = Path(args.out)
    nr_kernels_dir = Path(args.nr_kernels) if args.nr_kernels.strip() else None
    for prof in args.profiles:
        package_profile(
            src_bin,
            out_root / prof,
            prof,
            args.compress,
            use_omnijar=not args.flat,
            nr_kernels_dir=nr_kernels_dir,
        )


if __name__ == "__main__":
    main()
