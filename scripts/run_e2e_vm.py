import argparse
import json
import shutil
import subprocess
import sys
import time
import os
from pathlib import Path

VM_CLI = os.environ.get("MEGABROWSER_VM_CLI", r"vm.ps1")
VBOX = os.environ.get("VBOXMANAGE", r"C:\Program Files\Oracle\VirtualBox\VBoxManage.exe")
REPO_ROOT = Path(__file__).resolve().parent.parent
REPORT_OUT = REPO_ROOT / "docs" / "e2e-regression-report.json"


def vm_cli(*args, check=True, timeout=180):
    return subprocess.run(
        ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", VM_CLI, *args],
        capture_output=True,
        text=True,
        check=check,
        timeout=timeout,
    )


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--name", default="mb-e2e-run")
    ap.add_argument("--from-layer", default=os.environ.get("MEGABROWSER_VM_LAYER", "MegaBrowser-Win11:Clean-Win11"))
    ap.add_argument("--memory", type=int, default=8192)
    ap.add_argument("--cpus", type=int, default=4)
    ap.add_argument("--share", default=os.environ.get("MEGABROWSER_VM_SHARE", str(REPO_ROOT / "build" / "vm-share")))
    ap.add_argument("--stage", action="store_true")
    ap.add_argument("--keep", action="store_true")
    ap.add_argument("--timeout", type=int, default=240)
    args = ap.parse_args()

    share = Path(args.share)
    share.mkdir(parents=True, exist_ok=True)
    if args.stage:
        subprocess.run(
            [sys.executable, str(REPO_ROOT / "scripts" / "package_magma.py"), "--profiles", "megabrowser", "--out", str(share)],
            check=True,
        )
    elif (REPO_ROOT / "build" / "megabrowser" / "MegaBrowser.exe").exists():
        rc_sync = subprocess.run(
            [
                "robocopy",
                str(REPO_ROOT / "build" / "megabrowser"),
                str(share / "megabrowser"),
                "/MIR",
                "/NFL",
                "/NDL",
                "/NJH",
                "/NJS",
                "/NC",
                "/NS",
            ],
            capture_output=True,
            text=True,
        )
        if rc_sync.returncode >= 8:
            raise RuntimeError(f"robocopy sync failed ({rc_sync.returncode}): {rc_sync.stdout}\n{rc_sync.stderr}")
    elif not (share / "megabrowser" / "MegaBrowser.exe").exists():
        subprocess.run(
            [sys.executable, str(REPO_ROOT / "scripts" / "package_magma.py"), "--profiles", "megabrowser", "--out", str(share)],
            check=True,
        )

    shutil.copy2(REPO_ROOT / "scripts" / "e2e_regression.py", share / "e2e_regression.py")
    done_file = share / "e2e-vm.done"
    log_file = share / "e2e-vm.log"
    rep_file = share / "e2e-vm-report.json"
    for p in (done_file, log_file, rep_file):
        if p.exists():
            p.unlink()

    cmd_script = share / "run_mb_e2e.cmd"
    cmd_script.write_text(
        "@echo off\r\n"
        "set SH=\\\\VBOXSVR\\share\r\n"
        "if exist Z:\\py\\python.exe set SH=Z:\r\n"
        "echo START > %SH%\\e2e-vm.log\r\n"
        "taskkill /F /IM MegaBrowser.exe /IM MegaBrowserRuntime.exe /IM plugin-container.exe >NUL 2>&1\r\n"
        "robocopy %SH%\\megabrowser %TEMP%\\mb_test /MIR /NFL /NDL /NJH /NJS /NC /NS >NUL\r\n"
        "echo COPY_OK >> %SH%\\e2e-vm.log\r\n"
        "%SH%\\py\\python.exe -u %SH%\\e2e_regression.py --vm --exe %TEMP%\\mb_test\\MegaBrowser.exe --report %SH%\\e2e-vm-report.json >> %SH%\\e2e-vm.log 2>&1\r\n"
        "echo %ERRORLEVEL% > %SH%\\e2e-vm.done\r\n",
        encoding="ascii",
    )

    vm_cli("rm", args.name, check=False, timeout=60)
    src_vm, src_snap = args.from_layer.split(":", 1)
    sessions_dir = Path(os.environ.get("MEGABROWSER_VM_SESSIONS", str(share.parent / "sessions")))
    sessions_dir.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        [VBOX, "clonevm", src_vm, "--snapshot", src_snap, "--options", "link", "--name", args.name, "--basefolder", str(sessions_dir), "--register"],
        check=True,
        capture_output=True,
        text=True,
    )
    subprocess.run(
        [VBOX, "modifyvm", args.name, "--memory", str(args.memory), "--cpus", str(args.cpus)],
        check=True,
        capture_output=True,
        text=True,
    )
    subprocess.run([VBOX, "sharedfolder", "remove", args.name, "--name", "share"], check=False, capture_output=True)
    subprocess.run(
        [VBOX, "sharedfolder", "add", args.name, "--name", "share", "--hostpath", str(share.resolve()), "--automount", "--auto-mount-point", "Z:"],
        check=True,
        capture_output=True,
        text=True,
    )
    up = vm_cli(
        "up",
        args.name,
        "-NoWait",
        check=False,
        timeout=180,
    )
    if up.returncode != 0:
        raise RuntimeError(f"vm.ps1 up failed ({up.returncode}):\n{up.stdout}\n{up.stderr}")

    try:
        subprocess.run(
            [VBOX, "controlvm", args.name, "setvideomodehint", "1680", "1050", "32"],
            check=False,
            capture_output=True,
        )
        share_ok = False
        for _ in range(60):
            chk = vm_cli(
                "exec",
                args.name,
                "tasklist | findstr /I explorer.exe >NUL && if exist \\\\VBOXSVR\\share\\run_mb_e2e.cmd (copy /Y \\\\VBOXSVR\\share\\run_mb_e2e.cmd C:\\Users\\Tester\\run_mb_e2e.cmd >NUL && echo SHARE_OK)",
                check=False,
                timeout=20,
            )
            if chk.returncode == 0 and "SHARE_OK" in (chk.stdout or ""):
                share_ok = True
                break
            time.sleep(2.0)
        if not share_ok:
            raise RuntimeError("VM desktop (explorer.exe) or \\\\VBOXSVR\\share not ready")
        time.sleep(3.0)

        sched_cmd = "schtasks /Create /TN mb_e2e /TR C:\\Users\\Tester\\run_mb_e2e.cmd /SC ONCE /ST 00:00 /IT /F && schtasks /Run /TN mb_e2e"
        run = None
        for _ in range(8):
            run = vm_cli("exec", args.name, sched_cmd, check=False, timeout=60)
            if run.returncode == 0:
                break
            time.sleep(3.0)
        if not run or run.returncode != 0:
            raise RuntimeError(f"schtasks failed ({run.returncode if run else -1}):\n{run.stdout if run else ''}\n{run.stderr if run else ''}")

        start_t = time.time()
        deadline = start_t + args.timeout
        while time.time() < deadline:
            if done_file.exists():
                break
            if time.time() - start_t > 25.0 and not log_file.exists():
                vm_cli("shot", args.name, str(share / "e2e-vm-timeout.png"), check=False, timeout=30)
                raise RuntimeError(f"VM task did not create e2e-vm.log within 25s.\n{run.stdout}\n{run.stderr}")
            time.sleep(1.0)

        if not done_file.exists():
            vm_cli("shot", args.name, str(share / "e2e-vm-timeout.png"), check=False, timeout=30)
            log_tail = log_file.read_text(encoding="utf-8", errors="replace") if log_file.exists() else ""
            raise RuntimeError(f"VM E2E timed out after {args.timeout}s.\n{log_tail}")

        rc = int(done_file.read_text(encoding="ascii").strip() or "1")
        if rep_file.exists():
            shutil.copy2(rep_file, REPORT_OUT)
            data = json.loads(rep_file.read_text(encoding="utf-8"))
            print(json.dumps(data, indent=2))
        else:
            print(log_file.read_text(encoding="utf-8", errors="replace") if log_file.exists() else "No report")
        sys.exit(rc)
    finally:
        if not args.keep:
            vm_cli("rm", args.name, check=False, timeout=60)


if __name__ == "__main__":
    main()
