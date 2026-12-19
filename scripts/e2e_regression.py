import argparse
import ctypes
import hashlib
import http.server
import json
import math
import os
import shutil
import socketserver
import struct
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse
from ctypes import wintypes
from pathlib import Path

user32 = ctypes.windll.user32
gdi32 = ctypes.windll.gdi32
user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))

INPUT_MOUSE = 0
INPUT_KEYBOARD = 1
MOUSEEVENTF_MOVE = 0x0001
MOUSEEVENTF_LEFTDOWN = 0x0002
MOUSEEVENTF_LEFTUP = 0x0004
MOUSEEVENTF_RIGHTDOWN = 0x0008
MOUSEEVENTF_RIGHTUP = 0x0010
MOUSEEVENTF_MIDDLEDOWN = 0x0020
MOUSEEVENTF_MIDDLEUP = 0x0040
MOUSEEVENTF_ABSOLUTE = 0x8000
KEYEVENTF_KEYUP = 0x0002
KEYEVENTF_UNICODE = 0x0004

REPO_ROOT = Path(__file__).resolve().parent.parent
REPORT_PATH = REPO_ROOT / "docs" / "e2e-regression-report.json"
DEFAULT_EXES = [
    REPO_ROOT / "build" / "megabrowser" / "MegaBrowser.exe",
    REPO_ROOT / "host" / "MegaBrowser.exe",
]


class MOUSEINPUT(ctypes.Structure):
    _fields_ = [
        ("dx", wintypes.LONG),
        ("dy", wintypes.LONG),
        ("mouseData", wintypes.DWORD),
        ("dwFlags", wintypes.DWORD),
        ("time", wintypes.DWORD),
        ("dwExtraInfo", ctypes.c_size_t),
    ]


class KEYBDINPUT(ctypes.Structure):
    _fields_ = [
        ("wVk", wintypes.WORD),
        ("wScan", wintypes.WORD),
        ("dwFlags", wintypes.DWORD),
        ("time", wintypes.DWORD),
        ("dwExtraInfo", ctypes.c_size_t),
    ]


class INPUT_UNION(ctypes.Union):
    _fields_ = [("mi", MOUSEINPUT), ("ki", KEYBDINPUT)]


class INPUT(ctypes.Structure):
    _fields_ = [("type", wintypes.DWORD), ("u", INPUT_UNION)]


def send_click(x, y, button="left"):
    sw = user32.GetSystemMetrics(0)
    sh = user32.GetSystemMetrics(1)
    ax = int(x * 65535 / max(1, sw - 1))
    ay = int(y * 65535 / max(1, sh - 1))
    if button == "right":
        down, up = MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP
    elif button == "middle":
        down, up = MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP
    else:
        down, up = MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP
    arr = (INPUT * 3)()
    arr[0].type = INPUT_MOUSE
    arr[0].u.mi = MOUSEINPUT(ax, ay, 0, MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE, 0, 0)
    arr[1].type = INPUT_MOUSE
    arr[1].u.mi = MOUSEINPUT(ax, ay, 0, down | MOUSEEVENTF_ABSOLUTE, 0, 0)
    arr[2].type = INPUT_MOUSE
    arr[2].u.mi = MOUSEINPUT(ax, ay, 0, up | MOUSEEVENTF_ABSOLUTE, 0, 0)
    user32.SendInput(3, arr, ctypes.sizeof(INPUT))


def send_key(vk, ctrl=False, shift=False, alt=False):
    seq = []
    if ctrl:
        seq.append((0x11, 0))
    if alt:
        seq.append((0x12, 0))
    if shift:
        seq.append((0x10, 0))
    seq.append((vk, 0))
    seq.append((vk, KEYEVENTF_KEYUP))
    if shift:
        seq.append((0x10, KEYEVENTF_KEYUP))
    if alt:
        seq.append((0x12, KEYEVENTF_KEYUP))
    if ctrl:
        seq.append((0x11, KEYEVENTF_KEYUP))
    arr = (INPUT * len(seq))()
    for i, (k, fl) in enumerate(seq):
        arr[i].type = INPUT_KEYBOARD
        arr[i].u.ki = KEYBDINPUT(k, 0, fl, 0, 0)
    user32.SendInput(len(seq), arr, ctypes.sizeof(INPUT))


def send_text(text):
    arr = (INPUT * (len(text) * 2))()
    idx = 0
    for ch in text:
        code = ord(ch)
        arr[idx].type = INPUT_KEYBOARD
        arr[idx].u.ki = KEYBDINPUT(0, code, KEYEVENTF_UNICODE, 0, 0)
        idx += 1
        arr[idx].type = INPUT_KEYBOARD
        arr[idx].u.ki = KEYBDINPUT(0, code, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP, 0, 0)
        idx += 1
    user32.SendInput(idx, arr, ctypes.sizeof(INPUT))


def find_mb_hwnd(pid, timeout=20.0):
    deadline = time.time() + timeout
    found = []

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def enum_cb(hwnd, _lp):
        p = wintypes.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(p))
        if p.value == pid and user32.IsWindowVisible(hwnd):
            cls = ctypes.create_unicode_buffer(64)
            user32.GetClassNameW(hwnd, cls, 64)
            if cls.value == "megabrowser_host":
                found.append(hwnd)
                return False
        return True

    while time.time() < deadline:
        found.clear()
        user32.EnumWindows(enum_cb, 0)
        if found:
            return found[0]
        time.sleep(0.2)
    return None


def sample_rgb(hwnd, fx=0.5, fy=0.5):
    rc = wintypes.RECT()
    user32.GetWindowRect(hwnd, ctypes.byref(rc))
    cx = rc.left + int((rc.right - rc.left) * fx)
    cy = rc.top + int((rc.bottom - rc.top) * fy)
    hdc = user32.GetDC(0)
    col = gdi32.GetPixel(hdc, cx, cy)
    user32.ReleaseDC(0, hdc)
    return (col & 0xFF, (col >> 8) & 0xFF, (col >> 16) & 0xFF)


def is_color_near(rgb, target, tol=35):
    return all(abs(rgb[i] - target[i]) <= tol for i in range(3))


def wait_for_rgb(hwnd, target, timeout=4.0, tol=35):
    deadline = time.time() + timeout
    last = (0, 0, 0)
    while time.time() < deadline:
        last = sample_rgb(hwnd)
        if is_color_near(last, target, tol):
            return True, last
        time.sleep(0.15)
    return False, last


def resolve_exe(explicit):
    if explicit:
        p = Path(explicit)
        if p.exists():
            return p
    for cand in DEFAULT_EXES:
        if cand.exists():
            return cand
    raise FileNotFoundError("MegaBrowser.exe not found")


