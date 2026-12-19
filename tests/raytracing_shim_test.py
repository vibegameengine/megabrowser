#!/usr/bin/env python3
"""Verify Magma Software BVH Compute Shim works identically to hardware DXR 1.1 even WITHOUT magma_rt.dll."""
import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

BIN_DIR = Path(sys.argv[1] if len(sys.argv) > 1 else r"C:\Projects\gecko-obj-bedrock-dev\dist\bin")
HOST = BIN_DIR / "VgeBedrockTest.exe"
CHECK_HTML = Path(__file__).resolve().parent / "webgpu-rayquery-shim-check.html"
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
        if "SHIM_RESULT:" in line:
            text = line.strip()
            if text.startswith("console.log: "):
                try:
                    text = json.loads(text[len("console.log: "):])
                except json.JSONDecodeError:
                    pass
            payload = text.split("SHIM_RESULT:", 1)[1].strip()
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
    print(f"[{label}] rc={proc.returncode} result={result}")
    if result is None:
        print("".join(lines)[-3000:])
        raise AssertionError(f"{label}: no SHIM_RESULT (rc={proc.returncode})")
    return result


def main() -> int:
    stash = BIN_DIR / "_rt_shim_stash"
    stash.mkdir(exist_ok=True)
    stashed = stash / "magma_rt.dll"
    moved = False
    try:
        if RT_DLL.exists():
            shutil.move(str(RT_DLL), str(stashed))
            moved = True
        res = run_check("SOFTWARE_BVH_NO_RT_DLL")
        assert res["hasGpu"] is True, f"Expected WebGPU: {res}"
        assert res["hasNativeRayQuery"] is False, f"Expected native ray-query absent without magma_rt.dll: {res}"
        assert res["shimMode"] == "software-bvh", f"Expected software-bvh mode: {res}"
        assert res["rtOk"] is True, f"Expected software BVH ray query PASS: {res}"
        print("SOFTWARE BVH RT SHIM TEST PASSED")
        return 0
    finally:
        if moved and stashed.exists():
            shutil.move(str(stashed), str(RT_DLL))
        try:
            stash.rmdir()
        except OSError:
            pass


if __name__ == "__main__":
    sys.exit(main())
