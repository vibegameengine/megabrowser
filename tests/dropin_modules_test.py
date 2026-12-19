#!/usr/bin/env python3
"""Verify Magma drop-in DLL modularity without recompilation (headed on WinSta0\\Default)."""
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

BIN_DIR = Path(sys.argv[1] if len(sys.argv) > 1 else r"C:\Projects\gecko-obj-bedrock-dev\dist\bin")
HOST = BIN_DIR / "VgeBedrockTest.exe"
CHECK_HTML = Path(__file__).resolve().parent / "dropin-check.html"
DROPIN_FILES = [
    "magma_webgpu.dll",
    "dxcompiler.dll",
    "gkcodecs.dll",
    "lgpllibs.dll",
    "mozavcodec.dll",
    "mozavutil.dll",
]


def run_check(label: str) -> dict:
    env = dict(os.environ)
    env.pop("VGE_PROFILE_DIR", None)
    url = CHECK_HTML.as_uri()
    proc = subprocess.Popen(
        [str(HOST), "--window", url],
        cwd=str(BIN_DIR),
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    lines = []
    result = None
    import time as _time
    deadline = _time.time() + 20.0
    assert proc.stdout is not None
    while _time.time() < deadline:
        line = proc.stdout.readline()
        if not line:
            if proc.poll() is not None:
                break
            _time.sleep(0.05)
            continue
        lines.append(line)
        if "DROPIN_RESULT:" in line:
            payload = line.split("DROPIN_RESULT:", 1)[1].strip()
            if payload.endswith('"') and not payload.endswith('\\"'):
                payload = payload[:-1]
            if '\\"' in payload:
                payload = payload.replace('\\"', '"')
            start = payload.find("{")
            end = payload.rfind("}")
            if start >= 0 and end > start:
                result = json.loads(payload[start : end + 1])
                break
    if proc.poll() is None:
        proc.terminate()
        try:
            proc.wait(timeout=3)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait(timeout=3)
    full = "".join(lines)
    print(f"[{label}] rc={proc.returncode} result={result}")
    if result is None:
        print(full[-2000:])
        raise AssertionError(f"{label}: no DROPIN_RESULT (rc={proc.returncode})")
    return result


def main() -> int:
    # 1) Full drop-in modules present
    full_res = run_check("WITH_DROPINS")
    assert full_res["hasGpu"] is True, f"Expected navigator.gpu with magma_webgpu.dll: {full_res}"
    assert full_res.get("gpuDevice") is True, f"Expected WebGPU device: {full_res}"
    assert full_res["intlOk"] is True, f"Expected shared ICU Intl OK: {full_res}"
    assert full_res["mediaProbeOk"] is True, f"Expected media probe OK: {full_res}"
    assert full_res["canVp9"] != "", f"Expected VP9 supported with gkcodecs.dll: {full_res}"
    assert full_res["webgl2"] is True, f"Expected WebGL2 OK: {full_res}"

    # 2) Remove 48+ MB of drop-in DLLs WITHOUT recompiling xul.dll!
    stash = BIN_DIR / "_dropin_stash"
    stash.mkdir(exist_ok=True)
    moved = []
    removed_bytes = 0
    try:
        for name in DROPIN_FILES:
            src = BIN_DIR / name
            if src.exists():
                removed_bytes += src.stat().st_size
                shutil.move(str(src), str(stash / name))
                moved.append(name)
        print(f"Removed {len(moved)} drop-in DLLs ({removed_bytes / 1048576:.2f} MB) with ZERO recompilation: {moved}")

        slim_res = run_check("WITHOUT_DROPINS")
        assert slim_res["hasGpu"] is False, f"Expected navigator.gpu === undefined without magma_webgpu.dll: {slim_res}"
        assert slim_res["intlOk"] is True, f"Expected shared ICU Intl OK without dropins: {slim_res}"
        assert slim_res["mediaProbeOk"] is True, f"Expected media probe no crash without gkcodecs/lgpllibs: {slim_res}"
        assert slim_res["canOgg"] == "", f"Expected Ogg unavailable without gkcodecs.dll: {slim_res}"
        assert slim_res["canMp4"] != "", f"Expected WMF H.264 MP4 STILL available without gkcodecs.dll: {slim_res}"
        assert slim_res["webgl2"] is True, f"Expected WebGL2 STILL OK without dropins: {slim_res}"
    finally:
        for name in moved:
            src = stash / name
            if src.exists():
                shutil.move(str(src), str(BIN_DIR / name))
        if stash.exists() and not any(stash.iterdir()):
            stash.rmdir()

    print("ALL DROP-IN MODULE TESTS PASSED!")
    return 0


if __name__ == "__main__":
    sys.exit(main())