class FixtureServer:
    def __init__(self):
        self.hits = {}
        self.reports = []
        outer = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_POST(self):
                parsed = urllib.parse.urlparse(self.path)
                path = parsed.path
                outer.hits["POST:" + path] = outer.hits.get("POST:" + path, 0) + 1
                n = int(self.headers.get("Content-Length", "0"))
                body = self.rfile.read(n).decode("utf-8", "replace") if n > 0 else ""
                if path == "/post-export":
                    payload = f"POST_OK:{body}".encode("utf-8")
                    self.send_response(200)
                    self.send_header("Content-Type", "application/octet-stream")
                    self.send_header("Content-Disposition", 'attachment; filename="mb_post_export.txt"')
                    self.send_header("Content-Length", str(len(payload)))
                    self.end_headers()
                    self.wfile.write(payload)
                    return
                self.send_response(404)
                self.end_headers()

            def do_GET(self):
                parsed = urllib.parse.urlparse(self.path)
                qs = urllib.parse.parse_qs(parsed.query, keep_blank_values=True)
                path = parsed.path
                outer.hits[path] = outer.hits.get(path, 0) + 1
                n = outer.hits[path]
                if path == "/report":
                    outer.reports.append({k: v[0] for k, v in qs.items()})
                    self.send_response(204)
                    self.end_headers()
                    return
                if path == "/page-a":
                    html = f"""<!doctype html><html><head><title>PageA-{n}</title></head>
                    <body style="margin:0;background:#2040a0;color:#fff;font:28px sans-serif">
                    <div style="padding:24px">PAGE A #{n} NEEDLE_TEXT</div>
                    <script>
                      var bc = document.cookie || "";
                      var bl = ""; try {{ bl = localStorage.getItem("mb_u") || ""; }} catch(e) {{}}
                      if (!bc) {{
                        document.cookie = "mb_prof=default_secret; path=/";
                        try {{ localStorage.setItem("mb_u", "default_secret"); }} catch(e) {{}}
                      }}
                      fetch("/report?tag=page-a&hit={n}&bc=" + encodeURIComponent(bc) + "&bl=" + encodeURIComponent(bl));
                    </script></body></html>"""
                    self._html(html)
                    return
                if path == "/page-b":
                    html = f"""<!doctype html><html><head><title>PageB-{n}</title></head>
                    <body style="margin:0;background:#1f7a3e;color:#fff;font:28px sans-serif">
                    <div style="padding:24px">PAGE B #{n}</div>
                    <script>fetch("/report?tag=page-b&hit={n}");</script></body></html>"""
                    self._html(html)
                    return
                if path == "/page-c":
                    html = f"""<!doctype html><html><head><title>PageC-{n}</title></head>
                    <body style="margin:0;background:#993366;color:#fff;font:28px sans-serif">
                    <div style="padding:24px">PAGE C #{n}</div>
                    <script>fetch("/report?tag=page-c&hit={n}");</script></body></html>"""
                    self._html(html)
                    return
                if path == "/slow-frame":
                    time.sleep(2.5)
                    self._html("<html><body>iframe ok</body></html>")
                    return
                if path == "/slow-iframe":
                    html = """<!doctype html><html><head><title>SlowIframe</title></head>
                    <body style="margin:0;background:#b86b00;color:#fff;font:28px sans-serif">
                    <div style="padding:24px">AMBER</div>
                    <iframe src="/slow-frame" style="width:8px;height:8px;border:0"></iframe>
                    <script>fetch("/report?tag=slow-iframe");</script></body></html>"""
                    self._html(html)
                    return
                if path == "/check-profile":
                    html = f"""<!doctype html><html><head><title>ProfCheck-{n}</title></head>
                    <body style="margin:0;background:#7a1f5c;color:#fff;font:28px sans-serif">
                    <div style="padding:24px">PROF CHECK #{n}</div>
                    <script>
                      var c = document.cookie || "";
                      var l = ""; try {{ l = localStorage.getItem("mb_u") || ""; }} catch(e) {{}}
                      fetch("/report?tag=check-profile&hit={n}&cookie=" + encodeURIComponent(c) + "&ls=" + encodeURIComponent(l));
                    </script></body></html>"""
                    self._html(html)
                    return
                if path == "/link-host":
                    html = """<!doctype html><html><head><title>LinkHost</title></head>
                    <body style="margin:0;background:#1d4e89">
                    <a href="/middle-target" style="display:block;width:100vw;height:100vh;background:#1d4e89;color:#fff;font:40px sans-serif;text-decoration:none">OPEN LINK</a>
                    <script>fetch("/report?tag=link-host");</script></body></html>"""
                    self._html(html)
                    return
                if path == "/middle-target":
                    html = """<!doctype html><html><head><title>MiddleTarget</title></head>
                    <body style="margin:0;background:#0d9488;color:#fff;font:32px sans-serif">
                    <div>MIDDLE OK</div>
                    <script>fetch("/report?tag=middle-target");</script></body></html>"""
                    self._html(html)
                    return
                if path == "/tone.wav":
                    sr = 44100
                    dur = 15
                    n_samples = sr * dur
                    data = bytearray(n_samples * 2)
                    for i in range(0, n_samples, 4):
                        val = int(4000 * math.sin(2 * math.pi * 440 * i / sr))
                        struct.pack_into("<h", data, i * 2, val)
                    hdr = struct.pack("<4sI4s4sIHHIIHH4sI", b"RIFF", 36 + len(data), b"WAVE", b"fmt ", 16, 1, 1, sr, sr * 2, 2, 16, b"data", len(data))
                    raw = hdr + bytes(data)
                    try:
                        self.send_response(200)
                        self.send_header("Content-Type", "audio/wav")
                        self.send_header("Content-Length", str(len(raw)))
                        self.end_headers()
                        self.wfile.write(raw)
                    except OSError:
                        pass
                    return
                if path == "/media-rate":
                    html = """<!doctype html><html><head><title>MediaRate</title></head>
                    <body style="margin:0;background:#0f766e;color:#fff;font:28px sans-serif;height:100vh">
                    <audio id="a" src="/tone.wav" preload="auto"></audio>
                    <script>
                      var a = document.getElementById("a");
                      a.volume = 0.01;
                      var started = false;
                      function begin() {
                        if (started) return;
                        started = true;
                        a.play().then(function() {
                          setTimeout(function() {
                            a.playbackRate = 2.0;
                            setTimeout(function() {
                              var t0 = a.currentTime;
                              setTimeout(function() {
                                var t1 = a.currentTime;
                                fetch("/report?tag=media-rate&t0=" + t0.toFixed(3) + "&t1=" + t1.toFixed(3) + "&rate=" + a.playbackRate + "&paused=" + a.paused);
                              }, 1500);
                            }, 400);
                          }, 200);
                        }).catch(function(e) {
                          fetch("/report?tag=media-rate&err=" + encodeURIComponent(String(e)));
                        });
                      }
                      document.addEventListener("click", function() {
                        if (a.readyState >= 2) begin();
                        else a.addEventListener("canplay", begin, { once: true });
                      });
                    </script></body></html>"""
                    self._html(html)
                    return
                if path == "/dep-probe":
                    html = """<!doctype html><html><head><title>DepProbe</title></head>
                    <body style="margin:0;background:#1e293b;color:#fff;font:20px sans-serif">
                    <canvas id="c" width="32" height="32"></canvas>
                    <script>
                      (async function() {
                        var res = {};
                        var v = document.createElement("video");
                        var a = document.createElement("audio");
                        res.ogg_opus = a.canPlayType('audio/ogg; codecs="opus"');
                        res.ogg_vorbis = a.canPlayType('audio/ogg; codecs="vorbis"');
                        res.mp3 = a.canPlayType("audio/mpeg");
                        res.flac = a.canPlayType("audio/flac");
                        res.vp9 = v.canPlayType('video/webm; codecs="vp9"');
                        res.av1 = v.canPlayType('video/mp4; codecs="av01.0.04M.08"');
                        res.h264 = v.canPlayType('video/mp4; codecs="avc1.42E01E"');
                        res.mse_vp9 = (typeof MediaSource !== "undefined" && MediaSource.isTypeSupported('video/webm; codecs="vp9"')) ? "1" : "0";
                        res.mse_av1 = (typeof MediaSource !== "undefined" && MediaSource.isTypeSupported('video/mp4; codecs="av01.0.04M.08"')) ? "1" : "0";
                        res.rec_opus = (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported("audio/ogg;codecs=opus")) ? "1" : "0";
                        try {
                          var dig = await crypto.subtle.digest("SHA-256", new Uint8Array([1, 2, 3]));
                          var key = await crypto.subtle.generateKey({name: "AES-GCM", length: 256}, true, ["encrypt", "decrypt"]);
                          var iv = new Uint8Array(12);
                          var enc = await crypto.subtle.encrypt({name: "AES-GCM", iv: iv}, key, new Uint8Array([42]));
                          var dec = new Uint8Array(await crypto.subtle.decrypt({name: "AES-GCM", iv: iv}, key, enc));
                          res.webcrypto = (dig.byteLength === 32 && dec[0] === 42) ? "ok" : "bad";
                        } catch (e) {
                          res.webcrypto = "err:" + String(e);
                        }
                        try {
                          var gl = document.getElementById("c").getContext("webgl2");
                          res.webgl2 = gl ? "ok" : "none";
                        } catch (e) {
                          res.webgl2 = "err:" + String(e);
                        }
                        try {
                          var ad = navigator.gpu ? await navigator.gpu.requestAdapter() : null;
                          var dev = ad ? await ad.requestDevice() : null;
                          res.webgpu = dev ? "ok" : (ad ? "no_dev" : "no_adapter");
                        } catch (e) {
                          res.webgpu = "err:" + String(e);
                        }
                        try {
                          var fmt = new Intl.DateTimeFormat("ru-RU", {month: "long"}).format(new Date(Date.UTC(2026, 0, 15)));
                          res.icu = fmt && fmt.length > 0 ? "ok" : "empty";
                        } catch (e) {
                          res.icu = "err:" + String(e);
                        }
                        var qs = Object.keys(res).map(function(k) { return k + "=" + encodeURIComponent(res[k]); }).join("&");
                        fetch("/report?tag=dep-probe&" + qs);
                      })();
                    </script></body></html>"""
                    self._html(html)
                    return
                if path == "/fullscreen-test":
                    html = """<!doctype html><html><head><title>FullscreenTest</title></head>
                    <body style="margin:0;background:#111827;color:#fff;font:24px sans-serif">
                    <div id="box" style="width:100vw;height:100vh;background:#14532d;display:flex;align-items:center;justify-content:center;cursor:pointer">CLICK_FULLSCREEN</div>
                    <script>
                      var box = document.getElementById("box");
                      document.addEventListener("fullscreenchange", function() {
                        var active = document.fullscreenElement === box ? "1" : "0";
                        fetch("/report?tag=fs-change&active=" + active + "&w=" + window.innerWidth + "&h=" + window.innerHeight);
                        if (active === "1") {
                          setTimeout(function() {
                            var r = box.getBoundingClientRect();
                            fetch("/report?tag=fs-stable&w=" + window.innerWidth + "&h=" + window.innerHeight + "&bw=" + Math.round(r.width) + "&bh=" + Math.round(r.height));
                          }, 350);
                        }
                      });
                      box.addEventListener("click", function() {
                        box.requestFullscreen().then(function() {
                          fetch("/report?tag=fs-req&ok=1");
                        }).catch(function(e) {
                          fetch("/report?tag=fs-req&ok=0&err=" + encodeURIComponent(String(e)));
                        });
                      });
                    </script></body></html>"""
                    self._html(html)
                    return
                if path == "/blob-export":
                    html = """<!doctype html><html><head><title>BlobExport</title></head>
                    <body style="margin:0;background:#1e3a5f;color:#fff;font:24px sans-serif">
                    <button id="exp" style="width:100vw;height:100vh;background:#1e3a5f;color:#fff;border:0;font:28px sans-serif;cursor:pointer">EXPORT_JSON</button>
                    <script>
                      document.getElementById("exp").addEventListener("click", function() {
                        var blob = new Blob([JSON.stringify({ok: true, source: "mb_blob_export"})], {type: "application/json"});
                        var u = URL.createObjectURL(blob);
                        var a = document.createElement("a");
                        a.href = u;
                        a.download = "mb_blob_export_test.json";
                        document.body.appendChild(a);
                        a.click();
                        a.remove();
                        fetch("/report?tag=blob-clicked&ok=1");
                      });
                    </script></body></html>"""
                    self._html(html)
                    return
                if path == "/post-export":
                    self.send_response(405)
                    self.end_headers()
                    return
                if path == "/noref-dl":
                    ref = self.headers.get("Referer", "")
                    outer.reports.append({"tag": "noref-dl", "referer": ref})
                    payload = b"NOREF_DL_OK"
                    self.send_response(200)
                    self.send_header("Content-Type", "application/octet-stream")
                    self.send_header("Content-Disposition", 'attachment; filename="mb_noref_dl.txt"')
                    self.send_header("Content-Length", str(len(payload)))
                    self.end_headers()
                    self.wfile.write(payload)
                    return
                if path == "/post-form":
                    html = """<!doctype html><html><head><title>PostExport</title></head>
                    <body style="margin:0;background:#c026d3;color:#fff;font:24px sans-serif">
                    <form id="f" method="POST" action="/post-export">
                      <input type="hidden" name="token" value="once_42"/>
                      <button id="go" type="submit" style="display:block;width:100vw;height:60vh;background:#c026d3;color:#fff;border:0;font:26px sans-serif;cursor:pointer">POST_EXPORT</button>
                    </form>
                    <a id="nr" href="/noref-dl" referrerpolicy="no-referrer" style="display:block;width:100vw;height:40vh;background:#1e40af;color:#fff;text-align:center;line-height:40vh;text-decoration:none">NOREF_DL</a>
                    </body></html>"""
                    self._html(html)
                    return
                if path == "/draft-guard":
                    html = """<!doctype html><html><head><title>DraftGuard</title></head>
                    <body style="margin:0;background:#0f766e;color:#fff;font:24px sans-serif">
                    <textarea id="draft" style="display:block;width:100vw;height:60vh;background:#0f766e;color:#fff;border:0;font:28px sans-serif;padding:16px;box-sizing:border-box"></textarea>
                    <button id="ping" style="display:block;width:100vw;height:40vh;background:#115e59;color:#fff;border:0;font:28px sans-serif;cursor:pointer">PING_DRAFT</button>
                    <script>
                      var d = document.getElementById("draft");
                      window.addEventListener("beforeunload", function(e) {
                        if (d.value.length > 0) {
                          e.preventDefault();
                          e.returnValue = "";
                          fetch("/report?tag=bu-fired&val=" + encodeURIComponent(d.value));
                        }
                      });
                      document.getElementById("ping").addEventListener("click", function() {
                        fetch("/report?tag=draft-alive&val=" + encodeURIComponent(d.value));
                      });
                    </script></body></html>"""
                    self._html(html)
                    return
                if path == "/oauth-host":
                    html = """<!doctype html><html><head><title>OAuthHost</title></head>
                    <body style="margin:0;background:#b45309;color:#fff;font:24px sans-serif">
                    <button id="b1" style="display:block;width:100vw;height:50vh;background:#b45309;color:#fff;border:0;font:28px sans-serif;cursor:pointer">OAUTH_DIRECT</button>
                    <button id="b2" style="display:block;width:100vw;height:50vh;background:#92400e;color:#fff;border:0;font:28px sans-serif;cursor:pointer">OAUTH_BLANK</button>
                    <script>
                      var blocked = window.open("/oauth-popup?mode=blocked", "blocked_win", "width=400,height=400");
                      fetch("/report?tag=oauth-unprompted&blocked=" + (blocked === null ? "1" : "0"));
                      window.addEventListener("message", function(ev) {
                        if (ev.data && ev.data.token) {
                          fetch("/report?tag=oauth-msg&token=" + encodeURIComponent(ev.data.token) + "&mode=" + encodeURIComponent(ev.data.mode || ""));
                        }
                      });
                      document.getElementById("b1").addEventListener("click", function() {
                        var w = window.open("/oauth-popup?mode=direct", "oauth_win", "width=520,height=600");
                        fetch("/report?tag=oauth-open&mode=direct&hasWin=" + (w ? "1" : "0"));
                      });
                      document.getElementById("b2").addEventListener("click", function() {
                        var w = window.open("", "oauth_blank", "width=520,height=600");
                        if (w) { w.location = "/oauth-popup?mode=blank"; }
                        fetch("/report?tag=oauth-open&mode=blank&hasWin=" + (w ? "1" : "0"));
                      });
                    </script></body></html>"""
                    self._html(html)
                    return
                if path == "/oauth-popup":
                    mode = qs.get("mode", ["direct"])[0]
                    html = f"""<!doctype html><html><head><title>OAuthPopup-{mode}</title></head>
                    <body style="margin:0;background:#065f46;color:#fff;font:24px sans-serif">
                    <div style="padding:24px">OAUTH_POPUP_{mode}</div>
                    <script>
                      var hasOpener = !!window.opener;
                      fetch("/report?tag=popup-ran&mode={mode}&hasOpener=" + (hasOpener ? "1" : "0"));
                      if (hasOpener) {{
                        window.opener.postMessage({{token: "oauth_ok_99", mode: "{mode}"}}, "*");
                      }}
                      setTimeout(function() {{ window.close(); }}, 200);
                    </script></body></html>"""
                    self._html(html)
                    return
                if path == "/perm-test":
                    html = """<!doctype html><html><head><title>PermTest</title></head>
                    <body style="margin:0;background:#0e7490;color:#fff;font:24px sans-serif">
                    <button id="req" style="display:block;width:100vw;height:100vh;background:#0e7490;color:#fff;border:0;font:28px sans-serif;cursor:pointer">REQUEST_NOTIF</button>
                    <script>
                      fetch("/report?tag=perm-init&host=" + encodeURIComponent(location.host) + "&initPerm=" + encodeURIComponent(Notification.permission));
                      document.getElementById("req").addEventListener("click", function() {
                        Notification.requestPermission().then(function(res) {
                          fetch("/report?tag=perm-res&host=" + encodeURIComponent(location.host) + "&res=" + encodeURIComponent(res) + "&perm=" + encodeURIComponent(Notification.permission));
                        });
                      });
                    </script></body></html>"""
                    self._html(html)
                    return
                if path == "/clip-write":
                    html = """<!doctype html><html><head><title>ClipWrite</title></head>
                    <body style="margin:0;background:#1d4ed8;color:#fff;font:24px sans-serif">
                    <button id="cw" style="display:block;width:100vw;height:100vh;background:#1d4ed8;color:#fff;border:0;font:28px sans-serif;cursor:pointer">CLIP_WRITE</button>
                    <script>
                      document.getElementById("cw").addEventListener("click", function() {
                        navigator.clipboard.writeText("MB_CLIP_SECRET_77").then(function() {
                          fetch("/report?tag=clip-write&ok=1");
                        }).catch(function(e) {
                          fetch("/report?tag=clip-write&ok=0&err=" + encodeURIComponent(String(e)));
                        });
                      });
                    </script></body></html>"""
                    self._html(html)
                    return
                if path == "/clip-read":
                    html = """<!doctype html><html><head><title>ClipRead</title></head>
                    <body style="margin:0;background:#7c2d12;color:#fff;font:24px sans-serif">
                    <button id="cr" style="display:block;width:100vw;height:100vh;background:#7c2d12;color:#fff;border:0;font:28px sans-serif;cursor:pointer">CLIP_READ</button>
                    <script>
                      document.getElementById("cr").addEventListener("click", function() {
                        navigator.clipboard.readText().then(function(txt) {
                          fetch("/report?tag=clip-read&ok=1&text=" + encodeURIComponent(txt));
                        }).catch(function(e) {
                          fetch("/report?tag=clip-read&ok=0&err=" + encodeURIComponent(String(e)));
                        });
                      });
                    </script></body></html>"""
                    self._html(html)
                    return
                if path == "/webrtc-test":
                    html = """<!doctype html><html><head><title>WebRTCTest</title></head>
                    <body style="margin:0;background:#312e81;color:#fff;font:24px sans-serif">
                    <canvas id="c" width="160" height="120"></canvas>
                    <video id="rv" autoplay muted playsinline width="160" height="120"></video>
                    <script>
                      (async function() {
                        var reported = false;
                        var dcMsg = "";
                        var vw = 0;
                        var vh = 0;
                        var gum = "0";
                        var pc1 = null;
                        var pc2 = null;
                        var drawTimer = null;
                        function sendReport(extra) {
                          if (reported) return;
                          reported = true;
                          var ice = pc1 ? (pc1.iceConnectionState || "") : "";
                          var q = "?tag=webrtc&pc=" + (pc1 && pc2 ? "1" : "0") + "&gum=" + gum + "&dc=" + encodeURIComponent(dcMsg) + "&vw=" + vw + "&vh=" + vh + "&ice=" + encodeURIComponent(ice) + (extra || "");
                          fetch("/report" + q);
                          if (drawTimer) clearInterval(drawTimer);
                          try { if (pc1) pc1.close(); if (pc2) pc2.close(); } catch(e) {}
                        }
                        try {
                          var c = document.getElementById("c");
                          var ctx = c.getContext("2d");
                          var tick = 0;
                          drawTimer = setInterval(function() {
                            tick++;
                            ctx.fillStyle = "#22c55e";
                            ctx.fillRect(0, 0, 160, 120);
                            ctx.fillStyle = "#ffffff";
                            ctx.fillRect((tick * 11) % 130, 30, 30, 30);
                          }, 60);
                          var stream = c.captureStream(15);
                          var tracks = stream.getVideoTracks();
                          if (tracks.length > 0 && navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === "function") {
                            gum = "1";
                          }
                          pc1 = new RTCPeerConnection();
                          pc2 = new RTCPeerConnection();
                          pc1.onicecandidate = function(ev) {
                            if (ev.candidate) pc2.addIceCandidate(ev.candidate).catch(function(){});
                          };
                          pc2.onicecandidate = function(ev) {
                            if (ev.candidate) pc1.addIceCandidate(ev.candidate).catch(function(){});
                          };
                          tracks.forEach(function(t) { pc1.addTrack(t, stream); });
                          var dc1 = pc1.createDataChannel("mb-dc");
                          dc1.onopen = function() {
                            dc1.send("WEBRTC_PING_99");
                          };
                          dc1.onmessage = function(ev) {
                            dcMsg = String(ev.data || "");
                          };
                          pc2.ondatachannel = function(ev) {
                            ev.channel.onmessage = function(m) {
                              if (m.data === "WEBRTC_PING_99") {
                                ev.channel.send("WEBRTC_PONG_99");
                              }
                            };
                          };
                          var rv = document.getElementById("rv");
                          pc2.ontrack = function(ev) {
                            rv.srcObject = (ev.streams && ev.streams[0]) ? ev.streams[0] : new MediaStream([ev.track]);
                            rv.play().catch(function(){});
                          };
                          var offer = await pc1.createOffer();
                          await pc1.setLocalDescription(offer);
                          await pc2.setRemoteDescription(offer);
                          var answer = await pc2.createAnswer();
                          await pc2.setLocalDescription(answer);
                          await pc1.setRemoteDescription(answer);
                          var deadline = Date.now() + 10000;
                          var timer = setInterval(function() {
                            vw = rv.videoWidth || 0;
                            vh = rv.videoHeight || 0;
                            var iceOk = pc1 && (pc1.iceConnectionState === "connected" || pc1.iceConnectionState === "completed");
                            if (dcMsg === "WEBRTC_PONG_99" && vw > 0 && rv.readyState >= 2 && iceOk) {
                              clearInterval(timer);
                              sendReport("");
                            } else if (Date.now() > deadline) {
                              clearInterval(timer);
                              sendReport("");
                            }
                          }, 100);
                        } catch (e) {
                          sendReport("&err=" + encodeURIComponent(String(e)));
                        }
                      })();
                    </script></body></html>"""
                    self._html(html)
                    return
                if path == "/video-fs":
                    html = """<!doctype html><html><head><title>VideoFS</title></head>
                    <body style="margin:0;background:#1e1b4b;overflow:hidden">
                    <div id="player" style="position:fixed;inset:0;background:#1e1b4b">
                      <div id="top-zone" style="position:fixed;left:0;top:0;width:100vw;height:55vh;background:#1e1b4b;cursor:pointer;z-index:10">
                        <canvas id="vc" width="320" height="180" style="position:fixed;left:0;top:0;width:16px;height:9px;opacity:0.01;pointer-events:none"></canvas>
                        <video id="vid" autoplay muted playsinline style="width:320px;height:180px;display:block;pointer-events:none;background:#1e1b4b"></video>
                      </div>
                      <iframe id="vframe" allowfullscreen src="/video-iframe" style="position:fixed;left:0;top:55vh;width:100vw;height:45vh;border:0;z-index:5"></iframe>
                    </div>
                    <script>
                      var vc = document.getElementById("vc");
                      var vctx = vc.getContext("2d");
                      var vid = document.getElementById("vid");
                      var player = document.getElementById("player");
                      var tick = 0;
                      var readySent = false;
                      setInterval(function() {
                        tick++;
                        vctx.fillStyle = "#1e1b4b";
                        vctx.fillRect(0, 0, 320, 180);
                        vctx.fillStyle = "#facc15";
                        vctx.fillRect((tick * 13) % 260, 10, 60, 40);
                        if (!readySent && vid.videoWidth > 0) {
                          readySent = true;
                          fetch("/report?tag=vid-ready&vw=" + vid.videoWidth + "&vh=" + vid.videoHeight + "&tick=" + tick);
                        }
                      }, 50);
                      vid.srcObject = vc.captureStream(20);
                      vid.play().catch(function(){});
                      document.getElementById("top-zone").addEventListener("click", function() {
                        fetch("/report?tag=vfs-click&fs=" + (document.fullscreenElement ? "1" : "0"));
                        if (document.fullscreenElement) {
                          document.exitFullscreen();
                        } else {
                          player.requestFullscreen().then(function() {
                            fetch("/report?tag=vfs-req&ok=1");
                          }).catch(function(e) {
                            fetch("/report?tag=vfs-req&ok=0&err=" + encodeURIComponent(String(e)));
                          });
                        }
                      });
                      document.addEventListener("fullscreenchange", function() {
                        fetch("/report?tag=vfs&active=" + (document.fullscreenElement ? "1" : "0") + "&w=" + window.innerWidth + "&h=" + window.innerHeight + "&vw=" + (vid.videoWidth || 0) + "&frames=" + tick);
                      });
                    </script></body></html>"""
                    self._html(html)
                    return
                if path == "/video-iframe":
                    html = """<!doctype html><html><head><title>VideoIframe</title></head>
                    <body style="margin:0;background:#1e1b4b;overflow:hidden">
                    <canvas id="ic" width="160" height="90" style="position:fixed;left:0;top:0;width:8px;height:5px;opacity:0.01;pointer-events:none"></canvas>
                    <video id="iv" autoplay muted playsinline style="width:100vw;height:100vh;display:block;object-fit:fill;background:#1e1b4b"></video>
                    <script>
                      var ic = document.getElementById("ic");
                      var ictx = ic.getContext("2d");
                      var iv = document.getElementById("iv");
                      var itick = 0;
                      setInterval(function() {
                        itick++;
                        ictx.fillStyle = "#1e1b4b";
                        ictx.fillRect(0, 0, 160, 90);
                        ictx.fillStyle = "#38bdf8";
                        ictx.fillRect((itick * 9) % 120, 20, 40, 40);
                      }, 60);
                      iv.srcObject = ic.captureStream(15);
                      iv.play().catch(function(){});
                      document.body.addEventListener("click", function() {
                        if (document.fullscreenElement) {
                          document.exitFullscreen();
                        } else {
                          iv.requestFullscreen();
                        }
                      });
                      document.addEventListener("fullscreenchange", function() {
                        fetch("/report?tag=iframe-fs&active=" + (document.fullscreenElement ? "1" : "0") + "&w=" + window.innerWidth + "&h=" + window.innerHeight + "&vw=" + (iv.videoWidth || 0));
                      });
                    </script></body></html>"""
                    self._html(html)
                    return
                if path == "/data-export":
                    html = """<!doctype html><html><head><title>DataExport</title></head>
                    <body style="margin:0;background:#064e3b;color:#fff;font:24px sans-serif">
                    <a id="dl-data" href="data:text/plain;charset=utf-8,MB_DATA_EXPORT_OK_42" download="mb_data_export.txt" style="display:block;width:100vw;height:50vh;background:#064e3b;color:#fff;text-decoration:none">DATA_EXPORT</a>
                    <a id="dl-http" href="/http-zone-file" style="display:block;width:100vw;height:50vh;background:#064e3b;color:#fff;text-decoration:none">HTTP_ZONE_EXPORT</a>
                    </body></html>"""
                    self._html(html)
                    return
                if path == "/http-zone-file":
                    payload = b"MB_HTTP_ZONE_OK_99"
                    self.send_response(200)
                    self.send_header("Content-Type", "application/octet-stream")
                    self.send_header("Content-Disposition", 'attachment; filename="mb_http_zone.txt"')
                    self.send_header("Content-Length", str(len(payload)))
                    self.end_headers()
                    self.wfile.write(payload)
                    return
                self.send_response(404)
                self.end_headers()

            def _html(self, body):
                raw = body.encode("utf-8")
                try:
                    self.send_response(200)
                    self.send_header("Content-Type", "text/html; charset=utf-8")
                    self.send_header("Content-Length", str(len(raw)))
                    self.end_headers()
                    self.wfile.write(raw)
                except OSError:
                    pass

        class Reusable(socketserver.ThreadingTCPServer):
            allow_reuse_address = True
            daemon_threads = True

        self.server = Reusable(("127.0.0.1", 0), Handler)
        self.port = self.server.server_address[1]
        self.base = f"http://127.0.0.1:{self.port}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.server2 = Reusable(("127.0.0.1", 0), Handler)
        self.port2 = self.server2.server_address[1]
        self.base2 = f"http://127.0.0.1:{self.port2}"
        threading.Thread(target=self.server2.serve_forever, daemon=True).start()

    def close(self):
        try:
            self.server.server_close()
        except OSError:
            pass
        try:
            self.server2.server_close()
        except OSError:
            pass


