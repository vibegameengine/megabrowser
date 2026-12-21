#pragma once

#include <windows.h>
#include <dxgi1_6.h>
#include <shobjidl.h>

#include <algorithm>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <map>
#include <mutex>
#include <sstream>
#include <string>
#include <vector>

#include "cdp.h"

namespace mb_ext {

namespace fs = std::filesystem;

inline std::string WideToUtf8(const std::wstring& w) {
  if (w.empty()) return {};
  int n = WideCharToMultiByte(CP_UTF8, 0, w.data(), static_cast<int>(w.size()),
                              nullptr, 0, nullptr, nullptr);
  if (n <= 0) return {};
  std::string out(static_cast<size_t>(n), '\0');
  WideCharToMultiByte(CP_UTF8, 0, w.data(), static_cast<int>(w.size()),
                      out.data(), n, nullptr, nullptr);
  return out;
}

inline std::wstring Utf8ToWide(const std::string& s) {
  if (s.empty()) return {};
  int n = MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()),
                              nullptr, 0);
  if (n <= 0) return {};
  std::wstring out(static_cast<size_t>(n), L'\0');
  MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()),
                      out.data(), n);
  return out;
}

inline bool ReadFileString(const fs::path& p, std::string& out) {
  std::ifstream f(p, std::ios::binary);
  if (!f) return false;
  std::ostringstream ss;
  ss << f.rdbuf();
  out = ss.str();
  if (out.size() >= 3 && static_cast<unsigned char>(out[0]) == 0xEF &&
      static_cast<unsigned char>(out[1]) == 0xBB &&
      static_cast<unsigned char>(out[2]) == 0xBF) {
    out.erase(0, 3);
  }
  return true;
}

inline bool WriteFileAtomic(const fs::path& p, const std::string& data) {
  std::error_code ec;
  fs::create_directories(p.parent_path(), ec);
  fs::path tmp = p;
  tmp += L".tmp";
  {
    std::ofstream f(tmp, std::ios::binary | std::ios::trunc);
    if (!f) return false;
    f.write(data.data(), static_cast<std::streamsize>(data.size()));
    if (!f.good()) return false;
  }
  return MoveFileExW(tmp.c_str(), p.c_str(),
                     MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH) != 0;
}

inline uint64_t DirSizeBytes(const fs::path& root) {
  std::error_code ec;
  if (!fs::exists(root, ec)) return 0;
  uint64_t total = 0;
  if (fs::is_regular_file(root, ec)) {
    return fs::file_size(root, ec);
  }
  for (auto it = fs::recursive_directory_iterator(
           root, fs::directory_options::skip_permission_denied, ec);
       !ec && it != fs::recursive_directory_iterator(); it.increment(ec)) {
    if (it->is_regular_file(ec)) {
      total += it->file_size(ec);
    }
  }
  return total;
}

inline bool IsSafeRelativePath(const std::string& rel) {
  if (rel.empty() || rel.size() > 260) return false;
  if (rel[0] == '/' || rel[0] == '\\') return false;
  if (rel.find(':') != std::string::npos) return false;
  if (rel.find("..") != std::string::npos) return false;
  return true;
}

inline bool IsSafeIdentity(const std::string& id) {
  if (id.empty() || id.size() > 64) return false;
  for (unsigned char c : id) {
    bool ok = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
              (c >= '0' && c <= '9') || c == '-' || c == '_';
    if (!ok) return false;
  }
  return true;
}

inline bool PickFolderDialog(HWND owner, const std::wstring& title,
                             std::wstring& outPath) {
  outPath.clear();
  HRESULT hrInit = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED |
                                               COINIT_DISABLE_OLE1DDE);
  bool didInit = SUCCEEDED(hrInit);
  IFileOpenDialog* dlg = nullptr;
  HRESULT hr = CoCreateInstance(CLSID_FileOpenDialog, nullptr,
                                CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&dlg));
  bool ok = false;
  if (SUCCEEDED(hr) && dlg) {
    DWORD opts = 0;
    if (SUCCEEDED(dlg->GetOptions(&opts))) {
      dlg->SetOptions(opts | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM |
                      FOS_PATHMUSTEXIST);
    }
    if (!title.empty()) {
      dlg->SetTitle(title.c_str());
    }
    if (SUCCEEDED(dlg->Show(owner))) {
      IShellItem* item = nullptr;
      if (SUCCEEDED(dlg->GetResult(&item)) && item) {
        PWSTR raw = nullptr;
        if (SUCCEEDED(item->GetDisplayName(SIGDN_FILESYSPATH, &raw)) && raw) {
          outPath = raw;
          CoTaskMemFree(raw);
          ok = true;
        }
        item->Release();
      }
    }
    dlg->Release();
  }
  if (didInit) CoUninitialize();
  return ok;
}

struct GpuInfo {
  std::string name = "Unknown GPU";
  uint32_t vendorId = 0;
  uint32_t deviceId = 0;
  uint64_t vramMb = 0;
  std::string driverVersion;
  std::string tier = "unsupported";
  bool officialOneClick = false;
  bool supported = false;
  bool needsDriverUpdate = false;
  std::string reason;
};

struct SystemNgxProbe {
  bool ngxPresent = false;
  bool dlssNrPresent = false;
  std::string ngxPath;
  std::vector<std::string> locations;
};

struct WebExtensionEntry {
  std::string id;
  std::string identityId;
  std::string name;
  std::string version;
  std::string description;
  int manifestVersion = 3;
  std::string sourceType = "unpacked";
  std::string sourcePath;
  bool enabled = true;
  bool pinned = false;
  bool hasAction = false;
  std::vector<std::string> permissions;
  std::vector<std::string> hostPermissions;
  std::vector<std::string> warnings;
};

inline std::string CheckNrStages(const mb_cdp::JsonVal& root,
                                 const fs::path& dir) {
  std::error_code ec;
  // The OpenDLSS-NR reader opens <root>/model/<stage.file>. Do not
  // mistake an unrelated .bin in an incomplete download for these stages.
  if (const auto* stages = root.Get("stages")) {
    const auto* tensors = root.Get("tensors");
    if (stages->kind != mb_cdp::JsonVal::Array || stages->arr.empty() ||
        !tensors || tensors->kind != mb_cdp::JsonVal::Array || tensors->arr.empty()) {
      return "Expected non-empty stages and tensors in manifest.json";
    }
    for (const auto& stage : stages->arr) {
      const auto file = stage.GetString("file");
      if (!IsSafeRelativePath(file)) {
        return "Invalid stage file in manifest.json";
      }
      const auto path = dir / L"model" / Utf8ToWide(file);
      const auto expected = stage.GetNumber("packedByteLength", 0);
      if (!(expected > 0) || !fs::is_regular_file(path, ec) ||
          fs::file_size(path, ec) != expected || ec) {
        return "Missing or wrong-sized model stage: model/" + file;
      }
    }
  }
  return {};
}

struct ModelCheck {
  bool valid = false;
  std::string resolvedPath;
  std::string sourceKind;
  std::string version;
  std::string format;
  uint64_t bytes = 0;
  int fileCount = 0;
  std::string error;
};

struct alignas(8) AutoNrSharedBlock {
  uint32_t magic;
  uint32_t version;
  volatile uint32_t enabled;
  volatile uint32_t style;
  volatile uint32_t temporal;
  volatile uint32_t splitEnabled;
  volatile float intensity;
  volatile float splitPos;
  volatile float localTone;
  volatile float localStructure;
  volatile float skinStructure;
  volatile float colorStrength;
  volatile float paperWhite;
  volatile uint32_t qualityPreset;
  volatile uint32_t resetSeq;
  volatile uint64_t framesProcessed;
  volatile uint64_t lastFrameTickMs;
  volatile uint32_t lastWidth;
  volatile uint32_t lastHeight;
  volatile uint32_t lastBackend;
  volatile float lastGpuMs;
  volatile uint32_t activePid;
  volatile uint32_t statusCode;
};

