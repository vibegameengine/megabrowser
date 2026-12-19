#pragma once

#include <windows.h>
#include <wincodec.h>

#include <algorithm>
#include <atomic>
#include <condition_variable>
#include <cstdint>
#include <deque>
#include <functional>
#include <mutex>
#include <string>
#include <thread>
#include <unordered_map>
#include <vector>

namespace mb_snapshots {

constexpr size_t kMaxRamBytes = 20 * 1024 * 1024;
constexpr size_t kMaxRamEntries = 24;
constexpr size_t kMaxDiskBytes = 40 * 1024 * 1024;
constexpr size_t kMaxDiskEntries = 80;
constexpr int kMaxCaptureWidth = 1440;
constexpr int kMinCaptureDim = 64;

inline bool IsSafeTabId(const std::string& id) {
  if (id.empty() || id.size() > 80) {
    return false;
  }
  for (unsigned char c : id) {
    const bool ok = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
                    (c >= '0' && c <= '9') || c == '-' || c == '_';
    if (!ok) {
      return false;
    }
  }
  return true;
}

inline std::wstring Utf8ToWideLocal(const std::string& s) {
  if (s.empty()) return {};
  int n = MultiByteToWideChar(CP_UTF8, 0, s.data(), int(s.size()), nullptr, 0);
  if (n <= 0) return {};
  std::wstring out(size_t(n), L'\0');
  MultiByteToWideChar(CP_UTF8, 0, s.data(), int(s.size()), out.data(), n);
  return out;
}

inline std::string WideToUtf8Local(const std::wstring& s) {
  if (s.empty()) return {};
  int n = WideCharToMultiByte(CP_UTF8, 0, s.data(), int(s.size()), nullptr, 0, nullptr, nullptr);
  if (n <= 0) return {};
  std::string out(size_t(n), '\0');
  WideCharToMultiByte(CP_UTF8, 0, s.data(), int(s.size()), out.data(), n, nullptr, nullptr);
  return out;
}

struct CapturedFrame {
  int width = 0;
  int height = 0;
  std::vector<uint8_t> bgra;
};

inline bool SampleHasPixels(const std::vector<uint8_t>& bgra, int w, int h) {
  if (w < kMinCaptureDim || h < kMinCaptureDim || bgra.size() < size_t(w) * size_t(h) * 4) {
    return false;
  }
  int nonZero = 0;
  const int stepX = (std::max)(1, w / 16);
  const int stepY = (std::max)(1, h / 16);
  for (int y = stepY / 2; y < h; y += stepY) {
    for (int x = stepX / 2; x < w; x += stepX) {
      const size_t idx = (size_t(y) * size_t(w) + size_t(x)) * 4;
      if (bgra[idx] != 0 || bgra[idx + 1] != 0 || bgra[idx + 2] != 0) {
        ++nonZero;
        if (nonZero >= 4) {
          return true;
        }
      }
    }
  }
  return false;
}

inline bool GrabViaPrintWindow(HWND target, int srcX, int srcY, int capW, int capH,
                               int fullW, int fullH, CapturedFrame& out) {
  if (!target || !IsWindow(target) || capW < kMinCaptureDim || capH < kMinCaptureDim) {
    return false;
  }
  HDC screenDc = GetDC(nullptr);
  if (!screenDc) {
    return false;
  }
  HDC memDc = CreateCompatibleDC(screenDc);
  if (!memDc) {
    ReleaseDC(nullptr, screenDc);
    return false;
  }
  BITMAPINFO bmi = {};
  bmi.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
  bmi.bmiHeader.biWidth = fullW;
  bmi.bmiHeader.biHeight = -fullH;
  bmi.bmiHeader.biPlanes = 1;
  bmi.bmiHeader.biBitCount = 32;
  bmi.bmiHeader.biCompression = BI_RGB;

  void* bits = nullptr;
  HBITMAP dib = CreateDIBSection(screenDc, &bmi, DIB_RGB_COLORS, &bits, nullptr, 0);
  if (!dib || !bits) {
    if (dib) DeleteObject(dib);
    DeleteDC(memDc);
    ReleaseDC(nullptr, screenDc);
    return false;
  }
  HGDIOBJ old = SelectObject(memDc, dib);
  memset(bits, 0, size_t(fullW) * size_t(fullH) * 4);
  const BOOL ok = PrintWindow(target, memDc, PW_RENDERFULLCONTENT);
  GdiFlush();

  bool valid = false;
  if (ok) {
    out.width = capW;
    out.height = capH;
    out.bgra.resize(size_t(capW) * size_t(capH) * 4);
    const uint8_t* src = static_cast<const uint8_t*>(bits);
    const size_t rowBytes = size_t(capW) * 4;
    for (int y = 0; y < capH; ++y) {
      const size_t srcOff = (size_t(srcY + y) * size_t(fullW) + size_t(srcX)) * 4;
      memcpy(out.bgra.data() + size_t(y) * rowBytes, src + srcOff, rowBytes);
    }
    valid = SampleHasPixels(out.bgra, capW, capH);
  }

  SelectObject(memDc, old);
  DeleteObject(dib);
  DeleteDC(memDc);
  ReleaseDC(nullptr, screenDc);
  if (!valid) {
    out.bgra.clear();
  }
  return valid;
}

inline bool GrabViaForegroundScreen(HWND hostHwnd, int leftPx, int barPx, int vpW, int vpH,
                                    CapturedFrame& out) {
  if (!hostHwnd || GetForegroundWindow() != hostHwnd) {
    return false;
  }
  POINT pt = {leftPx, barPx};
  if (!ClientToScreen(hostHwnd, &pt)) {
    return false;
  }
  HDC screenDc = GetDC(nullptr);
  if (!screenDc) {
    return false;
  }
  HDC memDc = CreateCompatibleDC(screenDc);
  if (!memDc) {
    ReleaseDC(nullptr, screenDc);
    return false;
  }
  BITMAPINFO bmi = {};
  bmi.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
  bmi.bmiHeader.biWidth = vpW;
  bmi.bmiHeader.biHeight = -vpH;
  bmi.bmiHeader.biPlanes = 1;
  bmi.bmiHeader.biBitCount = 32;
  bmi.bmiHeader.biCompression = BI_RGB;

  void* bits = nullptr;
  HBITMAP dib = CreateDIBSection(screenDc, &bmi, DIB_RGB_COLORS, &bits, nullptr, 0);
  if (!dib || !bits) {
    if (dib) DeleteObject(dib);
    DeleteDC(memDc);
    ReleaseDC(nullptr, screenDc);
    return false;
  }
  HGDIOBJ old = SelectObject(memDc, dib);
  const BOOL ok = BitBlt(memDc, 0, 0, vpW, vpH, screenDc, pt.x, pt.y, SRCCOPY | CAPTUREBLT);
  GdiFlush();

  bool valid = false;
  if (ok) {
    out.width = vpW;
    out.height = vpH;
    out.bgra.assign(static_cast<const uint8_t*>(bits),
                    static_cast<const uint8_t*>(bits) + size_t(vpW) * size_t(vpH) * 4);
    valid = SampleHasPixels(out.bgra, vpW, vpH);
  }

  SelectObject(memDc, old);
  DeleteObject(dib);
  DeleteDC(memDc);
  ReleaseDC(nullptr, screenDc);
  if (!valid) {
    out.bgra.clear();
  }
  return valid;
}

inline bool CaptureViewportFrame(HWND hostHwnd, HWND pageHwnd, int barPx, CapturedFrame& out,
                                 int leftPx = 0, int rightPx = 0) {
  if (!hostHwnd || !IsWindowVisible(hostHwnd) || IsIconic(hostHwnd)) {
    return false;
  }
  RECT client = {};
  if (!GetClientRect(hostHwnd, &client)) {
    return false;
  }
  const int fullW = client.right - client.left;
  const int fullH = client.bottom - client.top;
  const int vpW = fullW - leftPx - rightPx;
  const int vpH = fullH - barPx;
  if (vpW < kMinCaptureDim || vpH < kMinCaptureDim) {
    return false;
  }
  if (GrabViaForegroundScreen(hostHwnd, leftPx, barPx, vpW, vpH, out)) {
    return true;
  }
  if (pageHwnd && IsWindowVisible(pageHwnd)) {
    RECT pr = {};
    if (GetClientRect(pageHwnd, &pr)) {
      const int pw = pr.right - pr.left;
      const int ph = pr.bottom - pr.top;
      if (pw >= kMinCaptureDim && ph >= kMinCaptureDim &&
          GrabViaPrintWindow(pageHwnd, 0, 0, pw, ph, pw, ph, out)) {
        return true;
      }
    }
  }
  RECT wr = {};
  POINT clientOrigin = {0, 0};
  if (GetWindowRect(hostHwnd, &wr) && ClientToScreen(hostHwnd, &clientOrigin)) {
    const int winW = wr.right - wr.left;
    const int winH = wr.bottom - wr.top;
    const int offX = (std::max)(0, int(clientOrigin.x - wr.left)) + leftPx;
    const int offY = (std::max)(0, int(clientOrigin.y - wr.top)) + barPx;
    const int capW = (std::min)(vpW, winW - offX);
    const int capH = (std::min)(vpH, winH - offY);
    if (capW >= kMinCaptureDim && capH >= kMinCaptureDim &&
        GrabViaPrintWindow(hostHwnd, offX, offY, capW, capH, winW, winH, out)) {
      return true;
    }
  }
  return false;
}

inline bool EncodeBgraToJpeg(IWICImagingFactory* factory, const CapturedFrame& frame,
                             std::vector<uint8_t>& outJpeg) {
  if (!factory || frame.width < kMinCaptureDim || frame.height < kMinCaptureDim) {
    return false;
  }
  const UINT stride = UINT(frame.width) * 4;
  IWICBitmap* rawBmp = nullptr;
  HRESULT hr = factory->CreateBitmapFromMemory(
      UINT(frame.width), UINT(frame.height), GUID_WICPixelFormat32bppBGR, stride,
      UINT(frame.bgra.size()), const_cast<BYTE*>(frame.bgra.data()), &rawBmp);
  if (FAILED(hr) || !rawBmp) {
    return false;
  }

  IWICBitmapSource* source = rawBmp;
  IWICBitmapScaler* scaler = nullptr;
  if (frame.width > kMaxCaptureWidth) {
    const UINT dstW = UINT(kMaxCaptureWidth);
    const UINT dstH = (std::max)(UINT(1), UINT((uint64_t(frame.height) * dstW) / UINT(frame.width)));
    if (SUCCEEDED(factory->CreateBitmapScaler(&scaler)) && scaler &&
        SUCCEEDED(scaler->Initialize(rawBmp, dstW, dstH, WICBitmapInterpolationModeFant))) {
      source = scaler;
    } else if (scaler) {
      scaler->Release();
      scaler = nullptr;
    }
  }

  IStream* stream = nullptr;
  IWICBitmapEncoder* encoder = nullptr;
  IWICBitmapFrameEncode* frameEnc = nullptr;
  IPropertyBag2* props = nullptr;
  bool ok = false;

  if (SUCCEEDED(CreateStreamOnHGlobal(nullptr, TRUE, &stream)) && stream &&
      SUCCEEDED(factory->CreateEncoder(GUID_ContainerFormatJpeg, nullptr, &encoder)) && encoder &&
      SUCCEEDED(encoder->Initialize(stream, WICBitmapEncoderNoCache)) &&
      SUCCEEDED(encoder->CreateNewFrame(&frameEnc, &props)) && frameEnc) {
    if (props) {
      PROPBAG2 opt = {};
      opt.pstrName = const_cast<LPOLESTR>(L"ImageQuality");
      VARIANT var = {};
      var.vt = VT_R4;
      var.fltVal = 0.80f;
      props->Write(1, &opt, &var);
    }
    if (SUCCEEDED(frameEnc->Initialize(props))) {
      UINT outW = 0, outH = 0;
      source->GetSize(&outW, &outH);
      frameEnc->SetSize(outW, outH);
      WICPixelFormatGUID fmt = GUID_WICPixelFormat24bppBGR;
      frameEnc->SetPixelFormat(&fmt);
      if (SUCCEEDED(frameEnc->WriteSource(source, nullptr)) &&
          SUCCEEDED(frameEnc->Commit()) &&
          SUCCEEDED(encoder->Commit())) {
        HGLOBAL hMem = nullptr;
        STATSTG stat = {};
        if (SUCCEEDED(stream->Stat(&stat, STATFLAG_NONAME)) &&
            SUCCEEDED(GetHGlobalFromStream(stream, &hMem)) && hMem &&
            stat.cbSize.QuadPart > 0 && stat.cbSize.QuadPart < 8 * 1024 * 1024) {
          void* ptr = GlobalLock(hMem);
          if (ptr) {
            const size_t len = size_t(stat.cbSize.QuadPart);
            outJpeg.assign(static_cast<const uint8_t*>(ptr),
                           static_cast<const uint8_t*>(ptr) + len);
            GlobalUnlock(hMem);
            ok = !outJpeg.empty();
          }
        }
      }
    }
  }

  if (props) props->Release();
  if (frameEnc) frameEnc->Release();
  if (encoder) encoder->Release();
  if (stream) stream->Release();
  if (scaler) scaler->Release();
  rawBmp->Release();
  return ok;
}

class SnapshotManager {
 public:
  using OnStoredCallback = std::function<void(int windowId, const std::string& tabId, uint64_t rev)>;

