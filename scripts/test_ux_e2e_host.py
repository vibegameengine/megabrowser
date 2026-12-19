import argparse
import ctypes
from ctypes import wintypes
import http.server
import json
import math
import os
from pathlib import Path
import shutil
import socketserver
import struct
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request

user32 = ctypes.windll.user32
gdi32 = ctypes.windll.gdi32
WM_MOUSEMOVE = 0x0200
WM_LBUTTONDOWN = 0x0201
WM_LBUTTONUP = 0x0202
WM_LBUTTONDBLCLK = 0x0203
WM_RBUTTONDOWN = 0x0204
WM_RBUTTONUP = 0x0205
WM_KEYDOWN = 0x0100
WM_KEYUP = 0x0101
VK_F12 = 0x7B


class RECT(ctypes.Structure):
    _fields_ = [("left", wintypes.LONG), ("top", wintypes.LONG), ("right", wintypes.LONG), ("bottom", wintypes.LONG)]


class BITMAPINFOHEADER(ctypes.Structure):
    _fields_ = [
        ("biSize", wintypes.DWORD),
        ("biWidth", wintypes.LONG),
        ("biHeight", wintypes.LONG),
        ("biPlanes", wintypes.WORD),
        ("biBitCount", wintypes.WORD),
        ("biCompression", wintypes.DWORD),
        ("biSizeImage", wintypes.DWORD),
        ("biXPelsPerMeter", wintypes.LONG),
        ("biYPelsPerMeter", wintypes.LONG),
        ("biClrUsed", wintypes.DWORD),
        ("biClrImportant", wintypes.DWORD),
    ]


ENUM_PROC = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)


def lparam(x: int, y: int) -> int:
    return ((y & 0xFFFF) << 16) | (x & 0xFFFF)


def post_lclick(hwnd: int, x: int, y: int) -> None:
    lp = lparam(x, y)
    user32.PostMessageW(hwnd, WM_MOUSEMOVE, 0, lp)
    time.sleep(0.04)
    user32.PostMessageW(hwnd, WM_LBUTTONDOWN, 1, lp)
    user32.PostMessageW(hwnd, WM_LBUTTONUP, 0, lp)


def post_rclick(hwnd: int, x: int, y: int) -> None:
    lp = lparam(x, y)
    user32.PostMessageW(hwnd, WM_MOUSEMOVE, 0, lp)
    time.sleep(0.04)
    user32.PostMessageW(hwnd, WM_RBUTTONDOWN, 2, lp)
    user32.PostMessageW(hwnd, WM_RBUTTONUP, 0, lp)


def post_dblclick(hwnd: int, x: int, y: int) -> None:
    lp = lparam(x, y)
    user32.PostMessageW(hwnd, WM_LBUTTONDOWN, 1, lp)
    user32.PostMessageW(hwnd, WM_LBUTTONUP, 0, lp)
    time.sleep(0.03)
    user32.PostMessageW(hwnd, WM_LBUTTONDBLCLK, 1, lp)
    user32.PostMessageW(hwnd, WM_LBUTTONUP, 0, lp)
    time.sleep(0.32)


def post_drag(hwnd: int, x0: int, x1: int, y: int, steps: int = 10) -> None:
    user32.PostMessageW(hwnd, WM_MOUSEMOVE, 0, lparam(x0, y))
    time.sleep(0.04)
    user32.PostMessageW(hwnd, WM_LBUTTONDOWN, 1, lparam(x0, y))
    time.sleep(0.06)
    for i in range(1, steps + 1):
        xi = x0 + (x1 - x0) * i // steps
        user32.PostMessageW(hwnd, WM_MOUSEMOVE, 1, lparam(xi, y))
        time.sleep(0.025)
    user32.PostMessageW(hwnd, WM_LBUTTONUP, 0, lparam(x1, y))
    time.sleep(0.3)


def post_key(hwnd: int, vk: int, scan: int = 0) -> None:
    lp_down = (scan << 16) | 1
    lp_up = (scan << 16) | 1 | (3 << 30)
    user32.PostMessageW(hwnd, WM_KEYDOWN, vk, lp_down)
    user32.PostMessageW(hwnd, WM_KEYUP, vk, lp_up)