def proc_cmdline(pid):
    k32 = ctypes.windll.kernel32
    ntdll = ctypes.windll.ntdll
    h = k32.OpenProcess(0x1000, False, pid)
    if not h:
        return ""
    try:
        buf = ctypes.create_string_buffer(8192)
        ret_len = wintypes.ULONG(0)
        st = ntdll.NtQueryInformationProcess(h, 60, buf, len(buf), ctypes.byref(ret_len))
        if st != 0:
            return ""
        length = struct.unpack_from("<H", buf.raw, 0)[0]
        ptr = struct.unpack_from("<Q", buf.raw, 8)[0]
        base = ctypes.addressof(buf)
        if not length or ptr < base or ptr + length > base + len(buf):
            return ""
        off = ptr - base
        return buf.raw[off : off + length].decode("utf-16-le", errors="ignore")
    finally:
        k32.CloseHandle(h)


def find_e10s_tab_pids(host_pid):
    class PROCESSENTRY32W(ctypes.Structure):
        _fields_ = [
            ("dwSize", wintypes.DWORD),
            ("cntUsage", wintypes.DWORD),
            ("th32ProcessID", wintypes.DWORD),
            ("th32DefaultHeapID", ctypes.c_size_t),
            ("th32ModuleID", wintypes.DWORD),
            ("cntThreads", wintypes.DWORD),
            ("th32ParentProcessID", wintypes.DWORD),
            ("pcPriClassBase", wintypes.LONG),
            ("dwFlags", wintypes.DWORD),
            ("szExeFile", ctypes.c_wchar * 260),
        ]

    k32 = ctypes.windll.kernel32
    snap = k32.CreateToolhelp32Snapshot(0x2, 0)
    if snap == wintypes.HANDLE(-1).value:
        return []
    procs = []
    try:
        pe = PROCESSENTRY32W()
        pe.dwSize = ctypes.sizeof(pe)
        if k32.Process32FirstW(snap, ctypes.byref(pe)):
            while True:
                procs.append((pe.th32ProcessID, pe.th32ParentProcessID, pe.szExeFile.lower()))
                if not k32.Process32NextW(snap, ctypes.byref(pe)):
                    break
    finally:
        k32.CloseHandle(snap)
    rt_pids = {
        pid
        for pid, ppid, name in procs
        if ppid == host_pid and name in ("megabrowserruntime.exe", "vgebedrocktest.exe") and "--e10s-host" in proc_cmdline(pid)
    }
    return [
        str(pid)
        for pid, ppid, name in procs
        if ppid in rt_pids and name == "plugin-container.exe" and proc_cmdline(pid).rstrip().endswith("tab")
    ]