  void Init(const std::wstring& dataRoot, OnStoredCallback onStored) {
    std::lock_guard<std::mutex> lock(mu_);
    if (started_) {
      return;
    }
    snapshotsDir_ = dataRoot + L"\\snapshots";
    onStored_ = std::move(onStored);
    shuttingDown_ = false;
    started_ = true;
    ScanDiskLocked();
    worker_ = std::thread([this]() { WorkerLoop(); });
  }

  void Shutdown() {
    {
      std::lock_guard<std::mutex> lock(mu_);
      if (!started_) {
        return;
      }
      shuttingDown_ = true;
      queue_.clear();
    }
    cv_.notify_all();
    doneCv_.notify_all();
    if (worker_.joinable()) {
      worker_.join();
    }
    std::lock_guard<std::mutex> lock(mu_);
    memCache_.clear();
    memBytes_ = 0;
    started_ = false;
  }

  ~SnapshotManager() { Shutdown(); }

  void EnqueueCapture(int windowId, const std::string& tabId, const std::string& identityId,
                      bool isPrivate, CapturedFrame&& frame) {
    if (!IsSafeTabId(tabId) || frame.bgra.empty()) {
      return;
    }
    {
      std::lock_guard<std::mutex> lock(mu_);
      if (!started_ || shuttingDown_) {
        return;
      }
      const uint64_t gen = ++tabGen_[tabId];
      // Replace any queued unstarted job for the same tab to keep memory bounded
      for (auto it = queue_.begin(); it != queue_.end(); ++it) {
        if (it->tabId == tabId) {
          queue_.erase(it);
          break;
        }
      }
      if (queue_.size() >= 8) {
        queue_.pop_front();
      }
      EncodeJob job;
      job.windowId = windowId;
      job.tabId = tabId;
      job.identityId = identityId;
      job.isPrivate = isPrivate;
      job.generation = gen;
      job.frame = std::move(frame);
      queue_.push_back(std::move(job));
    }
    cv_.notify_one();
  }

