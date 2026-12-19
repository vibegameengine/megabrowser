import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

MEGA_EXE = Path(r"C:\Projects\gecko-obj-bedrock\dist\magma-packages\megabrowser\MegaBrowser.exe")


def wait_for_state_urls(state_file: Path, expected_substrings: list[str], timeout: float = 15.0):
    deadline = time.time() + timeout
    last_text = ""
    while time.time() < deadline:
        if state_file.exists():
            try:
                last_text = state_file.read_text(encoding="utf-8")
                if all(sub in last_text for sub in expected_substrings):
                    return True, last_text
            except OSError:
                pass
        time.sleep(0.25)
    return False, last_text


def main():
    if not MEGA_EXE.exists():
        print(f"Missing {MEGA_EXE}", file=sys.stderr)
        return 2

    tmp_root = Path(tempfile.mkdtemp(prefix="mb-single-instance-"))
    local_a = tmp_root / "local_a"
    local_b = tmp_root / "local_b"
    local_a.mkdir()
    local_b.mkdir()

    html1 = tmp_root / "hello page.html"
    html1.write_text("<!doctype html><title>Page 1</title><h1>One</h1>", encoding="utf-8")
    html2 = tmp_root / "second.html"
    html2.write_text("<!doctype html><title>Page 2</title><h1>Two</h1>", encoding="utf-8")

    env_a = os.environ.copy()
    env_a["LOCALAPPDATA"] = str(local_a)
    env_b = os.environ.copy()
    env_b["LOCALAPPDATA"] = str(local_b)

    proc_a = None
    proc_b = None
    try:
        # 1. Cold start with local HTML path containing space behind "--"
        proc_a = subprocess.Popen([str(MEGA_EXE), "--", str(html1)], cwd=str(MEGA_EXE.parent), env=env_a)
        state_a = local_a / "Megabrowser" / "state.json"
        ok1, text1 = wait_for_state_urls(state_a, ["hello%20page.html"], timeout=20.0)
        assert ok1, f"Cold start HTML URL missing from state.json: {text1[:500]}"
        print("PASS 1: Cold start opened local HTML file with space -> file:///.../hello%20page.html")

        # 2. Warm second invocation with https URL -> must exit fast and forward to proc_a
        t0 = time.time()
        fwd1 = subprocess.run(
            [str(MEGA_EXE), "--", "https://example.org/from-shell"],
            cwd=str(MEGA_EXE.parent),
            env=env_a,
            timeout=10,
        )
        dt1 = time.time() - t0
        assert fwd1.returncode == 0, f"Forwarder exited with {fwd1.returncode}"
        assert proc_a.poll() is None, "Primary instance exited unexpectedly"
        ok2, text2 = wait_for_state_urls(state_a, ["hello%20page.html", "https://example.org/from-shell"], timeout=10.0)
        assert ok2, f"Forwarded HTTPS URL missing from state.json: {text2[:500]}"
        print(f"PASS 2: Warm HTTPS URL forwarded in {dt1:.2f}s (exit 0, single host PID={proc_a.pid})")

        # 3. Warm third invocation with second local HTML file
        fwd2 = subprocess.run(
            [str(MEGA_EXE), "--", str(html2)],
            cwd=str(MEGA_EXE.parent),
            env=env_a,
            timeout=10,
        )
        assert fwd2.returncode == 0, f"Second forwarder exited with {fwd2.returncode}"
        ok3, text3 = wait_for_state_urls(state_a, ["second.html"], timeout=10.0)
        assert ok3, f"Forwarded local HTML missing from state.json: {text3[:500]}"
        print("PASS 3: Warm local HTML file forwarded cleanly")

        # 4. Isolated LOCALAPPDATA starts its own independent instance
        proc_b = subprocess.Popen([str(MEGA_EXE), "https://example.com/isolated"], cwd=str(MEGA_EXE.parent), env=env_b)
        state_b = local_b / "Megabrowser" / "state.json"
        ok4, text4 = wait_for_state_urls(state_b, ["https://example.com/isolated"], timeout=20.0)
        assert ok4, f"Isolated instance did not open its URL: {text4[:500]}"
        assert proc_b.poll() is None, "Isolated instance did not stay alive as separate process"
        print(f"PASS 4: Isolated LOCALAPPDATA runs independently (PID={proc_b.pid} != {proc_a.pid})")

        # 5. Disallowed scheme (javascript:) is ignored safely
        fwd_bad = subprocess.run(
            [str(MEGA_EXE), "--", "javascript:alert(1)"],
            cwd=str(MEGA_EXE.parent),
            env=env_a,
            timeout=10,
        )
        assert fwd_bad.returncode == 0
        time.sleep(1.0)
        final_a = state_a.read_text(encoding="utf-8")
        assert "javascript:" not in final_a, "Disallowed javascript: scheme leaked into state!"
        print("PASS 5: Disallowed javascript: scheme rejected")

        print("ALL_SINGLE_INSTANCE_TESTS_PASSED")
        return 0
    finally:
        for p in (proc_a, proc_b):
            if p and p.poll() is None:
                p.terminate()
                try:
                    p.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    p.kill()
        time.sleep(0.5)
        shutil.rmtree(tmp_root, ignore_errors=True)


if __name__ == "__main__":
    raise SystemExit(main())