def read_state(data_dir):
    for _ in range(8):
        try:
            return json.loads((data_dir / "state.json").read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            time.sleep(0.05)
    return json.loads((data_dir / "state.json").read_text(encoding="utf-8"))


def run_suite(exe_path, vm_mode=False, report_path=REPORT_PATH):
    con = ctypes.windll.kernel32.GetConsoleWindow()
    if con:
        user32.ShowWindow(con, 6)
    srv = FixtureServer()
    tmp_local = tempfile.mkdtemp(prefix="mb-e2e-")
    data_dir = Path(tmp_local) / "Megabrowser"
    data_dir.mkdir(parents=True, exist_ok=True)
    seed = {
        "version": 1,
        "identities": [
            {"id": "default", "name": "Default", "color": "#7c3aed", "isPrivate": False},
            {"id": "private", "name": "Private", "color": "#4b5563", "isPrivate": True},
            {"id": "identity-work", "name": "WorkProfile", "color": "#0284c7", "isPrivate": False},
        ],
        "groups": [
            {
                "id": "loose-w1",
                "name": "Tabs",
                "color": "#64748b",
                "identityId": "default",
                "windowId": "1",
                "tabIds": ["tab-a", "tab-b"],
                "activeTabId": "tab-a",
                "collapsed": False,
                "loose": True,
            },
            {
                "id": "grp-del",
                "name": "DeleteMe",
                "color": "#dc2626",
                "identityId": "default",
                "windowId": "1",
                "tabIds": ["tab-del"],
                "activeTabId": "tab-del",
                "collapsed": False,
                "loose": False,
            },
        ],
        "savedGroups": [],
        "windows": {"1": {"id": "1", "name": "Window 1", "identityId": "default"}},
        "tabs": {
            "tab-a": {"id": "tab-a", "url": f"{srv.base}/page-a", "title": "PageA", "icon": None, "identityId": None, "state": "active", "lastActive": int(time.time() * 1000)},
            "tab-b": {"id": "tab-b", "url": f"{srv.base}/page-b", "title": "PageB", "icon": None, "identityId": None, "state": "active", "lastActive": int(time.time() * 1000)},
            "tab-del": {"id": "tab-del", "url": f"{srv.base}/page-b", "title": "DelTab", "icon": None, "identityId": None, "state": "sleeping", "lastActive": int(time.time() * 1000)},
        },
        "closed": [],
        "bookmarks": [],
        "history": [],
        "predictor": {},
        "activeGroupId": "loose-w1",
        "oobeCompleted": True,
        "settings": {"searchEngine": "duckduckgo", "startupBehavior": "last-session", "locale": "en", "theme": "dark"},
    }
    (data_dir / "state.json").write_text(json.dumps(seed), encoding="utf-8")

    env = os.environ.copy()
    env["LOCALAPPDATA"] = tmp_local
    env["VGE_PREFS"] = "media.autoplay.default=0"
    mb_log_f = open(Path(report_path).parent / "mb-stdout.log", "wb") if vm_mode else subprocess.DEVNULL
    proc = subprocess.Popen([str(exe_path)], env=env, stdout=mb_log_f, stderr=mb_log_f)
    tests = []

    def record(tid, passed, detail):
        tests.append({"id": tid, "passed": bool(passed), "detail": detail})
        print(f"[{'PASS' if passed else 'FAIL'}] {tid}", flush=True)

    try:
        hwnd = find_mb_hwnd(proc.pid, timeout=20.0)
        if not hwnd:
            record("T01_startup_and_render", False, "window did not appear")
            return tests
        user32.SetForegroundWindow(hwnd)
        rc = wintypes.RECT()
        user32.GetWindowRect(hwnd, ctypes.byref(rc))
        scale = user32.GetDpiForWindow(hwnd) / 96.0
        w_css = int((rc.right - rc.left) / scale)

        def pt(cx, cy):
            return (rc.left + int(cx * scale), rc.top + int(cy * scale))

        t1_deadline = time.time() + 45.0
        while time.time() < t1_deadline and srv.hits.get("/page-a", 0) < 1:
            time.sleep(0.15)
        ok1, rgb1 = wait_for_rgb(hwnd, (32, 64, 160), tol=15, timeout=max(5.0, t1_deadline - time.time()))
        record("T01_startup_and_render", ok1 and srv.hits.get("/page-a", 0) >= 1, {"rgb": rgb1, "hits": srv.hits.get("/page-a", 0)})

        send_click(*pt(440, 22), button="right")
        time.sleep(0.45)
        send_key(0x28)
        time.sleep(0.15)
        send_key(0x0D)
        time.sleep(0.45)
        send_text("RenamedMenu")
        time.sleep(0.15)
        send_key(0x0D)
        time.sleep(0.55)
        st_ren1 = read_state(data_dir)
        g_ren1 = next((g for g in st_ren1["groups"] if g["id"] == "grp-del"), {})
        send_click(*pt(440, 22), button="left")
        time.sleep(0.06)
        send_click(*pt(440, 22), button="left")
        time.sleep(0.35)
        send_text("RenamedChip")
        time.sleep(0.15)
        send_key(0x0D)
        time.sleep(0.55)
        st_ren2 = read_state(data_dir)
        g_ren2 = next((g for g in st_ren2["groups"] if g["id"] == "grp-del"), {})
        record(
            "T26_group_rename_menu_and_inline",
            g_ren1.get("name") == "RenamedMenu" and g_ren2.get("name") == "RenamedChip",
            {"after_menu": g_ren1.get("name"), "after_inline": g_ren2.get("name")},
        )

        send_click(*pt(440, 22), button="right")
        time.sleep(0.45)
        send_key(0x23)
        time.sleep(0.15)
        send_key(0x0D)
        time.sleep(0.45)
        send_key(0x09)
        time.sleep(0.15)
        send_key(0x0D)
        time.sleep(0.7)
        st = read_state(data_dir)
        grp_ids = [g["id"] for g in st["groups"]]
        record("T02_group_delete_confirm", "grp-del" not in grp_ids, {"groups": grp_ids})

        send_key(0x09, ctrl=True)
        ok_b, rgb_b = wait_for_rgb(hwnd, (31, 122, 62), timeout=10.0)
        send_key(0x4B, ctrl=True)
        time.sleep(0.5)
        send_text("Suspend all inactive")
        time.sleep(0.3)
        send_key(0x0D)
        time.sleep(0.8)
        rgb_pal = sample_rgb(hwnd)
        send_key(0x09, ctrl=True, shift=True)
        ok_sw, rgb_sw = wait_for_rgb(hwnd, (32, 64, 160), timeout=8.0)
        before_rel = srv.hits.get("/page-a", 0)
        send_key(0x52, ctrl=True)
        time.sleep(2.5)
        ok_rel, rgb_rel = wait_for_rgb(hwnd, (32, 64, 160), timeout=8.0)
        record(
            "T03_suspend_wake_reload",
            ok_b and is_color_near(rgb_pal, (31, 122, 62)) and ok_sw and ok_rel and srv.hits.get("/page-a", 0) > before_rel,
            {"rgb_b": rgb_b, "rgb_pal": rgb_pal, "rgb_sw": rgb_sw, "rgb_rel": rgb_rel, "hits_before": before_rel, "hits_after": srv.hits.get("/page-a", 0)},
        )

        time.sleep(0.35)
        slept = False
        for _ in range(2):
            user32.SetForegroundWindow(hwnd)
            send_click(*pt(900, 22), button="left")
            time.sleep(0.25)
            send_click(*pt(480, 22), button="right")
            time.sleep(0.75)
            send_key(0x23)
            time.sleep(0.2)
            for _ in range(4):
                send_key(0x26)
                time.sleep(0.15)
            send_key(0x0D)
            sl_deadline = time.time() + 3.5
            while time.time() < sl_deadline:
                if read_state(data_dir)["tabs"]["tab-a"]["state"] == "sleeping":
                    slept = True
                    break
                time.sleep(0.15)
            if slept:
                break
            send_key(0x1B)
            time.sleep(0.25)
        pa_before_wake = srv.hits.get("/page-a", 0)
        send_click(*pt(480, 22), button="left")
        ok_sl, rgb_sl = wait_for_rgb(hwnd, (32, 64, 160), timeout=5.0)
        wake_deadline = time.time() + 4.0
        while time.time() < wake_deadline and srv.hits.get("/page-a", 0) <= pa_before_wake:
            time.sleep(0.15)
        time.sleep(0.35)
        record("T04_sleep_wake_imposter", slept and ok_sl, {"slept": slept, "rgb": rgb_sl})

        send_key(0x4C, ctrl=True)
        time.sleep(0.25)
        send_text(f"{srv.base}/slow-iframe")
        send_key(0x0D)
        time.sleep(1.3)
        rgb_mid = sample_rgb(hwnd)
        ok_done, rgb_done = wait_for_rgb(hwnd, (184, 107, 0), timeout=3.0)
        record(
            "T05_slow_iframe_no_stuck_loading",
            is_color_near(rgb_mid, (184, 107, 0)) and ok_done,
            {"rgb_mid": rgb_mid, "rgb_done": rgb_done},
        )

        send_key(0x25, alt=True)
        ok_back, rgb_back = wait_for_rgb(hwnd, (32, 64, 160), timeout=4.0)
        send_key(0x27, alt=True)
        ok_fwd, rgb_fwd = wait_for_rgb(hwnd, (184, 107, 0), timeout=4.0)
        record("T06_history_back_forward", ok_back and ok_fwd, {"rgb_back": rgb_back, "rgb_fwd": rgb_fwd})

        send_key(0x54, ctrl=True)
        time.sleep(0.5)
        send_text(f"{srv.base}/page-c")
        send_key(0x0D)
        ok_c, rgb_c = wait_for_rgb(hwnd, (153, 51, 102), timeout=5.0)
        send_key(0x57, ctrl=True)
        time.sleep(0.5)
        send_key(0x54, ctrl=True, shift=True)
        ok_reopen, rgb_reopen = wait_for_rgb(hwnd, (153, 51, 102), timeout=5.0)
        record("T07_tab_new_close_reopen", ok_c and ok_reopen, {"rgb_c": rgb_c, "rgb_reopen": rgb_reopen})

        send_key(0x46, ctrl=True)
        time.sleep(0.3)
        send_text("PAGE C")
        time.sleep(0.3)
        send_key(0x1B)
        time.sleep(0.4)
        rgb_find = sample_rgb(hwnd)
        record("T08_find_bar_open_close", is_color_near(rgb_find, (153, 51, 102)), {"rgb": rgb_find})

        send_key(0x4C, ctrl=True)
        time.sleep(0.25)
        send_text(f"{srv.base}/page-a")
        send_key(0x0D)
        wait_for_rgb(hwnd, (32, 64, 160), timeout=4.0)
        hits_before_confirm = srv.hits.get("/page-a", 0)
        send_click(*pt(w_css - 199, 22), button="left")
        time.sleep(0.6)
        send_key(0x28)
        time.sleep(0.15)
        send_key(0x28)
        time.sleep(0.15)
        send_key(0x28)
        time.sleep(0.15)
        send_key(0x0D)
        time.sleep(0.75)
        hits_during_confirm = srv.hits.get("/page-a", 0)
        reports_before_confirm = len([r for r in srv.reports if r.get("tag") == "page-a"])
        send_key(0x09)
        time.sleep(0.2)
        send_key(0x0D)
        deadline_t9 = time.time() + 8.0
        while time.time() < deadline_t9:
            pa_now = [r for r in srv.reports if r.get("tag") == "page-a"]
            if len(pa_now) > reports_before_confirm and pa_now[-1].get("bc", "x") == "":
                break
            time.sleep(0.15)
        pa_reports = [r for r in srv.reports if r.get("tag") == "page-a"]
        last_pa = pa_reports[-1] if pa_reports else {}
        record(
            "T09_live_tab_profile_switch_confirm_reload",
            hits_during_confirm == hits_before_confirm
            and srv.hits.get("/page-a", 0) > hits_before_confirm
            and last_pa.get("bc", "x") == ""
            and last_pa.get("bl", "x") == "",
            {"before": hits_before_confirm, "during": hits_during_confirm, "after": srv.hits.get("/page-a", 0), "last_report": last_pa},
        )

        send_key(0x54, ctrl=True)
        time.sleep(0.5)
        send_click(*pt(w_css - 199, 22), button="left")
        time.sleep(0.45)
        send_key(0x28)
        time.sleep(0.12)
        send_key(0x28)
        time.sleep(0.12)
        send_key(0x0D)
        time.sleep(0.5)
        send_key(0x4C, ctrl=True)
        time.sleep(0.25)
        send_text(f"{srv.base}/check-profile")
        send_key(0x0D)
        deadline_t10 = time.time() + 10.0
        while time.time() < deadline_t10:
            if [r for r in srv.reports if r.get("tag") == "check-profile"]:
                break
            time.sleep(0.2)
        pc_reports = [r for r in srv.reports if r.get("tag") == "check-profile"]
        last_pc = pc_reports[-1] if pc_reports else {}
        record(
            "T10_new_tab_profile_isolation",
            bool(pc_reports) and last_pc.get("cookie", "x") == "" and last_pc.get("ls", "x") == "",
            {"last_report": last_pc},
        )

        send_key(0x4C, ctrl=True)
        time.sleep(0.25)
        send_text(f"{srv.base}/link-host")
        send_key(0x0D)
        ok_lh, _ = wait_for_rgb(hwnd, (29, 78, 137), timeout=10.0)
        tabs_before_mid = len(read_state(data_dir)["tabs"])
        send_click(rc.left + (rc.right - rc.left) // 2, rc.top + (rc.bottom - rc.top) // 2, button="middle")
        time.sleep(2.0)
        tabs_after_mid = len(read_state(data_dir)["tabs"])
        mid_hits = srv.hits.get("/middle-target", 0)
        record(
            "T11_middle_click_link_background_tab",
            ok_lh and tabs_after_mid == tabs_before_mid + 1 and mid_hits >= 1,
            {"tabs_before": tabs_before_mid, "tabs_after": tabs_after_mid, "middle_hits": mid_hits},
        )

        rgb_before_ctx = sample_rgb(hwnd, 0.55, 0.55)
        send_click(rc.left + (rc.right - rc.left) // 2, rc.top + (rc.bottom - rc.top) // 2, button="right")
        time.sleep(0.6)
        rgb_after_ctx = sample_rgb(hwnd, 0.55, 0.55)
        ctx_opened = not is_color_near(rgb_before_ctx, rgb_after_ctx, tol=15)
        send_key(0x1B)
        record(
            "T12_page_context_menu",
            ctx_opened,
            {"rgb_before": rgb_before_ctx, "rgb_after": rgb_after_ctx},
        )

        send_click(*pt(450, 22), button="left")
        wait_for_rgb(hwnd, (184, 107, 0), timeout=4.0)
        send_key(0x09, ctrl=True)
        time.sleep(1.5)
        e10s_pids = find_e10s_tab_pids(proc.pid)
        killed = []
        for pid_s in e10s_pids:
            if pid_s.strip().isdigit():
                killed.append(pid_s.strip())
                subprocess.call(["taskkill", "/F", "/PID", pid_s.strip()], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        time.sleep(1.0)
        send_click(*pt(450, 22), button="left")
        ok_rec, rgb_rec = wait_for_rgb(hwnd, (184, 107, 0), timeout=6.0)
        record(
            "T13_background_content_crash_auto_recovery",
            bool(killed) and ok_rec,
            {"killed_pids": killed, "rgb_recovered": rgb_rec},
        )

        send_click(*pt(w_css // 2, 22), button="left")
        time.sleep(0.2)
        send_key(0x4C, ctrl=True)
        time.sleep(0.25)
        send_text(f"{srv.base}/media-rate")
        send_key(0x0D)
        wait_for_rgb(hwnd, (15, 118, 110), timeout=8.0)
        time.sleep(0.25)
        send_click(rc.left + (rc.right - rc.left) // 2, rc.top + (rc.bottom - rc.top) // 2, button="left")
        deadline_mr = time.time() + 15.0
        mr_rep = {}
        while time.time() < deadline_mr:
            mrs = [r for r in srv.reports if r.get("tag") == "media-rate"]
            if mrs:
                mr_rep = mrs[-1]
                break
            time.sleep(0.2)
        dt_mr = float(mr_rep.get("t1", 0)) - float(mr_rep.get("t0", 0)) if "t1" in mr_rep else 0.0
        record(
            "T14_audio_playback_rate_2x",
            bool(mr_rep) and dt_mr >= 1.2 and (mr_rep.get("paused") == "false" or float(mr_rep.get("t1", 0)) >= 4.9),
            {"report": mr_rep, "delta_s": round(dt_mr, 3)},
        )

        user32.SetForegroundWindow(hwnd)
        time.sleep(0.15)
        send_key(0x4C, ctrl=True)
        time.sleep(0.25)
        send_text(f"{srv.base}/dep-probe")
        send_key(0x0D)
        dp_rep = {}
        dp_deadline = time.time() + 10.0
        while time.time() < dp_deadline:
            dp_reps = [r for r in srv.reports if r.get("tag") == "dep-probe"]
            if dp_reps:
                dp_rep = dp_reps[-1]
                break
            time.sleep(0.2)
        gpu_ok = vm_mode or (dp_rep.get("webgl2") == "ok" and dp_rep.get("webgpu") == "ok")
        dp_ok = (
            bool(dp_rep)
            and bool(dp_rep.get("ogg_opus"))
            and bool(dp_rep.get("vp9"))
            and bool(dp_rep.get("av1"))
            and dp_rep.get("rec_opus") == "1"
            and dp_rep.get("webcrypto") == "ok"
            and gpu_ok
            and dp_rep.get("icu") == "ok"
        )
        record("T15_sandbox_dependencies_and_codecs", dp_ok, dp_rep)

        user32.SetForegroundWindow(hwnd)
        time.sleep(0.15)
        send_key(0x4C, ctrl=True)
        time.sleep(0.25)
        send_text(f"{srv.base}/fullscreen-test")
        send_key(0x0D)
        wait_for_rgb(hwnd, (20, 83, 45), timeout=8.0)
        rc_before = wintypes.RECT()
        user32.GetWindowRect(hwnd, ctypes.byref(rc_before))
        w_before = rc_before.right - rc_before.left
        h_before = rc_before.bottom - rc_before.top
        send_click(rc_before.left + w_before // 2, rc_before.top + h_before // 2)
        fs_enter = {}
        fs_deadline = time.time() + 5.0
        while time.time() < fs_deadline:
            fs_reps = [r for r in srv.reports if r.get("tag") == "fs-change" and r.get("active") == "1"]
            if fs_reps:
                fs_enter = fs_reps[-1]
                break
            time.sleep(0.15)
        fs_stable = {}
        st_deadline = time.time() + 3.0
        while time.time() < st_deadline:
            st_reps = [r for r in srv.reports if r.get("tag") == "fs-stable"]
            if st_reps:
                fs_stable = st_reps[-1]
                break
            time.sleep(0.1)
        rc_dom = wintypes.RECT()
        user32.GetWindowRect(hwnd, ctypes.byref(rc_dom))
        w_dom = rc_dom.right - rc_dom.left
        h_dom = rc_dom.bottom - rc_dom.top
        top_rgb_dom = sample_rgb(hwnd, fx=0.5, fy=0.01)
        send_key(0x1B)
        fs_exit = {}
        fs_exit_deadline = time.time() + 5.0
        while time.time() < fs_exit_deadline:
            fs_ex = [r for r in srv.reports if r.get("tag") == "fs-change" and r.get("active") == "0"]
            if fs_ex:
                fs_exit = fs_ex[-1]
                break
            time.sleep(0.15)
        time.sleep(0.3)
        rc_after_esc = wintypes.RECT()
        user32.GetWindowRect(hwnd, ctypes.byref(rc_after_esc))
        h_after_esc = rc_after_esc.bottom - rc_after_esc.top
        send_key(0x7A)
        time.sleep(0.4)
        rc_f11 = wintypes.RECT()
        user32.GetWindowRect(hwnd, ctypes.byref(rc_f11))
        h_f11 = rc_f11.bottom - rc_f11.top
        send_key(0x7A)
        time.sleep(0.4)
        rc_f11_exit = wintypes.RECT()
        user32.GetWindowRect(hwnd, ctypes.byref(rc_f11_exit))
        h_f11_exit = rc_f11_exit.bottom - rc_f11_exit.top
        st_h = int(fs_stable.get("h", "0")) if fs_stable else 0
        fs_ok = (
            bool(fs_enter)
            and bool(fs_exit)
            and bool(fs_stable)
            and st_h > h_before
            and is_color_near(top_rgb_dom, (20, 83, 45), tol=35)
            and h_dom > h_before
            and h_after_esc == h_before
            and h_f11 > h_before
            and h_f11_exit == h_before
        )
        fs_reqs = [r for r in srv.reports if r.get("tag") == "fs-req"]
        record(
            "T16_dom_and_f11_fullscreen",
            fs_ok,
            {
                "before": [w_before, h_before],
                "dom_fs": [w_dom, h_dom],
                "top_rgb_dom": list(top_rgb_dom),
                "after_esc_h": h_after_esc,
                "f11_h": h_f11,
                "after_f11_h": h_f11_exit,
                "enter": fs_enter,
                "stable": fs_stable,
                "exit": fs_exit,
                "reqs": fs_reqs,
            },
        )

        dl_file = Path.home() / "Downloads" / "mb_blob_export_test.json"
        if dl_file.exists():
            dl_file.unlink()
        user32.SetForegroundWindow(hwnd)
        time.sleep(0.15)
        send_key(0x4C, ctrl=True)
        time.sleep(0.25)
        send_text(f"{srv.base}/blob-export")
        send_key(0x0D)
        wait_for_rgb(hwnd, (30, 58, 95), timeout=4.0)
        rc_exp = wintypes.RECT()
        user32.GetWindowRect(hwnd, ctypes.byref(rc_exp))
        send_click((rc_exp.left + rc_exp.right) // 2, (rc_exp.top + rc_exp.bottom) // 2)
        blob_ok = False
        blob_content = ""
        dl_deadline = time.time() + 6.0
        while time.time() < dl_deadline:
            if dl_file.exists() and dl_file.stat().st_size > 0:
                blob_content = dl_file.read_text(encoding="utf-8", errors="replace")
                blob_ok = '"mb_blob_export"' in blob_content
                break
            time.sleep(0.2)
        if dl_file.exists():
            try:
                dl_file.unlink()
            except OSError:
                pass
        record("T17_blob_download_export", blob_ok, {"content": blob_content})

        post_file = Path.home() / "Downloads" / "mb_post_export.txt"
        noref_file = Path.home() / "Downloads" / "mb_noref_dl.txt"
        for f in (post_file, noref_file):
            if f.exists():
                f.unlink()
        user32.SetForegroundWindow(hwnd)
        time.sleep(0.15)
        send_key(0x4C, ctrl=True)
        time.sleep(0.25)
        send_text(f"{srv.base}/post-form")
        send_key(0x0D)
        wait_for_rgb(hwnd, (192, 38, 211), timeout=8.0)
        rc_pf = wintypes.RECT()
        user32.GetWindowRect(hwnd, ctypes.byref(rc_pf))
        send_click((rc_pf.left + rc_pf.right) // 2, rc_pf.top + int((rc_pf.bottom - rc_pf.top) * 0.3))
        post_content = ""
        p_deadline = time.time() + 6.0
        while time.time() < p_deadline:
            if post_file.exists() and post_file.stat().st_size > 0:
                post_content = post_file.read_text(encoding="utf-8", errors="replace")
                break
            time.sleep(0.2)
        send_click((rc_pf.left + rc_pf.right) // 2, rc_pf.top + int((rc_pf.bottom - rc_pf.top) * 0.85))
        noref_content = ""
        nr_deadline = time.time() + 6.0
        while time.time() < nr_deadline:
            if noref_file.exists() and noref_file.stat().st_size > 0:
                noref_content = noref_file.read_text(encoding="utf-8", errors="replace")
                break
            time.sleep(0.2)
        nr_reps = [r for r in srv.reports if r.get("tag") == "noref-dl"]
        nr_ref = nr_reps[-1].get("referer", "MISSING") if nr_reps else "NO_REQ"
        post_hits = srv.hits.get("POST:/post-export", 0)
        get_hits = srv.hits.get("/post-export", 0)
        for f in (post_file, noref_file):
            if f.exists():
                try:
                    f.unlink()
                except OSError:
                    pass
        t18_ok = (
            post_hits == 1
            and get_hits == 0
            and "POST_OK:token=once_42" in post_content
            and "NOREF_DL_OK" in noref_content
            and nr_ref == ""
        )
        record(
            "T18_post_download_and_referrer",
            t18_ok,
            {
                "post_hits": post_hits,
                "get_hits": get_hits,
                "post_content": post_content,
                "noref_content": noref_content,
                "noref_referer": nr_ref,
            },
        )

        user32.SetForegroundWindow(hwnd)
        time.sleep(0.15)
        send_key(0x54, ctrl=True)
        time.sleep(0.4)
        send_key(0x4C, ctrl=True)
        time.sleep(0.2)
        send_text(f"{srv.base}/draft-guard")
        send_key(0x0D)
        ok_dg, _ = wait_for_rgb(hwnd, (15, 118, 110), timeout=8.0)
        time.sleep(0.3)
        tabs_before_dg = len(read_state(data_dir)["tabs"])
        rc_dg = wintypes.RECT()
        user32.GetWindowRect(hwnd, ctypes.byref(rc_dg))
        send_click((rc_dg.left + rc_dg.right) // 2, rc_dg.top + int((rc_dg.bottom - rc_dg.top) * 0.3))
        time.sleep(0.2)
        send_text("UNSAVED_DRAFT_42")
        time.sleep(0.25)
        send_key(0x57, ctrl=True)
        bu_deadline = time.time() + 4.0
        while time.time() < bu_deadline:
            if [r for r in srv.reports if r.get("tag") == "bu-fired"]:
                break
            time.sleep(0.1)
        time.sleep(0.35)
        send_key(0x1B)
        time.sleep(0.5)
        tabs_after_cancel = len(read_state(data_dir)["tabs"])
        send_click((rc_dg.left + rc_dg.right) // 2, rc_dg.top + int((rc_dg.bottom - rc_dg.top) * 0.8))
        alive_deadline = time.time() + 4.0
        draft_alive_val = ""
        while time.time() < alive_deadline:
            da = [r for r in srv.reports if r.get("tag") == "draft-alive"]
            if da:
                draft_alive_val = da[-1].get("val", "")
                break
            time.sleep(0.1)
        bu_before_confirm = len([r for r in srv.reports if r.get("tag") == "bu-fired"])
        send_key(0x57, ctrl=True)
        bu2_deadline = time.time() + 4.0
        while time.time() < bu2_deadline:
            if len([r for r in srv.reports if r.get("tag") == "bu-fired"]) > bu_before_confirm:
                break
            time.sleep(0.1)
        time.sleep(0.35)
        send_key(0x09)
        time.sleep(0.15)
        send_key(0x0D)
        close_deadline = time.time() + 5.0
        tabs_after_confirm = tabs_after_cancel
        while time.time() < close_deadline:
            tabs_after_confirm = len(read_state(data_dir)["tabs"])
            if tabs_after_confirm == tabs_before_dg - 1:
                break
            time.sleep(0.15)
        bu_reps = [r for r in srv.reports if r.get("tag") == "bu-fired"]
        t19_ok = (
            ok_dg
            and len(bu_reps) >= 2
            and tabs_after_cancel == tabs_before_dg
            and draft_alive_val == "UNSAVED_DRAFT_42"
            and tabs_after_confirm == tabs_before_dg - 1
        )
        record(
            "T19_beforeunload_cancel_and_confirm",
            t19_ok,
            {
                "bu_count": len(bu_reps),
                "tabs_before": tabs_before_dg,
                "tabs_after_cancel": tabs_after_cancel,
                "draft_alive_val": draft_alive_val,
                "tabs_after_confirm": tabs_after_confirm,
            },
        )

        def count_popup_windows(prefix):
            hits = []

            @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
            def cb(h, _lp):
                if user32.IsWindowVisible(h):
                    buf = ctypes.create_unicode_buffer(256)
                    user32.GetWindowTextW(h, buf, 256)
                    if buf.value.startswith(prefix):
                        hits.append(buf.value)
                return True

            user32.EnumWindows(cb, 0)
            return hits

        user32.SetForegroundWindow(hwnd)
        time.sleep(0.3)
        send_click(*pt(w_css // 2, 22), button="left")
        time.sleep(0.2)
        send_key(0x4C, ctrl=True)
        time.sleep(0.25)
        send_text(f"{srv.base}/oauth-host")
        send_key(0x0D)
        ok_oa, rgb_oa = wait_for_rgb(hwnd, (180, 83, 9), timeout=8.0)
        rc_oa = wintypes.RECT()
        user32.GetWindowRect(hwnd, ctypes.byref(rc_oa))
        send_click((rc_oa.left + rc_oa.right) // 2, rc_oa.top + int((rc_oa.bottom - rc_oa.top) * 0.3))
        oa1_deadline = time.time() + 8.0
        while time.time() < oa1_deadline:
            if [r for r in srv.reports if r.get("tag") == "oauth-msg" and r.get("mode") == "direct"]:
                break
            time.sleep(0.15)
        time.sleep(0.6)
        popups_after_direct = count_popup_windows("OAuthPopup-")
        user32.SetForegroundWindow(hwnd)
        time.sleep(0.2)
        send_click((rc_oa.left + rc_oa.right) // 2, rc_oa.top + int((rc_oa.bottom - rc_oa.top) * 0.75))
        oa2_deadline = time.time() + 8.0
        while time.time() < oa2_deadline:
            if [r for r in srv.reports if r.get("tag") == "oauth-msg" and r.get("mode") == "blank"]:
                break
            time.sleep(0.15)
        time.sleep(0.6)
        popups_after_blank = count_popup_windows("OAuthPopup-")
        unp = [r for r in srv.reports if r.get("tag") == "oauth-unprompted"]
        direct_msg = [r for r in srv.reports if r.get("tag") == "oauth-msg" and r.get("mode") == "direct"]
        blank_msg = [r for r in srv.reports if r.get("tag") == "oauth-msg" and r.get("mode") == "blank"]
        t20_ok = (
            ok_oa
            and bool(unp) and unp[-1].get("blocked") == "1"
            and bool(direct_msg) and direct_msg[-1].get("token") == "oauth_ok_99"
            and bool(blank_msg) and blank_msg[-1].get("token") == "oauth_ok_99"
            and len(popups_after_direct) == 0
            and len(popups_after_blank) == 0
        )
        record(
            "T20_oauth_popup_opener_postmessage",
            t20_ok,
            {
                "ok_oa": ok_oa,
                "rgb_oa": list(rgb_oa),
                "host_hits": srv.hits.get("/oauth-host", 0),
                "oauth_open": [r for r in srv.reports if r.get("tag") == "oauth-open"],
                "unprompted": unp[-1] if unp else {},
                "direct_msg": direct_msg[-1] if direct_msg else {},
                "blank_msg": blank_msg[-1] if blank_msg else {},
                "popups_after_direct": popups_after_direct,
                "popups_after_blank": popups_after_blank,
                "popup_ran": [r for r in srv.reports if r.get("tag") == "popup-ran"],
            },
        )

        user32.SetForegroundWindow(hwnd)
        time.sleep(0.25)
        send_click(*pt(w_css // 2, 22), button="left")
        time.sleep(0.2)
        send_key(0x4C, ctrl=True)
        time.sleep(0.25)
        send_text(f"{srv.base}/perm-test")
        send_key(0x0D)
        ok_p1, _ = wait_for_rgb(hwnd, (14, 116, 144), timeout=8.0)
        rc_p1 = wintypes.RECT()
        user32.GetWindowRect(hwnd, ctypes.byref(rc_p1))
        send_click((rc_p1.left + rc_p1.right) // 2, (rc_p1.top + rc_p1.bottom) // 2)
        time.sleep(1.0)
        send_key(0x1B)
        p1_deadline = time.time() + 6.0
        while time.time() < p1_deadline:
            if [r for r in srv.reports if r.get("tag") == "perm-res" and r.get("host") == f"127.0.0.1:{srv.port}"]:
                break
            time.sleep(0.15)
        send_click(*pt(w_css // 2, 22), button="left")
        time.sleep(0.2)
        send_key(0x4C, ctrl=True)
        time.sleep(0.25)
        send_text(f"{srv.base2}/perm-test")
        send_key(0x0D)
        p2_init_before = len([r for r in srv.reports if r.get("tag") == "perm-init" and r.get("host") == f"127.0.0.1:{srv.port2}"])
        p2_i_deadline = time.time() + 8.0
        while time.time() < p2_i_deadline:
            if len([r for r in srv.reports if r.get("tag") == "perm-init" and r.get("host") == f"127.0.0.1:{srv.port2}"]) > p2_init_before:
                break
            time.sleep(0.15)
        time.sleep(0.3)
        send_click((rc_p1.left + rc_p1.right) // 2, (rc_p1.top + rc_p1.bottom) // 2)
        time.sleep(1.4)
        send_key(0x09)
        time.sleep(0.3)
        send_key(0x0D)
        p2_deadline = time.time() + 6.0
        while time.time() < p2_deadline:
            if [r for r in srv.reports if r.get("tag") == "perm-res" and r.get("host") == f"127.0.0.1:{srv.port2}"]:
                break
            time.sleep(0.15)
        p2_init_before2 = len([r for r in srv.reports if r.get("tag") == "perm-init" and r.get("host") == f"127.0.0.1:{srv.port2}"])
        send_click(*pt(w_css // 2, 22), button="left")
        time.sleep(0.2)
        send_key(0x52, ctrl=True)
        p2_r_deadline = time.time() + 8.0
        while time.time() < p2_r_deadline:
            if len([r for r in srv.reports if r.get("tag") == "perm-init" and r.get("host") == f"127.0.0.1:{srv.port2}"]) > p2_init_before2:
                break
            time.sleep(0.15)
        p1_res = [r for r in srv.reports if r.get("tag") == "perm-res" and r.get("host") == f"127.0.0.1:{srv.port}"]
        p2_res = [r for r in srv.reports if r.get("tag") == "perm-res" and r.get("host") == f"127.0.0.1:{srv.port2}"]
        p2_init = [r for r in srv.reports if r.get("tag") == "perm-init" and r.get("host") == f"127.0.0.1:{srv.port2}"]
        t21_ok = (
            ok_p1
            and bool(p1_res) and p1_res[-1].get("res") == "denied"
            and bool(p2_res) and p2_res[-1].get("res") == "granted"
            and len(p2_init) >= 2 and p2_init[-1].get("initPerm") == "granted"
        )
        record(
            "T21_site_permission_prompt_ge06",
            t21_ok,
            {
                "deny_res": p1_res[-1] if p1_res else {},
                "allow_res": p2_res[-1] if p2_res else {},
                "reload_init": p2_init[-1] if p2_init else {},
            },
        )

        send_click(*pt(w_css // 2, 22), button="left")
        time.sleep(0.2)
        send_key(0x4C, ctrl=True)
        time.sleep(0.25)
        send_text(f"{srv.base2}/clip-write")
        send_key(0x0D)
        ok_cw, _ = wait_for_rgb(hwnd, (29, 78, 216), timeout=8.0)
        rc_c = wintypes.RECT()
        user32.GetWindowRect(hwnd, ctypes.byref(rc_c))
        send_click((rc_c.left + rc_c.right) // 2, (rc_c.top + rc_c.bottom) // 2)
        cw_deadline = time.time() + 6.0
        while time.time() < cw_deadline:
            if [r for r in srv.reports if r.get("tag") == "clip-write"]:
                break
            time.sleep(0.15)
        send_click(*pt(w_css // 2, 22), button="left")
        time.sleep(0.2)
        send_key(0x4C, ctrl=True)
        time.sleep(0.25)
        send_text(f"{srv.base}/clip-read")
        send_key(0x0D)
        ok_cr, rgb_cr = wait_for_rgb(hwnd, (124, 45, 18), timeout=8.0)
        send_click((rc_c.left + rc_c.right) // 2, (rc_c.top + rc_c.bottom) // 2)
        time.sleep(1.0)
        send_key(0x1B)
        cr1_deadline = time.time() + 6.0
        while time.time() < cr1_deadline:
            if [r for r in srv.reports if r.get("tag") == "clip-read"]:
                break
            time.sleep(0.15)
        cr_before = len([r for r in srv.reports if r.get("tag") == "clip-read"])
        time.sleep(0.25)
        send_click((rc_c.left + rc_c.right) // 2, (rc_c.top + rc_c.bottom) // 2)
        time.sleep(1.0)
        send_key(0x09)
        time.sleep(0.15)
        send_key(0x0D)
        cr2_deadline = time.time() + 6.0
        while time.time() < cr2_deadline:
            if len([r for r in srv.reports if r.get("tag") == "clip-read"]) > cr_before:
                break
            time.sleep(0.15)
        cw_reps = [r for r in srv.reports if r.get("tag") == "clip-write"]
        cr_reps = [r for r in srv.reports if r.get("tag") == "clip-read"]
        t22_ok = (
            ok_cw and ok_cr
            and bool(cw_reps) and cw_reps[-1].get("ok") == "1"
            and len(cr_reps) >= 2
            and cr_reps[0].get("ok") == "0"
            and cr_reps[-1].get("ok") == "1"
            and cr_reps[-1].get("text") == "MB_CLIP_SECRET_77"
        )
        record(
            "T22_clipboard_read_confirm_ge07",
            t22_ok,
            {
                "ok_cw": ok_cw,
                "ok_cr": ok_cr,
                "rgb_cr": list(rgb_cr),
                "hits_cr": srv.hits.get("/clip-read", 0),
                "clip_write": cw_reps[-1] if cw_reps else {},
                "deny": cr_reps[0] if cr_reps else {},
                "allow": cr_reps[-1] if len(cr_reps) >= 2 else {},
            },
        )

        user32.SetForegroundWindow(hwnd)
        time.sleep(0.15)
        send_key(0x54, ctrl=True)
        time.sleep(0.5)
        send_click(*pt(260, 22), button="left")
        time.sleep(0.15)
        send_key(0x4C, ctrl=True)
        time.sleep(0.2)
        send_text(f"{srv.base}/video-fs")
        send_key(0x0D)
        ok_vfs_bg, rgb_vfs = wait_for_rgb(hwnd, (30, 27, 75), timeout=8.0)
        vr_deadline = time.time() + 10.0
        vr_rep = {}
        while time.time() < vr_deadline:
            vrs = [r for r in srv.reports if r.get("tag") == "vid-ready"]
            if vrs:
                vr_rep = vrs[-1]
                break
            time.sleep(0.15)
        time.sleep(0.25)
        rc_vb = wintypes.RECT()
        user32.GetWindowRect(hwnd, ctypes.byref(rc_vb))
        vb_w = rc_vb.right - rc_vb.left
        vb_h = rc_vb.bottom - rc_vb.top

        vfs_before = len([r for r in srv.reports if r.get("tag") == "vfs"])
        send_click(rc_vb.left + vb_w // 2, rc_vb.top + int(vb_h * 0.25))
        vfs_enter = {}
        for _ in range(40):
            cur = [r for r in srv.reports if r.get("tag") == "vfs"]
            if len(cur) > vfs_before and cur[-1].get("active") == "1":
                vfs_enter = cur[-1]
                break
            time.sleep(0.15)
        time.sleep(0.4)
        rc_vfs = wintypes.RECT()
        user32.GetWindowRect(hwnd, ctypes.byref(rc_vfs))
        vfs_h = rc_vfs.bottom - rc_vfs.top

        vfs_before2 = len([r for r in srv.reports if r.get("tag") == "vfs"])
        send_click(rc_vfs.left + (rc_vfs.right - rc_vfs.left) // 2, rc_vfs.top + int(vfs_h * 0.25))
        vfs_exit_btn = {}
        for _ in range(40):
            cur = [r for r in srv.reports if r.get("tag") == "vfs"]
            if len(cur) > vfs_before2 and cur[-1].get("active") == "0":
                vfs_exit_btn = cur[-1]
                break
            time.sleep(0.15)
        time.sleep(0.3)
        rc_vbtn = wintypes.RECT()
        user32.GetWindowRect(hwnd, ctypes.byref(rc_vbtn))
        h_after_btn = rc_vbtn.bottom - rc_vbtn.top

        vfs_before3 = len([r for r in srv.reports if r.get("tag") == "vfs"])
        send_click(rc_vb.left + vb_w // 2, rc_vb.top + int(vb_h * 0.25))
        for _ in range(40):
            cur = [r for r in srv.reports if r.get("tag") == "vfs"]
            if len(cur) > vfs_before3 and cur[-1].get("active") == "1":
                break
            time.sleep(0.15)
        time.sleep(0.3)
        vfs_before4 = len([r for r in srv.reports if r.get("tag") == "vfs"])
        send_key(0x1B)
        vfs_exit_esc = {}
        for _ in range(40):
            cur = [r for r in srv.reports if r.get("tag") == "vfs"]
            if len(cur) > vfs_before4 and cur[-1].get("active") == "0":
                vfs_exit_esc = cur[-1]
                break
            time.sleep(0.15)
        time.sleep(0.3)
        rc_vesc = wintypes.RECT()
        user32.GetWindowRect(hwnd, ctypes.byref(rc_vesc))
        h_after_esc = rc_vesc.bottom - rc_vesc.top

        send_key(0x22, ctrl=True)
        time.sleep(0.4)
        send_key(0x21, ctrl=True)
        wait_for_rgb(hwnd, (30, 27, 75), timeout=4.0)
        time.sleep(0.3)
        rc_vsw = wintypes.RECT()
        user32.GetWindowRect(hwnd, ctypes.byref(rc_vsw))
        h_after_sw = rc_vsw.bottom - rc_vsw.top

        ifs_before = len([r for r in srv.reports if r.get("tag") == "iframe-fs"])
        ifs_enter = {}
        for _ in range(2):
            send_click(rc_vb.left + vb_w // 2, rc_vb.top + int(vb_h * 0.80))
            ifs_deadline = time.time() + 3.0
            while time.time() < ifs_deadline:
                cur = [r for r in srv.reports if r.get("tag") == "iframe-fs"]
                if len(cur) > ifs_before and cur[-1].get("active") == "1":
                    ifs_enter = cur[-1]
                    break
                time.sleep(0.15)
            if ifs_enter:
                break
        time.sleep(0.3)
        rc_ifs = wintypes.RECT()
        user32.GetWindowRect(hwnd, ctypes.byref(rc_ifs))
        h_iframe_fs = rc_ifs.bottom - rc_ifs.top
        ifs_before2 = len([r for r in srv.reports if r.get("tag") == "iframe-fs"])
        send_key(0x1B)
        ifs_exit = {}
        for _ in range(40):
            cur = [r for r in srv.reports if r.get("tag") == "iframe-fs"]
            if len(cur) > ifs_before2 and cur[-1].get("active") == "0":
                ifs_exit = cur[-1]
                break
            time.sleep(0.15)
        time.sleep(0.3)
        rc_iex = wintypes.RECT()
        user32.GetWindowRect(hwnd, ctypes.byref(rc_iex))
        h_after_iframe = rc_iex.bottom - rc_iex.top

        t24_ok = (
            ok_vfs_bg
            and bool(vr_rep)
            and int(vr_rep.get("vw", "0")) > 0
            and bool(vfs_enter)
            and vfs_h > vb_h
            and int(vfs_enter.get("vw", "0")) > 0
            and bool(vfs_exit_btn)
            and h_after_btn == vb_h
            and bool(vfs_exit_esc)
            and h_after_esc == vb_h
            and h_after_sw == vb_h
            and bool(ifs_enter)
            and h_iframe_fs > vb_h
            and bool(ifs_exit)
            and h_after_iframe == vb_h
        )
        record(
            "T24_video_fullscreen_v01_v05",
            t24_ok,
            {
                "ok_vfs_bg": ok_vfs_bg,
                "rgb_vfs": list(rgb_vfs),
                "hits_vfs": srv.hits.get("/video-fs", 0),
                "vid_ready": vr_rep,
                "before_h": vb_h,
                "vfs_h": vfs_h,
                "after_btn_h": h_after_btn,
                "after_esc_h": h_after_esc,
                "after_sw_h": h_after_sw,
                "iframe_fs_h": h_iframe_fs,
                "after_iframe_h": h_after_iframe,
                "vfs_enter": vfs_enter,
                "ifs_enter": ifs_enter,
                "vfs_clicks": [r for r in srv.reports if r.get("tag") == "vfs-click"],
                "vfs_reqs": [r for r in srv.reports if r.get("tag") == "vfs-req"],
            },
        )

        data_file = Path.home() / "Downloads" / "mb_data_export.txt"
        http_file = Path.home() / "Downloads" / "mb_http_zone.txt"
        for f in (data_file, http_file):
            if f.exists():
                f.unlink()
        send_key(0x54, ctrl=True)
        time.sleep(0.5)
        send_click(*pt(w_css - 199, 22), button="left")
        time.sleep(0.45)
        send_key(0x28)
        time.sleep(0.12)
        send_key(0x0D)
        time.sleep(0.4)
        send_click(*pt(260, 22), button="left")
        time.sleep(0.2)
        send_key(0x4C, ctrl=True)
        time.sleep(0.25)
        send_text(f"{srv.base}/data-export")
        send_key(0x0D)
        ok_de, _ = wait_for_rgb(hwnd, (6, 78, 59), timeout=8.0)
        rc_de = wintypes.RECT()
        user32.GetWindowRect(hwnd, ctypes.byref(rc_de))
        send_click((rc_de.left + rc_de.right) // 2, rc_de.top + int((rc_de.bottom - rc_de.top) * 0.25))
        data_content = ""
        data_zone = ""
        for _ in range(40):
            if data_file.exists() and data_file.stat().st_size > 0:
                data_content = data_file.read_text(encoding="utf-8", errors="replace")
                try:
                    data_zone = Path(str(data_file) + ":Zone.Identifier").read_text(encoding="utf-8", errors="replace")
                except OSError:
                    data_zone = ""
                if data_zone:
                    break
            time.sleep(0.2)

        send_click((rc_de.left + rc_de.right) // 2, rc_de.top + int((rc_de.bottom - rc_de.top) * 0.75))
        http_content = ""
        http_zone = ""
        for _ in range(40):
            if http_file.exists() and http_file.stat().st_size > 0:
                http_content = http_file.read_text(encoding="utf-8", errors="replace")
                try:
                    http_zone = Path(str(http_file) + ":Zone.Identifier").read_text(encoding="utf-8", errors="replace")
                except OSError:
                    http_zone = ""
                if http_zone:
                    break
            time.sleep(0.2)

        hist_path = data_dir / "downloads" / "history.json"
        hist_text = ""
        for _ in range(25):
            if hist_path.exists():
                hist_text = hist_path.read_text(encoding="utf-8", errors="replace")
                if "mb_data_export.txt" in hist_text and "mb_http_zone.txt" in hist_text:
                    break
            time.sleep(0.2)

        send_click(*pt(w_css - 233, 22), button="left")
        time.sleep(0.4)
        send_key(0x1B)
        time.sleep(0.25)
        send_key(0x4A, ctrl=True)
        time.sleep(0.4)
        send_key(0x1B)
        time.sleep(0.25)
        ok_after_dl = is_color_near(sample_rgb(hwnd), (6, 78, 59))

        for f in (data_file, http_file):
            if f.exists():
                try:
                    f.unlink()
                except OSError:
                    pass

        t25_ok = (
            ok_de
            and "MB_DATA_EXPORT_OK_42" in data_content
            and "ZoneId=3" in data_zone
            and "MB_HTTP_ZONE_OK_99" in http_content
            and "ZoneId=3" in http_zone
            and f"HostUrl=http://127.0.0.1:{srv.port}" in http_zone
            and "mb_data_export.txt" in hist_text
            and "mb_http_zone.txt" in hist_text
            and "mb_blob_export_test.json" not in hist_text
            and ok_after_dl
        )
        record(
            "T25_downloads_data_zone_and_toolbar_ge10_ge21",
            t25_ok,
            {
                "data_content": data_content,
                "data_zone": data_zone.strip(),
                "http_content": http_content,
                "http_zone": http_zone.strip(),
                "history_has_non_private": ("mb_data_export.txt" in hist_text and "mb_http_zone.txt" in hist_text),
                "private_not_leaked": ("mb_blob_export_test.json" not in hist_text),
                "ok_after_dl": ok_after_dl,
            },
        )

        user32.SetForegroundWindow(hwnd)
        time.sleep(0.2)
        for _ in range(12):
            cur_tabs = list(read_state(data_dir).get("tabs", {}).values())
            if len(cur_tabs) == 1 and cur_tabs[0].get("url") == "megabrowser://newtab":
                break
            send_key(0x57, ctrl=True)
            time.sleep(0.4)
        st_after_last = read_state(data_dir)
        tabs_after_last = list(st_after_last.get("tabs", {}).values())
        send_key(0x57, ctrl=True)
        time.sleep(0.45)
        st_after_home_close = read_state(data_dir)
        tabs_after_home = list(st_after_home_close.get("tabs", {}).values())
        alive_after = proc.poll() is None and bool(user32.IsWindow(hwnd)) and bool(user32.IsWindowVisible(hwnd))
        t27_ok = (
            alive_after
            and len(tabs_after_last) == 1
            and tabs_after_last[0].get("url") == "megabrowser://newtab"
            and len(tabs_after_home) == 1
            and tabs_after_home[0].get("url") == "megabrowser://newtab"
        )
        record(
            "T27_last_tab_close_opens_home",
            t27_ok,
            {
                "alive": alive_after,
                "after_last": [t.get("url") for t in tabs_after_last],
                "after_home_close": [t.get("url") for t in tabs_after_home],
            },
        )

        send_key(0x54, ctrl=True)
        time.sleep(0.5)
        send_click(*pt(260, 22), button="left")
        time.sleep(0.15)
        send_key(0x4C, ctrl=True)
        time.sleep(0.2)
        send_text(f"{srv.base}/webrtc-test")
        send_key(0x0D)
        ok_rtc, _ = wait_for_rgb(hwnd, (49, 46, 129), timeout=8.0)
        rtc_rep = {}
        rtc_deadline = time.time() + 15.0
        while time.time() < rtc_deadline:
            rtc_reps = [r for r in srv.reports if r.get("tag") == "webrtc"]
            if rtc_reps:
                rtc_rep = rtc_reps[-1]
                break
            time.sleep(0.15)
        t23_ok = (
            ok_rtc
            and bool(rtc_rep)
            and rtc_rep.get("dc") == "WEBRTC_PONG_99"
            and int(rtc_rep.get("vw", "0")) > 0
            and rtc_rep.get("gum") == "1"
            and rtc_rep.get("ice") in ("connected", "completed")
        )
        record("T23_webrtc_peerconnection_datachannel_ge03", t23_ok, rtc_rep)
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()
        if mb_log_f is not subprocess.DEVNULL:
            try:
                mb_log_f.close()
            except Exception:
                pass
        srv.close()
        shutil.rmtree(tmp_local, ignore_errors=True)

    return tests


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--exe", default="")
    parser.add_argument("--report", default="")
    parser.add_argument("--vm", action="store_true")
    args = parser.parse_args()
    exe = resolve_exe(args.exe)
    report_path = Path(args.report) if args.report else REPORT_PATH
    t0 = time.time()
    tests = run_suite(exe, vm_mode=args.vm, report_path=report_path)
    passed = sum(1 for item in tests if item["passed"])
    exe_sha = hashlib.sha256(exe.read_bytes()).hexdigest()
    xul_path = exe.parent / "xul.dll"
    xul_sha = hashlib.sha256(xul_path.read_bytes()).hexdigest() if xul_path.exists() else ""
    report = {
        "exe": str(exe),
        "exe_sha256": exe_sha,
        "xul_sha256": xul_sha,
        "duration_s": round(time.time() - t0, 2),
        "passed": passed,
        "total": len(tests),
        "all_passed": passed == len(tests) and len(tests) > 0,
        "tests": tests,
    }
    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))
    sys.exit(0 if report["all_passed"] else 1)


if __name__ == "__main__":
    main()
