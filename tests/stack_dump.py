import ctypes
import ctypes.wintypes as w
import os
import subprocess
import sys

k32 = ctypes.windll.kernel32
psapi = ctypes.windll.psapi
dbg = ctypes.windll.dbghelp

k32.OpenProcess.restype = w.HANDLE
k32.OpenThread.restype = w.HANDLE
psapi.EnumProcessModules.argtypes = [w.HANDLE, ctypes.c_void_p, w.DWORD, ctypes.POINTER(w.DWORD)]
psapi.GetModuleInformation.argtypes = [w.HANDLE, w.HMODULE, ctypes.c_void_p, w.DWORD]
psapi.GetModuleFileNameExW.argtypes = [w.HANDLE, w.HMODULE, w.LPWSTR, w.DWORD]
k32.SuspendThread.argtypes = [w.HANDLE]
k32.ResumeThread.argtypes = [w.HANDLE]
k32.GetThreadContext.argtypes = [w.HANDLE, ctypes.c_void_p]
k32.CloseHandle.argtypes = [w.HANDLE]

class MODULEINFO(ctypes.Structure):
    _fields_ = [("lpBaseOfDll", ctypes.c_void_p), ("SizeOfImage", w.DWORD), ("EntryPoint", ctypes.c_void_p)]

class ADDRESS64(ctypes.Structure):
    _fields_ = [("Offset", ctypes.c_uint64), ("Segment", ctypes.c_uint16), ("Mode", ctypes.c_uint32)]

class KDHELP64(ctypes.Structure):
    _fields_ = [
        ("Thread", ctypes.c_uint64), ("ThCallbackStack", ctypes.c_uint32),
        ("ThCallbackBStore", ctypes.c_uint32), ("NextCallback", ctypes.c_uint32),
        ("FramePointer", ctypes.c_uint32), ("KiCallUserMode", ctypes.c_uint64),
        ("KeUserCallbackDispatcher", ctypes.c_uint64), ("SystemRangeStart", ctypes.c_uint64),
        ("KiUserExceptionDispatcher", ctypes.c_uint64), ("StackBase", ctypes.c_uint64),
        ("StackLimit", ctypes.c_uint64), ("BuildVersion", ctypes.c_uint32),
        ("RetpolineStubFunctionTableSize", ctypes.c_uint32), ("RetpolineStubFunctionTable", ctypes.c_uint64),
        ("RetpolineStubOffset", ctypes.c_uint32), ("RetpolineStubSize", ctypes.c_uint32),
        ("Reserved0", ctypes.c_uint64 * 2),
    ]

class STACKFRAME64(ctypes.Structure):
    _fields_ = [
        ("AddrPC", ADDRESS64), ("AddrReturn", ADDRESS64), ("AddrFrame", ADDRESS64),
        ("AddrStack", ADDRESS64), ("AddrBStore", ADDRESS64), ("FuncTableEntry", ctypes.c_void_p),
        ("Params", ctypes.c_uint64 * 4), ("Far", w.BOOL), ("Virtual", w.BOOL),
        ("Reserved", ctypes.c_uint64 * 3), ("KdHelp", KDHELP64),
    ]

dbg.SymInitialize.argtypes = [w.HANDLE, ctypes.c_char_p, w.BOOL]
dbg.SymCleanup.argtypes = [w.HANDLE]
dbg.StackWalk64.argtypes = [
    w.DWORD, w.HANDLE, w.HANDLE, ctypes.POINTER(STACKFRAME64), ctypes.c_void_p,
    ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p,
]
dbg.SymFunctionTableAccess64.argtypes = [w.HANDLE, ctypes.c_uint64]
dbg.SymFunctionTableAccess64.restype = ctypes.c_void_p
dbg.SymGetModuleBase64.argtypes = [w.HANDLE, ctypes.c_uint64]
dbg.SymGetModuleBase64.restype = ctypes.c_uint64

