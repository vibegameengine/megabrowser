#!/usr/bin/env python3
"""Comprehensive Magma / Megabrowser test runner (headed on WinSta0\\Default).

Suites:
  bindings  - DOM/JS/V8 binding correctness checks (11 tests)
  gc        - GC, cycles, unhandled rejections, cached slots, strings (4 stands)
  proxy     - WindowProxy & cross-compartment/cross-origin checks (HTTP)
  webgl     - WebGL1 + WebGL2 correctness + texupload stress
  webgpu    - WebGPU compute, render, renderpass-check, writebuffer-check, loop
  sites     - Real-world sites: YouTube Shorts/Watch/Home, GitHub, Wikipedia, MDN
"""
import argparse
import ctypes
from ctypes import wintypes
import functools
import http.server
import os
import re
import shutil
import socketserver
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

def default_host() -> Path:
    if "VGE_HOST" in os.environ:
        return Path(os.environ["VGE_HOST"])
    for cand in (
        Path(r"C:\Projects\gecko-obj-bedrock-dev\dist\bin\VgeBedrockTest.exe"),
        Path(r"C:\Projects\gecko-obj-bedrock\dist\bin\VgeBedrockTest.exe"),
    ):
        if cand.exists():
            return cand
    return Path(r"C:\Projects\gecko-obj-bedrock-dev\dist\bin\VgeBedrockTest.exe")

HOST = default_host()
BEDROCK_TEST = Path(r"C:\projects\gecko\vge\bedrock\test")
BEDROCK_STANDS = Path(r"C:\projects\gecko\vge\bedrock\tests\stands")
LOCAL_TESTS = Path(__file__).resolve().parent
DEFAULT_PROFILE = Path(os.environ.get("LOCALAPPDATA", "")) / "Megabrowser" / "profiles" / "default"

CRASH_MARKERS = ("vge crash:", "Fatal error", "V8_Fatal", "Hit MOZ_CRASH", "Assertion failure")


def start_http_server(root: Path, port: int):
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(root))
    handler.log_message = lambda *args, **kwargs: None

    class ReuseTCPServer(socketserver.ThreadingMixIn, socketserver.TCPServer):
        allow_reuse_address = True
        daemon_threads = True

    srv = ReuseTCPServer(("127.0.0.1", port), handler)
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    return srv


def run_page(url: str, seconds: int, profile_dir: Path | None = None, extra_prefs: str = "") -> tuple[int | None, bool, str]:
    env = dict(os.environ)
    prefs = "widget.windows.window_occlusion_tracking.enabled=false;dom.allow_scripts_to_close_windows=true"
    if extra_prefs:
        prefs += ";" + extra_prefs
    env["VGE_PREFS"] = prefs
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
    return proc.returncode, timed_out, stdout + "\n" + stderr


def has_crash(output: str, rc: int | None, timed_out: bool) -> str | None:
    if any(m in output for m in CRASH_MARKERS) or (not timed_out and rc not in (0, None)):
        lines = [
            l.strip() for l in output.splitlines()
            if any(k in l for k in CRASH_MARKERS + ("#01:", "#02:", "#03:", "#04:"))
        ]
        return f"CRASH (rc={rc}): " + " | ".join(lines[:4])
    return None


def file_uri(path: Path) -> str:
    return path.resolve().as_uri()