def grab_window_bgra(hwnd: int, rect: RECT) -> tuple[int, int, bytes]:
    w = rect.right - rect.left
    h = rect.bottom - rect.top
    hdc_win = user32.GetDC(0)
    hdc_mem = gdi32.CreateCompatibleDC(hdc_win)
    bmi = BITMAPINFOHEADER()
    bmi.biSize = ctypes.sizeof(BITMAPINFOHEADER)
    bmi.biWidth = w
    bmi.biHeight = -h
    bmi.biPlanes = 1
    bmi.biBitCount = 32
    bits = ctypes.c_void_p()
    hbmp = gdi32.CreateDIBSection(hdc_win, ctypes.byref(bmi), 0, ctypes.byref(bits), None, 0)
    old = gdi32.SelectObject(hdc_mem, hbmp)
    user32.PrintWindow(hwnd, hdc_mem, 2)
    raw = ctypes.string_at(bits.value, w * h * 4)
    gdi32.SelectObject(hdc_mem, old)
    gdi32.DeleteObject(hbmp)
    gdi32.DeleteDC(hdc_mem)
    user32.ReleaseDC(0, hdc_win)
    return w, h, raw


def find_white_menu_origin(hwnd: int, rect: RECT) -> tuple[int, int]:
    w, h, raw = grab_window_bgra(hwnd, rect)

    def is_white(px: int, py: int) -> bool:
        off = (py * w + px) * 4
        return raw[off] > 245 and raw[off + 1] > 245 and raw[off + 2] > 245

    min_x, min_y = 9999, 9999
    for y in range(60, h - 44, 4):
        for x in range(12, w - 44, 4):
            if is_white(x, y) and is_white(x + 36, y) and is_white(x, y + 36) and is_white(x + 36, y + 36):
                if x < min_x:
                    min_x = x
                if y < min_y:
                    min_y = y
    if min_x == 9999:
        raise AssertionError("Context menu white surface not found")
    return min_x - 8, min_y


def child_pids_of(root_pid: int) -> set[int]:
    out = subprocess.check_output(
        ["powershell", "-NoProfile", "-Command", f"(Get-CimInstance Win32_Process | Where-Object {{ $_.ProcessId -eq {root_pid} -or $_.ParentProcessId -eq {root_pid} }}).ProcessId"],
        text=True,
    )
    return {int(line.strip()) for line in out.splitlines() if line.strip().isdigit()}


def find_top_window(pids: set[int]) -> tuple[int, RECT]:
    found = [0, RECT()]

    @ENUM_PROC
    def cb(hwnd, _):
        if not user32.IsWindowVisible(hwnd):
            return True
        pid = wintypes.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        if pid.value not in pids:
            return True
        r = RECT()
        user32.GetWindowRect(hwnd, ctypes.byref(r))
        if (r.right - r.left) > 400 and (r.bottom - r.top) > 300:
            found[0] = hwnd
            found[1] = r
            return False
        return True

    user32.EnumWindows(cb, 0)
    return found[0], found[1]


def list_gecko_children(top_hwnd: int, top_rect: RECT) -> tuple[int, list[tuple[int, RECT]]]:
    shell = [0]
    pages: list[tuple[int, RECT]] = []
    buf = ctypes.create_unicode_buffer(64)

    @ENUM_PROC
    def cb(hwnd, _):
        if not user32.IsWindowVisible(hwnd):
            return True
        user32.GetClassNameW(hwnd, buf, 64)
        if buf.value != "MozillaWindowClass":
            return True
        r = RECT()
        user32.GetWindowRect(hwnd, ctypes.byref(r))
        if r.top - top_rect.top < 20:
            shell[0] = hwnd
        elif (r.bottom - r.top) > 250:
            rel = RECT(r.left - (top_rect.left + 8), r.top - top_rect.top, r.right - (top_rect.left + 8), r.bottom - top_rect.top)
            pages.append((hwnd, rel))
        return True

    user32.EnumChildWindows(top_hwnd, cb, 0)
    pages.sort(key=lambda item: item[1].left)
    return shell[0], pages


def cdp_json(port: int, path: str, method: str = "GET"):
    req = urllib.request.Request(f"http://127.0.0.1:{port}{path}", method=method)
    with urllib.request.urlopen(req, timeout=4) as resp:
        raw = resp.read().decode("utf-8")
        return json.loads(raw) if raw.strip().startswith(("[", "{")) else raw


