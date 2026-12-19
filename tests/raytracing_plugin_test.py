#!/usr/bin/env python3
"""Verify Magma Native Hardware Ray Tracing (DXR 1.1 magma_rt.dll) drop-in plugin."""
import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

BIN_DIR = Path(sys.argv[1] if len(sys.argv) > 1 else r"C:\Projects\gecko-obj-bedrock-dev\dist\bin")
HOST = BIN_DIR / "VgeBedrockTest.exe"
CHECK_HTML = Path(__file__).resolve().parent / "webgpu-rayquery-check.html"
RT_DLL = BIN_DIR / "magma_rt.dll"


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
    deadline = time.time() + 25.0
    assert proc.stdout is not None
    while time.time() < deadline:
        line = proc.stdout.readline()
        if not line:
            if proc.poll() is not None:
                break
            time.sleep(0.05)
            continue
        lines.append(line)
        if "RAYQUERY_RESULT:" in line:
            text = line.strip()
            if text.startswith("console.log: "):
                try:
                    text = json.loads(text[len("console.log: "):])
                except json.JSONDecodeError:
                    pass
            payload = text.split("RAYQUERY_RESULT:", 1)[1].strip()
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
        print(full[-3000:])
        raise AssertionError(f"{label}: no RAYQUERY_RESULT (rc={proc.returncode})")
    return result


def main() -> int:
    assert RT_DLL.exists(), f"Expected magma_rt.dll at {RT_DLL}"
    rt_size_kb = RT_DLL.stat().st_size / 1024.0
    print(f"Found {RT_DLL} ({rt_size_kb:.1f} KB)")

    # Case A: WITH magma_rt.dll present -> DXR 1.1 RayQuery enabled & verified on GPU
    res_with = run_check("WITH_MAGMA_RT")
    assert res_with["hasGpu"] is True, f"Expected navigator.gpu: {res_with}"
    assert res_with["baseComputeOk"] is True, f"Expected base compute OK: {res_with}"
    assert res_with["hasRayQuery"] is True, f"Expected ray-query feature WITH magma_rt.dll: {res_with}"
    assert res_with["rtOk"] is True, f"Expected hardware DXR 1.1 ray query PASS: {res_with}"

    # Case B: WITHOUT magma_rt.dll (zero recompile) -> ray-query absent, base WebGPU works
    stash = BIN_DIR / "_rt_stash"
    stash.mkdir(exist_ok=True)
    stashed = stash / "magma_rt.dll"
    try:
        shutil.move(str(RT_DLL), str(stashed))
        print("Moved magma_rt.dll aside (zero recompile)")
        res_without = run_check("WITHOUT_MAGMA_RT")
        assert res_without["hasGpu"] is True, f"Expected navigator.gpu without magma_rt.dll: {res_without}"
        assert res_without["baseComputeOk"] is True, f"Expected base compute OK without magma_rt.dll: {res_without}"
        assert res_without["hasRayQuery"] is False, f"Expected ray-query ABSENT without magma_rt.dll: {res_without}"
    finally:
        if stashed.exists():
            shutil.move(str(stashed), str(RT_DLL))
        try:
            stash.rmdir()
        except OSError:
            pass

    print("ALL MAGMA RAY TRACING PLUGIN CHECKS PASSED")
    return 0


if __name__ == "__main__":
    sys.exit(main())
