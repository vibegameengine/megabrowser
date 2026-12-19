import os
import shutil
import subprocess
import sys
import tempfile
import time
import winreg
from pathlib import Path

SETUP_EXE = Path(r"C:\Projects\gecko-obj-bedrock\dist\installer\MegaBrowser-0.1.0-win-x64-setup.exe")
APP_ID = "{7B2E6E2E-6E3B-4A18-9A4E-8F1C3A7D2C91}_is1"
EXPECTED_AUMID = "VibeGameEngine.MegaBrowser"


def reg_get(subkey: str, value_name: str = "") -> str | None:
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, subkey) as k:
            val, _ = winreg.QueryValueEx(k, value_name)
            return str(val)
    except OSError:
        return None


def reg_key_exists(subkey: str) -> bool:
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, subkey):
            return True
    except OSError:
        return False


def read_shortcut_aumid(lnk_path: Path) -> str:
    # Parse MS-SHLLINK PropertyStoreDataBlock (0xA0000009) for PKEY_AppUserModel_ID
    # GUID {9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3}, PID=5, VT_LPWSTR=31
    import struct
    import uuid

    data = lnk_path.read_bytes()
    target_guid = uuid.UUID("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3").bytes_le
    idx = data.find(target_guid)
    if idx < 0:
        return ""
    pos = idx + 16
    while pos + 9 <= len(data):
        prop_size, prop_id = struct.unpack_from("<II", data, pos)
        if prop_size == 0:
            break
        if prop_id == 5 and pos + 17 <= len(data):
            vt = struct.unpack_from("<H", data, pos + 9)[0]
            if vt == 31:  # VT_LPWSTR (length in UTF-16 code units)
                char_count = struct.unpack_from("<I", data, pos + 13)[0]
                raw = data[pos + 17 : pos + 17 + char_count * 2]
                return raw.decode("utf-16le", errors="ignore").rstrip("\x00")
            if vt == 8:  # VT_BSTR (length in bytes)
                byte_count = struct.unpack_from("<I", data, pos + 13)[0]
                raw = data[pos + 17 : pos + 17 + byte_count]
                return raw.decode("utf-16le", errors="ignore").rstrip("\x00")
        pos += prop_size
    return ""


def wait_for_state_url(state_file: Path, expected: str, timeout: float = 20.0) -> bool:
    deadline = time.time() + timeout
    while time.time() < deadline:
        if state_file.exists():
            try:
                if expected in state_file.read_text(encoding="utf-8"):
                    return True
            except OSError:
                pass
        time.sleep(0.25)
    return False