def check_bindings() -> list[tuple[str, bool, str]]:
    cases = [
        ("subsystems", BEDROCK_TEST / "subsystems.html", 12, '"subsystem" "indexedDB" "ok"', ('"FAILED"',)),
        ("accessor-template", BEDROCK_TEST / "accessor-template-check.html", 10, "accessorcheck done", ("FAIL",)),
        ("callback", BEDROCK_TEST / "callback-check.html", 10, "cbcheck done", ("FAIL",)),
        ("coercion", BEDROCK_TEST / "coercion-check.html", 10, "cocheck done", ("FAIL",)),
        ("document-proxy", BEDROCK_TEST / "document-proxy-check.html", 10, "dpcheck done", ("FAIL",)),
        ("unforgeable", BEDROCK_TEST / "unforgeable-check.html", 10, "ufcheck done", ("FAIL",)),
        ("expando-readonly", BEDROCK_TEST / "expando-readonly-check.html", 10, "erocheck done", ("throws",)),
        ("form-store-ic", BEDROCK_TEST / "form-store-ic-check.html", 10, "fsic done", ("throws@",)),
        ("window-globals", BEDROCK_TEST / "window-globals-check.html", 10, "wgcheck done", ()),
        ("window-slot-getter", BEDROCK_TEST / "window-slot-getter-check.html", 10, "wscheck done", ()),
        ("layout-smoke", BEDROCK_TEST / "layout-smoke.html", 12, "stage: window page loaded", ("FAIL",)),
    ]
    out = []
    for name, path, secs, done_marker, bad_tokens in cases:
        rc, to, text = run_page(file_uri(path), secs)
        crash = has_crash(text, rc, to)
        if crash:
            out.append((name, False, crash))
            continue
        if done_marker not in text:
            out.append((name, False, f"missing marker {done_marker!r}"))
            continue
        bad = [l.strip() for l in text.splitlines() if any(b in l for b in bad_tokens) and "PASS" not in l and "reference-error" not in l]
        if bad:
            out.append((name, False, f"bad output: {bad[0][:100]}"))
        else:
            out.append((name, True, f"OK ({done_marker})"))
    return out


def check_gc() -> list[tuple[str, bool, str]]:
    cases = [
        ("dom-cycles", BEDROCK_STANDS / "dom-cycles.html", 10, None),
        ("unhandled-rejections", BEDROCK_STANDS / "unhandled-rejections.html", 10, None),
        ("cached-slot-wrappers", BEDROCK_STANDS / "cached-slot-wrappers.html", 10, "cached-slot failure"),
        ("string-crossings", BEDROCK_STANDS / "string-crossings.html", 10, None),
    ]
    out = []
    for name, path, secs, fail_marker in cases:
        rc, to, text = run_page(file_uri(path), secs)
        crash = has_crash(text, rc, to)
        if crash:
            out.append((name, False, crash))
        elif fail_marker and fail_marker in text:
            out.append((name, False, f"detected {fail_marker}"))
        elif "stage: window page loaded" not in text:
            out.append((name, False, "page did not load"))
        else:
            out.append((name, True, f"OK (survived {secs}s under GC churn)"))
    return out


def check_proxy() -> list[tuple[str, bool, str]]:
    out = []
    p1, p2 = 18195, 18196
    srv1 = start_http_server(BEDROCK_TEST, p1)
    srv2 = start_http_server(BEDROCK_TEST, p2)
    try:
        rc, to, text = run_page(f"http://127.0.0.1:{p1}/window-proxy.html", 15)
        crash = has_crash(text, rc, to)
        known_xfail = ("bfcache-restored", "restored-expando")
        fails = [
            l.strip() for l in text.splitlines()
            if "wpprobe FAIL" in l and not any(k in l for k in known_xfail)
        ]
        if crash:
            out.append(("window-proxy", False, crash))
        elif fails:
            out.append(("window-proxy", False, "; ".join(fails[:3])))
        elif "wpprobe DONE" not in text:
            out.append(("window-proxy", False, "missing wpprobe DONE"))
        else:
            passes = sum(1 for l in text.splitlines() if "wpprobe PASS" in l)
            out.append(("window-proxy", True, f"OK ({passes} checks passed, 2 known bfcache xfail)"))

        rc, to, text = run_page(f"http://localhost:{p1}/ccw-arg-top.html", 12)
        crash = has_crash(text, rc, to)
        if crash:
            out.append(("ccw-arg", False, crash))
        elif "ccwarg done" not in text:
            out.append(("ccw-arg", False, "missing ccwarg done"))
        elif "threw " in text:
            bad = [l.strip() for l in text.splitlines() if "ccwarg " in l and "threw " in l]
            out.append(("ccw-arg", False, "; ".join(bad[:2])))
        else:
            out.append(("ccw-arg", True, "OK (ccwarg done)"))

        rc, to, text = run_page(f"http://localhost:{p1}/ccw-retain-top.html", 12)
        crash = has_crash(text, rc, to)
        if crash:
            out.append(("ccw-retain", False, crash))
        elif "stage: window page loaded" not in text:
            out.append(("ccw-retain", False, "did not load"))
        else:
            out.append(("ccw-retain", True, "OK"))
    finally:
        srv1.shutdown()
        srv2.shutdown()
    return out


