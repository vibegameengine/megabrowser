#!/usr/bin/env python3
"""Run Speedometer 3.1 against a locked-down release VgeBedrockTest.exe (no VGE_FRAME_PROBE / VGE_PREFS required)."""
import argparse
import functools
import http.server
import json
import os
import subprocess
import sys
import threading
from pathlib import Path

SP3_DIR = Path(r"C:\projects\gecko\third_party\webkit\PerformanceTests\Speedometer3")
INJECT_SNIPPET = b"""<script>
(() => {
  const t = setInterval(() => {
    const r = document.getElementById("result-number");
    if (!r || !r.textContent) return;
    clearInterval(t);
    const d = document.getElementById("confidence-number");
    const metrics = (globalThis.benchmarkClient && globalThis.benchmarkClient._metrics) || {};
    const out = { score: r.textContent, delta: d ? d.textContent : "", suites: {} };
    for (const k of Object.keys(metrics)) {
      if (k.split("/").length <= 3) out.suites[k] = { mean: metrics[k].mean, unit: metrics[k].unit };
    }
    fetch("/__sp3_done", { method: "POST", body: JSON.stringify(out) }).catch(() => {});
  }, 500);
})();
</script></body>"""


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--host", default=r"C:\Projects\gecko-obj-bedrock\dist\bin\VgeBedrockTest.exe")
    ap.add_argument("--iters", type=int, default=10)
    ap.add_argument("--runs", type=int, default=3)
    ap.add_argument("--e10s", action="store_true")
    ap.add_argument("--suites", default="")
    ap.add_argument("--verbose-metrics", action="store_true")
    ap.add_argument("--profraw-dir", default="")
    args = ap.parse_args()

    done_evt = threading.Event()
    result_box = {}

    class Handler(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def do_POST(self):
            if self.path == "/__sp3_done":
                n = int(self.headers.get("Content-Length", "0"))
                body = self.rfile.read(n).decode("utf-8", "replace")
                try:
                    result_box["data"] = json.loads(body)
                except Exception as e:
                    result_box["error"] = str(e)
                self.send_response(204)
                self.end_headers()
                done_evt.set()
                return
            self.send_response(404)
            self.end_headers()

        def do_GET(self):
            clean = self.path.split("?", 1)[0]
            if clean in ("/", "/index.html"):
                raw = (SP3_DIR / "index.html").read_bytes()
                patched = raw.replace(b"</body>", INJECT_SNIPPET, 1)
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(patched)))
                self.end_headers()
                self.wfile.write(patched)
                return
            super().do_GET()

    handler = functools.partial(Handler, directory=str(SP3_DIR))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    port = server.server_address[1]
    threading.Thread(target=server.serve_forever, daemon=True).start()

    scores = []
    try:
        for i in range(1, args.runs + 1):
            done_evt.clear()
            result_box.clear()
            url = f"http://127.0.0.1:{port}/index.html?startAutomatically&iterationCount={args.iters}"
            if args.suites:
                url += f"&suites={args.suites}"
            cmd = [args.host] + (["--e10s"] if args.e10s else []) + ["--window", url]
            env = dict(os.environ)
            if args.profraw_dir:
                Path(args.profraw_dir).mkdir(parents=True, exist_ok=True)
                env["LLVM_PROFILE_FILE"] = str(Path(args.profraw_dir) / f"vge-{i}-%p.profraw")
            proc = subprocess.Popen(cmd, cwd=str(Path(args.host).parent), env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            ok = done_evt.wait(timeout=180)
            if args.profraw_dir:
                import ctypes
                user32 = ctypes.windll.user32
                WNDENUMPROC = ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p)
                def _cb(hwnd, _):
                    pid = ctypes.c_ulong(0)
                    user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
                    if pid.value == proc.pid and user32.IsWindowVisible(hwnd):
                        user32.PostMessageW(hwnd, 0x0010, 0, 0)
                    return True
                user32.EnumWindows(WNDENUMPROC(_cb), 0)
                try:
                    proc.wait(timeout=45)
                except subprocess.TimeoutExpired:
                    proc.terminate()
                    proc.wait(timeout=5)
            else:
                proc.terminate()
                try:
                    proc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    proc.kill()
            if not ok or "data" not in result_box:
                print(f"RUN {i}: TIMEOUT/ERROR {result_box}")
                return 1
            d = result_box["data"]
            sc = d["suites"].get("Score", {}).get("mean", 0.0)
            gm = d["suites"].get("Geomean", {}).get("mean", 0.0)
            scores.append(sc)
            print(f"RUN {i}: Score={sc:.2f} | Geomean={gm:.2f} ms | display={d['score']} {d['delta']}", flush=True)
            if args.runs == 1:
                for k, v in d["suites"].items():
                    if args.verbose_metrics and not k.startswith("Iteration-"):
                        print(f"  {k:<56s} {v['mean']:6.2f} {v['unit']}", flush=True)
                    elif "/" not in k and k not in ("Score", "Geomean") and not k.startswith("Iteration-"):
                        print(f"  {k:<46s} {v['mean']:6.2f} {v['unit']}", flush=True)
        scores_sorted = sorted(scores)
        median = scores_sorted[len(scores_sorted) // 2]
        print(f"MEDIAN: {median:.2f} (runs={scores})", flush=True)
        return 0
    finally:
        server.shutdown()


if __name__ == "__main__":
    sys.exit(main())
