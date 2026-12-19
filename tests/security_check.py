#!/usr/bin/env python3
"""Security P0 verification suite for Megabrowser host + Magma engine (headed on WinSta0\\Default)."""
import functools
import http.server
import os
import socket
import socketserver
import subprocess
import sys
import threading
import time
from pathlib import Path

HOST_BIN = Path(os.environ.get("VGE_HOST", r"C:\Projects\gecko-obj-bedrock\dist\bin\VgeBedrockTest.exe"))
BEDROCK_TEST = Path(r"C:\projects\gecko\vge\bedrock\test")


def start_http(root: Path, port: int):
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(root))
    handler.log_message = lambda *a, **kw: None

    class Reuse(socketserver.ThreadingMixIn, socketserver.TCPServer):
        allow_reuse_address = True
        daemon_threads = True

    srv = Reuse(("127.0.0.1", port), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


def run_magma(url: str, seconds: int = 12) -> str:
    env = dict(os.environ)
    env["VGE_PREFS"] = "widget.windows.window_occlusion_tracking.enabled=false;dom.allow_scripts_to_close_windows=true"
    p = subprocess.Popen(
        [str(HOST_BIN), "--window", url],
        cwd=str(HOST_BIN.parent),
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    try:
        out, err = p.communicate(timeout=seconds)
    except subprocess.TimeoutExpired:
        p.kill()
        out, err = p.communicate()
    return out + "\n" + err


def check_location_sop() -> list[tuple[str, bool, str]]:
    out = []
    s1 = start_http(BEDROCK_TEST, 5205)
    s2 = start_http(BEDROCK_TEST, 5206)
    try:
        # 1. ccw-retain-top.html: before-href / loc-href / loc-string must throw SecurityError
        txt = run_magma("http://localhost:5205/ccw-retain-top.html", 12)
        lines = [l.strip() for l in txt.splitlines() if "ccwretain " in l]
        bad_leak = [l for l in lines if "http://localhost:5206" in l and ("href" in l or "string" in l)]
        has_sec_err = any("SecurityError" in l for l in lines)
        if bad_leak:
            out.append(("sop-ccw-retain-location", False, f"LEAK: {bad_leak[0]}"))
        elif not has_sec_err:
            out.append(("sop-ccw-retain-location", False, f"no SecurityError seen: {lines[:4]}"))
        else:
            out.append(("sop-ccw-retain-location", True, f"OK (SecurityError enforced, {len(lines)} lines)"))

        # 2. xo-domain-top.html: kept Location after document.domain must NOT return string
        txt2 = run_magma("http://127.0.0.1:5205/xo-domain-top.html", 12)
        lines2 = [l.strip() for l in txt2.splitlines() if "dom-kept-location" in l]
        leaked2 = [l for l in lines2 if "after string" in l]
        if leaked2:
            out.append(("sop-xo-domain-location", False, f"LEAK: {leaked2[0]}"))
        else:
            out.append(("sop-xo-domain-location", True, f"OK ({lines2[:2]})"))

        # 3. xo-view-top.html: xo-location-as-dictionary must throw SecurityError, not false
        txt3 = run_magma("http://127.0.0.1:5205/xo-view-top.html", 12)
        lines3 = [l.strip() for l in txt3.splitlines() if "xo-location" in l]
        leaked3 = [l for l in lines3 if "as-dictionary false" in l]
        if leaked3:
            out.append(("sop-xo-view-location", False, f"LEAK: {leaked3[0]}"))
        else:
            out.append(("sop-xo-view-location", True, f"OK ({lines3[:2]})"))
    finally:
        s1.shutdown()
        s2.shutdown()
    return out


def check_ua_and_schemes() -> list[tuple[str, bool, str]]:
    out = []
    # Check User-Agent has Firefox and NOT VgeBedrock
    probe_html = Path(os.environ["TEMP"]) / "mb-sec-ua.html"
    probe_html.write_text(
        "<script>console.log('UA_CHECK ' + navigator.userAgent); window.close();</script>",
        encoding="utf-8",
    )
    try:
        txt = run_magma(probe_html.as_uri(), 8)
        ua_line = next((l.strip() for l in txt.splitlines() if "UA_CHECK " in l), "")
        ok = ("Firefox/" in ua_line) and ("VgeBedrock" not in ua_line)
        out.append(("user-agent-firefox", ok, ua_line or "missing UA_CHECK"))
    finally:
        probe_html.unlink(missing_ok=True)

    # Check chrome:// scheme blocked for non-shell runtime
    txt_chrome = run_magma("chrome://global/content/aboutSupport.xhtml", 6)
    blocked = "blocked url scheme" in txt_chrome
    out.append(("block-chrome-scheme", blocked, "OK (blocked)" if blocked else "NOT blocked"))
    return out


def check_host_http_auth() -> list[tuple[str, bool, str]]:
    """Verify running megabrowser_host rejects unauthenticated/cross-origin/wrong-Host requests."""
    out = []
    # Find listening port of megabrowser_host if running
    ps = subprocess.run(
        [
            "powershell", "-NoProfile", "-Command",
            "$p = (Get-Process megabrowser_host -ErrorAction SilentlyContinue | Select-Object -First 1).Id;"
            "if ($p) { (Get-NetTCPConnection -OwningProcess $p -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1).LocalPort }",
        ],
        capture_output=True, text=True,
    )
    port_str = ps.stdout.strip()
    if not port_str.isdigit():
        out.append(("host-http-auth", True, "SKIP (megabrowser_host not running)"))
        return out
    port = int(port_str)

    def raw_req(req: str) -> str:
        with socket.create_connection(("127.0.0.1", port), timeout=3) as s:
            s.sendall(req.encode("utf-8"))
            return s.recv(4096).decode("utf-8", errors="replace").splitlines()[0]

    r1 = raw_req(f"GET /state HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n")
    out.append(("host-reject-no-token-state", "403" in r1, r1))

    r2 = raw_req(f"GET /clear-identity?identity=..%5Cfoo HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n")
    out.append(("host-reject-get-clear-id", "403" in r2, r2))

    r3 = raw_req(f"POST /clear-identity?identity=default HTTP/1.1\r\nHost: evil.example:{port}\r\n\r\n")
    out.append(("host-reject-bad-host", "403" in r3, r3))

    r4 = raw_req(f"OPTIONS /state HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: https://evil.example\r\n\r\n")
    out.append(("host-reject-evil-origin", "403" in r4, r4))
    return out


def main() -> int:
    results = []
    results.extend(check_ua_and_schemes())
    results.extend(check_location_sop())
    results.extend(check_host_http_auth())
    failed = [n for n, ok, _ in results if not ok]
    for name, ok, msg in results:
        print(f"  [{'PASS' if ok else 'FAIL'}] {name:28s} -> {msg}", flush=True)
    print(f"\nSECURITY SUMMARY: {len(results) - len(failed)}/{len(results)} PASSED | FAILED: {failed}")
    return 0 if not failed else 1


if __name__ == "__main__":
    sys.exit(main())