def check_webgl() -> list[tuple[str, bool, str]]:
    out = []
    # 1. Self-checking WebGL1 + WebGL2 suite
    rc, to, text = run_page(file_uri(LOCAL_TESTS / "webgl-check.html"), 12)
    crash = has_crash(text, rc, to)
    if crash:
        out.append(("webgl-check", False, crash))
    elif "webglcheck done fails=0" in text:
        passes = sum(1 for l in text.splitlines() if "webglcheck PASS" in l)
        out.append(("webgl-check", True, f"OK ({passes} checks passed)"))
    else:
        fails = [l.strip() for l in text.splitlines() if "webglcheck FAIL" in l]
        out.append(("webgl-check", False, "; ".join(fails[:3]) or "missing done marker"))

    # 2. texupload.html (WebGL2 RGBA32F texture upload loop)
    rc, to, text = run_page(file_uri(BEDROCK_TEST / "texupload.html") + "?mode=float&css=1&overlay=1", 8)
    crash = has_crash(text, rc, to)
    if crash:
        out.append(("webgl-texupload-float", False, crash))
    elif "stage: window page loaded" not in text:
        out.append(("webgl-texupload-float", False, "did not load"))
    else:
        out.append(("webgl-texupload-float", True, "OK (8s WebGL2 RGBA32F render loop)"))
    return out


def check_webgpu() -> list[tuple[str, bool, str]]:
    out = []
    # 1. Compute + Render + Canvas WebGPU check
    rc, to, text = run_page(file_uri(LOCAL_TESTS / "webgpu-compute-check.html"), 14)
    crash = has_crash(text, rc, to)
    if crash:
        out.append(("webgpu-compute-render", False, crash))
    elif "wgpucheck done fails=0" in text:
        passes = sum(1 for l in text.splitlines() if "wgpucheck PASS" in l)
        out.append(("webgpu-compute-render", True, f"OK ({passes} checks passed)"))
    else:
        fails = [l.strip() for l in text.splitlines() if "wgpucheck FAIL" in l]
        out.append(("webgpu-compute-render", False, "; ".join(fails[:3]) or "missing done marker"))

    # 2. webgpu-renderpass-check.html
    rc, to, text = run_page(file_uri(BEDROCK_TEST / "webgpu-renderpass-check.html"), 14)
    crash = has_crash(text, rc, to)
    if crash:
        out.append(("webgpu-renderpass-check", False, crash))
    elif "rpcheck done" in text:
        out.append(("webgpu-renderpass-check", True, "OK (rpcheck done)"))
    else:
        out.append(("webgpu-renderpass-check", False, "missing rpcheck done"))

    # 3. webgpu-writebuffer-check.html
    rc, to, text = run_page(file_uri(BEDROCK_TEST / "webgpu-writebuffer-check.html"), 14)
    crash = has_crash(text, rc, to)
    if crash:
        out.append(("webgpu-writebuffer-check", False, crash))
    elif "wbcheck done" in text:
        out.append(("webgpu-writebuffer-check", True, "OK (wbcheck done)"))
    else:
        out.append(("webgpu-writebuffer-check", False, "missing wbcheck done"))

    # 4. webgpu-renderpass-loop.html (runs 12s render pass stress loop)
    rc, to, text = run_page(file_uri(BEDROCK_TEST / "webgpu-renderpass-loop.html"), 18)
    crash = has_crash(text, rc, to)
    if crash:
        out.append(("webgpu-renderpass-loop", False, crash))
    else:
        line = next((l.strip() for l in text.splitlines() if "renderpassloop passes" in l), "")
        if line:
            out.append(("webgpu-renderpass-loop", True, f"OK ({line})"))
        else:
            out.append(("webgpu-renderpass-loop", False, "missing renderpassloop passes"))

    rc, to, text = run_page(file_uri(LOCAL_TESTS / "webgpu-texture-upload-check.html"), 20)
    crash = has_crash(text, rc, to)
    if crash:
        out.append(("webgpu-texture-upload", False, crash))
    elif "texupload done fails=0" in text:
        stat = next((l.strip() for l in text.splitlines() if "texupload stats" in l), "ok")
        out.append(("webgpu-texture-upload", True, f"OK ({stat})"))
    else:
        fails = [l.strip() for l in text.splitlines() if "texupload FAIL" in l]
        out.append(("webgpu-texture-upload", False, "; ".join(fails[:3]) or "missing done marker"))
    return out