static constexpr uint32_t kAutoNrMagic = 0x4E524155u;
static constexpr uint32_t kAutoNrVersion = 3u;

class ExtensionsManager {
 public:
  ~ExtensionsManager() {
    if (mAutoShm) {
      mAutoShm->enabled = 0;
      UnmapViewOfFile(mAutoShm);
      mAutoShm = nullptr;
    }
    if (mAutoShmHandle) {
      CloseHandle(mAutoShmHandle);
      mAutoShmHandle = nullptr;
    }
  }

  void Init(const std::wstring& exeDir, const std::wstring& localAppData,
            int hostPort) {
    std::lock_guard<std::mutex> lock(mLock);
    mExeDir = fs::path(exeDir);
    mExtRoot = fs::path(localAppData) / L"Megabrowser" / L"extensions";
    mNrRoot = mExtRoot / L"magma-nr";
    mRegistryPath = mExtRoot / L"registry.json";
    mHostPort = hostPort;
    LoadRegistryLocked();
    mGpu = ProbeGpu();
    InitAutoNrSharedMemoryLocked();
    SyncAutoNrSharedLocked();
  }

  std::string StatusJson(const std::string& rawIdentity) {
    std::lock_guard<std::mutex> lock(mLock);
    std::string id = IsSafeIdentity(rawIdentity) ? rawIdentity : "default";
    return BuildStatusJsonLocked(id);
  }

  std::string RecheckJson(const std::string& rawIdentity) {
    std::lock_guard<std::mutex> lock(mLock);
    std::string id = IsSafeIdentity(rawIdentity) ? rawIdentity : "default";
    mGpu = ProbeGpu();
    return BuildStatusJsonLocked(id);
  }

  std::string InstallNrRuntime(const std::string& rawIdentity,
                               const std::string& body, HWND owner) {
    mb_cdp::JsonVal req;
    mb_cdp::JsonParser(body).Parse(req);
    std::string folderArg = req.GetString("folder");
    fs::path sourceDir;
    {
      std::lock_guard<std::mutex> lock(mLock);
      if (!folderArg.empty()) {
        sourceDir = fs::path(Utf8ToWide(folderArg));
      } else {
        sourceDir = FindStagedRuntimeDirLocked();
      }
    }
    if (sourceDir.empty()) {
      std::wstring picked;
      if (!PickFolderDialog(owner, L"Select Magma Neural Rendering runtime folder",
                            picked)) {
        return ActionErrorJson("cancelled", "Runtime selection cancelled");
      }
      sourceDir = fs::path(picked);
    }
    std::error_code ec;
    fs::path srcDll = sourceDir / L"magma_nr.dll";
    if (!fs::is_regular_file(srcDll, ec)) {
      return ActionErrorJson("runtime_missing",
                             "magma_nr.dll was not found in the selected folder");
    }
    if (!HasPeHeader(srcDll)) {
      return ActionErrorJson("invalid_binary",
                             "magma_nr.dll failed binary integrity check");
    }
    std::lock_guard<std::mutex> lock(mLock);
    std::string id = IsSafeIdentity(rawIdentity) ? rawIdentity : "default";
    fs::create_directories(mNrRoot, ec);
    fs::path dstDll = mNrRoot / L"magma_nr.dll";
    fs::copy_file(srcDll, dstDll, fs::copy_options::overwrite_existing, ec);
    if (ec) {
      return ActionErrorJson("copy_failed", "Failed to install magma_nr.dll");
    }
    fs::path srcKernels = sourceDir / L"nr_kernels";
    if (fs::is_directory(srcKernels, ec)) {
      fs::path dstKernels = mNrRoot / L"nr_kernels";
      fs::remove_all(dstKernels, ec);
      fs::copy(srcKernels, dstKernels,
               fs::copy_options::recursive | fs::copy_options::overwrite_existing,
               ec);
    }
    mNrEnabled = false;
    SyncNrEnabledFlagLocked();
    SaveRegistryLocked();
    return BuildActionOkJsonLocked(id);
  }

  std::string ImportNrModel(const std::string& rawIdentity,
                            const std::string& body, HWND owner) {
    mb_cdp::JsonVal req;
    mb_cdp::JsonParser(body).Parse(req);
    std::string folderArg = req.GetString("folder");
    fs::path srcDir;
    if (!folderArg.empty()) {
      srcDir = fs::path(Utf8ToWide(folderArg));
    } else {
      std::wstring picked;
      if (!PickFolderDialog(owner, L"Select Neural Rendering model folder",
                            picked)) {
        return ActionErrorJson("cancelled", "Model folder selection cancelled");
      }
      srcDir = fs::path(picked);
    }
    ModelCheck check = ValidateModelDir(srcDir, "source");
    if (!check.valid) {
      return ActionErrorJson("invalid_model", check.error);
    }
    std::lock_guard<std::mutex> lock(mLock);
    std::string id = IsSafeIdentity(rawIdentity) ? rawIdentity : "default";
    std::error_code ec;
    fs::create_directories(mNrRoot, ec);
    ULARGE_INTEGER avail{};
    if (GetDiskFreeSpaceExW(mNrRoot.c_str(), &avail, nullptr, nullptr)) {
      if (avail.QuadPart < check.bytes + (64ull * 1024 * 1024)) {
        return ActionErrorJson(
            "disk_space",
            "Not enough free disk space to import the model weights");
      }
    }
    fs::path staging = mNrRoot / L"model.staging";
    fs::path target = mNrRoot / L"model";
    fs::path backup = mNrRoot / L"model.prev";
    fs::remove_all(staging, ec);
    fs::remove_all(backup, ec);
    fs::create_directories(staging, ec);
    fs::copy(srcDir, staging,
             fs::copy_options::recursive | fs::copy_options::overwrite_existing,
             ec);
    if (ec) {
      fs::remove_all(staging, ec);
      return ActionErrorJson("copy_failed",
                             "Failed while copying model files into storage");
    }
    ModelCheck stagedCheck = ValidateModelDir(staging, "managed");
    if (!stagedCheck.valid) {
      fs::remove_all(staging, ec);
      return ActionErrorJson("verify_failed", stagedCheck.error);
    }
    bool hadPrev = fs::exists(target, ec);
    if (hadPrev) {
      fs::rename(target, backup, ec);
      if (ec) {
        fs::remove_all(staging, ec);
        return ActionErrorJson("swap_failed",
                               "Active model directory is locked by GPU process");
      }
    }
    fs::rename(staging, target, ec);
    if (ec) {
      if (hadPrev) fs::rename(backup, target, ec);
      fs::remove_all(staging, ec);
      return ActionErrorJson("swap_failed", "Failed to publish model directory");
    }
    if (hadPrev) fs::remove_all(backup, ec);
    SaveRegistryLocked();
    return BuildActionOkJsonLocked(id);
  }

  std::string ToggleNr(const std::string& rawIdentity, const std::string& body) {
    mb_cdp::JsonVal req;
    mb_cdp::JsonParser(body).Parse(req);
    bool want = req.GetBool("enabled", false);
    std::lock_guard<std::mutex> lock(mLock);
    std::string id = IsSafeIdentity(rawIdentity) ? rawIdentity : "default";
    if (want) {
      if (!mGpu.supported) {
        return ActionErrorJson("unsupported_gpu", mGpu.reason);
      }
      if (!HasRuntimeInstalledLocked()) {
        return ActionErrorJson("not_installed", "Runtime is not installed");
      }
      ModelCheck mc = ResolveActiveModelLocked();
      if (!mc.valid) {
        return ActionErrorJson("weights_missing",
                               mc.error.empty() ? "Model weights are missing"
                                                : mc.error);
      }
    }
    mNrEnabled = want;
    if (!want) {
      mAutoEnabled = false;
    }
    SyncNrEnabledFlagLocked();
    SyncAutoNrSharedLocked();
    SaveRegistryLocked();
    return BuildActionOkJsonLocked(id);
  }