def main() -> int:
    if not SETUP_EXE.is_file():
        print(f"Missing installer: {SETUP_EXE}", file=sys.stderr)
        return 2

    tmp_root = Path(tempfile.mkdtemp(prefix="mb-installer-test-"))
    install_dir = tmp_root / "MegaBrowser"
    isolated_local = tmp_root / "isolated_local"
    isolated_local.mkdir()

    real_profile_dir = Path(os.environ["LOCALAPPDATA"]) / "Megabrowser"
    sentinel_file = real_profile_dir / ".installer_preserve_sentinel"
    had_real_profile = real_profile_dir.exists()
    real_profile_dir.mkdir(parents=True, exist_ok=True)
    sentinel_file.write_text("keep-me", encoding="utf-8")

    start_menu_lnk = Path(os.environ["APPDATA"]) / "Microsoft" / "Windows" / "Start Menu" / "Programs" / "MegaBrowser.lnk"

    try:
        # 1. Silent per-user install (no UAC)
        t0 = time.time()
        rc = subprocess.run(
            [
                str(SETUP_EXE),
                "/VERYSILENT",
                "/SUPPRESSMSGBOXES",
                "/NORESTART",
                f"/DIR={install_dir}",
                "/TASKS=",
            ],
            timeout=120,
        ).returncode
        dt = time.time() - t0
        assert rc == 0, f"Installer failed with exit code {rc}"
        print(f"PASS 1: Silent per-user install succeeded in {dt:.2f}s -> {install_dir}")

        # 2. Verify installed files
        exe_path = install_dir / "MegaBrowser.exe"
        unins_path = install_dir / "unins000.exe"
        for req in (exe_path, unins_path, install_dir / "xul.dll", install_dir / "README.txt", install_dir / "THIRD_PARTY_NOTICES.txt"):
            assert req.is_file(), f"Missing installed file: {req}"
        print("PASS 2: Installed binaries, docs, and uninstaller verified")

        # 3. Verify HKCU Default Browser registration
        assert reg_get(r"Software\RegisteredApplications", "MegaBrowser") == r"Software\Clients\StartMenuInternet\MegaBrowser\Capabilities"
        assert reg_get(r"Software\Clients\StartMenuInternet\MegaBrowser\Capabilities\URLAssociations", "http") == "MegaBrowserHTML"
        assert reg_get(r"Software\Clients\StartMenuInternet\MegaBrowser\Capabilities\URLAssociations", "https") == "MegaBrowserHTML"
        assert reg_get(r"Software\Clients\StartMenuInternet\MegaBrowser\Capabilities\FileAssociations", ".html") == "MegaBrowserHTML"
        cmd = reg_get(r"Software\Classes\MegaBrowserHTML\shell\open\command")
        assert cmd == f'"{exe_path}" -- "%1"', f"Unexpected open command: {cmd}"
        assert reg_get(r"Software\Microsoft\Windows\CurrentVersion\App Paths\MegaBrowser.exe") == str(exe_path)
        assert reg_key_exists(rf"Software\Microsoft\Windows\CurrentVersion\Uninstall\{APP_ID}")
        print("PASS 3: All HKCU Default Apps, ProgID, App Paths, and Uninstall keys verified")

        # 4. Verify Start Menu shortcut and AppUserModelID
        assert start_menu_lnk.is_file(), f"Missing Start Menu shortcut: {start_menu_lnk}"
        aumid = read_shortcut_aumid(start_menu_lnk)
        assert aumid == EXPECTED_AUMID, f"Unexpected shortcut AUMID: {aumid!r}"
        print(f"PASS 4: Start Menu shortcut verified with AppUserModelID={aumid}")

        # 5. Launch installed MegaBrowser.exe with URL via registered CLI pattern
        env = os.environ.copy()
        env["LOCALAPPDATA"] = str(isolated_local)
        proc = subprocess.Popen([str(exe_path), "--", "https://example.org/from-installer"], cwd=str(install_dir), env=env)
        try:
            ok = wait_for_state_url(isolated_local / "Megabrowser" / "state.json", "https://example.org/from-installer")
            assert ok, "Installed MegaBrowser did not open URL passed via '--'!"
            print("PASS 5: Installed MegaBrowser.exe launched cleanly and opened URL")
        finally:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    proc.kill()
            time.sleep(0.5)

        # 6. Clean silent uninstall (default: preserve user profiles)
        u_rc = subprocess.run(
            [str(unins_path), "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART"],
            timeout=60,
        ).returncode
        assert u_rc == 0, f"Uninstaller failed with exit code {u_rc}"
        time.sleep(1.0)
        assert not exe_path.exists(), "MegaBrowser.exe still exists after uninstall"
        assert not start_menu_lnk.exists(), "Start Menu shortcut still exists after uninstall"
        assert reg_get(r"Software\RegisteredApplications", "MegaBrowser") is None
        assert not reg_key_exists(r"Software\Clients\StartMenuInternet\MegaBrowser")
        assert not reg_key_exists(r"Software\Classes\MegaBrowserHTML")
        assert not reg_key_exists(r"Software\Microsoft\Windows\CurrentVersion\App Paths\MegaBrowser.exe")
        assert not reg_key_exists(rf"Software\Microsoft\Windows\CurrentVersion\Uninstall\{APP_ID}")
        assert sentinel_file.is_file(), "User profile data was deleted despite default preserve setting!"
        print("PASS 6: Clean uninstall removed files, shortcut, and all HKCU keys while preserving profiles")

        print("ALL_INSTALLER_TESTS_PASSED")
        return 0
    finally:
        try:
            if sentinel_file.exists():
                sentinel_file.unlink()
            if not had_real_profile and real_profile_dir.exists() and not any(real_profile_dir.iterdir()):
                real_profile_dir.rmdir()
        except OSError:
            pass
        shutil.rmtree(tmp_root, ignore_errors=True)


if __name__ == "__main__":
    raise SystemExit(main())