def check_sites() -> list[tuple[str, bool, str]]:
    sites = [
        ("youtube-shorts", "https://www.youtube.com/shorts", 18, True),
        ("youtube-watch", "https://www.youtube.com/watch?v=dQw4w9WgXcQ", 18, True),
        ("youtube-home", "https://www.youtube.com/", 15, True),
        ("example-com", "https://example.com/", 8, False),
        ("wikipedia", "https://en.wikipedia.org/wiki/WebAssembly", 12, False),
        ("hackernews", "https://news.ycombinator.com/", 10, False),
    ]
    tmp_profile = None
    cloned = None
    if DEFAULT_PROFILE.exists():
        tmp_profile = Path(tempfile.mkdtemp(prefix="mb-test-prof-"))
        shutil.copytree(DEFAULT_PROFILE, tmp_profile / "default")
        cloned = tmp_profile / "default"

    out = []
    try:
        for name, url, secs, use_prof in sites:
            rc, to, text = run_page(url, secs, cloned if use_prof else None)
            crash = has_crash(text, rc, to)
            title = ""
            for line in text.splitlines():
                if "stage: window page loaded, title:" in line:
                    title = line.split("title:", 1)[1].strip()
            if crash:
                out.append((name, False, crash))
            elif not title:
                out.append((name, False, f"NO_LOAD (to={to}, rc={rc})"))
            else:
                out.append((name, True, f"OK (title={title[:50]!r}, {secs}s)"))
    finally:
        if tmp_profile and tmp_profile.exists():
            shutil.rmtree(tmp_profile, ignore_errors=True)
    return out


class PROCESS_MEMORY_COUNTERS_EX(ctypes.Structure):
    _fields_ = [
        ("cb", wintypes.DWORD),
        ("PageFaultCount", wintypes.DWORD),
        ("PeakWorkingSetSize", ctypes.c_size_t),
        ("WorkingSetSize", ctypes.c_size_t),
        ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
        ("QuotaPagedPoolUsage", ctypes.c_size_t),
        ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
        ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
        ("PagefileUsage", ctypes.c_size_t),
        ("PeakPagefileUsage", ctypes.c_size_t),
        ("PrivateUsage", ctypes.c_size_t),
    ]


class PROCESSENTRY32W(ctypes.Structure):
    _fields_ = [
        ("dwSize", wintypes.DWORD),
        ("cntUsage", wintypes.DWORD),
        ("th32ProcessID", wintypes.DWORD),
        ("th32DefaultHeapID", ctypes.POINTER(ctypes.c_ulong)),
        ("th32ModuleID", wintypes.DWORD),
        ("cntThreads", wintypes.DWORD),
        ("th32ParentProcessID", wintypes.DWORD),
        ("pcPriClassBase", wintypes.LONG),
        ("dwFlags", wintypes.DWORD),
        ("szExeFile", wintypes.WCHAR * 260),
    ]


def sample_tree_memory_mb(root_pid: int) -> tuple[float, float, int]:
    k32 = ctypes.windll.kernel32
    psapi = ctypes.windll.psapi
    snap = k32.CreateToolhelp32Snapshot(0x00000002, 0)
    if snap == ctypes.c_void_p(-1).value:
        return 0.0, 0.0, 0
    children: dict[int, list[int]] = {}
    try:
        pe = PROCESSENTRY32W()
        pe.dwSize = ctypes.sizeof(PROCESSENTRY32W)
        if k32.Process32FirstW(snap, ctypes.byref(pe)):
            while True:
                children.setdefault(pe.th32ParentProcessID, []).append(pe.th32ProcessID)
                if not k32.Process32NextW(snap, ctypes.byref(pe)):
                    break
    finally:
        k32.CloseHandle(snap)
    pids = []
    stack = [root_pid]
    seen = set()
    while stack:
        pid = stack.pop()
        if pid in seen:
            continue
        seen.add(pid)
        pids.append(pid)
        stack.extend(children.get(pid, ()))
    priv = 0
    ws = 0
    live = 0
    for pid in pids:
        h = k32.OpenProcess(0x0400 | 0x0010, False, pid)
        if not h:
            continue
        try:
            pmc = PROCESS_MEMORY_COUNTERS_EX()
            pmc.cb = ctypes.sizeof(PROCESS_MEMORY_COUNTERS_EX)
            if psapi.GetProcessMemoryInfo(h, ctypes.byref(pmc), pmc.cb):
                priv += pmc.PrivateUsage
                ws += pmc.WorkingSetSize
                live += 1
        finally:
            k32.CloseHandle(h)
    return priv / (1024 * 1024), ws / (1024 * 1024), live