  std::string SetAutoNrConfig(const std::string& rawIdentity,
                              const std::string& body) {
    mb_cdp::JsonVal req;
    mb_cdp::JsonParser(body).Parse(req);
    std::lock_guard<std::mutex> lock(mLock);
    std::string id = IsSafeIdentity(rawIdentity) ? rawIdentity : "default";
    if (const auto* ev = req.Get("enabled")) {
      bool want = req.GetBool("enabled", false);
      if (want) {
        if (!mGpu.supported) {
          return ActionErrorJson("unsupported_gpu", mGpu.reason);
        }
        if (!HasRuntimeInstalledLocked()) {
          return ActionErrorJson("not_installed", "Runtime is not installed");
        }
        ModelCheck mc = ResolveActiveModelLocked();
        if (!mc.valid) {
          return ActionErrorJson(
              "weights_missing",
              mc.error.empty() ? "Model weights are missing" : mc.error);
        }
        if (!mNrEnabled) {
          mNrEnabled = true;
          SyncNrEnabledFlagLocked();
        }
      }
      if (want != mAutoEnabled) {
        mAutoEnabled = want;
        mAutoResetSeq += 1;
      }
    }
    if (const auto* iv = req.Get("intensity");
        iv && iv->kind == mb_cdp::JsonVal::Number) {
      mAutoIntensity = std::clamp(static_cast<float>(iv->num), 0.0f, 1.0f);
    }
    if (const auto* tv = req.Get("localTone");
        tv && tv->kind == mb_cdp::JsonVal::Number) {
      mAutoLocalTone = std::clamp(static_cast<float>(tv->num), 0.0f, 2.0f);
    }
    if (const auto* stv = req.Get("localStructure");
        stv && stv->kind == mb_cdp::JsonVal::Number) {
      mAutoLocalStructure =
          std::clamp(static_cast<float>(stv->num), 0.0f, 2.0f);
    }
    if (const auto* skv = req.Get("skinStructure");
        skv && skv->kind == mb_cdp::JsonVal::Number) {
      mAutoSkinStructure =
          std::clamp(static_cast<float>(skv->num), -1.0f, 2.0f);
    }
    if (const auto* cv = req.Get("colorStrength");
        cv && cv->kind == mb_cdp::JsonVal::Number) {
      mAutoColorStrength = std::clamp(static_cast<float>(cv->num), 0.0f, 1.0f);
    }
    if (const auto* pwv = req.Get("paperWhite");
        pwv && pwv->kind == mb_cdp::JsonVal::Number) {
      mAutoPaperWhite = std::clamp(static_cast<float>(pwv->num), 0.2f, 2.0f);
    }
    if (const auto* qv = req.Get("quality")) {
      if (qv->kind == mb_cdp::JsonVal::String) {
        if (qv->str == "native") mAutoQualityPreset = 0u;
        else if (qv->str == "quality") mAutoQualityPreset = 1u;
        else if (qv->str == "balanced") mAutoQualityPreset = 2u;
        else if (qv->str == "performance") mAutoQualityPreset = 3u;
      } else if (qv->kind == mb_cdp::JsonVal::Number) {
        mAutoQualityPreset =
            std::clamp(static_cast<uint32_t>(qv->num), 0u, 3u);
      }
    }
    if (const auto* sv = req.Get("style")) {
      if (sv->kind == mb_cdp::JsonVal::String) {
        mAutoStyle = ParseStyle(sv->str);
      } else if (sv->kind == mb_cdp::JsonVal::Number) {
        mAutoStyle = std::clamp(static_cast<uint32_t>(sv->num), 0u, 2u);
      }
    }
    if (const auto* ps = req.Get("passes");
        ps && ps->kind == mb_cdp::JsonVal::Number) {
      mAutoPasses = std::clamp(static_cast<uint32_t>(ps->num), 1u, 3u);
    }
    if (req.Get("temporal") != nullptr) {
      mAutoTemporal = req.GetBool("temporal", true);
    }
    if (req.Get("splitEnabled") != nullptr) {
      mAutoSplitEnabled = req.GetBool("splitEnabled", false);
    }
    if (const auto* pv = req.Get("splitPos");
        pv && pv->kind == mb_cdp::JsonVal::Number) {
      mAutoSplitPos =
          std::clamp(static_cast<float>(pv->num), 0.05f, 0.95f);
    }
    if (req.GetBool("reset", false)) {
      mAutoResetSeq += 1;
    }
    std::string origin = req.GetString("origin");
    if (!origin.empty() && origin.size() <= 256 &&
        req.GetBool("remember", false)) {
      auto& list = mNrAllowedOrigins[id];
      if (mAutoEnabled) {
        if (std::find(list.begin(), list.end(), origin) == list.end()) {
          list.push_back(origin);
        }
      } else {
        list.erase(std::remove(list.begin(), list.end(), origin), list.end());
      }
    }
    SyncAutoNrSharedLocked();
    SaveRegistryLocked();
    return BuildActionOkJsonLocked(id);
  }

  std::string PinNr(const std::string& rawIdentity, const std::string& body) {
    mb_cdp::JsonVal req;
    mb_cdp::JsonParser(body).Parse(req);
    std::lock_guard<std::mutex> lock(mLock);
    std::string id = IsSafeIdentity(rawIdentity) ? rawIdentity : "default";
    mNrPinned = req.GetBool("pinned", false);
    SaveRegistryLocked();
    return BuildActionOkJsonLocked(id);
  }

  std::string AllowNrOrigin(const std::string& rawIdentity,
                            const std::string& body) {
    mb_cdp::JsonVal req;
    mb_cdp::JsonParser(body).Parse(req);
    std::string origin = req.GetString("origin");
    if (origin.empty() || origin.size() > 256) {
      return ActionErrorJson("invalid_origin", "Invalid site origin");
    }
    std::lock_guard<std::mutex> lock(mLock);
    std::string id = IsSafeIdentity(rawIdentity) ? rawIdentity : "default";
    auto& list = mNrAllowedOrigins[id];
    if (std::find(list.begin(), list.end(), origin) == list.end()) {
      list.push_back(origin);
    }
    SaveRegistryLocked();
    return BuildActionOkJsonLocked(id);
  }

  std::string RevokeNrOrigin(const std::string& rawIdentity,
                             const std::string& body) {
    mb_cdp::JsonVal req;
    mb_cdp::JsonParser(body).Parse(req);
    std::string origin = req.GetString("origin");
    std::lock_guard<std::mutex> lock(mLock);
    std::string id = IsSafeIdentity(rawIdentity) ? rawIdentity : "default";
    auto it = mNrAllowedOrigins.find(id);
    if (it != mNrAllowedOrigins.end()) {
      auto& list = it->second;
      list.erase(std::remove(list.begin(), list.end(), origin), list.end());
    }
    SaveRegistryLocked();
    return BuildActionOkJsonLocked(id);
  }

  std::string UninstallNr(const std::string& rawIdentity) {
    std::lock_guard<std::mutex> lock(mLock);
    std::string id = IsSafeIdentity(rawIdentity) ? rawIdentity : "default";
    uint64_t freed = DirSizeBytes(mNrRoot);
    std::error_code ec;
    fs::remove_all(mNrRoot, ec);
    mNrEnabled = false;
    mNrPinned = false;
    mAutoEnabled = false;
    mNrAllowedOrigins.clear();
    SyncAutoNrSharedLocked();
    SaveRegistryLocked();
    return "{\"ok\":true,\"freedBytes\":" + std::to_string(freed) +
           ",\"status\":" + BuildStatusJsonLocked(id) + "}";
  }

