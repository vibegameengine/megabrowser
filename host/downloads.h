#pragma once

#include <winsock2.h>
#include <windows.h>
#include <knownfolders.h>
#include <shellapi.h>
#include <shlobj.h>
#include <winhttp.h>

#include <algorithm>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <functional>
#include <map>
#include <memory>
#include <mutex>
#include <set>
#include <string>
#include <thread>
#include <vector>

#include "browser_import.h"

#pragma comment(lib, "advapi32.lib")

namespace mb_dl {

struct Segment {
  uint64_t id = 0;
  int64_t start = 0;
  int64_t end = -1;
  int64_t written = 0;
  bool claimed = false;
};

struct DownloadStartRequest {
  std::string url;
  std::string filename;
  std::string mime;
  std::string identityId = "default";
  std::string cookies;
  std::string referer;
  std::string userAgent;
  int windowId = 1;
  bool isPrivate = false;
  std::wstring targetPath;
};

struct DownloadItem {
  std::string id;
  std::string url;
  std::string filename;
  std::string sourceDomain;
  std::string mime;
  std::string kind = "file";
  std::string identityId = "default";
  int windowId = 1;
  bool isPrivate = false;
  std::wstring finalPath;
  std::wstring partPath;
  std::string state = "active";
  int64_t totalBytes = -1;
  bool supportsRanges = false;
  std::string etag;
  std::string lastModified;
  std::string cookies;
  std::string referer;
  std::string userAgent;
  std::string error;
  std::string notice;
  int64_t speedBps = 0;
  int64_t etaSec = -1;
  int64_t createdAtMs = 0;
  int64_t completedAtMs = 0;
  std::vector<Segment> segments;
  uint64_t nextSegId = 1;
  std::atomic<uint64_t> generation{0};
  std::atomic<bool> stopRequested{false};
  std::atomic<bool> cancelRequested{false};
  std::mutex handlesLock;
  std::vector<HINTERNET> activeRequests;
  int64_t lastSampleBytes = 0;
  int64_t lastSampleMs = 0;
  int64_t lastPersistMs = 0;
};

inline int64_t NowMs() {
  using namespace std::chrono;
  return duration_cast<milliseconds>(system_clock::now().time_since_epoch()).count();
}

inline std::wstring WidenUtf8(const std::string& s) {
  if (s.empty()) return L"";
  int n = MultiByteToWideChar(CP_UTF8, 0, s.data(), int(s.size()), nullptr, 0);
  if (n <= 0) return L"";
  std::wstring out(size_t(n), L'\0');
  MultiByteToWideChar(CP_UTF8, 0, s.data(), int(s.size()), out.data(), n);
  return out;
}

inline bool IsHttpUrl(const std::string& url) {
  return url.rfind("http://", 0) == 0 || url.rfind("https://", 0) == 0;
}

inline std::string SanitizeHeaderValue(const std::string& v) {
  std::string out;
  out.reserve(v.size());
  for (unsigned char c : v) {
    if (c == '\r' || c == '\n' || c == '\0') continue;
    out.push_back(char(c));
  }
  return out;
}

inline bool IsLocalhostDomain(const std::string& domain) {
  return domain == "localhost" || domain == "127.0.0.1" || domain == "::1";
}

inline bool ShouldSaveZoneInformation() {
  DWORD val = 2;
  DWORD sz = sizeof(val);
  LSTATUS st = RegGetValueW(
      HKEY_CURRENT_USER,
      L"Software\\Microsoft\\Windows\\CurrentVersion\\Policies\\Attachments",
      L"SaveZoneInformation",
      RRF_RT_REG_DWORD,
      nullptr,
      &val,
      &sz);
  return !(st == ERROR_SUCCESS && val == 1);
}

inline void WriteZoneIdentifier(const std::wstring& filePath, const std::string& url,
                                const std::string& referer, bool isPrivate = false) {
  if (filePath.empty() || !ShouldSaveZoneInformation()) return;
  std::string body = "[ZoneTransfer]\r\nZoneId=3\r\n";
  if (!isPrivate) {
    if (!referer.empty() && IsHttpUrl(referer)) {
      body += "ReferrerUrl=" + SanitizeHeaderValue(referer) + "\r\n";
    }
    if (IsHttpUrl(url)) {
      body += "HostUrl=" + SanitizeHeaderValue(url) + "\r\n";
    } else {
      body += "HostUrl=about:internet\r\n";
    }
  }
  std::wstring adsPath = filePath + L":Zone.Identifier";
  HANDLE h = CreateFileW(adsPath.c_str(), GENERIC_WRITE, FILE_SHARE_READ, nullptr,
                         CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
  if (h != INVALID_HANDLE_VALUE) {
    DWORD written = 0;
    WriteFile(h, body.data(), DWORD(body.size()), &written, nullptr);
    CloseHandle(h);
  }
}

inline std::string ResolveRedirectUrl(const std::string& baseUrl, const std::string& loc) {
  std::string s = SanitizeHeaderValue(loc);
  while (!s.empty() && (s.front() == ' ' || s.front() == '\t')) s.erase(s.begin());
  while (!s.empty() && (s.back() == ' ' || s.back() == '\t')) s.pop_back();
  if (s.empty()) return "";
  if (IsHttpUrl(s)) return s;
  size_t schemeEnd = baseUrl.find("://");
  if (schemeEnd == std::string::npos) return "";
  std::string scheme = baseUrl.substr(0, schemeEnd);
  if (s.rfind("//", 0) == 0) return scheme + ":" + s;
  size_t pathStart = baseUrl.find('/', schemeEnd + 3);
  std::string origin = pathStart == std::string::npos ? baseUrl : baseUrl.substr(0, pathStart);
  if (s[0] == '/') return origin + s;
  std::string basePath = pathStart == std::string::npos ? "/" : baseUrl.substr(pathStart);
  size_t lastSlash = basePath.rfind('/');
  std::string dir = lastSlash == std::string::npos ? "/" : basePath.substr(0, lastSlash + 1);
  return origin + dir + s;
}

inline std::string ExtractDomain(const std::string& url) {
  size_t scheme = url.find("://");
  if (scheme == std::string::npos) return "";
  size_t start = scheme + 3;
  size_t end = url.find('/', start);
  std::string hostPort = end == std::string::npos ? url.substr(start) : url.substr(start, end - start);
  size_t at = hostPort.rfind('@');
  if (at != std::string::npos) hostPort = hostPort.substr(at + 1);
  return hostPort;
}

inline std::string ClassifyKind(const std::string& filename, const std::string& mime) {
  std::string lower = filename;
  std::transform(lower.begin(), lower.end(), lower.begin(), [](unsigned char c) { return char(tolower(c)); });
  auto ends = [&](const char* ext) {
    size_t n = strlen(ext);
    return lower.size() >= n && lower.compare(lower.size() - n, n, ext) == 0;
  };
  if (ends(".zip") || ends(".7z") || ends(".rar") || ends(".tar") || ends(".gz") ||
      ends(".tgz") || ends(".bz2") || ends(".xz") || ends(".iso") || ends(".cab") ||
      mime.find("zip") != std::string::npos || mime.find("compressed") != std::string::npos) {
    return "archive";
  }
  if (ends(".mp4") || ends(".mkv") || ends(".webm") || ends(".mov") || ends(".avi") ||
      ends(".m4v") || mime.rfind("video/", 0) == 0) {
    return "film";
  }
  return "file";
}

inline std::string SanitizeFilename(const std::string& raw) {
  std::string name = raw;
  size_t slash = name.find_last_of("/\\");
  if (slash != std::string::npos) name = name.substr(slash + 1);
  size_t q = name.find_first_of("?#");
  if (q != std::string::npos) name = name.substr(0, q);
  std::string clean;
  clean.reserve(name.size());
  for (unsigned char c : name) {
    if (c < 0x20 || c == '<' || c == '>' || c == ':' || c == '"' ||
        c == '/' || c == '\\' || c == '|' || c == '?' || c == '*') {
      clean.push_back('_');
    } else {
      clean.push_back(char(c));
    }
  }
  while (!clean.empty() && (clean.front() == ' ' || clean.front() == '.')) clean.erase(clean.begin());
  while (!clean.empty() && (clean.back() == ' ' || clean.back() == '.')) clean.pop_back();
  if (clean.empty()) clean = "download";
  if (clean.size() > 180) {
    size_t dot = clean.rfind('.');
    if (dot != std::string::npos && clean.size() - dot <= 16) {
      std::string ext = clean.substr(dot);
      clean = clean.substr(0, 180 - ext.size()) + ext;
    } else {
      clean.resize(180);
    }
  }
  std::string upper = clean;
  size_t dot = upper.find('.');
  if (dot != std::string::npos) upper.resize(dot);
  std::transform(upper.begin(), upper.end(), upper.begin(), [](unsigned char c) { return char(toupper(c)); });
  static const char* kReserved[] = {
      "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5",
      "COM6", "COM7", "COM8", "COM9", "LPT1", "LPT2", "LPT3", "LPT4",
      "LPT5", "LPT6", "LPT7", "LPT8", "LPT9"};
  for (const char* r : kReserved) {
    if (upper == r) {
      clean = "_" + clean;
      break;
    }
  }
  return clean;
}

inline std::string FilenameFromUrl(const std::string& url) {
  size_t scheme = url.find("://");
  size_t pathStart = scheme == std::string::npos ? 0 : url.find('/', scheme + 3);
  if (pathStart == std::string::npos) return "download";
  std::string tail = url.substr(pathStart + 1);
  size_t q = tail.find_first_of("?#");
  if (q != std::string::npos) tail.resize(q);
  size_t slash = tail.rfind('/');
  if (slash != std::string::npos) tail = tail.substr(slash + 1);
  std::string decoded;
  for (size_t i = 0; i < tail.size(); ++i) {
    if (tail[i] == '%' && i + 2 < tail.size()) {
      auto hex = [](char c) -> int {
        if (c >= '0' && c <= '9') return c - '0';
        if (c >= 'a' && c <= 'f') return c - 'a' + 10;
        if (c >= 'A' && c <= 'F') return c - 'A' + 10;
        return -1;
      };
      int hi = hex(tail[i + 1]), lo = hex(tail[i + 2]);
      if (hi >= 0 && lo >= 0) {
        decoded.push_back(char((hi << 4) | lo));
        i += 2;
        continue;
      }
    }
    decoded.push_back(tail[i]);
  }
  return SanitizeFilename(decoded);
}

inline std::string ParseContentDispositionFilename(const std::string& header) {
  if (header.empty()) return "";
  std::string lower = header;
  std::transform(lower.begin(), lower.end(), lower.begin(), [](unsigned char c) { return char(tolower(c)); });
  size_t pos = lower.find("filename*=");
  if (pos != std::string::npos) {
    pos += 10;
    size_t end = header.find(';', pos);
    std::string val = header.substr(pos, end == std::string::npos ? std::string::npos : end - pos);
    size_t q2 = val.find("''");
    if (q2 != std::string::npos) val = val.substr(q2 + 2);
    if (val.size() >= 2 && val.front() == '"' && val.back() == '"') val = val.substr(1, val.size() - 2);
    return FilenameFromUrl("http://x/" + val);
  }
  pos = lower.find("filename=");
  if (pos != std::string::npos) {
    pos += 9;
    while (pos < header.size() && (header[pos] == ' ' || header[pos] == '\t')) ++pos;
    if (pos < header.size() && header[pos] == '"') {
      size_t end = header.find('"', pos + 1);
      if (end != std::string::npos) return SanitizeFilename(header.substr(pos + 1, end - pos - 1));
    } else {
      size_t end = header.find(';', pos);
      return SanitizeFilename(header.substr(pos, end == std::string::npos ? std::string::npos : end - pos));
    }
  }
  return "";
}

inline std::wstring ResolveDownloadsDir() {
  wchar_t envBuf[MAX_PATH * 2] = {};
  DWORD n = GetEnvironmentVariableW(L"MEGABROWSER_DOWNLOADS_DIR", envBuf, MAX_PATH * 2);
  if (n > 0 && n < MAX_PATH * 2) {
    std::wstring dir(envBuf, n);
    CreateDirectoryW(dir.c_str(), nullptr);
    return dir;
  }
  PWSTR known = nullptr;
  if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_Downloads, 0, nullptr, &known)) && known) {
    std::wstring dir(known);
    CoTaskMemFree(known);
    CreateDirectoryW(dir.c_str(), nullptr);
    return dir;
  }
  wchar_t profile[MAX_PATH] = {};
  if (GetEnvironmentVariableW(L"USERPROFILE", profile, MAX_PATH) > 0) {
    std::wstring dir = std::wstring(profile) + L"\\Downloads";
    CreateDirectoryW(dir.c_str(), nullptr);
    return dir;
  }
  return L".";
}