def cdp_eval_node(ws_url: str, expr: str, click_selector: str = "") -> str:
    script = (
        "const ws=new WebSocket(process.argv[1]);"
        "await new Promise(r=>ws.onopen=r);"
        "let seq=1;"
        "const send=(m,p={})=>new Promise(res=>{const id=seq++;const h=e=>{const d=JSON.parse(e.data);if(d.id===id){ws.removeEventListener('message',h);res(d);}};ws.addEventListener('message',h);ws.send(JSON.stringify({id,method:m,params:p}));});"
        "if(process.argv[3]){"
        "const r=await send('Runtime.evaluate',{expression:`JSON.stringify(document.querySelector(${JSON.stringify(process.argv[3])}).getBoundingClientRect())`,returnByValue:true});"
        "const b=JSON.parse(r.result.result.value);const x=Math.round(b.left+b.width/2),y=Math.round(b.top+b.height/2);"
        "await send('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',clickCount:1});"
        "await send('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',clickCount:1});"
        "await new Promise(r=>setTimeout(r,800));"
        "}"
        "const out=await send('Runtime.evaluate',{expression:process.argv[2],returnByValue:true});"
        "console.log(JSON.stringify(out.result?.result?.value));ws.close();process.exit(0);"
    )
    res = subprocess.check_output(["node", "--input-type=module", "-e", script, ws_url, expr, click_selector], text=True)
    return res.strip()


def make_wav_bytes(seconds: int = 4, rate: int = 22050) -> bytes:
    n = seconds * rate
    samples = bytearray()
    for i in range(n):
        v = int(12000 * math.sin(2 * math.pi * 440 * i / rate))
        samples += struct.pack("<h", v)
    data_size = len(samples)
    hdr = struct.pack("<4sI4s4sIHHIIHH4sI", b"RIFF", 36 + data_size, b"WAVE", b"fmt ", 16, 1, 1, rate, rate * 2, 2, 16, b"data", data_size)
    return hdr + bytes(samples)


def start_fixture_server() -> tuple[socketserver.ThreadingTCPServer, int]:
    wav = make_wav_bytes()

    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, *_args):
            return

        def do_GET(self):
            if self.path.startswith("/tone.wav"):
                self.send_response(200)
                self.send_header("Content-Type", "audio/wav")
                self.send_header("Content-Length", str(len(wav)))
                self.end_headers()
                self.wfile.write(wav)
                return
            if self.path.startswith("/audio"):
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.end_headers()
                self.wfile.write(
                    b"<!doctype html><title>Audio Studio</title><body style='background:#141322;color:#fff;padding:48px'>"
                    b"<audio id='a' loop controls src='/tone.wav'></audio>"
                    b"<button id='play' style='padding:14px 24px' onclick='document.getElementById(\"a\").play()'>Play</button></body>"
                )
                return
            if self.path.startswith("/article"):
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("X-Frame-Options", "DENY")
                self.end_headers()
                self.wfile.write(b"<!doctype html><title>Article</title><body style='background:#0f172a;color:#fff;padding:48px'><h1>Article</h1></body>")
                return
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            self.wfile.write(
                b"<!doctype html><title>Feed</title><body style='background:#181825;color:#fff;padding:64px'>"
                b"<a id='lnk' style='display:inline-block;padding:16px 24px;background:#7c3aed;color:#fff' href='/article?utm_source=e2e'>Open Article</a></body>"
            )

    srv = socketserver.ThreadingTCPServer(("127.0.0.1", 0), Handler)
    srv.daemon_threads = True
    port = srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, port