  std::string InspectOrInstallUnpacked(const std::string& rawIdentity,
                                       const std::string& body, HWND owner,
                                       bool commitInstall) {
    mb_cdp::JsonVal req;
    mb_cdp::JsonParser(body).Parse(req);
    std::string folderArg = req.GetString("folder");
    fs::path dir;
    if (!folderArg.empty()) {
      dir = fs::path(Utf8ToWide(folderArg));
    } else {
      std::wstring picked;
      if (!PickFolderDialog(owner, L"Select unpacked extension folder (MV3)",
                            picked)) {
        return ActionErrorJson("cancelled", "Extension selection cancelled");
      }
      dir = fs::path(picked);
    }
    WebExtensionEntry parsed;
    std::string err;
    if (!ParseManifestDir(dir, parsed, err)) {
      return ActionErrorJson("incompatible_manifest", err);
    }
    if (!commitInstall) {
      return "{\"ok\":true,\"preview\":" + WebExtToJson(parsed) + "}";
    }
    std::lock_guard<std::mutex> lock(mLock);
    std::string id = IsSafeIdentity(rawIdentity) ? rawIdentity : "default";
    parsed.identityId = id;
    parsed.enabled = true;
    auto& list = mWebExtensions[id];
    bool replaced = false;
    for (auto& existing : list) {
      if (existing.id == parsed.id) {
        parsed.pinned = existing.pinned;
        existing = parsed;
        replaced = true;
        break;
      }
    }
    if (!replaced) list.push_back(parsed);
    SaveRegistryLocked();
    return "{\"ok\":true,\"installed\":" + WebExtToJson(parsed) +
           ",\"status\":" + BuildStatusJsonLocked(id) + "}";
  }

  std::string ToggleWebExt(const std::string& rawIdentity,
                           const std::string& body) {
    mb_cdp::JsonVal req;
    mb_cdp::JsonParser(body).Parse(req);
    std::string extId = req.GetString("id");
    bool enabled = req.GetBool("enabled", true);
    std::lock_guard<std::mutex> lock(mLock);
    std::string id = IsSafeIdentity(rawIdentity) ? rawIdentity : "default";
    for (auto& e : mWebExtensions[id]) {
      if (e.id == extId) {
        e.enabled = enabled;
        SaveRegistryLocked();
        return BuildActionOkJsonLocked(id);
      }
    }
    return ActionErrorJson("not_found", "Extension not found");
  }

  std::string PinWebExt(const std::string& rawIdentity,
                        const std::string& body) {
    mb_cdp::JsonVal req;
    mb_cdp::JsonParser(body).Parse(req);
    std::string extId = req.GetString("id");
    bool pinned = req.GetBool("pinned", false);
    std::lock_guard<std::mutex> lock(mLock);
    std::string id = IsSafeIdentity(rawIdentity) ? rawIdentity : "default";
    for (auto& e : mWebExtensions[id]) {
      if (e.id == extId) {
        if (e.hasAction) e.pinned = pinned;
        SaveRegistryLocked();
        return BuildActionOkJsonLocked(id);
      }
    }
    return ActionErrorJson("not_found", "Extension not found");
  }

  std::string RemoveWebExt(const std::string& rawIdentity,
                           const std::string& body) {
    mb_cdp::JsonVal req;
    mb_cdp::JsonParser(body).Parse(req);
    std::string extId = req.GetString("id");
    std::lock_guard<std::mutex> lock(mLock);
    std::string id = IsSafeIdentity(rawIdentity) ? rawIdentity : "default";
    auto& list = mWebExtensions[id];
    list.erase(std::remove_if(list.begin(), list.end(),
                              [&](const WebExtensionEntry& e) {
                                return e.id == extId;
                              }),
               list.end());
    SaveRegistryLocked();
    return BuildActionOkJsonLocked(id);
  }

  std::string LoadDemoHtml() const {
    std::error_code ec;
    std::vector<fs::path> candidates = {
        mExeDir / L"neural-rendering-demo.html",
        mExeDir / L"tests" / L"neural-rendering-demo.html",
        mExeDir.parent_path() / L"tests" / L"neural-rendering-demo.html",
        mExeDir.parent_path().parent_path() / L"tests" /
            L"neural-rendering-demo.html",
    };
    for (const auto& c : candidates) {
      if (fs::is_regular_file(c, ec)) {
        std::string html;
        if (ReadFileString(c, html)) return html;
      }
    }
    return {};
  }

 private:
  static bool HasPeHeader(const fs::path& p) {
    std::ifstream f(p, std::ios::binary);
    if (!f) return false;
    char magic[2] = {};
    f.read(magic, 2);
    return f.gcount() == 2 && magic[0] == 'M' && magic[1] == 'Z';
  }

  static GpuInfo ProbeGpu() {
    GpuInfo info;
    IDXGIFactory6* factory = nullptr;
    if (FAILED(CreateDXGIFactory1(IID_PPV_ARGS(&factory))) || !factory) {
      info.reason = "DXGI graphics adapter enumeration failed";
      return info;
    }
    IDXGIAdapter1* best = nullptr;
    if (FAILED(factory->EnumAdapterByGpuPreference(
            0, DXGI_GPU_PREFERENCE_HIGH_PERFORMANCE, IID_PPV_ARGS(&best))) ||
        !best) {
      factory->EnumAdapters1(0, &best);
    }
    if (best) {
      DXGI_ADAPTER_DESC1 desc{};
      if (SUCCEEDED(best->GetDesc1(&desc))) {
        info.name = WideToUtf8(desc.Description);
        info.vendorId = desc.VendorId;
        info.deviceId = desc.DeviceId;
        info.vramMb = desc.DedicatedVideoMemory / (1024ull * 1024ull);
        LARGE_INTEGER drv{};
        if (SUCCEEDED(best->CheckInterfaceSupport(__uuidof(IDXGIDevice), &drv))) {
          uint64_t v = static_cast<uint64_t>(drv.QuadPart);
          char buf[64];
          snprintf(buf, sizeof(buf), "%u.%u.%u.%u",
                   static_cast<unsigned>((v >> 48) & 0xFFFF),
                   static_cast<unsigned>((v >> 32) & 0xFFFF),
                   static_cast<unsigned>((v >> 16) & 0xFFFF),
                   static_cast<unsigned>(v & 0xFFFF));
          info.driverVersion = buf;
        }
        std::string upper = info.name;
        std::transform(upper.begin(), upper.end(), upper.begin(),
                       [](unsigned char c) {
                         return static_cast<char>(std::toupper(c));
                       });
        const bool isNvidia = (info.vendorId == 0x10DE);
        const bool isRtx50 =
            upper.find("RTX 50") != std::string::npos ||
            upper.find("RTX PRO") != std::string::npos ||
            upper.find("BLACKWELL") != std::string::npos;
        const bool isRtx40 =
            upper.find("RTX 40") != std::string::npos ||
            upper.find("RTX 6000 ADA") != std::string::npos ||
            upper.find("RTX 5000 ADA") != std::string::npos ||
            upper.find("RTX 4000 ADA") != std::string::npos;
        if (isNvidia && isRtx50) {
          info.tier = "rtx50";
          // The host loads magma_nr.dll and a separate model on both tiers.
          // Adapter identification alone does not select an NGX backend.
          info.officialOneClick = false;
          info.supported = true;
          info.reason = "RTX 50 series detected. Connect an OpenDLSS-NR model.";
        } else if (isNvidia && isRtx40) {
          info.tier = "rtx40_custom";
          info.officialOneClick = false;
          info.supported = true;
          info.reason =
              "NVIDIA RTX 40 series detected — custom OpenDLSS-NR installation supported (Vulkan FP8)";
        } else if (isNvidia) {
          info.tier = "unsupported";
          info.officialOneClick = false;
          info.supported = false;
          info.reason =
              "Current neural rendering backends require NVIDIA RTX 40/50 series (Vulkan FP8 cooperative matrix)";
        } else {
          info.tier = "unsupported";
          info.officialOneClick = false;
          info.supported = false;
          info.reason =
              "No compatible neural rendering package is available for this GPU yet (NVIDIA RTX 40/50 required)";
        }
      }
      best->Release();
    } else {
      info.reason = "No hardware GPU adapter detected";
    }
    factory->Release();
    return info;
  }

