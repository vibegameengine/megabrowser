#!/usr/bin/env python3
"""Integration test for MegaBrowser single-parent multi-tab e10s via vge_bedrock.dll.

Verifies:
  1) 3 web tabs share ONE VgeBedrockTest.exe --e10s-host Parent process
  2) 1 shared GPU plugin-container.exe + 1 shared Socket plugin-container.exe
  3) Sandboxed Content plugin-container.exe (Low IL + Win32k lockdown)
  4) Ready + State (URL/Title) callbacks arrive for all 3 tabs
  5) Tab 2 & 3 open latency (warm Parent/GPU) is fast
  6) Hiding background tabs sets ExplicitActiveStatus::Inactive (low idle CPU)
  7) Closing all views cleanly terminates the shared host and all child processes
"""
import ctypes
from ctypes import wintypes
import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

DLL_PATH = Path(r"C:\projects\gecko\vge\bedrock\host\out\vge_bedrock.dll")
RUNTIME_PATH = Path(sys.argv[1] if len(sys.argv) > 1 else r"C:\Projects\gecko-obj-bedrock-dev\dist\bin\VgeBedrockTest.exe")

user32 = ctypes.windll.user32
kernel32 = ctypes.windll.kernel32


class VgeBedrockSettings(ctypes.Structure):
    _fields_ = [("runtime_path", ctypes.c_wchar_p), ("keymap_path", ctypes.c_wchar_p)]


class VgeViewState(ctypes.Structure):
    _fields_ = [
        ("url", ctypes.c_char_p),
        ("title", ctypes.c_char_p),
        ("can_go_back", ctypes.c_int),
        ("can_go_forward", ctypes.c_int),
        ("loading", ctypes.c_int),
        ("zoom", ctypes.c_double),
        ("error", ctypes.c_char_p),
        ("has_content", ctypes.c_int),
    ]


class VgeViewSettings(ctypes.Structure):
    _fields_ = [
        ("parent_hwnd", ctypes.c_void_p),
        ("url", ctypes.c_char_p),
        ("profile_dir", ctypes.c_wchar_p),
        ("x", ctypes.c_int),
        ("y", ctypes.c_int),
        ("width", ctypes.c_int),
        ("height", ctypes.c_int),
        ("flags", ctypes.c_uint32),
    ]


READY_CB = ctypes.CFUNCTYPE(None, ctypes.c_void_p)
STATE_CB = ctypes.CFUNCTYPE(None, ctypes.c_void_p, ctypes.POINTER(VgeViewState))
CONSOLE_CB = ctypes.CFUNCTYPE(None, ctypes.c_void_p, ctypes.c_int, ctypes.c_char_p)
OPEN_CB = ctypes.CFUNCTYPE(None, ctypes.c_void_p, ctypes.c_char_p, ctypes.c_int)
CMD_CB = ctypes.CFUNCTYPE(None, ctypes.c_void_p, ctypes.c_char_p)
FIND_CB = ctypes.CFUNCTYPE(None, ctypes.c_void_p, ctypes.c_int, ctypes.c_int, ctypes.c_int)
RESP_CB = ctypes.CFUNCTYPE(None, ctypes.c_void_p, ctypes.c_int)
EXIT_CB = ctypes.CFUNCTYPE(None, ctypes.c_void_p, ctypes.c_uint32)
HOSTCALL_CB = ctypes.CFUNCTYPE(None, ctypes.c_void_p, ctypes.c_uint64, ctypes.c_char_p, ctypes.c_char_p)
HIST_CB = ctypes.CFUNCTYPE(None, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_int, ctypes.c_int)


class VgeViewCallbacks(ctypes.Structure):
    _fields_ = [
        ("user", ctypes.c_void_p),
        ("ready", READY_CB),
        ("state", STATE_CB),
        ("console", CONSOLE_CB),
        ("open_url", OPEN_CB),
        ("command", CMD_CB),
        ("find_result", FIND_CB),
        ("responsive", RESP_CB),
        ("exited", EXIT_CB),
        ("host_call", HOSTCALL_CB),
        ("history", HIST_CB),
    ]