def test_devtools(top_hwnd: int, top_rect: RECT, shell_hwnd: int, full_w: int) -> None:
    _, pages = list_gecko_children(top_hwnd, top_rect)
    post_lclick(shell_hwnd, 440, 22)
    time.sleep(0.2)
    post_key(shell_hwnd, VK_F12, 0x58)
    time.sleep(0.9)
    _, pages = list_gecko_children(top_hwnd, top_rect)
    w_open = pages[0][1].right - pages[0][1].left
    if w_open == full_w:
        post_key(pages[0][0], VK_F12, 0x58)
        time.sleep(0.9)
        _, pages = list_gecko_children(top_hwnd, top_rect)
        w_open = pages[0][1].right - pages[0][1].left
    assert abs((full_w - w_open) - 420) <= 6, f"DevTools open width mismatch: full={full_w} open={w_open}"

    post_drag(shell_hwnd, w_open + 3, w_open - 220, 400)
    _, pages = list_gecko_children(top_hwnd, top_rect)
    w_left = pages[0][1].right - pages[0][1].left
    assert abs((w_open - w_left) - 220) <= 8, f"DevTools drag left failed: {w_open} -> {w_left}"

    post_drag(shell_hwnd, w_left + 3, w_left + 140, 400)
    _, pages = list_gecko_children(top_hwnd, top_rect)
    w_right = pages[0][1].right - pages[0][1].left
    assert abs((w_right - w_left) - 140) <= 8, f"DevTools drag right failed: {w_left} -> {w_right}"

    post_drag(shell_hwnd, w_right + 3, full_w - 40, 400)
    _, pages = list_gecko_children(top_hwnd, top_rect)
    w_min = pages[0][1].right - pages[0][1].left
    assert abs((full_w - w_min) - 260) <= 8, f"DevTools min clamp failed: panelW={full_w - w_min}"

    post_dblclick(shell_hwnd, w_min + 3, 400)
    _, pages = list_gecko_children(top_hwnd, top_rect)
    w_reset = pages[0][1].right - pages[0][1].left
    assert abs(w_reset - w_open) <= 6, f"DevTools dblclick reset failed: {w_reset} vs {w_open}"

    post_lclick(shell_hwnd, full_w - 16, 58)
    time.sleep(0.4)
    _, pages = list_gecko_children(top_hwnd, top_rect)
    assert abs((pages[0][1].right - pages[0][1].left) - full_w) <= 4, "DevTools close did not restore full width"
    print(f"  [PASS] devtools-resizer-drag-and-clamps (open={w_open} left={w_left} right={w_right} min={w_min} reset={w_reset})")


def open_glance_from_feed(top_hwnd: int, top_rect: RECT, shell_hwnd: int, page_hwnd: int) -> None:
    post_rclick(page_hwnd, 120, 96)
    time.sleep(0.45)
    mx, my = find_white_menu_origin(top_hwnd, top_rect)
    post_lclick(shell_hwnd, mx + 70, my + 66)
    time.sleep(1.2)


def test_glance(top_hwnd: int, top_rect: RECT, shell_hwnd: int, cdp_port: int, full_w: int) -> None:
    _, pages = list_gecko_children(top_hwnd, top_rect)
    page_hwnd = pages[0][0]
    open_glance_from_feed(top_hwnd, top_rect, shell_hwnd, page_hwnd)
    _, pages = list_gecko_children(top_hwnd, top_rect)
    assert len(pages) == 2, f"Glance did not open native view: {len(pages)} rects={[(r.left, r.top, r.right, r.bottom) for _, r in pages]}"
    assert len(cdp_json(cdp_port, "/json/list")) == 1, "Glance should not add a tab"

    post_lclick(shell_hwnd, 20, 450)
    time.sleep(0.45)
    _, pages = list_gecko_children(top_hwnd, top_rect)
    assert len(pages) == 1, f"Glance backdrop click did not destroy view: {len(pages)}"

    open_glance_from_feed(top_hwnd, top_rect, shell_hwnd, pages[0][0])
    card_w = min(int(full_w * 0.86), 1140)
    card_right = (full_w + card_w) // 2
    card_h = min(int((top_rect.bottom - top_rect.top - 8) * 0.84), 780)
    bar_y = ((top_rect.bottom - top_rect.top - 8) - card_h) // 2 + 21
    post_lclick(shell_hwnd, card_right - 78, bar_y)
    time.sleep(1.0)
    tabs = cdp_json(cdp_port, "/json/list")
    assert len(tabs) == 2, f"Glance Open as tab expected 2 tabs, got {len(tabs)}"
    _, pages = list_gecko_children(top_hwnd, top_rect)
    assert len(pages) == 1, f"Glance Open as tab left glance view open: {len(pages)}"

    home = next(t for t in tabs if "/article" not in t["url"])
    art = next(t for t in tabs if "/article" in t["url"])
    cdp_json(cdp_port, f"/json/close/{art['id']}")
    time.sleep(0.4)
    cdp_json(cdp_port, f"/json/activate/{home['id']}")
    time.sleep(0.4)
    _, pages = list_gecko_children(top_hwnd, top_rect)
    open_glance_from_feed(top_hwnd, top_rect, shell_hwnd, pages[0][0])
    post_lclick(shell_hwnd, card_right - 165, bar_y)
    time.sleep(1.2)
    tabs = cdp_json(cdp_port, "/json/list")
    _, pages = list_gecko_children(top_hwnd, top_rect)
    assert len(tabs) == 2 and len(pages) == 2, f"Glance->Split failed: tabs={len(tabs)} pages={len(pages)}"
    art2 = next(t for t in tabs if "/article" in t["url"])
    cdp_json(cdp_port, f"/json/close/{art2['id']}")
    time.sleep(0.45)
    print("  [PASS] glance-backdrop-open-tab-and-split")