  static SystemNgxProbe ProbeSystemNgx() {
    SystemNgxProbe res;
    std::error_code ec;
    wchar_t buf[MAX_PATH] = {};
    if (GetEnvironmentVariableW(L"ProgramData", buf, MAX_PATH) > 0) {
      fs::path ngxModels = fs::path(buf) / L"NVIDIA" / L"NGX" / L"models";
      if (fs::is_directory(ngxModels, ec)) {
        res.ngxPresent = true;
        if (res.ngxPath.empty()) res.ngxPath = WideToUtf8(ngxModels.wstring());
        res.locations.push_back(WideToUtf8(ngxModels.wstring()));
        if (fs::is_directory(ngxModels / L"dlssnr", ec) ||
            fs::is_directory(ngxModels / L"sl_dlss_nr_0", ec)) {
          res.dlssNrPresent = true;
        }
      }
    }
    if (GetEnvironmentVariableW(L"SystemRoot", buf, MAX_PATH) > 0) {
      fs::path repo =
          fs::path(buf) / L"System32" / L"DriverStore" / L"FileRepository";
      if (fs::is_directory(repo, ec)) {
        for (auto it = fs::directory_iterator(
                 repo, fs::directory_options::skip_permission_denied, ec);
             !ec && it != fs::directory_iterator(); it.increment(ec)) {
          std::wstring name = it->path().filename().wstring();
          if (name.rfind(L"nv_disp", 0) == 0 && it->is_directory(ec)) {
            fs::path dll = it->path() / L"_nvngx.dll";
            if (fs::is_regular_file(dll, ec)) {
              res.ngxPresent = true;
              if (res.ngxPath.empty()) res.ngxPath = WideToUtf8(dll.wstring());
              res.locations.push_back(WideToUtf8(dll.wstring()));
              break;
            }
          }
        }
      }
    }
    if (GetEnvironmentVariableW(L"ProgramFiles", buf, MAX_PATH) > 0) {
      fs::path pfNgx = fs::path(buf) / L"NVIDIA Corporation" / L"NVIDIA NGX";
      if (fs::is_directory(pfNgx, ec)) {
        res.ngxPresent = true;
        res.locations.push_back(WideToUtf8(pfNgx.wstring()));
      }
    }
    return res;
  }

  fs::path FindStagedRuntimeDirLocked() const {
    std::error_code ec;
    std::vector<fs::path> candidates = {
        mNrRoot,
        mExeDir / L"extensions" / L"magma-nr",
        mExeDir,
        mExeDir.parent_path() / L"extensions" / L"magma-nr",
    };
    for (const auto& dir : candidates) {
      if (fs::is_regular_file(dir / L"magma_nr.dll", ec)) {
        return dir;
      }
    }
    return {};
  }

  bool HasRuntimeInstalledLocked() const {
    std::error_code ec;
    return fs::is_regular_file(mNrRoot / L"magma_nr.dll", ec) ||
           fs::is_regular_file(mExeDir / L"magma_nr.dll", ec);
  }

  fs::path ActiveRuntimeDllLocked() const {
    std::error_code ec;
    if (fs::is_regular_file(mNrRoot / L"magma_nr.dll", ec)) {
      return mNrRoot / L"magma_nr.dll";
    }
    if (fs::is_regular_file(mExeDir / L"magma_nr.dll", ec)) {
      return mExeDir / L"magma_nr.dll";
    }
    return {};
  }

  static ModelCheck ValidateModelDir(const fs::path& dir,
                                     const std::string& sourceKind) {
    ModelCheck res;
    res.sourceKind = sourceKind;
    res.resolvedPath = WideToUtf8(dir.wstring());
    std::error_code ec;
    fs::path manifestPath = dir / L"manifest.json";
    if (!fs::is_regular_file(manifestPath, ec)) {
      res.error = fs::is_regular_file(dir / L"nvngx_dlssnr.dll", ec)
          ? "Select an OpenDLSS-NR model directory with manifest.json and model/ stage files. The NGX DLL alone cannot be imported."
          : "manifest.json not found in selected folder";
      return res;
    }
    std::string raw;
    if (!ReadFileString(manifestPath, raw)) {
      res.error = "Unable to read manifest.json";
      return res;
    }
    mb_cdp::JsonVal root;
    if (!mb_cdp::JsonParser(raw).Parse(root) ||
        root.kind != mb_cdp::JsonVal::Object) {
      res.error = "manifest.json is not valid JSON";
      return res;
    }
    res.version = root.GetString("version");
    if (res.version.empty()) res.version = root.GetString("model_version");
    if (res.version.empty()) res.version = "1.0";
    res.format = root.GetString("format", "OpenDLSS-NR");

    res.error = CheckNrStages(root, dir);
    if (!res.error.empty()) return res;
    std::vector<std::string> refs;
    if (const auto* files = root.Get("files");
        files && files->kind == mb_cdp::JsonVal::Array) {
      for (const auto& item : files->arr) {
        if (item.kind == mb_cdp::JsonVal::String) {
          refs.push_back(item.str);
        } else if (item.kind == mb_cdp::JsonVal::Object) {
          std::string fn = item.GetString("path");
          if (fn.empty()) fn = item.GetString("file");
          if (fn.empty()) fn = item.GetString("name");
          if (!fn.empty()) refs.push_back(fn);
        }
      }
    }
    if (const auto* layers = root.Get("layers");
        layers && layers->kind == mb_cdp::JsonVal::Array) {
      for (const auto& item : layers->arr) {
        if (item.kind == mb_cdp::JsonVal::Object) {
          std::string fn = item.GetString("weights");
          if (!fn.empty()) refs.push_back(fn);
          std::string b = item.GetString("bias");
          if (!b.empty()) refs.push_back(b);
        }
      }
    }
    for (const auto& rel : refs) {
      if (!IsSafeRelativePath(rel)) {
        res.error = "manifest.json references an unsafe file path: " + rel;
        return res;
      }
      fs::path fp = dir / Utf8ToWide(rel);
      if (!fs::is_regular_file(fp, ec) || fs::file_size(fp, ec) == 0) {
        res.error = "Missing or empty model file referenced in manifest: " + rel;
        return res;
      }
    }
    int binCount = 0;
    uint64_t totalBytes = 0;
    for (auto it = fs::recursive_directory_iterator(
             dir, fs::directory_options::skip_permission_denied, ec);
         !ec && it != fs::recursive_directory_iterator(); it.increment(ec)) {
      if (!it->is_regular_file(ec)) continue;
      uint64_t sz = it->file_size(ec);
      totalBytes += sz;
      res.fileCount += 1;
      auto ext = it->path().extension().wstring();
      if (ext == L".bin" || ext == L".safetensors" || ext == L".onnx" ||
          ext == L".weights" || ext == L".dat") {
        if (sz > 0) binCount += 1;
      }
    }
    if (!root.Get("stages") && refs.empty() && binCount == 0) {
      res.error = "No model weight files (.bin/.onnx/.weights) found next to manifest.json";
      return res;
    }
    res.bytes = totalBytes;
    res.valid = true;
    return res;
  }

  ModelCheck ResolveActiveModelLocked() const {
    std::error_code ec;
    wchar_t envBuf[MAX_PATH] = {};
    if (GetEnvironmentVariableW(L"MAGMA_NR_MODEL_DIR", envBuf, MAX_PATH) > 0) {
      fs::path envDir(envBuf);
      if (fs::is_regular_file(envDir / L"manifest.json", ec)) {
        return ValidateModelDir(envDir, "env");
      }
    }
    fs::path dll = ActiveRuntimeDllLocked();
    if (!dll.empty()) {
      fs::path sibling = dll.parent_path() / L"nr_model";
      if (fs::is_regular_file(sibling / L"manifest.json", ec)) {
        return ValidateModelDir(sibling, "runtime-local");
      }
    }
    fs::path managed = mNrRoot / L"model";
    if (fs::exists(managed, ec)) {
      return ValidateModelDir(managed, "managed");
    }
    ModelCheck empty;
    empty.sourceKind = "none";
    return empty;
  }

