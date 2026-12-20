#!/usr/bin/env python3
"""Build the Windows per-user Inno Setup installer for MegaBrowser."""
import argparse
import os
import shutil
import subprocess
import sys
from pathlib import Path

SIGN_TARGETS = (
    "MegaBrowser.exe",
    "MegaBrowserRuntime.exe",
    "plugin-container.exe",
    "vge_bedrock.dll",
    "xul.dll",
)


def find_iscc(explicit: str | None) -> Path | None:
    if explicit:
        p = Path(explicit)
        return p if p.is_file() else None
    found = shutil.which("ISCC.exe") or shutil.which("iscc")
    if found:
        return Path(found)
    candidates = [
        Path(os.environ.get("LOCALAPPDATA", "")) / "Programs" / "Inno Setup 6" / "ISCC.exe",
        Path(r"C:\Program Files (x86)\Inno Setup 6\ISCC.exe"),
        Path(r"C:\Program Files\Inno Setup 6\ISCC.exe"),
    ]
    for cand in candidates:
        if cand.is_file():
            return cand
    return None


def sign_binaries(src_dir: Path, sign_cmd: str):
    for rel in SIGN_TARGETS:
        target = src_dir / rel
        if not target.is_file():
            continue
        cmd = sign_cmd.replace("$f", f'"{target}"')
        print(f"[sign] {target.name}")
        rc = subprocess.run(cmd, shell=True).returncode
        if rc != 0:
            raise RuntimeError(f"Signing failed for {target} (exit {rc})")


def main() -> int:
    repo_root = Path(__file__).resolve().parent.parent
    ap = argparse.ArgumentParser(description="Build MegaBrowser Windows Inno Setup installer")
    ap.add_argument(
        "--src",
        default=str(Path(__file__).resolve().parent.parent / "build" / "megabrowser"),
        help="Packaged megabrowser directory",
    )
    ap.add_argument(
        "--out",
        default=str(repo_root / "build" / "release"),
        help="Output directory for setup exe",
    )
    ap.add_argument("--version", default="0.1.0", help="Semantic version (X.Y.Z)")
    ap.add_argument("--iscc", default=None, help="Explicit path to ISCC.exe")
    ap.add_argument(
        "--sign-cmd",
        default=os.environ.get("MEGABROWSER_SIGN_CMD", ""),
        help="Optional signing command template using $f for file path (e.g. 'signtool sign ... $f')",
    )
    args = ap.parse_args()

    src_dir = Path(args.src).resolve()
    out_dir = Path(args.out).resolve()
    iss_file = repo_root / "installer" / "MegaBrowser.iss"

    required = ["MegaBrowser.exe", "MegaBrowserRuntime.exe", "xul.dll", "dist/index.html"]
    missing = [r for r in required if not (src_dir / r).is_file()]
    if missing:
        print(f"ERROR: Missing required files in {src_dir}: {', '.join(missing)}", file=sys.stderr)
        return 2

    iscc = find_iscc(args.iscc)
    if not iscc:
        print("ERROR: Inno Setup compiler (ISCC.exe) not found. Install via: winget install JRSoftware.InnoSetup", file=sys.stderr)
        return 2

    out_dir.mkdir(parents=True, exist_ok=True)
    out_base = f"MegaBrowser-{args.version}-win-x64-setup"

    file_ver = args.version.split("-", 1)[0].split("+", 1)[0]
    parts = [p for p in file_ver.split(".") if p.isdigit()]
    while len(parts) < 4:
        parts.append("0")
    numeric_ver = ".".join(parts[:4])

    cmd = [
        str(iscc),
        f"/DMyAppVersion={args.version}",
        f"/DMyAppFileVersion={numeric_ver}",
        f"/DMySourceDir={src_dir}",
        f"/DMyOutputDir={out_dir}",
        f"/DMyOutputBaseFilename={out_base}",
    ]

    if args.sign_cmd.strip():
        sign_binaries(src_dir, args.sign_cmd.strip())
        cmd.append("/DMySignTool=1")
        cmd.append(f"/Smegabrowser={args.sign_cmd.strip()}")

    cmd.append(str(iss_file))
    print(f"[iscc] Building {out_base}.exe from {src_dir} ...")
    rc = subprocess.run(cmd, cwd=str(repo_root)).returncode
    if rc != 0:
        return rc

    exe_path = out_dir / f"{out_base}.exe"
    if not exe_path.is_file():
        print(f"ERROR: Expected installer not found at {exe_path}", file=sys.stderr)
        return 1

    mb = exe_path.stat().st_size / 1048576.0
    print(f"[ok] {exe_path} ({mb:.2f} MB)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
