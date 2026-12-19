#!/usr/bin/env python3
"""End-to-end acceptance test for loading indicator, navigation error handling, Stop, and shader separation."""
import ctypes
from ctypes import wintypes
import http.server
import os
import socket
import socketserver
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

DLL_PATH = Path(r"C:\projects\megabrowser\host\vge_bedrock.dll")
RUNTIME_PATH = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(r"C:\Projects\gecko-obj-bedrock\dist\bin\VgeBedrockTest.exe")

user32 = ctypes.windll.user32
kernel32 = ctypes.windll.kernel32


class VgeBedrockSettings(ctypes.Structure):
    _fields_ = [("runtime_path", ctypes.c_wchar_p), ("keymap_path", ctypes.c_wchar_p)]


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


READY_CB = ctypes.CFUNCTYPE(None, ctypes.c_void_p)
STATE_CB = ctypes.CFUNCTYPE(None, ctypes.c_void_p, ctypes.POINTER(VgeViewState))


class VgeViewCallbacks(ctypes.Structure):
    _fields_ = [
        ("user", ctypes.c_void_p),
        ("ready", READY_CB),
        ("state", STATE_CB),
        ("console", ctypes.c_void_p),
        ("open_url", ctypes.c_void_p),
        ("command", ctypes.c_void_p),
        ("find_result", ctypes.c_void_p),
        ("responsive", ctypes.c_void_p),
        ("exited", ctypes.c_void_p),
        ("host_call", ctypes.c_void_p),
        ("history", ctypes.c_void_p),
    ]


class MSG(ctypes.Structure):
    _fields_ = [
        ("hwnd", wintypes.HWND),
        ("message", wintypes.UINT),
        ("wParam", wintypes.WPARAM),
        ("lParam", wintypes.LPARAM),
        ("time", wintypes.DWORD),
        ("pt", wintypes.POINT),
    ]


def pump_messages(seconds: float):
    end = time.time() + seconds
    msg = MSG()
    while time.time() < end:
        while user32.PeekMessageW(ctypes.byref(msg), None, 0, 0, 1):
            user32.TranslateMessage(ctypes.byref(msg))
            user32.DispatchMessageW(ctypes.byref(msg))
        time.sleep(0.01)


def find_unused_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def start_slow_server():
    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):
            if self.path == "/slow":
                time.sleep(2.5)
                body = b"<!doctype html><title>Slow OK</title><h1>Loaded OK</h1>"
            elif self.path == "/very-slow":
                time.sleep(8.0)
                body = b"<!doctype html><title>Never</title><h1>Never</h1>"
            else:
                body = b"<!doctype html><title>Recovered OK</title><h1>Recovered</h1>"
            try:
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            except OSError:
                pass

    class Reusable(socketserver.ThreadingMixIn, socketserver.TCPServer):
        allow_reuse_address = True
        daemon_threads = True

    srv = Reusable(("127.0.0.1", 0), Handler)
    port = srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, port