  static bool ParseManifestDir(const fs::path& dir, WebExtensionEntry& out,
                               std::string& err) {
    std::error_code ec;
    fs::path mp = dir / L"manifest.json";
    if (!fs::is_regular_file(mp, ec)) {
      err = "manifest.json was not found in the selected folder";
      return false;
    }
    std::string raw;
    if (!ReadFileString(mp, raw)) {
      err = "Could not read manifest.json";
      return false;
    }
    mb_cdp::JsonVal root;
    if (!mb_cdp::JsonParser(raw).Parse(root) ||
        root.kind != mb_cdp::JsonVal::Object) {
      err = "manifest.json contains invalid JSON";
      return false;
    }
    int mv = static_cast<int>(root.GetInt("manifest_version", 0));
    if (mv != 3) {
      err = "Only Manifest V3 (manifest_version: 3) extensions are supported";
      return false;
    }
    std::string name = root.GetString("name");
    std::string version = root.GetString("version");
    if (name.empty() || version.empty()) {
      err = "manifest.json must specify both name and version";
      return false;
    }
    out.manifestVersion = mv;
    out.name = name;
    out.version = version;
    out.description = root.GetString("description");
    out.sourceType = "unpacked";
    out.sourcePath = WideToUtf8(dir.wstring());
    out.hasAction = root.Get("action") != nullptr;
    uint64_t h = 1469598103934665603ull;
    for (unsigned char c : out.sourcePath) {
      h ^= c;
      h *= 1099511628211ull;
    }
    char idBuf[32];
    snprintf(idBuf, sizeof(idBuf), "ext-%016llx",
             static_cast<unsigned long long>(h));
    out.id = idBuf;
    out.permissions.clear();
    if (const auto* perms = root.Get("permissions");
        perms && perms->kind == mb_cdp::JsonVal::Array) {
      for (const auto& p : perms->arr) {
        if (p.kind == mb_cdp::JsonVal::String) out.permissions.push_back(p.str);
      }
    }
    out.hostPermissions.clear();
    if (const auto* hp = root.Get("host_permissions");
        hp && hp->kind == mb_cdp::JsonVal::Array) {
      for (const auto& p : hp->arr) {
        if (p.kind == mb_cdp::JsonVal::String) {
          out.hostPermissions.push_back(p.str);
        }
      }
    }
    return true;
  }

  void SyncNrEnabledFlagLocked() const {
    std::error_code ec;
    fs::path flagPath = mNrRoot / L"disabled.flag";
    if (mNrEnabled) {
      fs::remove(flagPath, ec);
    } else if (fs::exists(mNrRoot, ec)) {
      WriteFileAtomic(flagPath, "disabled\n");
    }
  }

  void LoadRegistryLocked() {
    std::string raw;
    if (!ReadFileString(mRegistryPath, raw)) return;
    mb_cdp::JsonVal root;
    if (!mb_cdp::JsonParser(raw).Parse(root) ||
        root.kind != mb_cdp::JsonVal::Object) {
      return;
    }
    if (const auto* nr = root.Get("magmaNr");
        nr && nr->kind == mb_cdp::JsonVal::Object) {
      mNrEnabled = nr->GetBool("enabled", false);
      mNrPinned = nr->GetBool("pinned", false);
      if (const auto* autoCfg = nr->Get("autoNr");
          autoCfg && autoCfg->kind == mb_cdp::JsonVal::Object) {
        if (const auto* iv = autoCfg->Get("intensity");
            iv && iv->kind == mb_cdp::JsonVal::Number) {
          mAutoIntensity =
              std::clamp(static_cast<float>(iv->num), 0.0f, 1.0f);
        }
        if (const auto* tv = autoCfg->Get("localTone");
            tv && tv->kind == mb_cdp::JsonVal::Number) {
          mAutoLocalTone = std::clamp(static_cast<float>(tv->num), 0.0f, 2.0f);
        }
        if (const auto* stv = autoCfg->Get("localStructure");
            stv && stv->kind == mb_cdp::JsonVal::Number) {
          mAutoLocalStructure =
              std::clamp(static_cast<float>(stv->num), 0.0f, 2.0f);
        }
        if (const auto* skv = autoCfg->Get("skinStructure");
            skv && skv->kind == mb_cdp::JsonVal::Number) {
          mAutoSkinStructure =
              std::clamp(static_cast<float>(skv->num), -1.0f, 2.0f);
        }
        if (const auto* cv = autoCfg->Get("colorStrength");
            cv && cv->kind == mb_cdp::JsonVal::Number) {
          mAutoColorStrength =
              std::clamp(static_cast<float>(cv->num), 0.0f, 1.0f);
        }
        if (const auto* pwv = autoCfg->Get("paperWhite");
            pwv && pwv->kind == mb_cdp::JsonVal::Number) {
          mAutoPaperWhite =
              std::clamp(static_cast<float>(pwv->num), 0.2f, 2.0f);
        }
        std::string qp = autoCfg->GetString("quality", "balanced");
        if (qp == "native") mAutoQualityPreset = 0u;
        else if (qp == "quality") mAutoQualityPreset = 1u;
        else if (qp == "performance") mAutoQualityPreset = 3u;
        else mAutoQualityPreset = 2u;
        std::string st = autoCfg->GetString("style", "default");
        mAutoStyle = ParseStyle(st);
        if (const auto* ps = autoCfg->Get("passes");
            ps && ps->kind == mb_cdp::JsonVal::Number) {
          mAutoPasses = std::clamp(static_cast<uint32_t>(ps->num), 1u, 3u);
        } else {
          mAutoPasses = 1u;
        }
        mAutoTemporal = autoCfg->GetBool("temporal", true);
        if (const auto* pv = autoCfg->Get("splitPos");
            pv && pv->kind == mb_cdp::JsonVal::Number) {
          mAutoSplitPos =
              std::clamp(static_cast<float>(pv->num), 0.05f, 0.95f);
        }
      }
      if (const auto* ao = nr->Get("allowedOrigins");
          ao && ao->kind == mb_cdp::JsonVal::Object) {
        for (const auto& kv : ao->obj) {
          if (kv.second.kind != mb_cdp::JsonVal::Array) continue;
          auto& dst = mNrAllowedOrigins[kv.first];
          for (const auto& item : kv.second.arr) {
            if (item.kind == mb_cdp::JsonVal::String) dst.push_back(item.str);
          }
        }
      }
    }
    if (const auto* we = root.Get("webExtensions");
        we && we->kind == mb_cdp::JsonVal::Object) {
      for (const auto& kv : we->obj) {
        if (kv.second.kind != mb_cdp::JsonVal::Array) continue;
        auto& dst = mWebExtensions[kv.first];
        for (const auto& item : kv.second.arr) {
          if (item.kind != mb_cdp::JsonVal::Object) continue;
          WebExtensionEntry e;
          e.id = item.GetString("id");
          e.identityId = kv.first;
          e.name = item.GetString("name");
          e.version = item.GetString("version");
          e.description = item.GetString("description");
          e.manifestVersion = static_cast<int>(item.GetInt("manifestVersion", 3));
          e.sourceType = item.GetString("sourceType", "unpacked");
          e.sourcePath = item.GetString("sourcePath");
          e.enabled = item.GetBool("enabled", true);
          e.pinned = item.GetBool("pinned", false);
          e.hasAction = item.GetBool("hasAction", false);
          if (const auto* p = item.Get("permissions");
              p && p->kind == mb_cdp::JsonVal::Array) {
            for (const auto& x : p->arr) {
              if (x.kind == mb_cdp::JsonVal::String) e.permissions.push_back(x.str);
            }
          }
          if (const auto* hp = item.Get("hostPermissions");
              hp && hp->kind == mb_cdp::JsonVal::Array) {
            for (const auto& x : hp->arr) {
              if (x.kind == mb_cdp::JsonVal::String) {
                e.hostPermissions.push_back(x.str);
              }
            }
          }
          if (!e.id.empty()) dst.push_back(std::move(e));
        }
      }
    }
  }