  bool GetSnapshot(const std::string& tabId, int requesterWindowId, std::vector<uint8_t>& outJpeg) {
    if (!IsSafeTabId(tabId)) {
      return false;
    }
    std::wstring diskPath;
    {
      std::unique_lock<std::mutex> lock(mu_);
      // If an encode for this tab is currently queued or running, wait briefly so wake sees fresh pixels
      auto isPending = [&]() {
        if (activeTab_ == tabId) return true;
        for (const auto& j : queue_) {
          if (j.tabId == tabId) return true;
        }
        return false;
      };
      if (isPending() && !shuttingDown_) {
        doneCv_.wait_for(lock, std::chrono::milliseconds(250),
                         [&]() { return shuttingDown_ || !isPending(); });
      }
      auto it = memCache_.find(tabId);
      if (it != memCache_.end()) {
        if (it->second.isPrivate && it->second.windowId != requesterWindowId) {
          return false;
        }
        it->second.lastUsed = ++lruTick_;
        outJpeg = it->second.jpeg;
        return !outJpeg.empty();
      }
      auto dit = diskIndex_.find(tabId);
      if (dit != diskIndex_.end()) {
        dit->second.lastUsed = ++lruTick_;
        diskPath = DiskPathFor(tabId);
      }
    }
    if (diskPath.empty()) {
      return false;
    }
    HANDLE f = CreateFileW(diskPath.c_str(), GENERIC_READ,
                           FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr,
                           OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (f == INVALID_HANDLE_VALUE) {
      std::lock_guard<std::mutex> lock(mu_);
      auto dit = diskIndex_.find(tabId);
      if (dit != diskIndex_.end()) {
        diskBytes_ = diskBytes_ >= dit->second.size ? diskBytes_ - dit->second.size : 0;
        diskIndex_.erase(dit);
      }
      return false;
    }
    LARGE_INTEGER sz = {};
    bool ok = false;
    if (GetFileSizeEx(f, &sz) && sz.QuadPart > 0 && sz.QuadPart < 8 * 1024 * 1024) {
      outJpeg.resize(size_t(sz.QuadPart));
      DWORD got = 0;
      if (ReadFile(f, outJpeg.data(), DWORD(outJpeg.size()), &got, nullptr) &&
          got == outJpeg.size()) {
        ok = true;
      } else {
        outJpeg.clear();
      }
    }
    CloseHandle(f);
    if (ok) {
      std::lock_guard<std::mutex> lock(mu_);
      if (diskIndex_.count(tabId) && !memCache_.count(tabId)) {
        MemEntry entry;
        entry.jpeg = outJpeg;
        entry.isPrivate = false;
        entry.windowId = 0;
        entry.identityId = diskIndex_[tabId].identityId;
        entry.rev = diskIndex_[tabId].rev;
        entry.lastUsed = ++lruTick_;
        memBytes_ += entry.jpeg.size();
        memCache_[tabId] = std::move(entry);
        EvictRamLocked();
      }
    }
    return ok;
  }

  std::string ListRevisionsJson(bool includePrivateWindow, int windowId) {
    std::lock_guard<std::mutex> lock(mu_);
    std::string out = "{";
    bool first = true;
    std::unordered_map<std::string, uint64_t> revs;
    for (const auto& [id, d] : diskIndex_) {
      revs[id] = d.rev;
    }
    for (const auto& [id, m] : memCache_) {
      if (m.isPrivate && (!includePrivateWindow || m.windowId != windowId)) {
        continue;
      }
      revs[id] = m.rev;
    }
    for (const auto& [id, rev] : revs) {
      if (!first) out += ",";
      first = false;
      out += "\"" + id + "\":" + std::to_string(rev);
    }
    out += "}";
    return out;
  }

  void DeleteTab(const std::string& tabId) {
    if (!IsSafeTabId(tabId)) {
      return;
    }
    std::wstring diskPath;
    {
      std::lock_guard<std::mutex> lock(mu_);
      ++tabGen_[tabId];
      for (auto it = queue_.begin(); it != queue_.end();) {
        if (it->tabId == tabId) it = queue_.erase(it);
        else ++it;
      }
      auto mit = memCache_.find(tabId);
      if (mit != memCache_.end()) {
        memBytes_ = memBytes_ >= mit->second.jpeg.size() ? memBytes_ - mit->second.jpeg.size() : 0;
        memCache_.erase(mit);
      }
      auto dit = diskIndex_.find(tabId);
      if (dit != diskIndex_.end()) {
        diskBytes_ = diskBytes_ >= dit->second.size ? diskBytes_ - dit->second.size : 0;
        diskIndex_.erase(dit);
        diskPath = DiskPathFor(tabId);
      }
    }
    if (!diskPath.empty()) {
      DeleteFileW(diskPath.c_str());
    }
  }

  void ClearWindowPrivate(int windowId) {
    std::lock_guard<std::mutex> lock(mu_);
    if (!activeTab_.empty() && activeIsPrivate_ && activeWindowId_ == windowId) {
      ++tabGen_[activeTab_];
    }
    for (auto it = queue_.begin(); it != queue_.end();) {
      if (it->isPrivate && it->windowId == windowId) {
        ++tabGen_[it->tabId];
        it = queue_.erase(it);
      } else {
        ++it;
      }
    }
    for (auto it = memCache_.begin(); it != memCache_.end();) {
      if (it->second.isPrivate && it->second.windowId == windowId) {
        ++tabGen_[it->first];
        memBytes_ = memBytes_ >= it->second.jpeg.size() ? memBytes_ - it->second.jpeg.size() : 0;
        it = memCache_.erase(it);
      } else {
        ++it;
      }
    }
  }

  void ClearIdentity(const std::string& identityId) {
    if (identityId.empty()) {
      return;
    }
    std::vector<std::wstring> toDelete;
    {
      std::lock_guard<std::mutex> lock(mu_);
      if (!activeTab_.empty() && activeIdentityId_ == identityId) {
        ++tabGen_[activeTab_];
      }
      for (auto it = queue_.begin(); it != queue_.end();) {
        if (it->identityId == identityId) {
          ++tabGen_[it->tabId];
          it = queue_.erase(it);
        } else {
          ++it;
        }
      }
      for (auto it = memCache_.begin(); it != memCache_.end();) {
        if (it->second.identityId == identityId) {
          ++tabGen_[it->first];
          memBytes_ = memBytes_ >= it->second.jpeg.size() ? memBytes_ - it->second.jpeg.size() : 0;
          it = memCache_.erase(it);
        } else {
          ++it;
        }
      }
      for (auto it = diskIndex_.begin(); it != diskIndex_.end();) {
        if (it->second.identityId == identityId || it->second.identityId.empty()) {
          ++tabGen_[it->first];
          diskBytes_ = diskBytes_ >= it->second.size ? diskBytes_ - it->second.size : 0;
          toDelete.push_back(DiskPathFor(it->first));
          toDelete.push_back(DiskMetaPathFor(it->first));
          it = diskIndex_.erase(it);
        } else {
          ++it;
        }
      }
    }
    for (const auto& p : toDelete) {
      DeleteFileW(p.c_str());
    }
  }

 private:
  struct EncodeJob {
    int windowId = 0;
    std::string tabId;
    std::string identityId;
    bool isPrivate = false;
    uint64_t generation = 0;
    CapturedFrame frame;
  };

  struct MemEntry {
    std::vector<uint8_t> jpeg;
    bool isPrivate = false;
    int windowId = 0;
    std::string identityId;
    uint64_t rev = 0;
    uint64_t lastUsed = 0;
  };

  struct DiskEntry {
    size_t size = 0;
    std::string identityId;
    uint64_t rev = 0;
    uint64_t lastUsed = 0;
  };

  std::wstring DiskPathFor(const std::string& tabId) const {
    return snapshotsDir_ + L"\\" + Utf8ToWideLocal(tabId) + L".jpg";
  }

  std::wstring DiskMetaPathFor(const std::string& tabId) const {
    return snapshotsDir_ + L"\\" + Utf8ToWideLocal(tabId) + L".id";
  }

  static std::string ReadSmallTextFile(const std::wstring& path) {
    HANDLE f = CreateFileW(path.c_str(), GENERIC_READ,
                           FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr,
                           OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (f == INVALID_HANDLE_VALUE) {
      return {};
    }
    char buf[128] = {};
    DWORD got = 0;
    std::string out;
    if (ReadFile(f, buf, sizeof(buf) - 1, &got, nullptr) && got > 0) {
      out.assign(buf, got);
    }
    CloseHandle(f);
    return out;
  }

  static void WriteSmallTextFile(const std::wstring& path, const std::string& text) {
    HANDLE f = CreateFileW(path.c_str(), GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_DELETE,
                           nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (f == INVALID_HANDLE_VALUE) {
      return;
    }
    DWORD written = 0;
    if (!text.empty()) {
      WriteFile(f, text.data(), DWORD(text.size()), &written, nullptr);
    }
    CloseHandle(f);
  }

  void ScanDiskLocked() {
    diskIndex_.clear();
    diskBytes_ = 0;
    WIN32_FIND_DATAW fd = {};
    HANDLE h = FindFirstFileW((snapshotsDir_ + L"\\*.jpg").c_str(), &fd);
    if (h == INVALID_HANDLE_VALUE) {
      return;
    }
    struct Found {
      std::string id;
      size_t size;
      uint64_t mtime;
    };
    std::vector<Found> items;
    do {
      if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) continue;
      std::wstring name = fd.cFileName;
      if (name.size() <= 4) continue;
      std::string id = WideToUtf8Local(name.substr(0, name.size() - 4));
      if (!IsSafeTabId(id)) continue;
      uint64_t sz = (uint64_t(fd.nFileSizeHigh) << 32) | fd.nFileSizeLow;
      uint64_t mt = (uint64_t(fd.ftLastWriteTime.dwHighDateTime) << 32) |
                    fd.ftLastWriteTime.dwLowDateTime;
      items.push_back({id, size_t(sz), mt});
    } while (FindNextFileW(h, &fd));
    FindClose(h);

    std::sort(items.begin(), items.end(),
              [](const Found& a, const Found& b) { return a.mtime < b.mtime; });
    for (const auto& item : items) {
      DiskEntry d;
      d.size = item.size;
      d.identityId = ReadSmallTextFile(DiskMetaPathFor(item.id));
      d.rev = ++revCounter_;
      d.lastUsed = ++lruTick_;
      diskBytes_ += d.size;
      diskIndex_[item.id] = std::move(d);
    }
    std::vector<std::wstring> evicted = EvictDiskCollectLocked();
    for (const auto& p : evicted) {
      DeleteFileW(p.c_str());
    }
  }

  void EvictRamLocked() {
    while (memCache_.size() > kMaxRamEntries || memBytes_ > kMaxRamBytes) {
      auto oldest = memCache_.end();
      for (auto it = memCache_.begin(); it != memCache_.end(); ++it) {
        if (oldest == memCache_.end() || it->second.lastUsed < oldest->second.lastUsed) {
          oldest = it;
        }
      }
      if (oldest == memCache_.end()) break;
      memBytes_ = memBytes_ >= oldest->second.jpeg.size()
                      ? memBytes_ - oldest->second.jpeg.size()
                      : 0;
      memCache_.erase(oldest);
    }
  }

  std::vector<std::wstring> EvictDiskCollectLocked() {
    std::vector<std::wstring> paths;
    while (diskIndex_.size() > kMaxDiskEntries || diskBytes_ > kMaxDiskBytes) {
      auto oldest = diskIndex_.end();
      for (auto it = diskIndex_.begin(); it != diskIndex_.end(); ++it) {
        if (oldest == diskIndex_.end() || it->second.lastUsed < oldest->second.lastUsed) {
          oldest = it;
        }
      }
      if (oldest == diskIndex_.end()) break;
      diskBytes_ = diskBytes_ >= oldest->second.size ? diskBytes_ - oldest->second.size : 0;
      paths.push_back(DiskPathFor(oldest->first));
      diskIndex_.erase(oldest);
    }
    return paths;
  }

  void WorkerLoop() {
    const HRESULT comHr = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
    IWICImagingFactory* factory = nullptr;
    if (SUCCEEDED(comHr) || comHr == RPC_E_CHANGED_MODE) {
      CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER,
                       IID_PPV_ARGS(&factory));
    }

    while (true) {
      EncodeJob job;
      {
        std::unique_lock<std::mutex> lock(mu_);
        cv_.wait(lock, [&]() { return shuttingDown_ || !queue_.empty(); });
        if (shuttingDown_) {
          break;
        }
        job = std::move(queue_.front());
        queue_.pop_front();
        activeTab_ = job.tabId;
        activeWindowId_ = job.windowId;
        activeIsPrivate_ = job.isPrivate;
        activeIdentityId_ = job.identityId;
      }

      std::vector<uint8_t> jpeg;
      const bool encoded = factory && EncodeBgraToJpeg(factory, job.frame, jpeg);
      job.frame.bgra.clear();
      job.frame.bgra.shrink_to_fit();

      uint64_t storedRev = 0;
      std::wstring writePath;
      std::vector<uint8_t> diskCopy;
      std::vector<std::wstring> evictedPaths;
      OnStoredCallback cb;

      {
        std::lock_guard<std::mutex> lock(mu_);
        activeTab_.clear();
        activeWindowId_ = 0;
        activeIsPrivate_ = false;
        activeIdentityId_.clear();
        const bool stale = shuttingDown_ || tabGen_[job.tabId] != job.generation;
        if (encoded && !stale) {
          storedRev = ++revCounter_;
          auto existing = memCache_.find(job.tabId);
          if (existing != memCache_.end()) {
            memBytes_ = memBytes_ >= existing->second.jpeg.size()
                            ? memBytes_ - existing->second.jpeg.size()
                            : 0;
          }
          MemEntry entry;
          entry.jpeg = jpeg;
          entry.isPrivate = job.isPrivate;
          entry.windowId = job.windowId;
          entry.identityId = job.identityId;
          entry.rev = storedRev;
          entry.lastUsed = ++lruTick_;
          memBytes_ += entry.jpeg.size();
          memCache_[job.tabId] = std::move(entry);
          EvictRamLocked();

          if (!job.isPrivate) {
            writePath = DiskPathFor(job.tabId);
            diskCopy = std::move(jpeg);
          }
          cb = onStored_;
        }
      }

      if (!writePath.empty() && !diskCopy.empty()) {
        CreateDirectoryW(snapshotsDir_.c_str(), nullptr);
        const std::wstring tmpPath = writePath + L".tmp";
        HANDLE f = CreateFileW(tmpPath.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS,
                               FILE_ATTRIBUTE_NORMAL, nullptr);
        bool wrote = false;
        if (f != INVALID_HANDLE_VALUE) {
          DWORD written = 0;
          wrote = WriteFile(f, diskCopy.data(), DWORD(diskCopy.size()), &written, nullptr) &&
                  written == diskCopy.size();
          CloseHandle(f);
        }
        bool stillValid = false;
        {
          std::lock_guard<std::mutex> lock(mu_);
          stillValid = !shuttingDown_ && tabGen_[job.tabId] == job.generation;
          if (wrote && stillValid) {
            if (MoveFileExW(tmpPath.c_str(), writePath.c_str(), MOVEFILE_REPLACE_EXISTING)) {
              WriteSmallTextFile(DiskMetaPathFor(job.tabId), job.identityId);
              auto existing = diskIndex_.find(job.tabId);
              if (existing != diskIndex_.end()) {
                diskBytes_ = diskBytes_ >= existing->second.size
                                 ? diskBytes_ - existing->second.size
                                 : 0;
              }
              DiskEntry d;
              d.size = diskCopy.size();
              d.identityId = job.identityId;
              d.rev = storedRev;
              d.lastUsed = ++lruTick_;
              diskBytes_ += d.size;
              diskIndex_[job.tabId] = std::move(d);
              evictedPaths = EvictDiskCollectLocked();
            } else {
              DeleteFileW(tmpPath.c_str());
            }
          }
        }
        if (!wrote || !stillValid) {
          DeleteFileW(tmpPath.c_str());
        }
        for (const auto& p : evictedPaths) {
          DeleteFileW(p.c_str());
        }
      }

      doneCv_.notify_all();
      if (storedRev > 0 && cb) {
        cb(job.windowId, job.tabId, storedRev);
      }
    }

    if (factory) {
      factory->Release();
    }
    if (SUCCEEDED(comHr)) {
      CoUninitialize();
    }
  }

  std::mutex mu_;
  std::condition_variable cv_;
  std::condition_variable doneCv_;
  std::thread worker_;
  bool started_ = false;
  bool shuttingDown_ = false;
  std::wstring snapshotsDir_;
  OnStoredCallback onStored_;
  std::deque<EncodeJob> queue_;
  std::string activeTab_;
  int activeWindowId_ = 0;
  bool activeIsPrivate_ = false;
  std::string activeIdentityId_;
  std::unordered_map<std::string, uint64_t> tabGen_;
  std::unordered_map<std::string, MemEntry> memCache_;
  std::unordered_map<std::string, DiskEntry> diskIndex_;
  size_t memBytes_ = 0;
  size_t diskBytes_ = 0;
  uint64_t revCounter_ = 0;
  uint64_t lruTick_ = 0;
};

}  // namespace mb_snapshots