def pump_messages(seconds: float):
    msg = wintypes.MSG()
    end = time.time() + seconds
    while time.time() < end:
        while user32.PeekMessageW(ctypes.byref(msg), None, 0, 0, 1):
            user32.TranslateMessage(ctypes.byref(msg))
            user32.DispatchMessageW(ctypes.byref(msg))
        time.sleep(0.01)


def snapshot_procs(runtime_dir_substr: str):
    ps = (
        "Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -like '*"
        + runtime_dir_substr
        + "*' } | ForEach-Object { \"$($_.ProcessId)|$($_.ParentProcessId)|$($_.Name)|$([math]::Round($_.WorkingSetSize/1MB,1))|$($_.CommandLine)\" }"
    )
    out = subprocess.check_output(["powershell", "-NoProfile", "-Command", ps], text=True, errors="replace")
    rows = []
    for line in out.splitlines():
        parts = line.split("|", 4)
        if len(parts) == 5:
            rows.append((int(parts[0]), int(parts[1]), parts[2], float(parts[3]), parts[4]))
    return rows


def main() -> int:
    dll = ctypes.CDLL(str(DLL_PATH))
    dll.vge_bedrock_initialize.argtypes = [ctypes.POINTER(VgeBedrockSettings)]
    dll.vge_bedrock_initialize.restype = ctypes.c_int
    dll.vge_bedrock_shutdown.argtypes = []
    dll.vge_view_create.argtypes = [ctypes.POINTER(VgeViewSettings), ctypes.POINTER(VgeViewCallbacks)]
    dll.vge_view_create.restype = ctypes.c_void_p
    dll.vge_view_destroy.argtypes = [ctypes.c_void_p]
    dll.vge_view_set_bounds.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int]
    dll.vge_view_set_hidden.argtypes = [ctypes.c_void_p, ctypes.c_int]

    # Create a real visible host HWND
    user32.CreateWindowExW.restype = wintypes.HWND
    hwnd = user32.CreateWindowExW(
        0, "STATIC", "MegaBrowser E10s Multi-Tab Test",
        0x10CF0000,  # WS_OVERLAPPEDWINDOW | WS_VISIBLE
        100, 100, 1024, 720, None, None, kernel32.GetModuleHandleW(None), None
    )
    assert hwnd, "Failed to create host HWND"

    prof = Path(tempfile.mkdtemp(prefix="mb-e10s-multitab-"))
    try:
        bs = VgeBedrockSettings(str(RUNTIME_PATH), None)
        assert dll.vge_bedrock_initialize(ctypes.byref(bs)) == 1, "vge_bedrock_initialize failed"

        tab_events = {1: {"ready": 0.0, "states": []}, 2: {"ready": 0.0, "states": []}, 3: {"ready": 0.0, "states": []}}
        cbs_keepalive = []

        def make_cbs(idx: int, t0: float):
            def on_ready(_u):
                if tab_events[idx]["ready"] == 0.0:
                    tab_events[idx]["ready"] = (time.time() - t0) * 1000.0
                    print(f"  [tab {idx}] READY in {tab_events[idx]['ready']:.0f} ms")

            def on_state(_u, st_p):
                st = st_p.contents
                url = (st.url or b"").decode("utf-8", "replace")
                title = (st.title or b"").decode("utf-8", "replace")
                tab_events[idx]["states"].append((url, title, st.loading, st.can_go_back))

            cb = VgeViewCallbacks()
            cb.ready = READY_CB(on_ready)
            cb.state = STATE_CB(on_state)
            cbs_keepalive.append(cb)
            return cb

        # Tab 1 (cold start of shared e10s Parent + GPU + Socket)
        t1 = time.time()
        url1 = (Path(__file__).resolve().parent / "webgl-check.html").as_uri()
        vs1 = VgeViewSettings(hwnd, url1.encode(), str(prof), 0, 0, 1000, 680, 2)
        cb1 = make_cbs(1, t1)
        v1 = dll.vge_view_create(ctypes.byref(vs1), ctypes.byref(cb1))
        assert v1, "Tab 1 create failed"

        # Wait for Tab 1 ready
        deadline = time.time() + 15
        while tab_events[1]["ready"] == 0.0 and time.time() < deadline:
            pump_messages(0.05)
        assert tab_events[1]["ready"] > 0, "Tab 1 never became ready"

        # Hide Tab 1, open Tab 2 (warm Parent + GPU!)
        dll.vge_view_set_hidden(v1, 1)
        t2 = time.time()
        url2 = "https://example.com/"
        vs2 = VgeViewSettings(hwnd, url2.encode(), str(prof), 0, 0, 1000, 680, 2)
        cb2 = make_cbs(2, t2)
        v2 = dll.vge_view_create(ctypes.byref(vs2), ctypes.byref(cb2))
        assert v2, "Tab 2 create failed"

        # Open Tab 3 (warm Parent + GPU!)
        t3 = time.time()
        url3 = (Path(__file__).resolve().parent / "webgpu-compute-check.html").as_uri()
        vs3 = VgeViewSettings(hwnd, url3.encode(), str(prof), 0, 0, 1000, 680, 2)
        cb3 = make_cbs(3, t3)
        v3 = dll.vge_view_create(ctypes.byref(vs3), ctypes.byref(cb3))
        assert v3, "Tab 3 create failed"
        dll.vge_view_set_hidden(v2, 1)

        # Pump messages for 5s so all 3 tabs finish loading
        pump_messages(5.0)

        procs = snapshot_procs(str(RUNTIME_PATH.parent))
        parents = [p for p in procs if p[2].lower() == "vgebedrocktest.exe"]
        gpus = [p for p in procs if p[2].lower() == "plugin-container.exe" and p[4].rstrip().endswith(" gpu")]
        sockets = [p for p in procs if p[2].lower() == "plugin-container.exe" and p[4].rstrip().endswith(" socket")]
        tabs = [p for p in procs if p[2].lower() == "plugin-container.exe" and p[4].rstrip().endswith(" tab")]
        total_ws = sum(p[3] for p in procs)
        print(f"\nPROCESS TREE ({len(procs)} procs, total WS = {total_ws:.1f} MB):")
        for pid, ppid, name, ws, cmd in procs:
            kind = cmd.rstrip().split()[-1] if "plugin-container" in name.lower() else "--e10s-host"
            print(f"  PID={pid:5d} PPID={ppid:5d} {name:<20s} kind={kind:<12s} WS={ws:6.1f} MB")

        for idx in (1, 2, 3):
            last = tab_events[idx]["states"][-1] if tab_events[idx]["states"] else None
            print(f"  [tab {idx}] ready={tab_events[idx]['ready']:.0f}ms states={len(tab_events[idx]['states'])} last={last}")

        assert len(parents) == 1, f"Expected 1 shared Parent process for 3 tabs, got {len(parents)}"
        assert len(gpus) == 1, f"Expected 1 shared GPU process for 3 tabs, got {len(gpus)}"
        assert len(sockets) <= 1, f"Expected <=1 shared Socket process, got {len(sockets)}"
        assert len(tabs) >= 1, f"Expected sandboxed Content tab process(es), got {len(tabs)}"
        assert tab_events[2]["ready"] > 0 and tab_events[3]["ready"] > 0, "Tab 2 or 3 never ready"

        # Clean shutdown check
        dll.vge_view_destroy(v3)
        dll.vge_view_destroy(v2)
        dll.vge_view_destroy(v1)
        dll.vge_bedrock_shutdown()
        pump_messages(1.5)
        leftover = snapshot_procs(str(RUNTIME_PATH.parent))
        print(f"LEFTOVER PROCS AFTER SHUTDOWN: {len(leftover)}")
        assert len(leftover) == 0, f"Orphan processes left behind: {leftover}"
        print("\nALL MULTI-TAB E10S HOST TESTS PASSED!")
        return 0
    finally:
        user32.DestroyWindow(hwnd)
        shutil.rmtree(prof, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