  static std::string StrVecToJson(const std::vector<std::string>& v) {
    std::string s = "[";
    for (size_t i = 0; i < v.size(); ++i) {
      if (i) s.push_back(',');
      s += mb_cdp::JsonEscape(v[i]);
    }
    s.push_back(']');
    return s;
  }

  static std::string WebExtToJson(const WebExtensionEntry& e) {
    std::ostringstream ss;
    ss << "{\"id\":" << mb_cdp::JsonEscape(e.id)
       << ",\"name\":" << mb_cdp::JsonEscape(e.name)
       << ",\"version\":" << mb_cdp::JsonEscape(e.version)
       << ",\"description\":" << mb_cdp::JsonEscape(e.description)
       << ",\"manifestVersion\":" << e.manifestVersion
       << ",\"sourceType\":" << mb_cdp::JsonEscape(e.sourceType)
       << ",\"sourcePath\":" << mb_cdp::JsonEscape(e.sourcePath)
       << ",\"enabled\":" << (e.enabled ? "true" : "false")
       << ",\"pinned\":" << (e.pinned ? "true" : "false")
       << ",\"hasAction\":" << (e.hasAction ? "true" : "false")
       << ",\"permissions\":" << StrVecToJson(e.permissions)
       << ",\"hostPermissions\":" << StrVecToJson(e.hostPermissions) << "}";
    return ss.str();
  }

  void SaveRegistryLocked() const {
    std::ostringstream ss;
    ss << "{\"magmaNr\":{\"enabled\":" << (mNrEnabled ? "true" : "false")
       << ",\"pinned\":" << (mNrPinned ? "true" : "false")
       << ",\"autoNr\":{\"intensity\":" << mAutoIntensity
       << ",\"localTone\":" << mAutoLocalTone
       << ",\"localStructure\":" << mAutoLocalStructure
       << ",\"skinStructure\":" << mAutoSkinStructure
       << ",\"colorStrength\":" << mAutoColorStrength
       << ",\"paperWhite\":" << mAutoPaperWhite
       << ",\"quality\":" << mb_cdp::JsonEscape(QualityName(mAutoQualityPreset))
       << ",\"style\":"
       << mb_cdp::JsonEscape(StyleName(mAutoStyle))
       << ",\"passes\":" << mAutoPasses
       << ",\"temporal\":" << (mAutoTemporal ? "true" : "false")
       << ",\"splitPos\":" << mAutoSplitPos << "}"
       << ",\"allowedOrigins\":{";
    bool first = true;
    for (const auto& kv : mNrAllowedOrigins) {
      if (!first) ss << ",";
      first = false;
      ss << mb_cdp::JsonEscape(kv.first) << ":" << StrVecToJson(kv.second);
    }
    ss << "}},\"webExtensions\":{";
    first = true;
    for (const auto& kv : mWebExtensions) {
      if (!first) ss << ",";
      first = false;
      ss << mb_cdp::JsonEscape(kv.first) << ":[";
      for (size_t i = 0; i < kv.second.size(); ++i) {
        if (i) ss << ",";
        ss << WebExtToJson(kv.second[i]);
      }
      ss << "]";
    }
    ss << "}}";
    WriteFileAtomic(mRegistryPath, ss.str());
  }

  std::string BuildStatusJsonLocked(const std::string& identityId) const {
    fs::path runtimeDll = ActiveRuntimeDllLocked();
    bool runtimeInstalled = !runtimeDll.empty();
    uint64_t runtimeBytes = 0;
    if (runtimeInstalled) {
      std::error_code ec;
      runtimeBytes = fs::file_size(runtimeDll, ec);
      fs::path kdir = runtimeDll.parent_path() / L"nr_kernels";
      if (fs::is_directory(kdir, ec)) runtimeBytes += DirSizeBytes(kdir);
    }
    ModelCheck mc = ResolveActiveModelLocked();
    std::string nrState = "not_installed";
    if (!mGpu.supported) {
      nrState = "unsupported_gpu";
    } else if (!runtimeInstalled) {
      nrState = "not_installed";
    } else if (!mc.valid) {
      nrState = "weights_missing";
    } else if (!mNrEnabled) {
      nrState = "ready_disabled";
    } else {
      nrState = "enabled";
    }
    bool runtimeAvailableLocally = !FindStagedRuntimeDirLocked().empty();
    std::vector<std::string> origins;
    if (auto it = mNrAllowedOrigins.find(identityId);
        it != mNrAllowedOrigins.end()) {
      origins = it->second;
    }
    SystemNgxProbe ngx = ProbeSystemNgx();
    std::string demoUrl =
        "http://127.0.0.1:" + std::to_string(mHostPort) + "/nr-demo";

    std::ostringstream ss;
    ss << "{\"gpu\":{\"name\":" << mb_cdp::JsonEscape(mGpu.name)
       << ",\"vendorId\":" << mGpu.vendorId
       << ",\"deviceId\":" << mGpu.deviceId
       << ",\"vramMb\":" << mGpu.vramMb
       << ",\"driverVersion\":" << mb_cdp::JsonEscape(mGpu.driverVersion)
       << ",\"tier\":" << mb_cdp::JsonEscape(mGpu.tier)
       << ",\"officialOneClick\":" << (mGpu.officialOneClick ? "true" : "false")
       << ",\"supported\":" << (mGpu.supported ? "true" : "false")
       << ",\"needsDriverUpdate\":" << (mGpu.needsDriverUpdate ? "true" : "false")
       << ",\"reason\":" << mb_cdp::JsonEscape(mGpu.reason)
       << "},\"nr\":{\"state\":" << mb_cdp::JsonEscape(nrState)
       << ",\"provider\":"
       << mb_cdp::JsonEscape(mGpu.officialOneClick
                                 ? "NVIDIA DLSS 5 · Official NGX"
                                 : "OpenDLSS-NR · Vulkan")
       << ",\"runtimeVersion\":" << mb_cdp::JsonEscape("310.8.0")
       << ",\"runtimeInstalled\":" << (runtimeInstalled ? "true" : "false")
       << ",\"runtimeStaged\":" << (runtimeAvailableLocally ? "true" : "false")
       << ",\"runtimePath\":"
       << mb_cdp::JsonEscape(WideToUtf8(runtimeDll.wstring()))
       << ",\"runtimeBytes\":" << runtimeBytes
       << ",\"systemNgxDetected\":" << (ngx.ngxPresent ? "true" : "false")
       << ",\"systemDlssNrDetected\":" << (ngx.dlssNrPresent ? "true" : "false")
       << ",\"systemNgxPath\":" << mb_cdp::JsonEscape(ngx.ngxPath)
       << ",\"systemNgxLocations\":" << StrVecToJson(ngx.locations)
       << ",\"modelValid\":" << (mc.valid ? "true" : "false")
       << ",\"modelPath\":" << mb_cdp::JsonEscape(mc.resolvedPath)
       << ",\"modelSource\":" << mb_cdp::JsonEscape(mc.sourceKind)
       << ",\"modelVersion\":" << mb_cdp::JsonEscape(mc.version)
       << ",\"modelBytes\":" << mc.bytes
       << ",\"modelFiles\":" << mc.fileCount
       << ",\"modelError\":" << mb_cdp::JsonEscape(mc.error)
       << ",\"enabled\":" << (mNrEnabled && nrState == "enabled" ? "true" : "false")
       << ",\"pinned\":" << (mNrPinned ? "true" : "false")
       << ",\"allowedOrigins\":" << StrVecToJson(origins)
       << ",\"demoUrl\":" << mb_cdp::JsonEscape(demoUrl)
       << ",\"autoNr\":" << BuildAutoNrJsonLocked()
       << "},\"webExtensions\":[";
    if (auto it = mWebExtensions.find(identityId); it != mWebExtensions.end()) {
      for (size_t i = 0; i < it->second.size(); ++i) {
        if (i) ss << ",";
        ss << WebExtToJson(it->second[i]);
      }
    }
    ss << "]}";
    return ss.str();
  }