def main() -> int:
    srv, slow_port = start_slow_server()
    dead_port = find_unused_port()

    dll = ctypes.CDLL(str(DLL_PATH))
    dll.vge_bedrock_initialize.argtypes = [ctypes.POINTER(VgeBedrockSettings)]
    dll.vge_bedrock_initialize.restype = ctypes.c_int
    dll.vge_bedrock_shutdown.argtypes = []
    dll.vge_view_create.argtypes = [ctypes.POINTER(VgeViewSettings), ctypes.POINTER(VgeViewCallbacks)]
    dll.vge_view_create.restype = ctypes.c_void_p
    dll.vge_view_destroy.argtypes = [ctypes.c_void_p]
    dll.vge_view_command.argtypes = [ctypes.c_void_p, ctypes.c_char_p]
    dll.vge_view_load_url.argtypes = [ctypes.c_void_p, ctypes.c_char_p]
    dll.vge_view_set_hidden.argtypes = [ctypes.c_void_p, ctypes.c_int]

    user32.CreateWindowExW.restype = wintypes.HWND
    hwnd = user32.CreateWindowExW(
        0, "STATIC", "MegaBrowser Loading & Error Test",
        0x10CF0000, 100, 100, 1024, 720, None, None, kernel32.GetModuleHandleW(None), None
    )
    assert hwnd, "Failed to create host HWND"

    prof = Path(tempfile.mkdtemp(prefix="mb-load-err-"))
    try:
        bs = VgeBedrockSettings(str(RUNTIME_PATH), None)
        assert dll.vge_bedrock_initialize(ctypes.byref(bs)) == 1

        events = {1: [], 2: [], 3: []}
        keepalive = []

        def make_cbs(idx):
            def on_state(_u, st_p):
                st = st_p.contents
                events[idx].append({
                    "url": (st.url or b"").decode("utf-8", "replace"),
                    "title": (st.title or b"").decode("utf-8", "replace"),
                    "loading": bool(st.loading),
                    "error": (st.error or b"").decode("utf-8", "replace"),
                    "has_content": bool(st.has_content),
                })

            cb = VgeViewCallbacks()
            cb.state = STATE_CB(on_state)
            keepalive.append(cb)
            return cb

        # 1. Slow URL -> must report loading=True first, then loading=False, has_content=True, error=""
        slow_url = f"http://127.0.0.1:{slow_port}/slow"
        v1 = dll.vge_view_create(ctypes.byref(VgeViewSettings(hwnd, slow_url.encode(), str(prof), 0, 0, 1000, 680, 2)), ctypes.byref(make_cbs(1)))
        pump_messages(4.5)
        saw_loading = any(e["loading"] for e in events[1])
        final1 = events[1][-1] if events[1] else {}
        print(f"[1 SLOW] count={len(events[1])} saw_loading={saw_loading} final={final1}")
        assert saw_loading, f"Expected loading=True during slow load, got {events[1]}"
        assert final1.get("has_content") and not final1.get("error") and final1.get("title") == "Slow OK", f"Slow load failed: {final1}"

        # 2. Connection refused -> must report non-empty error ("connection_refused") & preserve URL, then recover on Retry
        fail_url = f"http://127.0.0.1:{dead_port}/"
        v2 = dll.vge_view_create(ctypes.byref(VgeViewSettings(hwnd, fail_url.encode(), str(prof), 0, 0, 1000, 680, 2)), ctypes.byref(make_cbs(2)))
        deadline = time.time() + 8.0
        while time.time() < deadline:
            pump_messages(0.1)
            if events[2] and (events[2][-1]["error"] or (len(events[2]) > 2 and not events[2][-1]["loading"])):
                break
        final2 = events[2][-1] if events[2] else {}
        print(f"[2 FAIL] count={len(events[2])} events={events[2]}")
        assert final2.get("error") == "connection_refused", f"Expected connection_refused, got {final2}"
        assert final2.get("url") == fail_url, f"URL not preserved on error: {final2}"
        assert not final2.get("has_content"), f"Expected has_content=False on error: {final2}"

        # Bring server up on dead_port and trigger reload (Retry)
        class RecHandler(http.server.BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                body = b"<!doctype html><title>Recovered OK</title><h1>OK</h1>"
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

        class Reuse2(socketserver.ThreadingMixIn, socketserver.TCPServer):
            allow_reuse_address = True
            daemon_threads = True

        rec_srv = Reuse2(("127.0.0.1", dead_port), RecHandler)
        threading.Thread(target=rec_srv.serve_forever, daemon=True).start()
        try:
            dll.vge_view_command(v2, b"reload")
            pump_messages(2.5)
        finally:
            rec_srv.shutdown()
            rec_srv.server_close()
        rec2 = events[2][-1] if events[2] else {}
        print(f"[2 RETRY] final={rec2}")
        assert rec2.get("error") == "" and rec2.get("has_content") and rec2.get("title") == "Recovered OK", f"Retry did not recover: {rec2}"

        # 3. Stop during slow load -> must stop loading with error == ""
        vslow_url = f"http://127.0.0.1:{slow_port}/very-slow"
        v3 = dll.vge_view_create(ctypes.byref(VgeViewSettings(hwnd, vslow_url.encode(), str(prof), 0, 0, 1000, 680, 2)), ctypes.byref(make_cbs(3)))
        pump_messages(1.2)
        dll.vge_view_command(v3, b"stop")
        pump_messages(1.5)
        final3 = events[3][-1] if events[3] else {}
        print(f"[3 STOP] count={len(events[3])} final={final3}")
        assert final3.get("error") == "", f"Stop must NOT produce error, got {final3}"
        assert not final3.get("loading"), f"Expected loading=False after stop, got {final3}"

        # 4. Check Magma vs Site shader cache separation on disk
        magma_sc = prof / "shader-cache" / "magma"
        sites_sc = prof / "shader-cache" / "sites"
        magma_files = list(magma_sc.glob("*")) if magma_sc.exists() else []
        print(f"[4 SHADERS] magma_exists={magma_sc.exists()} files={len(magma_files)} sites_exists={sites_sc.exists()}")
        assert magma_sc.exists() and len(magma_files) > 0, f"Expected Magma shaders in {magma_sc}"

        dll.vge_view_destroy(v3)
        dll.vge_view_destroy(v2)
        dll.vge_view_destroy(v1)
        dll.vge_bedrock_shutdown()
        pump_messages(1.0)
        print("ALL LOADING, ERROR, STOP, AND SHADER SEPARATION TESTS PASSED!")
        return 0
    finally:
        user32.DestroyWindow(hwnd)
        srv.shutdown()
        srv.server_close()


if __name__ == "__main__":
    sys.exit(main())