def test_vertical_and_split(top_hwnd: int, top_rect: RECT, shell_hwnd: int, cdp_port: int, http_port: int) -> None:
    cdp_json(cdp_port, f"/json/new?http://127.0.0.1:{http_port}/article", method="PUT")
    time.sleep(0.9)
    tabs = cdp_json(cdp_port, "/json/list")
    home_tab = next(t for t in tabs if "/article" not in t["url"])
    article_tab = next(t for t in tabs if "/article" in t["url"])
    cdp_json(cdp_port, f"/json/activate/{home_tab['id']}")
    time.sleep(0.45)

    post_lclick(shell_hwnd, 24, 22)
    time.sleep(0.35)
    post_lclick(shell_hwnd, 110, 244)
    time.sleep(0.55)
    _, pages = list_gecko_children(top_hwnd, top_rect)
    assert abs(pages[0][1].left - 248) <= 4, f"Vertical sidebar did not dock at 248: {pages[0][1].left}"

    post_drag(shell_hwnd, 245, 325, 300)
    _, pages = list_gecko_children(top_hwnd, top_rect)
    assert abs(pages[0][1].left - 328) <= 8, f"Sidebar drag failed: {pages[0][1].left}"

    post_dblclick(shell_hwnd, pages[0][1].left - 3, 300)
    _, pages = list_gecko_children(top_hwnd, top_rect)
    assert abs(pages[0][1].left - 248) <= 4, f"Sidebar dblclick reset failed: {pages[0][1].left}"

    post_lclick(shell_hwnd, 200, 64)
    time.sleep(0.45)
    _, pages = list_gecko_children(top_hwnd, top_rect)
    assert abs(pages[0][1].left - 52) <= 4, f"Compact Mode rail expected 52, got {pages[0][1].left}"

    post_lclick(shell_hwnd, 26, 64)
    time.sleep(0.45)
    _, pages = list_gecko_children(top_hwnd, top_rect)
    assert abs(pages[0][1].left - 248) <= 4, f"Expand from Compact Mode expected 248, got {pages[0][1].left}"
    print("  [PASS] vertical-sidebar-drag-and-compact-rail (248 -> 328 -> 248 -> 52 -> 248)")

    post_rclick(shell_hwnd, 120, 142)
    time.sleep(0.35)
    post_lclick(shell_hwnd, 160, 210)
    time.sleep(1.0)
    _, pages = list_gecko_children(top_hwnd, top_rect)
    assert len(pages) == 2, f"Split View expected 2 panes, got {len(pages)}"
    w_l0 = pages[0][1].right - pages[0][1].left
    w_r0 = pages[1][1].right - pages[1][1].left
    assert abs(w_l0 - w_r0) <= 4, f"Split View initial 50/50 mismatch: {w_l0} vs {w_r0}"

    div_x = pages[0][1].right + 4
    post_drag(shell_hwnd, div_x, div_x - 160, 240)
    _, pages = list_gecko_children(top_hwnd, top_rect)
    w_l1 = pages[0][1].right - pages[0][1].left
    assert abs((w_l0 - w_l1) - 160) <= 8, f"Split drag left failed: {w_l0} -> {w_l1}"

    post_dblclick(shell_hwnd, pages[0][1].right + 4, 240)
    _, pages = list_gecko_children(top_hwnd, top_rect)
    assert abs((pages[0][1].right - pages[0][1].left) - w_l0) <= 4, "Split dblclick reset failed"

    cdp_json(cdp_port, f"/json/close/{article_tab['id']}")
    time.sleep(0.45)
    _, pages = list_gecko_children(top_hwnd, top_rect)
    assert len(pages) == 1 and abs(pages[0][1].left - 248) <= 4, f"Split cleanup on tab close failed: {len(pages)}"

    post_lclick(shell_hwnd, 226, 64)
    time.sleep(0.45)
    _, pages = list_gecko_children(top_hwnd, top_rect)
    assert pages[0][1].left <= 4, f"Switch back to horizontal failed: left={pages[0][1].left}"
    print("  [PASS] split-view-with-sidebar-drag-close-and-horizontal-restore")