def run_page_with_mem_samples(
    url: str, seconds: int, marker_regex: str, extra_prefs: str = ""
) -> tuple[int | None, bool, str, list[tuple[str, float, float, int]]]:
    env = dict(os.environ)
    prefs = "widget.windows.window_occlusion_tracking.enabled=false;dom.allow_scripts_to_close_windows=true"
    if extra_prefs:
        prefs += ";" + extra_prefs
    env["VGE_PREFS"] = prefs
    env.pop("VGE_PROFILE_DIR", None)
    proc = subprocess.Popen(
        [str(HOST), "--window", url],
        cwd=str(HOST.parent),
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
        bufsize=1,
    )
    lines: list[str] = []
    samples: list[tuple[str, float, float, int]] = []
    pat = re.compile(marker_regex)

    def reader():
        assert proc.stdout is not None
        for line in proc.stdout:
            lines.append(line)
            m = pat.search(line)
            if m:
                priv_mb, ws_mb, cnt = sample_tree_memory_mb(proc.pid)
                samples.append((m.group(0), priv_mb, ws_mb, cnt))

    t = threading.Thread(target=reader, daemon=True)
    t.start()
    timed_out = False
    try:
        proc.wait(timeout=seconds)
    except subprocess.TimeoutExpired:
        timed_out = True
        proc.kill()
        proc.wait()
    t.join(timeout=2)
    return proc.returncode, timed_out, "".join(lines), samples


def check_regressions() -> list[tuple[str, bool, str]]:
    out = []
    srv = start_http_server(LOCAL_TESTS, 5197)
    try:
        rc, to, text = run_page(
            "http://127.0.0.1:5197/iframe-proxy-regression.html",
            18,
            extra_prefs="dom.disable_open_during_load=false",
        )
        crash = has_crash(text, rc, to)
        if crash:
            out.append(("iframe-proxy-regression", False, crash))
        elif "iframeproxy done fails=0" in text:
            passes = sum(1 for l in text.splitlines() if "iframeproxy PASS" in l)
            out.append(("iframe-proxy-regression", True, f"OK ({passes} checks passed)"))
        else:
            fails = [l.strip() for l in text.splitlines() if "iframeproxy FAIL" in l]
            out.append(("iframe-proxy-regression", False, "; ".join(fails[:3]) or "missing done marker"))

        rc, to, text = run_page(
            "http://127.0.0.1:5197/audio-reload-check.html",
            18,
            extra_prefs="media.autoplay.default=0",
        )
        crash = has_crash(text, rc, to)
        if crash:
            out.append(("audio-reload-check", False, crash))
        elif "audioreload done fails=0" in text:
            passes = sum(1 for l in text.splitlines() if "audioreload PASS" in l)
            out.append(("audio-reload-check", True, f"OK ({passes}/3 reloads running)"))
        else:
            fails = [l.strip() for l in text.splitlines() if "audioreload FAIL" in l]
            out.append(("audio-reload-check", False, "; ".join(fails[:3]) or "missing done marker"))

        rc, to, text = run_page(
            "http://127.0.0.1:5197/gc-gray-barrier-check.html",
            20,
        )
        crash = has_crash(text, rc, to)
        if crash:
            out.append(("gc-gray-barrier-check", False, crash))
        elif "gcbarrier done fails=0" in text:
            stat = next((l.strip() for l in text.splitlines() if "gcbarrier stats" in l), "")
            out.append(("gc-gray-barrier-check", True, f"OK ({stat or 'done'})"))
        else:
            fails = [l.strip() for l in text.splitlines() if "gcbarrier FAIL" in l]
            out.append(("gc-gray-barrier-check", False, "; ".join(fails[:3]) or "missing done marker"))

        rc, to, text = run_page(
            "http://127.0.0.1:5197/controls-and-observable-array-check.html",
            15,
        )
        crash = has_crash(text, rc, to)
        if crash:
            out.append(("controls-observable-array", False, crash))
        elif "controlsreg done fails=0" in text:
            passes = sum(1 for l in text.splitlines() if "controlsreg PASS" in l)
            out.append(("controls-observable-array", True, f"OK ({passes} checks passed)"))
        else:
            fails = [l.strip() for l in text.splitlines() if "controlsreg FAIL" in l]
            out.append(("controls-observable-array", False, "; ".join(fails[:3]) or "missing done marker"))

        mod = subprocess.run(
            ["node", str(LOCAL_TESTS.parent / "scripts" / "test_tab_model.mjs")],
            capture_output=True,
            text=True,
            timeout=15,
        )
        if mod.returncode == 0 and "tab_model: PASS" in mod.stdout:
            out.append(("tab-model-dedup", True, mod.stdout.strip()))
        else:
            out.append(("tab-model-dedup", False, (mod.stderr or mod.stdout).strip()[:200]))

        ux = subprocess.run(
            ["node", str(LOCAL_TESTS.parent / "scripts" / "test_ux_helpers.mjs")],
            capture_output=True,
            text=True,
            timeout=15,
        )
        if ux.returncode == 0 and "ux_helpers: PASS" in ux.stdout:
            out.append(("ux-helpers", True, ux.stdout.strip()))
        else:
            out.append(("ux-helpers", False, (ux.stderr or ux.stdout).strip()[:200]))
    finally:
        srv.shutdown()
    return out


