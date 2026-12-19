#!/usr/bin/env python3
"""Real-world site & Megabrowser smoke test suite (headed on WinSta0\\Default)."""
import argparse
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HOST = Path(os.environ.get("VGE_HOST", r"C:\Projects\gecko-obj-bedrock\dist\bin\VgeBedrockTest.exe"))
DEFAULT_PROFILE = Path(os.environ.get("LOCALAPPDATA", "")) / "Megabrowser" / "profiles" / "default"

SITES = [
    ("youtube-shorts", "https://www.youtube.com/shorts", 18, True),
    ("youtube-home", "https://www.youtube.com/", 15, True),
    ("github", "https://github.com/torvalds/linux", 12, False),
    ("wikipedia", "https://en.wikipedia.org/wiki/WebAssembly", 10, False),
    ("mdn", "https://developer.mozilla.org/en-US/docs/Web/JavaScript", 12, False),
]


def run_site(name: str, url: str, seconds: int, profile_dir: Path | None) -> tuple[bool, str]:
    env = dict(os.environ)
    env["VGE_PREFS"] = "widget.windows.window_occlusion_tracking.enabled=false"
    if profile_dir and profile_dir.exists():
        env["VGE_PROFILE_DIR"] = str(profile_dir)
    else:
        env.pop("VGE_PROFILE_DIR", None)

    proc = subprocess.Popen(
        [str(HOST), "--window", url],
        cwd=str(HOST.parent),
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    timed_out = False
    try:
        stdout, stderr = proc.communicate(timeout=seconds)
    except subprocess.TimeoutExpired:
        timed_out = True
        proc.kill()
        stdout, stderr = proc.communicate()

    combined = stdout + "\n" + stderr
    crash_markers = ("vge crash:", "Fatal error", "V8_Fatal", "Hit MOZ_CRASH", "Assertion failure")
    crashed = any(m in combined for m in crash_markers) or (not timed_out and proc.returncode not in (0, None))
    title = ""
    for line in stdout.splitlines():
        if "stage: window page loaded, title:" in line:
            title = line.split("title:", 1)[1].strip()
    if crashed:
        err_lines = [
            l for l in combined.splitlines()
            if any(k in l for k in crash_markers + ("#01:", "#02:", "#03:", "#04:"))
        ]
        return False, f"CRASH (rc={proc.returncode}): " + " | ".join(err_lines[:5])
    if not title:
        return False, f"NO_LOAD (timed_out={timed_out}, rc={proc.returncode})"
    return True, f"OK (title={title[:60]!r}, survived={seconds}s)"


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--only", default="", help="Comma-separated site names to run")
    args = parser.parse_args()
    only = {s.strip() for s in args.only.split(",") if s.strip()}

    tmp_profile = None
    if DEFAULT_PROFILE.exists():
        tmp_profile = Path(tempfile.mkdtemp(prefix="mb-smoke-prof-"))
        shutil.copytree(DEFAULT_PROFILE, tmp_profile / "default")
        cloned = tmp_profile / "default"
    else:
        cloned = None

    failed = []
    try:
        for name, url, secs, use_prof in SITES:
            if only and name not in only:
                continue
            ok, msg = run_site(name, url, secs, cloned if use_prof else None)
            tag = "PASS" if ok else "FAIL"
            print(f"[{tag}] {name:16s} -> {msg}", flush=True)
            if not ok:
                failed.append(name)
    finally:
        if tmp_profile and tmp_profile.exists():
            shutil.rmtree(tmp_profile, ignore_errors=True)

    print(f"\nSUMMARY: {len(SITES) - len(failed)}/{len(SITES)} PASSED (failed={failed})", flush=True)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