def dump_thread(pid: int, tid: int):
    hProc = k32.OpenProcess(0x0410, False, pid)
    hMods = (w.HMODULE * 512)()
    cb = w.DWORD()
    psapi.EnumProcessModules(hProc, hMods, ctypes.sizeof(hMods), ctypes.byref(cb))
    mods = []
    for i in range(cb.value // ctypes.sizeof(w.HMODULE)):
        mi = MODULEINFO()
        name = ctypes.create_unicode_buffer(260)
        psapi.GetModuleInformation(hProc, hMods[i], ctypes.byref(mi), ctypes.sizeof(mi))
        psapi.GetModuleFileNameExW(hProc, hMods[i], name, 260)
        mods.append((mi.lpBaseOfDll, mi.lpBaseOfDll + mi.SizeOfImage, name.value))

    dbg.SymInitialize(hProc, None, True)
    hT = k32.OpenThread(0x001A, False, tid)  # SUSPEND_RESUME | GET_CONTEXT | QUERY_INFO
    k32.SuspendThread(hT)
    ctx = (ctypes.c_ubyte * 1232)()
    ctypes.cast(ctypes.byref(ctx, 48), ctypes.POINTER(ctypes.c_uint32))[0] = 0x10001F
    ok = k32.GetThreadContext(hT, ctypes.byref(ctx))
    rip = ctypes.cast(ctypes.byref(ctx, 248), ctypes.POINTER(ctypes.c_uint64))[0]
    rsp = ctypes.cast(ctypes.byref(ctx, 152), ctypes.POINTER(ctypes.c_uint64))[0]
    rbp = ctypes.cast(ctypes.byref(ctx, 160), ctypes.POINTER(ctypes.c_uint64))[0]

    sf = STACKFRAME64()
    sf.AddrPC.Offset, sf.AddrPC.Mode = rip, 3
    sf.AddrStack.Offset, sf.AddrStack.Mode = rsp, 3
    sf.AddrFrame.Offset, sf.AddrFrame.Mode = rbp, 3

    frames = []
    for _ in range(32):
        if not dbg.StackWalk64(0x8664, hProc, hT, ctypes.byref(sf), ctypes.byref(ctx), None,
                               dbg.SymFunctionTableAccess64, dbg.SymGetModuleBase64, None):
            break
        pc = sf.AddrPC.Offset
        if pc == 0:
            break
        hit = (f"0x{pc:x}", None, 0)
        for base, end, name in mods:
            if base <= pc < end:
                hit = (f"{os.path.basename(name)}+0x{pc - base:x}", name, pc - base)
                break
        frames.append(hit)
    k32.ResumeThread(hT)
    k32.CloseHandle(hT)
    dbg.SymCleanup(hProc)
    k32.CloseHandle(hProc)

    print(f"\n=== STACK PID={pid} TID={tid} ({len(frames)} frames) ===")
    xul_offsets = [f"0x{0x180000000 + off:x}" for _, name, off in frames if name and name.lower().endswith("xul.dll")]
    sym_map = {}
    if xul_offsets:
        sym_exe = os.environ.get(
            "LLVM_SYMBOLIZER",
            os.path.join(os.path.expanduser("~"), ".mozbuild", "clang", "bin", "llvm-symbolizer.exe"),
        )
        xul_bin = os.environ.get("XUL_DLL_PATH", r"C:\Projects\gecko-obj-bedrock\dist\bin\xul.dll")
        out = subprocess.run(
            [sym_exe, "--no-inlines", "-e", xul_bin, *xul_offsets],
            capture_output=True, text=True,
        ).stdout.strip().split("\n\n")
        for off_s, sym in zip(xul_offsets, out):
            sym_map[off_s] = " | ".join(sym.splitlines())
    for i, (label, name, off) in enumerate(frames):
        extra = ""
        if name and name.lower().endswith("xul.dll"):
            extra = " -> " + sym_map.get(f"0x{0x180000000 + off:x}", "")
        print(f"  #{i:02d} {label}{extra}")

if __name__ == "__main__":
    for arg in sys.argv[1:]:
        if ":" in arg:
            pid, tid = map(int, arg.split(":"))
            dump_thread(pid, tid)
            continue
        pid = int(arg)
        ps = subprocess.run(
            ["powershell", "-NoProfile", "-Command",
             f"(Get-Process -Id {pid}).Threads | Sort-Object TotalProcessorTime -Descending | Select-Object -First 3 | ForEach-Object {{ \"$($_.Id) $($_.TotalProcessorTime.TotalSeconds) $($_.ThreadState) $($_.WaitReason)\" }}"],
            capture_output=True, text=True,
        )
        print(f"\n*** PID {pid} top threads ***")
        for line in ps.stdout.strip().splitlines():
            print(" ", line)
            tid = int(line.split()[0])
            dump_thread(pid, tid)