def check_leaks() -> list[tuple[str, bool, str]]:
    out = []
    srv = start_http_server(LOCAL_TESTS, 5198)
    try:
        extra = "javascript.options.mem.log=true" if os.environ.get("VGE_TEST_VERBOSE") else ""
        rc, to, text, samples = run_page_with_mem_samples(
            "http://127.0.0.1:5198/webgpu-reload-leak-check.html",
            35,
            r"wgpuleak (?:ready run=\d+|done fails=\d+)",
            extra_prefs=extra,
        )
        crash = has_crash(text, rc, to)
        if crash:
            out.append(("webgpu-reload-leak", False, crash))
        elif "wgpuleak done fails=0" not in text:
            fails = [l.strip() for l in text.splitlines() if "wgpuleak FAIL" in l]
            out.append(("webgpu-reload-leak", False, "; ".join(fails[:3]) or f"incomplete (to={to}, samples={len(samples)})"))
        elif len(samples) < 2:
            out.append(("webgpu-reload-leak", False, f"insufficient memory samples ({len(samples)})"))
        else:
            first_priv = samples[0][1]
            last_priv = samples[-1][1]
            peak_priv = max(s[1] for s in samples)
            delta_priv = last_priv - first_priv
            traj = " ".join(f"{s[0].split()[-1]}={s[1]:.0f}M" for s in samples)
            summary = f"delta={delta_priv:+.0f}MiB peak={peak_priv:.0f}MiB [{traj}]"
            ok = delta_priv < 160.0
            out.append(("webgpu-reload-leak", ok, f"{'OK' if ok else 'LEAK'} ({summary})"))
            if os.environ.get("VGE_TEST_VERBOSE"):
                for line in text.splitlines():
                    if any(k in line for k in ("VGEREALMS", "VGE_DAWN_", "VGE_DEVICE_", "CC(T+", "GC(T+", "wgpuleak")):
                        print("    " + line.strip(), flush=True)
    finally:
        srv.shutdown()
    return out


SUITES = {
    "bindings": check_bindings,
    "gc": check_gc,
    "proxy": check_proxy,
    "webgl": check_webgl,
    "webgpu": check_webgpu,
    "regressions": check_regressions,
    "leaks": check_leaks,
    "sites": check_sites,
}


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--suites", default="all", help="Comma-separated: bindings,gc,proxy,webgl,webgpu,sites or all")
    args = parser.parse_args()
    selected = list(SUITES.keys()) if args.suites == "all" else [s.strip() for s in args.suites.split(",") if s.strip()]

    total = 0
    passed = 0
    failed_list = []
    for s in selected:
        if s not in SUITES:
            print(f"Unknown suite: {s}", file=sys.stderr)
            return 2
        print(f"\n=== SUITE: {s} ===", flush=True)
        for name, ok, msg in SUITES[s]():
            total += 1
            if ok:
                passed += 1
            else:
                failed_list.append(f"{s}/{name}")
            print(f"  [{'PASS' if ok else 'FAIL'}] {name:26s} -> {msg}", flush=True)

    print(f"\nTOTAL: {passed}/{total} PASSED | FAILED: {failed_list}", flush=True)
    return 0 if not failed_list else 1


if __name__ == "__main__":
    sys.exit(main())