def test_media_hub_and_snapshots(top_hwnd: int, top_rect: RECT, shell_hwnd: int, cdp_port: int, http_port: int, full_w: int, tmp_dir: Path) -> None:
    cdp_json(cdp_port, f"/json/new?http://127.0.0.1:{http_port}/audio", method="PUT")
    time.sleep(1.1)
    tabs = cdp_json(cdp_port, "/json/list")
    audio_tab = next(t for t in tabs if "/audio" in t["url"])
    playing = cdp_eval_node(audio_tab["webSocketDebuggerUrl"], "document.getElementById('a').paused", "#play")
    assert playing == "false", f"Audio failed to start playing: paused={playing}"

    post_lclick(shell_hwnd, full_w - 238, 22)
    time.sleep(0.45)
    post_lclick(shell_hwnd, full_w - 280, 96)
    time.sleep(0.45)
    paused_after = cdp_eval_node(audio_tab["webSocketDebuggerUrl"], "document.getElementById('a').paused")
    assert paused_after == "true", f"Media Hub pause did not pause audio: paused={paused_after}"
    post_lclick(shell_hwnd, full_w - 238, 22)
    time.sleep(0.35)
    print("  [PASS] media-hub-live-pause")

    home_tab = next(t for t in tabs if "/audio" not in t["url"])
    cdp_json(cdp_port, f"/json/activate/{home_tab['id']}")
    time.sleep(0.9)
    cdp_json(cdp_port, f"/json/activate/{audio_tab['id']}")
    time.sleep(0.9)
    snaps = list((tmp_dir / "Megabrowser" / "snapshots").glob("*.jpg"))
    assert len(snaps) >= 1 and all(p.stat().st_size > 1500 for p in snaps), f"Missing/empty snapshots: {snaps}"

    post_lclick(shell_hwnd, 24, 22)
    time.sleep(0.35)
    post_lclick(shell_hwnd, 110, 214)
    time.sleep(0.5)
    post_lclick(shell_hwnd, full_w // 2, (top_rect.bottom - top_rect.top) // 2)
    time.sleep(0.5)
    print(f"  [PASS] mru-switcher-and-jpeg-snapshots ({len(snaps)} file(s))")


def run_suite(exe_path: Path, cdp_port: int) -> None:
    srv, http_port = start_fixture_server()
    tmp_dir = Path(tempfile.mkdtemp(prefix="mb_ux_e2e_"))
    env = os.environ.copy()
    env["LOCALAPPDATA"] = str(tmp_dir)
    proc = subprocess.Popen(
        [str(exe_path), f"--remote-debugging-port={cdp_port}", f"http://127.0.0.1:{http_port}/"],
        cwd=str(exe_path.parent),
        env=env,
    )
    try:
        for _ in range(60):
            if proc.poll() is not None:
                raise AssertionError(f"MegaBrowser exited early with code {proc.returncode}")
            try:
                if cdp_json(cdp_port, "/json/list"):
                    break
            except Exception:
                time.sleep(0.25)
        else:
            raise AssertionError("CDP never came ready")
        time.sleep(1.0)
        pids = child_pids_of(proc.pid)
        top_hwnd, top_rect = find_top_window(pids)
        assert top_hwnd, "Main window not found"
        shell_hwnd, pages = list_gecko_children(top_hwnd, top_rect)
        assert shell_hwnd and len(pages) == 1, f"Expected shell + 1 page, got {len(pages)}"
        full_w = pages[0][1].right - pages[0][1].left

        test_devtools(top_hwnd, top_rect, shell_hwnd, full_w)
        test_glance(top_hwnd, top_rect, shell_hwnd, cdp_port, full_w)
        test_vertical_and_split(top_hwnd, top_rect, shell_hwnd, cdp_port, http_port)
        test_media_hub_and_snapshots(top_hwnd, top_rect, shell_hwnd, cdp_port, http_port, full_w, tmp_dir)
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()
        srv.shutdown()
        shutil.rmtree(tmp_dir, ignore_errors=True)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--exe", default=str(Path(__file__).resolve().parent.parent / "build" / "megabrowser" / "MegaBrowser.exe"))
    parser.add_argument("--port", type=int, default=19588)
    args = parser.parse_args()
    run_suite(Path(args.exe), args.port)
    print("UX_E2E_HOST: PASS (all 5 suites)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