  std::string BuildActionOkJsonLocked(const std::string& id) const {
    return "{\"ok\":true,\"status\":" + BuildStatusJsonLocked(id) + "}";
  }

  static std::string ActionErrorJson(const std::string& code,
                                     const std::string& msg) {
    return "{\"ok\":false,\"code\":" + mb_cdp::JsonEscape(code) +
           ",\"error\":" + mb_cdp::JsonEscape(msg) + "}";
  }

  void InitAutoNrSharedMemoryLocked() {
    if (mAutoShm) return;
    std::error_code ec;
    fs::create_directories(mNrRoot, ec);
    fs::path shmPath = mNrRoot / L"auto-nr.shm";
    HANDLE hFile = CreateFileW(
        shmPath.c_str(), GENERIC_READ | GENERIC_WRITE,
        FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr,
        OPEN_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (hFile == INVALID_HANDLE_VALUE) return;
    LARGE_INTEGER sz{};
    sz.QuadPart = static_cast<LONGLONG>(sizeof(AutoNrSharedBlock));
    SetFilePointerEx(hFile, sz, nullptr, FILE_BEGIN);
    SetEndOfFile(hFile);
    mAutoShmHandle = CreateFileMappingW(
        hFile, nullptr, PAGE_READWRITE, 0,
        static_cast<DWORD>(sizeof(AutoNrSharedBlock)), nullptr);
    CloseHandle(hFile);
    if (!mAutoShmHandle) return;
    void* view = MapViewOfFile(mAutoShmHandle, FILE_MAP_ALL_ACCESS, 0, 0,
                               sizeof(AutoNrSharedBlock));
    if (!view) {
      CloseHandle(mAutoShmHandle);
      mAutoShmHandle = nullptr;
      return;
    }
    mAutoShm = static_cast<AutoNrSharedBlock*>(view);
    ZeroMemory(mAutoShm, sizeof(AutoNrSharedBlock));
    mAutoShm->magic = kAutoNrMagic;
    mAutoShm->version = kAutoNrVersion;
  }

  static const char* StyleName(uint32_t s) {
    if (s == 1u) return "natural";
    if (s == 2u) return "cinematic";
    return "default";
  }

  static uint32_t ParseStyle(const std::string& s) {
    if (s == "natural") return 1u;
    if (s == "cinematic") return 2u;
    return 0u;
  }

  static const char* QualityName(uint32_t q) {
    if (q == 0u) return "native";
    if (q == 1u) return "quality";
    if (q == 3u) return "performance";
    return "balanced";
  }

  void SyncAutoNrSharedLocked() const {
    if (!mAutoShm) return;
    const bool ready = mNrEnabled && mGpu.supported &&
                       HasRuntimeInstalledLocked() &&
                       ResolveActiveModelLocked().valid;
    mAutoShm->style = (mAutoStyle & 0xFFu) | ((mAutoPasses & 0xFFu) << 8u);
    mAutoShm->temporal = mAutoTemporal ? 1u : 0u;
    mAutoShm->splitEnabled = mAutoSplitEnabled ? 1u : 0u;
    mAutoShm->intensity = mAutoIntensity;
    mAutoShm->splitPos = mAutoSplitPos;
    mAutoShm->localTone = mAutoLocalTone;
    mAutoShm->localStructure = mAutoLocalStructure;
    mAutoShm->skinStructure = mAutoSkinStructure;
    mAutoShm->colorStrength = mAutoColorStrength;
    mAutoShm->paperWhite = mAutoPaperWhite;
    mAutoShm->qualityPreset = mAutoQualityPreset;
    mAutoShm->resetSeq = mAutoResetSeq;
    mAutoShm->enabled = (ready && mAutoEnabled) ? 1u : 0u;
  }

  std::string BuildAutoNrJsonLocked() const {
    uint64_t frames = 0;
    uint32_t width = 0;
    uint32_t height = 0;
    uint32_t backend = 0;
    float gpuMs = 0.0f;
    uint32_t statusCode = 0;
    bool working = false;
    bool shmEnabled = false;
    if (mAutoShm) {
      shmEnabled = (mAutoShm->enabled != 0);
      frames = mAutoShm->framesProcessed;
      width = mAutoShm->lastWidth;
      height = mAutoShm->lastHeight;
      backend = mAutoShm->lastBackend;
      gpuMs = mAutoShm->lastGpuMs;
      statusCode = mAutoShm->statusCode;
      uint64_t tick = mAutoShm->lastFrameTickMs;
      uint64_t now = GetTickCount64();
      working = shmEnabled && frames > 0 && tick > 0 && (now - tick) < 2500;
    }
    const char* backendName =
        backend == 1 ? "WebGL" : (backend == 2 ? "WebGPU" : "");
    std::ostringstream ss;
    ss << "{\"enabled\":" << (shmEnabled ? "true" : "false")
       << ",\"working\":" << (working ? "true" : "false")
       << ",\"intensity\":" << mAutoIntensity
       << ",\"localTone\":" << mAutoLocalTone
       << ",\"localStructure\":" << mAutoLocalStructure
       << ",\"skinStructure\":" << mAutoSkinStructure
       << ",\"colorStrength\":" << mAutoColorStrength
       << ",\"paperWhite\":" << mAutoPaperWhite
       << ",\"quality\":" << mb_cdp::JsonEscape(QualityName(mAutoQualityPreset))
       << ",\"style\":"
       << mb_cdp::JsonEscape(StyleName(mAutoStyle))
       << ",\"passes\":" << mAutoPasses
       << ",\"temporal\":" << (mAutoTemporal ? "true" : "false")
       << ",\"splitEnabled\":" << (mAutoSplitEnabled ? "true" : "false")
       << ",\"splitPos\":" << mAutoSplitPos
       << ",\"framesProcessed\":" << frames
       << ",\"width\":" << width
       << ",\"height\":" << height
       << ",\"backend\":" << mb_cdp::JsonEscape(backendName)
       << ",\"gpuMs\":" << gpuMs
       << ",\"statusCode\":" << statusCode << "}";
    return ss.str();
  }

  mutable std::mutex mLock;
  fs::path mExeDir;
  fs::path mExtRoot;
  fs::path mNrRoot;
  fs::path mRegistryPath;
  int mHostPort = 0;
  GpuInfo mGpu;
  bool mNrEnabled = false;
  bool mNrPinned = false;
  HANDLE mAutoShmHandle = nullptr;
  AutoNrSharedBlock* mAutoShm = nullptr;
  bool mAutoEnabled = false;
  float mAutoIntensity = 1.0f;
  float mAutoLocalTone = 1.0f;
  float mAutoLocalStructure = 1.0f;
  float mAutoSkinStructure = 1.0f;
  float mAutoColorStrength = 1.0f;
  float mAutoPaperWhite = 1.0f;
  uint32_t mAutoQualityPreset = 2u;
  uint32_t mAutoStyle = 0;
  uint32_t mAutoPasses = 1u;
  bool mAutoTemporal = true;
  bool mAutoSplitEnabled = false;
  float mAutoSplitPos = 0.5f;
  uint32_t mAutoResetSeq = 0;
  std::map<std::string, std::vector<std::string>> mNrAllowedOrigins;
  std::map<std::string, std::vector<WebExtensionEntry>> mWebExtensions;
};

}
