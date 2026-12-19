#!/usr/bin/env python3
"""Verify Milestone 3A: Windows Sandbox Broker, Shared GPU process (plugin-container.exe),
WebGPU/WebGL2 in GPU process, and WebRender shader disk cache (ProfDS)."""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

BIN_DIR = Path(sys.argv[1] if len(sys.argv) > 1 else r"C:\Projects\gecko-obj-bedrock-dev\dist\bin")
HOST = BIN_DIR / "VgeBedrockTest.exe"
CHECK_HTML = Path(__file__).resolve().parent / "dropin-check.html"
WGPU_HTML = Path(__file__).resolve().parent / "webgpu-compute-check.html"


def list_plugin_containers() -> list[tuple[int, str]]:
    ps = (
        "Get-CimInstance Win32_Process -Filter \"Name='plugin-container.exe'\" | "
        "ForEach-Object { \"$($_.ProcessId)|$($_.CommandLine)\" }"
    )
    out = subprocess.check_output(["powershell", "-NoProfile", "-Command", ps], text=True, errors="replace")
    res = []
    for line in out.splitlines():
        if "|" in line:
            pid_s, cmd = line.split("|", 1)
            res.append((int(pid_s), cmd))
    return res


def run_test(label: str, extra_args: list[str], html: Path, profile_dir: Path, watch_children: bool = False):
    env = dict(os.environ)
    env["VGE_PROFILE_DIR"] = str(profile_dir)
    env["VGE_PREFS"] = "widget.windows.window_occlusion_tracking.enabled=false;dom.allow_scripts_to_close_windows=true"
    cmd = [str(HOST)] + extra_args + ["--window", html.as_uri()]
    proc = subprocess.Popen(
        cmd,
        cwd=str(BIN_DIR),
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    children_seen = []
    if watch_children:
        deadline = time.time() + 15
        while proc.poll() is None and time.time() < deadline:
            pcs = list_plugin_containers()
            if pcs:
                children_seen = pcs
                break
            time.sleep(0.2)
    try:
        out, err = proc.communicate(timeout=20)
    except subprocess.TimeoutExpired:
        proc.kill()
        out, err = proc.communicate()
    full = out + "\n" + err
    print(f"=== [{label}] rc={proc.returncode} ===")
    for line in full.splitlines():
        if any(k in line for k in ("stage:", "DROPIN_RESULT:", "shader-cache", "vge crash:", "GPUProcess", "Sandbox", "PASS", "FAIL", "WGPU")):
            print(" ", line)
    if children_seen:
        print(f"  plugin-container.exe seen ({len(children_seen)}):")
        for pid, c in children_seen:
            print(f"    PID={pid}: {c[:160]}")
    return proc.returncode, full, children_seen


def main() -> int:
    tmp = Path(tempfile.mkdtemp(prefix="mb-e10s-test-"))
    try:
        # 1) Single-process Bedrock mode: verify shader disk cache works!
        prof_sp = tmp / "prof-sp"
        rc1, out1, _ = run_test("SINGLE_PROCESS_SHADER_CACHE", ["--single-process"], CHECK_HTML, prof_sp)
        assert rc1 == 0, f"Single-process failed rc={rc1}\n{out1[-1500:]}"
        assert "Shader disk cache is not supported" not in out1, "Shader disk cache STILL unsupported!"
        shader_dir1 = prof_sp / "shader-cache"
        shader_files1 = list(shader_dir1.rglob("*")) if shader_dir1.exists() else []
        print(f"  Single-process shader-cache files: {len(shader_files1)} in {shader_dir1}")

        # 2) e10s + Windows Sandbox + Shared GPU process!
        prof_e10s = tmp / "prof-e10s"
        rc2, out2, children = run_test("E10S_GPU_SANDBOX", ["--e10s"], CHECK_HTML, prof_e10s, watch_children=True)
        assert "stage: sandbox broker ready" in out2, f"Sandbox broker not initialized!\n{out2[-1500:]}"
        assert "stage: e10s gpu-process mode" in out2, f"e10s GPU mode not active!\n{out2[-1500:]}"
        assert "Shader disk cache is not supported" not in out2, "Shader disk cache unsupported in e10s!"
        assert rc2 == 0, f"e10s dropin-check failed rc={rc2}\n{out2[-2000:]}"
        assert '"hasGpu":true' in out2 and '"gpuDevice":true' in out2, f"WebGPU failed in e10s GPU process!\n{out2[-1500:]}"
        assert '"webgl2":true' in out2, f"WebGL2 failed in e10s GPU process!\n{out2[-1500:]}"
        assert '"intlOk":true' in out2, f"Shared ICU Intl failed in e10s!\n{out2[-1500:]}"
        shader_dir2 = prof_e10s / "shader-cache"
        shader_files2 = list(shader_dir2.rglob("*")) if shader_dir2.exists() else []
        print(f"  e10s shader-cache files: {len(shader_files2)} in {shader_dir2}")
        assert len(shader_files2) > 0, f"No shader-cache files written in {shader_dir2}!"

        # 3) WebGPU compute + render through sandboxed GPU process!
        rc3, out3, children3 = run_test("E10S_WEBGPU_COMPUTE", ["--e10s"], WGPU_HTML, prof_e10s, watch_children=True)
        assert rc3 == 0, f"e10s WebGPU compute failed rc={rc3}\n{out3[-2000:]}"
        assert len(children) > 0 or len(children3) > 0, "Expected plugin-container.exe GPU process to spawn!"

        print("\nALL E10S + GPU PROCESS + WINDOWS SANDBOX + SHADER CACHE TESTS PASSED!")
        return 0
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