inline bool PathExistsW(const std::wstring& p) {
  return GetFileAttributesW(p.c_str()) != INVALID_FILE_ATTRIBUTES;
}

inline std::wstring UniqueFilePath(const std::wstring& dir, const std::string& sanitizedName,
                                   const std::set<std::wstring>& reserved) {
  std::wstring wname = WidenUtf8(sanitizedName);
  std::wstring stem = wname;
  std::wstring ext;
  size_t dot = wname.rfind(L'.');
  if (dot != std::wstring::npos && dot > 0) {
    stem = wname.substr(0, dot);
    ext = wname.substr(dot);
  }
  for (int idx = 0; idx < 10000; ++idx) {
    std::wstring candidate = dir + L"\\" + (idx == 0 ? wname : (stem + L" (" + std::to_wstring(idx) + L")" + ext));
    std::wstring partCand = candidate + L".mbpart";
    if (!PathExistsW(candidate) && !PathExistsW(partCand) &&
        !reserved.count(candidate) && !reserved.count(partCand)) {
      return candidate;
    }
  }
  return dir + L"\\" + stem + L"-" + std::to_wstring(NowMs()) + ext;
}

inline bool AtomicWriteFile(const std::wstring& path, const std::string& content) {
  std::wstring tmp = path + L".tmp";
  HANDLE h = CreateFileW(tmp.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
  if (h == INVALID_HANDLE_VALUE) return false;
  size_t off = 0;
  while (off < content.size()) {
    DWORD chunk = DWORD(std::min<size_t>(content.size() - off, 1 << 20));
    DWORD wrote = 0;
    if (!WriteFile(h, content.data() + off, chunk, &wrote, nullptr) || wrote == 0) {
      CloseHandle(h);
      DeleteFileW(tmp.c_str());
      return false;
    }
    off += wrote;
  }
  FlushFileBuffers(h);
  CloseHandle(h);
  if (!MoveFileExW(tmp.c_str(), path.c_str(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)) {
    DeleteFileW(tmp.c_str());
    return false;
  }
  return true;
}

inline bool WriteAtOffset(HANDLE h, int64_t offset, const char* data, DWORD len) {
  OVERLAPPED ov = {};
  uint64_t uoff = uint64_t(offset);
  ov.Offset = DWORD(uoff & 0xFFFFFFFFULL);
  ov.OffsetHigh = DWORD((uoff >> 32) & 0xFFFFFFFFULL);
  DWORD wrote = 0;
  if (!WriteFile(h, data, len, &wrote, &ov)) {
    return false;
  }
  return wrote == len;
}

inline bool PreallocateFile(const std::wstring& path, int64_t totalBytes, bool truncate = false) {
  HANDLE h = CreateFileW(path.c_str(), GENERIC_WRITE | GENERIC_READ,
                         FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr,
                         truncate ? CREATE_ALWAYS : OPEN_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
  if (h == INVALID_HANDLE_VALUE) return false;
  if (totalBytes > 0) {
    LARGE_INTEGER sz = {};
    sz.QuadPart = totalBytes;
    if (SetFilePointerEx(h, sz, nullptr, FILE_BEGIN)) {
      SetEndOfFile(h);
    }
  }
  CloseHandle(h);
  return true;
}

inline std::string QueryWinHttpHeader(HINTERNET req, DWORD infoLevel, const wchar_t* customName = nullptr) {
  DWORD size = 0;
  WinHttpQueryHeaders(req, infoLevel, customName ? customName : WINHTTP_HEADER_NAME_BY_INDEX,
                      WINHTTP_NO_OUTPUT_BUFFER, &size, WINHTTP_NO_HEADER_INDEX);
  if (GetLastError() != ERROR_INSUFFICIENT_BUFFER || size == 0) return "";
  std::wstring buf(size / sizeof(wchar_t), L'\0');
  if (!WinHttpQueryHeaders(req, infoLevel, customName ? customName : WINHTTP_HEADER_NAME_BY_INDEX,
                           buf.data(), &size, WINHTTP_NO_HEADER_INDEX)) {
    return "";
  }
  while (!buf.empty() && buf.back() == L'\0') buf.pop_back();
  return mb_import::NarrowUtf8(buf);
}

inline bool CrackUrl(const std::string& url, std::wstring& host, INTERNET_PORT& port,
                     std::wstring& path, bool& isHttps) {
  std::wstring wurl = WidenUtf8(url);
  URL_COMPONENTS uc = {};
  uc.dwStructSize = sizeof(uc);
  wchar_t hostBuf[512] = {};
  wchar_t pathBuf[4096] = {};
  uc.lpszHostName = hostBuf;
  uc.dwHostNameLength = 512;
  uc.lpszUrlPath = pathBuf;
  uc.dwUrlPathLength = 4096;
  if (!WinHttpCrackUrl(wurl.c_str(), DWORD(wurl.size()), 0, &uc)) return false;
  if (uc.nScheme != INTERNET_SCHEME_HTTP && uc.nScheme != INTERNET_SCHEME_HTTPS) return false;
  host.assign(uc.lpszHostName, uc.dwHostNameLength);
  port = uc.nPort;
  path.assign(uc.lpszUrlPath, uc.dwUrlPathLength);
  if (path.empty()) path = L"/";
  isHttps = (uc.nScheme == INTERNET_SCHEME_HTTPS);
  return true;
}

struct ProbeResult {
  bool ok = false;
  int statusCode = 0;
  int64_t totalBytes = -1;
  bool supportsRanges = false;
  std::string etag;
  std::string lastModified;
  std::string contentDisposition;
  std::string contentType;
};

class DownloadManager {
 public:
  using NotifyFn = std::function<void()>;

  void Init(const std::wstring& dataRoot, NotifyFn onChanged) {
    std::lock_guard<std::mutex> lock(mu_);
    onChanged_ = std::move(onChanged);
    metaDir_ = dataRoot + L"\\downloads";
    CreateDirectoryW(metaDir_.c_str(), nullptr);
    historyFile_ = metaDir_ + L"\\history.json";
    downloadsDir_ = ResolveDownloadsDir();

    wchar_t splitEnv[64] = {};
    if (GetEnvironmentVariableW(L"MEGABROWSER_DL_MIN_SPLIT", splitEnv, 64) > 0) {
      int64_t v = _wcstoi64(splitEnv, nullptr, 10);
      if (v >= 4096) minSplitBytes_ = v;
    }
    wchar_t segEnv[32] = {};
    if (GetEnvironmentVariableW(L"MEGABROWSER_DL_SEGMENTS", segEnv, 32) > 0) {
      int v = _wtoi(segEnv);
      if (v >= 1 && v <= 16) maxSegments_ = v;
    }
    LoadPersistedLocked();
  }

  void Shutdown() {
    std::vector<std::shared_ptr<DownloadItem>> snapshot;
    shuttingDown_.store(true);
    {
      std::lock_guard<std::mutex> lock(mu_);
      for (auto& it : items_) snapshot.push_back(it);
    }
    for (auto& item : snapshot) {
      item->stopRequested.store(true);
      CloseItemHandles(*item);
    }
    {
      std::unique_lock<std::mutex> lk(joinMu_);
      joinCv_.wait_for(lk, std::chrono::seconds(3), [this]() { return activeWorkers_.load() == 0; });
    }
    PersistHistory();
  }

  std::string StartDownload(const DownloadStartRequest& req) {
    if (req.url.rfind("local:", 0) == 0) {
      return RegisterLocalDownload(req);
    }
    if (!IsHttpUrl(req.url)) return "";
    std::shared_ptr<DownloadItem> item = std::make_shared<DownloadItem>();
    {
      std::lock_guard<std::mutex> lock(mu_);
      ++nextId_;
      item->id = "dl-" + std::to_string(NowMs()) + "-" + std::to_string(nextId_);
      item->url = req.url;
      item->filename = SanitizeFilename(req.filename.empty() ? FilenameFromUrl(req.url) : req.filename);
      item->sourceDomain = ExtractDomain(req.url);
      item->mime = req.mime;
      item->kind = ClassifyKind(item->filename, req.mime);
      item->identityId = req.identityId.empty() ? "default" : req.identityId;
      item->windowId = req.windowId > 0 ? req.windowId : 1;
      item->isPrivate = req.isPrivate;
      item->cookies = req.cookies;
      item->referer = req.referer;
      item->userAgent = req.userAgent.empty()
                            ? "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:138.0) Gecko/20100101 Firefox/138.0"
                            : req.userAgent;
      item->state = "active";
      item->createdAtMs = NowMs();
      item->lastSampleMs = item->createdAtMs;
      std::set<std::wstring> reserved;
      for (const auto& existing : items_) {
        if (!existing->finalPath.empty()) reserved.insert(existing->finalPath);
        if (!existing->partPath.empty()) reserved.insert(existing->partPath);
      }
      item->finalPath = req.targetPath.empty() ? UniqueFilePath(downloadsDir_, item->filename, reserved) : req.targetPath;
      item->filename = mb_import::NarrowUtf8(item->finalPath.substr(item->finalPath.find_last_of(L"\\/") + 1));
      item->partPath = item->finalPath + L".mbpart";
      items_.insert(items_.begin(), item);
    }
    PersistItemMeta(*item);
    PersistHistory();
    LaunchWorker(item);
    Notify(true);
    return item->id;
  }

  std::string RegisterLocalDownload(const DownloadStartRequest& req) {
    std::wstring localPath = WidenUtf8(req.url.substr(6));
    if (localPath.empty()) return "";
    std::shared_ptr<DownloadItem> item = std::make_shared<DownloadItem>();
    {
      std::lock_guard<std::mutex> lock(mu_);
      ++nextId_;
      item->id = "dl-" + std::to_string(NowMs()) + "-" + std::to_string(nextId_);
      item->url = req.referer.empty() ? req.url : req.referer;
      item->finalPath = localPath;
      size_t slash = localPath.find_last_of(L"\\/");
      std::string leaf = mb_import::NarrowUtf8(slash == std::wstring::npos ? localPath : localPath.substr(slash + 1));
      item->filename = req.filename.empty() ? leaf : SanitizeFilename(req.filename);
      item->sourceDomain = IsHttpUrl(req.referer) ? ExtractDomain(req.referer) : "local";
      item->mime = req.mime;
      item->kind = ClassifyKind(item->filename, req.mime);
      item->identityId = req.identityId.empty() ? "default" : req.identityId;
      item->windowId = req.windowId > 0 ? req.windowId : 1;
      item->isPrivate = req.isPrivate;
      item->state = "done";
      item->createdAtMs = NowMs();
      item->completedAtMs = item->createdAtMs;
      WIN32_FILE_ATTRIBUTE_DATA fad = {};
      if (GetFileAttributesExW(localPath.c_str(), GetFileExInfoStandard, &fad)) {
        LARGE_INTEGER sz;
        sz.HighPart = LONG(fad.nFileSizeHigh);
        sz.LowPart = fad.nFileSizeLow;
        item->totalBytes = sz.QuadPart;
      }
      items_.insert(items_.begin(), item);
    }
    PersistHistory();
    Notify(true);
    const std::string srcUrl = item->url;
    const bool isPriv = item->isPrivate;
    std::thread([this, item, localPath, srcUrl, isPriv]() {
      for (int i = 0; i < 10; ++i) {
        Sleep(250);
        WIN32_FILE_ATTRIBUTE_DATA fad = {};
        if (GetFileAttributesExW(localPath.c_str(), GetFileExInfoStandard, &fad)) {
          LARGE_INTEGER sz;
          sz.HighPart = LONG(fad.nFileSizeHigh);
          sz.LowPart = fad.nFileSizeLow;
          if (sz.QuadPart > 0) {
            std::lock_guard<std::mutex> lock(mu_);
            item->totalBytes = sz.QuadPart;
            break;
          }
        }
      }
      WriteZoneIdentifier(localPath, srcUrl, "", isPriv);
      PersistHistory();
      Notify(true);
    }).detach();
    return item->id;
  }

  bool PerformAction(const std::string& id, const std::string& action,
                     const std::string& identityId, int windowId, bool isPrivate) {
    std::shared_ptr<DownloadItem> target;
    {
      std::lock_guard<std::mutex> lock(mu_);
      for (auto it = items_.begin(); it != items_.end(); ++it) {
        if ((*it)->id == id && MatchesScope(**it, identityId, windowId, isPrivate)) {
          target = *it;
          if (action == "remove" && ((*it)->state == "done" || (*it)->state == "failed")) {
            DeleteItemMeta(**it);
            items_.erase(it);
            PersistHistoryLocked();
            NotifyUnlockedLater();
            return true;
          }
          break;
        }
      }
    }
    if (!target) return false;

    if (action == "pause") {
      {
        std::lock_guard<std::mutex> lock(mu_);
        if (target->state != "active" && target->state != "retrying") return true;
        target->state = "paused";
        target->speedBps = 0;
        target->etaSec = -1;
        target->stopRequested.store(true);
        target->generation.fetch_add(1);
      }
      CloseItemHandles(*target);
      PersistItemMeta(*target);
      PersistHistory();
      Notify(true);
      return true;
    }
    if (action == "resume" || action == "retry") {
      {
        std::lock_guard<std::mutex> lock(mu_);
        if (target->state != "paused" && target->state != "failed") return true;
        target->state = (action == "retry") ? "retrying" : "active";
        target->error.clear();
        target->notice.clear();
        target->speedBps = 0;
        target->etaSec = -1;
        target->stopRequested.store(false);
        target->cancelRequested.store(false);
        for (auto& seg : target->segments) seg.claimed = false;
      }
      PersistItemMeta(*target);
      PersistHistory();
      LaunchWorker(target);
      Notify(true);
      return true;
    }
    if (action == "cancel") {
      target->stopRequested.store(true);
      target->cancelRequested.store(true);
      target->generation.fetch_add(1);
      CloseItemHandles(*target);
      std::wstring partPath;
      {
        std::lock_guard<std::mutex> lock(mu_);
        partPath = target->partPath;
        DeleteItemMeta(*target);
        items_.erase(std::remove_if(items_.begin(), items_.end(),
                                    [&](const auto& p) { return p->id == id; }),
                     items_.end());
        PersistHistoryLocked();
      }
      if (!partPath.empty()) {
        // Retry delete briefly in case worker thread is closing its handle.
        for (int i = 0; i < 15; ++i) {
          if (DeleteFileW(partPath.c_str()) || GetLastError() == ERROR_FILE_NOT_FOUND) break;
          Sleep(25);
        }
      }
      Notify(true);
      return true;
    }
    if (action == "open") {
      std::wstring path;
      {
        std::lock_guard<std::mutex> lock(mu_);
        if (target->state != "done") return false;
        path = target->finalPath;
      }
      if (!PathExistsW(path)) {
        std::lock_guard<std::mutex> lock(mu_);
        target->error = "File was moved or deleted.";
        NotifyUnlockedLater();
        return false;
      }
      ShellExecuteW(nullptr, L"open", path.c_str(), nullptr, nullptr, SW_SHOWNORMAL);
      return true;
    }
    if (action == "folder") {
      std::wstring path;
      {
        std::lock_guard<std::mutex> lock(mu_);
        path = (target->state == "done" && PathExistsW(target->finalPath)) ? target->finalPath : downloadsDir_;
      }
      std::wstring arg = L"/select,\"" + path + L"\"";
      ShellExecuteW(nullptr, L"open", L"explorer.exe", arg.c_str(), nullptr, SW_SHOWNORMAL);
      return true;
    }
    return false;
  }

  int PerformBulk(const std::string& action, const std::string& identityId, int windowId, bool isPrivate) {
    std::vector<std::shared_ptr<DownloadItem>> targets;
    int affected = 0;
    {
      std::lock_guard<std::mutex> lock(mu_);
      if (action == "clear-completed") {
        auto it = items_.begin();
        while (it != items_.end()) {
          if (MatchesScope(**it, identityId, windowId, isPrivate) && (*it)->state == "done") {
            DeleteItemMeta(**it);
            it = items_.erase(it);
            ++affected;
          } else {
            ++it;
          }
        }
        PersistHistoryLocked();
      } else {
        for (auto& item : items_) {
          if (!MatchesScope(*item, identityId, windowId, isPrivate)) continue;
          if (action == "pause-all" && (item->state == "active" || item->state == "retrying")) {
            targets.push_back(item);
          } else if (action == "resume-all" && item->state == "paused") {
            targets.push_back(item);
          }
        }
      }
    }
    if (action == "clear-completed") {
      Notify(true);
      return affected;
    }
    for (auto& t : targets) {
      if (PerformAction(t->id, action == "pause-all" ? "pause" : "resume", identityId, windowId, isPrivate)) {
        ++affected;
      }
    }
    return affected;
  }

  void ClosePrivateWindow(int windowId) {
    std::vector<std::shared_ptr<DownloadItem>> toStop;
    std::vector<std::wstring> partsToDelete;
    {
      std::lock_guard<std::mutex> lock(mu_);
      auto it = items_.begin();
      while (it != items_.end()) {
        if ((*it)->isPrivate && (*it)->windowId == windowId) {
          (*it)->stopRequested.store(true);
          (*it)->cancelRequested.store(true);
          (*it)->generation.fetch_add(1);
          toStop.push_back(*it);
          if ((*it)->state != "done" && !(*it)->partPath.empty()) {
            partsToDelete.push_back((*it)->partPath);
          }
          it = items_.erase(it);
        } else {
          ++it;
        }
      }
    }
    for (auto& item : toStop) CloseItemHandles(*item);
    for (const auto& p : partsToDelete) {
      for (int i = 0; i < 15; ++i) {
        if (DeleteFileW(p.c_str()) || GetLastError() == ERROR_FILE_NOT_FOUND) break;
        Sleep(25);
      }
    }
    Notify(true);
  }

  void ClearIdentity(const std::string& identityId) {
    std::vector<std::shared_ptr<DownloadItem>> toStop;
    std::vector<std::wstring> partsToDelete;
    {
      std::lock_guard<std::mutex> lock(mu_);
      auto it = items_.begin();
      while (it != items_.end()) {
        if (!(*it)->isPrivate && (*it)->identityId == identityId) {
          (*it)->stopRequested.store(true);
          (*it)->cancelRequested.store(true);
          (*it)->generation.fetch_add(1);
          toStop.push_back(*it);
          DeleteItemMeta(**it);
          if ((*it)->state != "done" && !(*it)->partPath.empty()) {
            partsToDelete.push_back((*it)->partPath);
          }
          it = items_.erase(it);
        } else {
          ++it;
        }
      }
      PersistHistoryLocked();
    }
    for (auto& item : toStop) CloseItemHandles(*item);
    for (const auto& p : partsToDelete) {
      for (int i = 0; i < 15; ++i) {
        if (DeleteFileW(p.c_str()) || GetLastError() == ERROR_FILE_NOT_FOUND) break;
        Sleep(25);
      }
    }
    Notify(true);
  }

  int UnfinishedPrivateCount(int windowId) {
    std::lock_guard<std::mutex> lock(mu_);
    int count = 0;
    for (const auto& item : items_) {
      if (item->isPrivate && item->windowId == windowId && item->state != "done") ++count;
    }
    return count;
  }

  void SetSpeedLimit(int64_t bytesPerSec) {
    speedLimitBps_.store(bytesPerSec > 0 ? bytesPerSec : 0);
  }

  std::string ListJson(const std::string& identityId, int windowId, bool isPrivate) {
    std::lock_guard<std::mutex> lock(mu_);
    std::string out = "{\"speedLimit\":" + std::to_string(speedLimitBps_.load()) + ",\"downloads\":[";
    bool first = true;
    for (const auto& item : items_) {
      if (!MatchesScope(*item, identityId, windowId, isPrivate)) continue;
      if (!first) out += ",";
      first = false;
      out += SerializeItem(*item, false);
    }
    out += "]}";
    return out;
  }

 private:
  static bool MatchesScope(const DownloadItem& item, const std::string& identityId, int windowId, bool isPrivate) {
    if (isPrivate) return item.isPrivate && item.windowId == windowId;
    return !item.isPrivate && (identityId.empty() || item.identityId == identityId);
  }

  static int64_t ReceivedBytes(const DownloadItem& item) {
    if (item.state == "done" && item.totalBytes >= 0) return item.totalBytes;
    int64_t sum = 0;
    for (const auto& seg : item.segments) sum += seg.written;
    return sum;
  }

  static std::string SerializeItem(const DownloadItem& item, bool forDisk) {
    int64_t rec = ReceivedBytes(item);
    std::string out = "{\"id\":" + mb_import::JsonEsc(item.id) +
                      ",\"url\":" + mb_import::JsonEsc(item.url) +
                      ",\"filename\":" + mb_import::JsonEsc(item.filename) +
                      ",\"sourceDomain\":" + mb_import::JsonEsc(item.sourceDomain) +
                      ",\"mime\":" + mb_import::JsonEsc(item.mime) +
                      ",\"kind\":" + mb_import::JsonEsc(item.kind) +
                      ",\"identityId\":" + mb_import::JsonEsc(item.identityId) +
                      ",\"isPrivate\":" + (item.isPrivate ? "true" : "false") +
                      ",\"state\":" + mb_import::JsonEsc(item.state) +
                      ",\"totalBytes\":" + std::to_string(item.totalBytes) +
                      ",\"receivedBytes\":" + std::to_string(rec) +
                      ",\"supportsRanges\":" + (item.supportsRanges ? "true" : "false") +
                      ",\"speedBps\":" + std::to_string(forDisk ? 0 : item.speedBps) +
                      ",\"etaSec\":" + std::to_string(forDisk ? -1 : item.etaSec) +
                      ",\"error\":" + mb_import::JsonEsc(item.error) +
                      ",\"notice\":" + mb_import::JsonEsc(item.notice) +
                      ",\"createdAtMs\":" + std::to_string(item.createdAtMs) +
                      ",\"completedAtMs\":" + std::to_string(item.completedAtMs);
    if (forDisk) {
      out += ",\"finalPath\":" + mb_import::JsonEsc(mb_import::NarrowUtf8(item.finalPath)) +
             ",\"partPath\":" + mb_import::JsonEsc(mb_import::NarrowUtf8(item.partPath)) +
             ",\"etag\":" + mb_import::JsonEsc(item.etag) +
             ",\"lastModified\":" + mb_import::JsonEsc(item.lastModified) +
             ",\"referer\":" + mb_import::JsonEsc(item.referer) +
             ",\"userAgent\":" + mb_import::JsonEsc(item.userAgent);
    } else {
      bool exists = (item.state == "done") ? PathExistsW(item.finalPath) : false;
      out += ",\"fileExists\":" + std::string(exists ? "true" : "false");
    }
    out += ",\"segments\":[";
    for (size_t i = 0; i < item.segments.size(); ++i) {
      if (i) out += ",";
      const auto& seg = item.segments[i];
      out += "{\"start\":" + std::to_string(seg.start) +
             ",\"end\":" + std::to_string(seg.end) +
             ",\"written\":" + std::to_string(seg.written) + "}";
    }
    out += "]}";
    return out;
  }

  std::wstring MetaPathFor(const DownloadItem& item) const {
    return metaDir_ + L"\\" + WidenUtf8(item.id) + L".mbdl.json";
  }

  void PersistItemMeta(const DownloadItem& item) {
    if (item.isPrivate || item.cancelRequested.load() || metaDir_.empty()) return;
    if (item.state == "done") {
      DeleteItemMeta(item);
      return;
    }
    std::string json;
    {
      std::lock_guard<std::mutex> lock(mu_);
      if (item.cancelRequested.load()) return;
      json = SerializeItem(item, true);
    }
    AtomicWriteFile(MetaPathFor(item), json);
  }

  void DeleteItemMeta(const DownloadItem& item) const {
    if (item.isPrivate || metaDir_.empty()) return;
    DeleteFileW(MetaPathFor(item).c_str());
  }

  void PersistHistoryLocked() {
    if (historyFile_.empty()) return;
    std::string out = "{\"downloads\":[";
    bool first = true;
    for (const auto& item : items_) {
      if (item->isPrivate) continue;
      if (!first) out += ",";
      first = false;
      out += SerializeItem(*item, true);
    }
    out += "]}";
    AtomicWriteFile(historyFile_, out);
  }

  void PersistHistory() {
    std::string out;
    std::wstring path;
    {
      std::lock_guard<std::mutex> lock(mu_);
      if (historyFile_.empty()) return;
      path = historyFile_;
      out = "{\"downloads\":[";
      bool first = true;
      for (const auto& item : items_) {
        if (item->isPrivate) continue;
        if (!first) out += ",";
        first = false;
        out += SerializeItem(*item, true);
      }
      out += "]}";
    }
    AtomicWriteFile(path, out);
  }

  void ParseItemFromJson(const mb_import::JsonValue& v, std::map<std::string, std::shared_ptr<DownloadItem>>& byId) {
    if (v.kind != mb_import::JsonValue::Object) return;
    std::string id = v.Str("id");
    std::string url = v.Str("url");
    if (id.empty() || !IsHttpUrl(url)) return;
    auto item = std::make_shared<DownloadItem>();
    item->id = id;
    item->url = url;
    item->filename = SanitizeFilename(v.Str("filename"));
    item->sourceDomain = v.Str("sourceDomain");
    if (item->sourceDomain.empty()) item->sourceDomain = ExtractDomain(url);
    item->mime = v.Str("mime");
    item->kind = v.Str("kind");
    if (item->kind.empty()) item->kind = ClassifyKind(item->filename, item->mime);
    item->identityId = v.Str("identityId");
    if (item->identityId.empty()) item->identityId = "default";
    item->isPrivate = false;
    item->state = v.Str("state");
    if (item->state == "active" || item->state == "retrying") item->state = "paused";
    if (item->state != "done" && item->state != "paused" && item->state != "failed") item->state = "paused";
    auto num64 = [&](const char* k, int64_t def) -> int64_t {
      const auto* f = v.Get(k);
      return (f && f->kind == mb_import::JsonValue::Number) ? int64_t(f->num) : def;
    };
    auto bval = [&](const char* k) -> bool {
      const auto* f = v.Get(k);
      return f && f->kind == mb_import::JsonValue::Bool && f->flag;
    };
    item->totalBytes = num64("totalBytes", -1);
    item->supportsRanges = bval("supportsRanges");
    item->finalPath = WidenUtf8(v.Str("finalPath"));
    item->partPath = WidenUtf8(v.Str("partPath"));
    item->etag = v.Str("etag");
    item->lastModified = v.Str("lastModified");
    item->referer = v.Str("referer");
    item->userAgent = v.Str("userAgent");
    if (item->userAgent.empty()) {
      item->userAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:138.0) Gecko/20100101 Firefox/138.0";
    }
    item->error = v.Str("error");
    item->notice = v.Str("notice");
    item->createdAtMs = num64("createdAtMs", NowMs());
    item->completedAtMs = num64("completedAtMs", 0);
    if (const auto* segs = v.Get("segments"); segs && segs->kind == mb_import::JsonValue::Array) {
      for (const auto& sv : segs->arr) {
        if (sv.kind != mb_import::JsonValue::Object) continue;
        Segment seg;
        const auto* st = sv.Get("start");
        const auto* en = sv.Get("end");
        const auto* wr = sv.Get("written");
        seg.start = (st && st->kind == mb_import::JsonValue::Number) ? int64_t(st->num) : 0;
        seg.end = (en && en->kind == mb_import::JsonValue::Number) ? int64_t(en->num) : -1;
        seg.written = (wr && wr->kind == mb_import::JsonValue::Number) ? int64_t(wr->num) : 0;
        seg.id = item->nextSegId++;
        if (seg.written < 0) seg.written = 0;
        item->segments.push_back(seg);
      }
    }
    byId[item->id] = item;
  }

  void LoadPersistedLocked() {
    std::map<std::string, std::shared_ptr<DownloadItem>> byId;
    std::string raw;
    if (mb_import::ReadFileShared(historyFile_, raw)) {
      mb_import::JsonValue root;
      if (mb_import::JsonParser(raw).Parse(root)) {
        if (const auto* arr = root.Get("downloads"); arr && arr->kind == mb_import::JsonValue::Array) {
          for (const auto& elem : arr->arr) ParseItemFromJson(elem, byId);
        }
      }
    }
    // Also overlay per-item .mbdl.json sidecars (crash-safe most recent progress).
    WIN32_FIND_DATAW fd = {};
    HANDLE h = FindFirstFileW((metaDir_ + L"\\*.mbdl.json").c_str(), &fd);
    if (h != INVALID_HANDLE_VALUE) {
      do {
        if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) continue;
        std::string sidecar;
        if (mb_import::ReadFileShared(metaDir_ + L"\\" + fd.cFileName, sidecar)) {
          mb_import::JsonValue v;
          if (mb_import::JsonParser(sidecar).Parse(v)) ParseItemFromJson(v, byId);
        }
      } while (FindNextFileW(h, &fd));
      FindClose(h);
    }
    items_.clear();
    for (auto& [id, ptr] : byId) items_.push_back(ptr);
    std::sort(items_.begin(), items_.end(), [](const auto& a, const auto& b) {
      return a->createdAtMs > b->createdAtMs;
    });
  }

  bool RegisterRequest(DownloadItem& item, uint64_t gen, HINTERNET hReq) {
    std::lock_guard<std::mutex> lock(item.handlesLock);
    if (item.stopRequested.load() || item.generation.load() != gen || shuttingDown_.load()) {
      WinHttpCloseHandle(hReq);
      return false;
    }
    item.activeRequests.push_back(hReq);
    return true;
  }

  void UnregisterAndCloseRequest(DownloadItem& item, HINTERNET hReq) {
    bool owned = false;
    {
      std::lock_guard<std::mutex> lock(item.handlesLock);
      auto it = std::find(item.activeRequests.begin(), item.activeRequests.end(), hReq);
      if (it != item.activeRequests.end()) {
        item.activeRequests.erase(it);
        owned = true;
      }
    }
    if (owned) WinHttpCloseHandle(hReq);
  }

  void CloseItemHandles(DownloadItem& item) {
    std::vector<HINTERNET> toClose;
    {
      std::lock_guard<std::mutex> lock(item.handlesLock);
      toClose.swap(item.activeRequests);
    }
    for (HINTERNET h : toClose) WinHttpCloseHandle(h);
  }

  void ThrottleBytes(int64_t bytes) {
    int64_t limit = speedLimitBps_.load();
    if (limit <= 0 || bytes <= 0) return;
    std::unique_lock<std::mutex> lock(rateMu_);
    int64_t now = NowMs();
    if (rateWindowStartMs_ == 0 || now - rateWindowStartMs_ >= 1000) {
      rateWindowStartMs_ = now;
      rateWindowBytes_ = 0;
    }
    rateWindowBytes_ += bytes;
    if (rateWindowBytes_ > limit) {
      int64_t sleepMs = 1000 - (now - rateWindowStartMs_);
      lock.unlock();
      if (sleepMs > 0 && sleepMs <= 1000) Sleep(DWORD(sleepMs));
    }
  }

  void Notify(bool force = false) {
    NotifyFn cb;
    {
      std::lock_guard<std::mutex> lock(mu_);
      int64_t now = NowMs();
      if (!force && now - lastNotifyMs_ < 150) return;
      lastNotifyMs_ = now;
      cb = onChanged_;
    }
    if (cb) cb();
  }

  void NotifyUnlockedLater() {
    NotifyFn cb = onChanged_;
    lastNotifyMs_ = NowMs();
    if (cb) {
      std::thread([cb]() { cb(); }).detach();
    }
  }

  ProbeResult ProbeUrl(DownloadItem& item, uint64_t gen, HINTERNET hSession) {
    auto runProbe = [&](const wchar_t* verb, bool sendRangeZero) -> ProbeResult {
      for (int hop = 0; hop < 8; ++hop) {
        if (item.stopRequested.load() || item.generation.load() != gen || shuttingDown_.load()) return {};
        std::string curUrl, curCookies, curReferer;
        {
          std::lock_guard<std::mutex> lock(mu_);
          curUrl = item.url;
          curCookies = SanitizeHeaderValue(item.cookies);
          curReferer = SanitizeHeaderValue(item.referer);
        }
        std::wstring host, path;
        INTERNET_PORT port = 80;
        bool isHttps = false;
        if (!CrackUrl(curUrl, host, port, path, isHttps)) return {};

        ProbeResult r;
        HINTERNET hConn = WinHttpConnect(hSession, host.c_str(), port, 0);
        if (!hConn) return r;
        DWORD flags = isHttps ? WINHTTP_FLAG_SECURE : 0;
        HINTERNET hReq = WinHttpOpenRequest(hConn, verb, path.c_str(), nullptr,
                                            WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, flags);
        if (!hReq) {
          WinHttpCloseHandle(hConn);
          return r;
        }
        DWORD timeout = 15000;
        DWORD noRedirect = WINHTTP_OPTION_REDIRECT_POLICY_NEVER;
        WinHttpSetOption(hReq, WINHTTP_OPTION_CONNECT_TIMEOUT, &timeout, sizeof(timeout));
        WinHttpSetOption(hReq, WINHTTP_OPTION_RECEIVE_TIMEOUT, &timeout, sizeof(timeout));
        WinHttpSetOption(hReq, WINHTTP_OPTION_REDIRECT_POLICY, &noRedirect, sizeof(noRedirect));
        std::wstring extra;
        if (sendRangeZero) extra += L"Range: bytes=0-0\r\n";
        if (!curCookies.empty()) extra += L"Cookie: " + WidenUtf8(curCookies) + L"\r\n";
        if (!curReferer.empty()) extra += L"Referer: " + WidenUtf8(curReferer) + L"\r\n";
        if (!RegisterRequest(item, gen, hReq)) {
          WinHttpCloseHandle(hConn);
          return r;
        }
        bool ok = WinHttpSendRequest(hReq, extra.empty() ? WINHTTP_NO_ADDITIONAL_HEADERS : extra.c_str(),
                                     extra.empty() ? 0 : DWORD(-1), WINHTTP_NO_REQUEST_DATA, 0, 0, 0) &&
                  WinHttpReceiveResponse(hReq, nullptr);
        std::string redirectLoc;
        if (ok) {
          DWORD status = 0, sz = sizeof(status);
          WinHttpQueryHeaders(hReq, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                              WINHTTP_HEADER_NAME_BY_INDEX, &status, &sz, WINHTTP_NO_HEADER_INDEX);
          r.statusCode = int(status);
          if (status == 301 || status == 302 || status == 303 || status == 307 || status == 308) {
            redirectLoc = QueryWinHttpHeader(hReq, WINHTTP_QUERY_LOCATION);
          } else {
            r.etag = SanitizeHeaderValue(QueryWinHttpHeader(hReq, WINHTTP_QUERY_ETAG));
            r.lastModified = SanitizeHeaderValue(QueryWinHttpHeader(hReq, WINHTTP_QUERY_LAST_MODIFIED));
            r.contentDisposition = QueryWinHttpHeader(hReq, WINHTTP_QUERY_CUSTOM, L"Content-Disposition");
            r.contentType = QueryWinHttpHeader(hReq, WINHTTP_QUERY_CONTENT_TYPE);
            std::string acceptRanges = QueryWinHttpHeader(hReq, WINHTTP_QUERY_ACCEPT_RANGES);
            std::transform(acceptRanges.begin(), acceptRanges.end(), acceptRanges.begin(),
                           [](unsigned char c) { return char(tolower(c)); });
            if (sendRangeZero && status == 206) {
              r.supportsRanges = true;
              std::string cr = QueryWinHttpHeader(hReq, WINHTTP_QUERY_CONTENT_RANGE);
              size_t slash = cr.rfind('/');
              if (slash != std::string::npos) {
                std::string tot = cr.substr(slash + 1);
                if (!tot.empty() && tot != "*") r.totalBytes = _strtoi64(tot.c_str(), nullptr, 10);
              }
              r.ok = true;
            } else if (status >= 200 && status < 300) {
              std::string cl = QueryWinHttpHeader(hReq, WINHTTP_QUERY_CONTENT_LENGTH);
              if (!cl.empty()) r.totalBytes = _strtoi64(cl.c_str(), nullptr, 10);
              r.supportsRanges = (acceptRanges.find("bytes") != std::string::npos);
              r.ok = true;
            }
          }
        }
        UnregisterAndCloseRequest(item, hReq);
        WinHttpCloseHandle(hConn);

        if (!redirectLoc.empty()) {
          std::string nextUrl = ResolveRedirectUrl(curUrl, redirectLoc);
          if (!IsHttpUrl(nextUrl)) return {};
          std::wstring nextHost, nextPath;
          INTERNET_PORT nextPort = 80;
          bool nextHttps = false;
          if (!CrackUrl(nextUrl, nextHost, nextPort, nextPath, nextHttps)) return {};
          bool sameHost = (_wcsicmp(host.c_str(), nextHost.c_str()) == 0);
          bool downgrade = isHttps && !nextHttps;
          {
            std::lock_guard<std::mutex> lock(mu_);
            item.url = nextUrl;
            item.sourceDomain = ExtractDomain(nextUrl);
            if (!sameHost || downgrade) item.cookies.clear();
            if (downgrade) item.referer.clear();
          }
          continue;
        }
        return r;
      }
      return {};
    };

    ProbeResult pr = runProbe(L"HEAD", false);
    if (!pr.ok || pr.statusCode == 405 || pr.statusCode == 501 ||
        (!pr.supportsRanges && pr.totalBytes < 0)) {
      ProbeResult pr2 = runProbe(L"GET", true);
      if (pr2.ok) pr = pr2;
    }
    return pr;
  }

  void LaunchWorker(std::shared_ptr<DownloadItem> item) {
    if (shuttingDown_.load()) return;
    uint64_t gen = item->generation.fetch_add(1) + 1;
    activeWorkers_.fetch_add(1);
    std::thread([this, item, gen]() {
      struct Guard {
        DownloadManager* self;
        ~Guard() {
          if (self->activeWorkers_.fetch_sub(1) == 1) {
            std::lock_guard<std::mutex> lk(self->joinMu_);
            self->joinCv_.notify_all();
          }
        }
      } guard{this};
      RunDownload(item, gen);
    }).detach();
  }

  void UpdateSpeedSampleLocked(DownloadItem& item) {
    int64_t now = NowMs();
    int64_t rec = ReceivedBytes(item);
    int64_t dt = now - item.lastSampleMs;
    if (dt >= 250) {
      int64_t delta = std::max<int64_t>(0, rec - item.lastSampleBytes);
      int64_t inst = (delta * 1000) / dt;
      item.speedBps = item.speedBps > 0 ? (item.speedBps * 7 + inst * 3) / 10 : inst;
      item.lastSampleBytes = rec;
      item.lastSampleMs = now;
      if (item.totalBytes > 0 && item.speedBps > 0 && rec < item.totalBytes) {
        item.etaSec = (item.totalBytes - rec) / item.speedBps;
      } else {
        item.etaSec = -1;
      }
    }
  }

  int FindSegmentIndexLocked(const DownloadItem& item, uint64_t segId) const {
    for (size_t i = 0; i < item.segments.size(); ++i) {
      if (item.segments[i].id == segId) return int(i);
    }
    return -1;
  }

  void ResetSegmentsForFreshStartLocked(DownloadItem& item, int64_t totalBytes, bool supportsRanges) {
    item.segments.clear();
    if (supportsRanges && totalBytes >= minSplitBytes_ && maxSegments_ > 1) {
      int nSeg = maxSegments_;
      int64_t chunk = totalBytes / nSeg;
      for (int i = 0; i < nSeg; ++i) {
        Segment s;
        s.id = item.nextSegId++;
        s.start = int64_t(i) * chunk;
        s.end = (i == nSeg - 1) ? (totalBytes - 1) : (s.start + chunk - 1);
        s.written = 0;
        s.claimed = false;
        item.segments.push_back(s);
      }
    } else {
      Segment s;
      s.id = item.nextSegId++;
      s.start = 0;
      s.end = totalBytes > 0 ? (totalBytes - 1) : -1;
      s.written = 0;
      s.claimed = false;
      item.segments.push_back(s);
    }
  }

  uint64_t ClaimNextOrStealSegmentLocked(DownloadItem& item) {
    // 1. Prefer an unclaimed incomplete segment.
    for (size_t i = 0; i < item.segments.size(); ++i) {
      auto& s = item.segments[i];
      if (!s.claimed && (s.end < 0 || s.start + s.written <= s.end)) {
        s.claimed = true;
        return s.id;
      }
    }
    // 2. Dynamic work-stealing: split largest active segment with >= minSteal remaining.
    if (!item.supportsRanges || item.totalBytes < minSplitBytes_) return 0;
    const int64_t minSteal = std::max<int64_t>(64 * 1024, minSplitBytes_ / 4);
    int bestIdx = -1;
    int64_t bestRem = 0;
    for (size_t i = 0; i < item.segments.size(); ++i) {
      const auto& s = item.segments[i];
      if (s.end < 0) continue;
      int64_t rem = (s.end - s.start + 1) - s.written;
      if (rem >= minSteal * 2 && rem > bestRem) {
        bestRem = rem;
        bestIdx = int(i);
      }
    }
    if (bestIdx < 0 || item.segments.size() >= 16) return 0;
    auto& donor = item.segments[bestIdx];
    int64_t curPos = donor.start + donor.written;
    int64_t mid = curPos + (donor.end - curPos) / 2;
    Segment stolen;
    stolen.id = item.nextSegId++;
    stolen.start = mid + 1;
    stolen.end = donor.end;
    stolen.written = 0;
    stolen.claimed = true;
    donor.end = mid;
    item.segments.insert(item.segments.begin() + bestIdx + 1, stolen);
    return stolen.id;
  }

  bool AllSegmentsCompleteLocked(const DownloadItem& item) const {
    if (item.segments.empty()) return false;
    for (const auto& s : item.segments) {
      if (s.end < 0) return false;
      if (s.start + s.written <= s.end) return false;
    }
    return true;
  }

  void RunDownload(std::shared_ptr<DownloadItem> item, uint64_t gen) {
    HINTERNET hSession = WinHttpOpen(WidenUtf8(item->userAgent).c_str(),
                                     WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
                                     WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
    if (!hSession) {
      FailItem(item, gen, "Network initialization failed.");
      return;
    }
    DWORD maxConns = 16;
    WinHttpSetOption(hSession, WINHTTP_OPTION_MAX_CONNS_PER_SERVER, &maxConns, sizeof(maxConns));

    constexpr int kMaxAttempts = 3;
    bool disableRanges = false;
    bool rangeResetOnce = false;
    for (int attempt = 0; attempt < kMaxAttempts; ++attempt) {
      if (item->stopRequested.load() || item->generation.load() != gen || shuttingDown_.load()) break;

      ProbeResult pr = ProbeUrl(*item, gen, hSession);
      if (item->stopRequested.load() || item->generation.load() != gen || shuttingDown_.load()) break;

      if (!pr.ok) {
        if (attempt + 1 < kMaxAttempts) {
          SetRetrying(item, gen, "Waiting for connection");
          for (int w = 0; w < (1 << attempt) * 10; ++w) {
            if (item->stopRequested.load() || item->generation.load() != gen || shuttingDown_.load()) break;
            Sleep(100);
          }
          continue;
        }
        FailItem(item, gen, "Connection interrupted");
        break;
      }

      if (disableRanges) pr.supportsRanges = false;
      bool serverChanged = false;
      bool needReset = false;
      bool hadProgress = false;
      {
        std::lock_guard<std::mutex> lock(mu_);
        if (item->generation.load() != gen || item->stopRequested.load()) break;

        // Adopt server-provided Content-Disposition filename on first probe.
        if (item->segments.empty() && !pr.contentDisposition.empty()) {
          std::string cdName = ParseContentDispositionFilename(pr.contentDisposition);
          if (!cdName.empty()) {
            std::set<std::wstring> reserved;
            for (const auto& ex : items_) {
              if (ex.get() == item.get()) continue;
              if (!ex->finalPath.empty()) reserved.insert(ex->finalPath);
              if (!ex->partPath.empty()) reserved.insert(ex->partPath);
            }
            item->finalPath = UniqueFilePath(downloadsDir_, cdName, reserved);
            item->filename = mb_import::NarrowUtf8(item->finalPath.substr(item->finalPath.find_last_of(L"\\/") + 1));
            item->partPath = item->finalPath + L".mbpart";
            item->kind = ClassifyKind(item->filename, pr.contentType);
          }
        }
        if (!pr.contentType.empty() && item->mime.empty()) {
          item->mime = pr.contentType;
          item->kind = ClassifyKind(item->filename, item->mime);
        }

        hadProgress = ReceivedBytes(*item) > 0;
        if (hadProgress) {
          bool etagMismatch = !item->etag.empty() && !pr.etag.empty() && item->etag != pr.etag;
          bool lmMismatch = !item->lastModified.empty() && !pr.lastModified.empty() &&
                            item->lastModified != pr.lastModified;
          bool sizeMismatch = item->totalBytes > 0 && pr.totalBytes > 0 && item->totalBytes != pr.totalBytes;
          bool rangeLost = !pr.supportsRanges;
          bool partMissing = !PathExistsW(item->partPath);
          if (etagMismatch || lmMismatch || sizeMismatch || rangeLost || partMissing) {
            serverChanged = etagMismatch || lmMismatch || sizeMismatch;
            needReset = true;
          }
        } else if (item->segments.empty()) {
          needReset = true;
        }

        item->totalBytes = pr.totalBytes;
        item->supportsRanges = pr.supportsRanges;
        if (!pr.etag.empty()) item->etag = pr.etag;
        if (!pr.lastModified.empty()) item->lastModified = pr.lastModified;
        item->state = "active";
        item->error.clear();
        if (serverChanged) {
          item->notice = "File changed on the server. Starting over.";
        }
        if (needReset) {
          ResetSegmentsForFreshStartLocked(*item, pr.totalBytes, pr.supportsRanges);
          item->lastSampleBytes = 0;
          item->lastSampleMs = NowMs();
        }
      }

      if (needReset) {
        PreallocateFile(item->partPath, pr.totalBytes, /*truncate=*/true);
      } else if (!PathExistsW(item->partPath)) {
        PreallocateFile(item->partPath, pr.totalBytes, /*truncate=*/false);
      }
      PersistItemMeta(*item);
      Notify(true);

      bool transferOk = false;
      bool restartDueTo200 = false;
      if (pr.supportsRanges && pr.totalBytes >= minSplitBytes_ && maxSegments_ > 1) {
        transferOk = RunParallelSegments(item, gen, hSession, restartDueTo200);
      } else {
        transferOk = RunSingleStream(item, gen, hSession, pr.supportsRanges && pr.totalBytes > 0, restartDueTo200);
      }

      if (item->stopRequested.load() || item->generation.load() != gen || shuttingDown_.load()) {
        if (!item->cancelRequested.load()) PersistItemMeta(*item);
        break;
      }
      if (restartDueTo200) {
        bool fallbackToSingle = !hadProgress || rangeResetOnce;
        {
          std::lock_guard<std::mutex> lock(mu_);
          if (fallbackToSingle) {
            disableRanges = true;
            item->supportsRanges = false;
            ResetSegmentsForFreshStartLocked(*item, item->totalBytes, false);
          } else {
            rangeResetOnce = true;
            item->notice = "File changed on the server. Starting over.";
            ResetSegmentsForFreshStartLocked(*item, item->totalBytes, item->supportsRanges);
          }
        }
        PreallocateFile(item->partPath, item->totalBytes, /*truncate=*/true);
        PersistItemMeta(*item);
        continue;
      }
      if (transferOk) {
        FinalizeItem(item, gen);
        break;
      }
      if (attempt + 1 < kMaxAttempts) {
        SetRetrying(item, gen, "Waiting for connection");
        for (int w = 0; w < (1 << attempt) * 10; ++w) {
          if (item->stopRequested.load() || item->generation.load() != gen || shuttingDown_.load()) break;
          Sleep(100);
        }
        continue;
      }
      FailItem(item, gen, "Connection interrupted");
    }

    WinHttpCloseHandle(hSession);
  }

  bool RunParallelSegments(std::shared_ptr<DownloadItem> item, uint64_t gen,
                           HINTERNET hSession, bool& restartDueTo200) {
    std::atomic<bool> anyError{false};
    std::atomic<bool> got200Reset{false};
    int workerCount = maxSegments_;
    {
      std::lock_guard<std::mutex> lock(mu_);
      workerCount = std::min<int>(maxSegments_, std::max<int>(1, int(item->segments.size())));
    }

    std::vector<std::thread> workers;
    workers.reserve(workerCount);
    for (int w = 0; w < workerCount; ++w) {
      workers.emplace_back([&, this]() {
        HANDLE hFile = CreateFileW(item->partPath.c_str(), GENERIC_WRITE,
                                   FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr,
                                   OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
        if (hFile == INVALID_HANDLE_VALUE) {
          anyError.store(true);
          return;
        }
        while (!item->stopRequested.load() && item->generation.load() == gen &&
               !shuttingDown_.load() && !got200Reset.load()) {
          uint64_t segId = 0;
          int64_t reqStart = 0;
          int64_t reqEnd = -1;
          std::string ifRange;
          {
            std::lock_guard<std::mutex> lock(mu_);
            segId = ClaimNextOrStealSegmentLocked(*item);
            if (segId == 0) break;
            int idx = FindSegmentIndexLocked(*item, segId);
            if (idx < 0) break;
            const auto& seg = item->segments[idx];
            reqStart = seg.start + seg.written;
            reqEnd = seg.end;
            ifRange = !item->etag.empty() ? item->etag : item->lastModified;
          }
          if (reqStart > reqEnd) continue;

          bool segOk = DownloadRangeChunk(item, gen, hSession, hFile, segId, reqStart, reqEnd, ifRange, got200Reset);
          if (!segOk && !item->stopRequested.load() && item->generation.load() == gen && !got200Reset.load()) {
            anyError.store(true);
            std::lock_guard<std::mutex> lock(mu_);
            int idx = FindSegmentIndexLocked(*item, segId);
            if (idx >= 0) item->segments[idx].claimed = false;
            break;
          }
        }
        FlushFileBuffers(hFile);
        CloseHandle(hFile);
      });
    }
    for (auto& t : workers) t.join();
    restartDueTo200 = got200Reset.load();
    if (restartDueTo200 || item->stopRequested.load() || item->generation.load() != gen || shuttingDown_.load()) {
      return false;
    }
    std::lock_guard<std::mutex> lock(mu_);
    return !anyError.load() && AllSegmentsCompleteLocked(*item);
  }

  bool DownloadRangeChunk(std::shared_ptr<DownloadItem> item, uint64_t gen, HINTERNET hSession,
                          HANDLE hFile, uint64_t segId, int64_t reqStart, int64_t reqEnd,
                          const std::string& ifRange, std::atomic<bool>& got200Reset) {
    std::string curUrl, curCookies, curReferer;
    {
      std::lock_guard<std::mutex> lock(mu_);
      curUrl = item->url;
      curCookies = SanitizeHeaderValue(item->cookies);
      curReferer = SanitizeHeaderValue(item->referer);
    }
    std::wstring host, path;
    INTERNET_PORT port = 80;
    bool isHttps = false;
    if (!CrackUrl(curUrl, host, port, path, isHttps)) return false;

    HINTERNET hConn = WinHttpConnect(hSession, host.c_str(), port, 0);
    if (!hConn) return false;
    HINTERNET hReq = WinHttpOpenRequest(hConn, L"GET", path.c_str(), nullptr,
                                        WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES,
                                        isHttps ? WINHTTP_FLAG_SECURE : 0);
    if (!hReq) {
      WinHttpCloseHandle(hConn);
      return false;
    }
    DWORD timeout = 20000;
    DWORD noRedirect = WINHTTP_OPTION_REDIRECT_POLICY_NEVER;
    WinHttpSetOption(hReq, WINHTTP_OPTION_CONNECT_TIMEOUT, &timeout, sizeof(timeout));
    WinHttpSetOption(hReq, WINHTTP_OPTION_RECEIVE_TIMEOUT, &timeout, sizeof(timeout));
    WinHttpSetOption(hReq, WINHTTP_OPTION_REDIRECT_POLICY, &noRedirect, sizeof(noRedirect));

    std::string cleanIfRange = SanitizeHeaderValue(ifRange);
    std::wstring hdrs = L"Range: bytes=" + std::to_wstring(reqStart) + L"-" + std::to_wstring(reqEnd) + L"\r\n";
    if (!cleanIfRange.empty()) hdrs += L"If-Range: " + WidenUtf8(cleanIfRange) + L"\r\n";
    if (!curCookies.empty()) hdrs += L"Cookie: " + WidenUtf8(curCookies) + L"\r\n";
    if (!curReferer.empty()) hdrs += L"Referer: " + WidenUtf8(curReferer) + L"\r\n";

    if (!RegisterRequest(*item, gen, hReq)) {
      WinHttpCloseHandle(hConn);
      return false;
    }
    bool ok = WinHttpSendRequest(hReq, hdrs.c_str(), DWORD(-1), WINHTTP_NO_REQUEST_DATA, 0, 0, 0) &&
              WinHttpReceiveResponse(hReq, nullptr);
    bool done = false;
    if (ok) {
      DWORD status = 0, sz = sizeof(status);
      WinHttpQueryHeaders(hReq, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                          WINHTTP_HEADER_NAME_BY_INDEX, &status, &sz, WINHTTP_NO_HEADER_INDEX);
      if (status == 200) {
        got200Reset.store(true);
      } else if (status == 206) {
        std::vector<char> buf(64 * 1024);
        int64_t writePos = reqStart;
        bool failed = false;
        while (!item->stopRequested.load() && item->generation.load() == gen &&
               !shuttingDown_.load() && !got200Reset.load()) {
          int64_t curEnd = reqEnd;
          {
            std::lock_guard<std::mutex> lock(mu_);
            int idx = FindSegmentIndexLocked(*item, segId);
            if (idx < 0) {
              failed = true;
              break;
            }
            curEnd = item->segments[idx].end;
          }
          if (writePos > curEnd) {
            done = true;
            break;
          }
          DWORD readNow = 0;
          DWORD want = DWORD(std::min<int64_t>(int64_t(buf.size()), curEnd - writePos + 1));
          if (!WinHttpReadData(hReq, buf.data(), want, &readNow)) {
            failed = true;
            break;
          }
          if (readNow == 0) {
            done = (writePos > curEnd);
            break;
          }
          if (!WriteAtOffset(hFile, writePos, buf.data(), readNow)) {
            failed = true;
            break;
          }
          writePos += readNow;
          ThrottleBytes(readNow);
          bool shouldPersist = false;
          {
            std::lock_guard<std::mutex> lock(mu_);
            int idx = FindSegmentIndexLocked(*item, segId);
            if (idx >= 0) {
              item->segments[idx].written = writePos - item->segments[idx].start;
            }
            UpdateSpeedSampleLocked(*item);
            int64_t now = NowMs();
            if (now - item->lastPersistMs >= 600) {
              item->lastPersistMs = now;
              shouldPersist = true;
            }
          }
          if (shouldPersist) PersistItemMeta(*item);
          Notify(false);
        }
        if (failed) done = false;
      }
    }
    UnregisterAndCloseRequest(*item, hReq);
    WinHttpCloseHandle(hConn);
    return done;
  }

  bool RunSingleStream(std::shared_ptr<DownloadItem> item, uint64_t gen, HINTERNET hSession,
                       bool canResumeRange, bool& restartDueTo200) {
    std::string curUrl, curCookies, curReferer, ifRange;
    int64_t startPos = 0;
    {
      std::lock_guard<std::mutex> lock(mu_);
      if (item->segments.empty()) {
        item->segments.push_back({item->nextSegId++, 0, item->totalBytes > 0 ? item->totalBytes - 1 : -1, 0, true});
      }
      startPos = canResumeRange ? item->segments[0].written : 0;
      if (!canResumeRange) item->segments[0].written = 0;
      if (canResumeRange && item->totalBytes > 0 && startPos >= item->totalBytes) {
        return true;
      }
      curUrl = item->url;
      curCookies = SanitizeHeaderValue(item->cookies);
      curReferer = SanitizeHeaderValue(item->referer);
      ifRange = SanitizeHeaderValue(!item->etag.empty() ? item->etag : item->lastModified);
    }

    std::wstring host, path;
    INTERNET_PORT port = 80;
    bool isHttps = false;
    if (!CrackUrl(curUrl, host, port, path, isHttps)) return false;

    HANDLE hFile = CreateFileW(item->partPath.c_str(), GENERIC_WRITE,
                               FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr,
                               startPos > 0 ? OPEN_EXISTING : CREATE_ALWAYS,
                               FILE_ATTRIBUTE_NORMAL, nullptr);
    if (hFile == INVALID_HANDLE_VALUE) return false;

    HINTERNET hConn = WinHttpConnect(hSession, host.c_str(), port, 0);
    if (!hConn) {
      CloseHandle(hFile);
      return false;
    }
    HINTERNET hReq = WinHttpOpenRequest(hConn, L"GET", path.c_str(), nullptr,
                                        WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES,
                                        isHttps ? WINHTTP_FLAG_SECURE : 0);
    if (!hReq) {
      WinHttpCloseHandle(hConn);
      CloseHandle(hFile);
      return false;
    }
    DWORD timeout = 20000;
    DWORD noRedirect = WINHTTP_OPTION_REDIRECT_POLICY_NEVER;
    WinHttpSetOption(hReq, WINHTTP_OPTION_CONNECT_TIMEOUT, &timeout, sizeof(timeout));
    WinHttpSetOption(hReq, WINHTTP_OPTION_RECEIVE_TIMEOUT, &timeout, sizeof(timeout));
    WinHttpSetOption(hReq, WINHTTP_OPTION_REDIRECT_POLICY, &noRedirect, sizeof(noRedirect));

    std::wstring hdrs;
    if (startPos > 0 && canResumeRange) {
      hdrs += L"Range: bytes=" + std::to_wstring(startPos) + L"-\r\n";
      if (!ifRange.empty()) hdrs += L"If-Range: " + WidenUtf8(ifRange) + L"\r\n";
    }
    if (!curCookies.empty()) hdrs += L"Cookie: " + WidenUtf8(curCookies) + L"\r\n";
    if (!curReferer.empty()) hdrs += L"Referer: " + WidenUtf8(curReferer) + L"\r\n";

    if (!RegisterRequest(*item, gen, hReq)) {
      WinHttpCloseHandle(hConn);
      CloseHandle(hFile);
      return false;
    }
    bool ok = WinHttpSendRequest(hReq, hdrs.empty() ? WINHTTP_NO_ADDITIONAL_HEADERS : hdrs.c_str(),
                                 hdrs.empty() ? 0 : DWORD(-1), WINHTTP_NO_REQUEST_DATA, 0, 0, 0) &&
              WinHttpReceiveResponse(hReq, nullptr);
    bool completed = false;
    if (ok) {
      DWORD status = 0, sz = sizeof(status);
      WinHttpQueryHeaders(hReq, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                          WINHTTP_HEADER_NAME_BY_INDEX, &status, &sz, WINHTTP_NO_HEADER_INDEX);
      if (startPos > 0 && status == 200) {
        restartDueTo200 = true;
      } else if (status == 200 || status == 206) {
        std::vector<char> buf(64 * 1024);
        int64_t writePos = (status == 206) ? startPos : 0;
        if (status == 200) {
          LARGE_INTEGER zero = {};
          SetFilePointerEx(hFile, zero, nullptr, FILE_BEGIN);
          SetEndOfFile(hFile);
          std::lock_guard<std::mutex> lock(mu_);
          item->segments[0].written = 0;
        }
        bool failed = false;
        while (!item->stopRequested.load() && item->generation.load() == gen && !shuttingDown_.load()) {
          DWORD readNow = 0;
          if (!WinHttpReadData(hReq, buf.data(), DWORD(buf.size()), &readNow)) {
            failed = true;
            break;
          }
          if (readNow == 0) {
            completed = true;
            break;
          }
          if (!WriteAtOffset(hFile, writePos, buf.data(), readNow)) {
            failed = true;
            break;
          }
          writePos += readNow;
          ThrottleBytes(readNow);
          bool shouldPersist = false;
          {
            std::lock_guard<std::mutex> lock(mu_);
            item->segments[0].written = writePos;
            UpdateSpeedSampleLocked(*item);
            int64_t now = NowMs();
            if (now - item->lastPersistMs >= 600) {
              item->lastPersistMs = now;
              shouldPersist = true;
            }
          }
          if (shouldPersist) PersistItemMeta(*item);
          Notify(false);
        }
        if (failed) completed = false;
        if (completed) {
          std::lock_guard<std::mutex> lock(mu_);
          if (item->totalBytes < 0) {
            item->totalBytes = writePos;
            item->segments[0].end = writePos > 0 ? writePos - 1 : 0;
          } else if (writePos < item->totalBytes) {
            completed = false;
          }
        }
      }
    }
    FlushFileBuffers(hFile);
    CloseHandle(hFile);
    UnregisterAndCloseRequest(*item, hReq);
    WinHttpCloseHandle(hConn);
    return completed;
  }

  void FinalizeItem(std::shared_ptr<DownloadItem> item, uint64_t gen) {
    std::wstring partPath, finalPath;
    {
      std::lock_guard<std::mutex> lock(mu_);
      if (item->generation.load() != gen || item->stopRequested.load()) return;
      partPath = item->partPath;
      if (PathExistsW(item->finalPath)) {
        std::set<std::wstring> reserved;
        for (const auto& ex : items_) {
          if (ex.get() != item.get() && !ex->finalPath.empty()) reserved.insert(ex->finalPath);
        }
        item->finalPath = UniqueFilePath(downloadsDir_, item->filename, reserved);
        item->filename = mb_import::NarrowUtf8(item->finalPath.substr(item->finalPath.find_last_of(L"\\/") + 1));
      }
      finalPath = item->finalPath;
    }
    bool moved = false;
    for (int i = 0; i < 10; ++i) {
      if (MoveFileExW(partPath.c_str(), finalPath.c_str(), MOVEFILE_REPLACE_EXISTING)) {
        moved = true;
        break;
      }
      Sleep(30);
    }
    {
      std::lock_guard<std::mutex> lock(mu_);
      if (item->generation.load() != gen) return;
      if (moved) {
        WriteZoneIdentifier(finalPath, item->url, item->referer, item->isPrivate);
        item->state = "done";
        item->speedBps = 0;
        item->etaSec = 0;
        item->error.clear();
        item->completedAtMs = NowMs();
        DeleteItemMeta(*item);
      } else {
        item->state = "failed";
        item->speedBps = 0;
        item->etaSec = -1;
        item->error = "Could not save finished file to Downloads folder.";
      }
    }
    PersistHistory();
    Notify(true);
  }

  void SetRetrying(std::shared_ptr<DownloadItem> item, uint64_t gen, const std::string& msg) {
    {
      std::lock_guard<std::mutex> lock(mu_);
      if (item->generation.load() != gen || item->stopRequested.load()) return;
      item->state = "retrying";
      item->speedBps = 0;
      item->etaSec = -1;
      item->notice = msg;
    }
    PersistItemMeta(*item);
    Notify(true);
  }

  void FailItem(std::shared_ptr<DownloadItem> item, uint64_t gen, const std::string& err) {
    {
      std::lock_guard<std::mutex> lock(mu_);
      if (item->generation.load() != gen || item->stopRequested.load()) return;
      item->state = "failed";
      item->speedBps = 0;
      item->etaSec = -1;
      item->error = err;
    }
    PersistItemMeta(*item);
    PersistHistory();
    Notify(true);
  }

  std::mutex mu_;
  std::mutex rateMu_;
  NotifyFn onChanged_;
  std::wstring metaDir_;
  std::wstring historyFile_;
  std::wstring downloadsDir_;
  std::vector<std::shared_ptr<DownloadItem>> items_;
  uint64_t nextId_ = 0;
  int64_t minSplitBytes_ = 2 * 1024 * 1024;
  int maxSegments_ = 6;
  int64_t lastNotifyMs_ = 0;
  std::atomic<int64_t> speedLimitBps_{0};
  int64_t rateWindowStartMs_ = 0;
  int64_t rateWindowBytes_ = 0;
  std::atomic<bool> shuttingDown_{false};
  std::atomic<int> activeWorkers_{0};
  std::mutex joinMu_;
  std::condition_variable joinCv_;
};

}  // namespace mb_dl
