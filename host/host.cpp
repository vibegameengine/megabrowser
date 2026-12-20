#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <windowsx.h>
#include <bcrypt.h>
#include <dwmapi.h>
#include <shellapi.h>
#include <shobjidl.h>
#include <winhttp.h>

#include <algorithm>
#include <atomic>
#include <cctype>
#include <chrono>
#include <condition_variable>
#include <cstdio>
#include <cstring>
#include <deque>
#include <memory>
#include <map>
#include <mutex>
#include <string>
#include <thread>
#include <utility>
#include <vector>

#include "vge_bedrock.h"
#include "browser_import.h"
#include "cdp.h"
#include "downloads.h"
#include "extensions.h"
#include "page_actions.h"
#include "shader_cache.h"
#include "snapshots.h"

namespace {

constexpr int kShellCssHeight = 45;
constexpr UINT kDrainUiTasksMessage = WM_APP + 1;
constexpr ULONG_PTR kCopyDataOpenUrls = 0x4D425552;
constexpr size_t kMaxCopyDataBytes = 65536;
constexpr size_t kMaxHeaderBytes = 16 * 1024;
constexpr size_t kMaxBodyBytes = 16 * 1024 * 1024;
constexpr int kMaxConcurrentClients = 64;

struct Origin;

struct UiTask {
  enum class Kind { Command, DestroyPage, DestroySpare, RestartShell, OpenExternal, LayoutWindow, Callback };
  Kind kind = Kind::Command;
  std::string path;
  std::string query;
  std::wstring pageId;
  int windowId = 0;
  const Origin* spareOrigin = nullptr;
  std::function<void()> callback;
};

std::mutex gUiTasksLock;
std::deque<UiTask> gUiTasks;
std::atomic<int> gActiveClients{0};
mb_dl::DownloadManager gDownloads;
mb_sc::ShaderCacheManager gShaderCache;
mb_ext::ExtensionsManager gExtensions;
mb_snapshots::SnapshotManager gSnapshots;
mb_cdp::CdpServer gCdp;
std::atomic<uint64_t> gNextCdpTabSeq{1};
std::mutex gNavTraceLock;
std::wstring gNavTracePath;
std::mutex gOriginLock;
bool gDisableSpareView = false;

struct PendingPermitUnload {
  std::mutex lock;
  std::condition_variable cv;
  bool done = false;
  bool allow = true;
};

std::mutex gPermitUnloadsLock;
std::map<std::string, std::shared_ptr<PendingPermitUnload>> gPermitUnloads;
std::atomic<uint64_t> gNextPermitUnloadId{1};

void ResolvePermitUnload(const std::string& reqId, bool allow) {
  std::shared_ptr<PendingPermitUnload> pending;
  {
    std::lock_guard<std::mutex> lock(gPermitUnloadsLock);
    auto it = gPermitUnloads.find(reqId);
    if (it == gPermitUnloads.end()) {
      return;
    }
    pending = it->second;
    gPermitUnloads.erase(it);
  }
  {
    std::lock_guard<std::mutex> lk(pending->lock);
    pending->allow = allow;
    pending->done = true;
  }
  pending->cv.notify_one();
}

std::string JsonString(const std::string& text);

double NowQpcMs() {
  static LARGE_INTEGER freq = [] {
    LARGE_INTEGER f = {};
    QueryPerformanceFrequency(&f);
    return f;
  }();
  LARGE_INTEGER now = {};
  QueryPerformanceCounter(&now);
  return freq.QuadPart ? (double(now.QuadPart) * 1000.0 / double(freq.QuadPart)) : 0.0;
}

void NavTrace(const char* eventName, const std::string& tab, const std::string& extra = {}) {
  if (gNavTracePath.empty()) return;
  char ts[32];
  snprintf(ts, sizeof(ts), "%.3f", NowQpcMs());
  std::string line = std::string("{\"t_ms\":") + ts + ",\"ev\":\"" + eventName +
                     "\",\"tab\":" + JsonString(tab);
  if (!extra.empty()) {
    line += "," + extra;
  }
  line += "}\n";
  std::lock_guard<std::mutex> lock(gNavTraceLock);
  HANDLE f = CreateFileW(gNavTracePath.c_str(), FILE_APPEND_DATA,
                         FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr, OPEN_ALWAYS,
                         FILE_ATTRIBUTE_NORMAL, nullptr);
  if (f != INVALID_HANDLE_VALUE) {
    DWORD written = 0;
    WriteFile(f, line.data(), DWORD(line.size()), &written, nullptr);
    CloseHandle(f);
  }
}

double NowUtcMs() {
  FILETIME ft = {};
  GetSystemTimePreciseAsFileTime(&ft);
  ULARGE_INTEGER u = {};
  u.LowPart = ft.dwLowDateTime;
  u.HighPart = ft.dwHighDateTime;
  return (static_cast<double>(u.QuadPart) - 116444736000000000.0) / 10000.0;
}

struct Origin {
  Origin() = default;
  Origin(int w, std::wstring t) : window(w), tab(std::move(t)) {}
  int window = 0;
  std::wstring tab;
  std::atomic<bool> hasContent{false};
  std::atomic<bool> ready{false};
  std::atomic<bool> exited{false};
  std::atomic<bool> awaitingFirstContent{false};
};

void PostUiTask(UiTask task);

struct Page {
  VgeView* view = nullptr;
  std::unique_ptr<Origin> origin;
  std::string identity;
  bool persistent = true;
  bool suspended = false;
};

struct Window {
  int id = 0;
  HWND hwnd = nullptr;
  VgeView* shell = nullptr;
  std::unique_ptr<Origin> origin;
  std::wstring shellUrl;
  std::wstring shown;
  std::wstring privateProfileDir;
  std::string identity = "default";
  bool isPrivate = false;
  bool home = true;
  bool overlay = false;
  bool hasOverlayRect = false;
  RECT overlayCssRect = {};
  int devtoolsWidth = 0;
  int sidebarWidth = 0;
  int topBarHeight = kShellCssHeight;
  std::wstring splitTab;
  double splitRatio = 0.5;
  VgeView* glanceView = nullptr;
  std::unique_ptr<Origin> glanceOrigin;
  std::string glanceUrl;
  std::string glanceIdentity;
  bool glancePersistent = true;
  RECT glanceCssRect = {};
  bool fullscreen = false;
  bool domFullscreen = false;
  std::wstring domFullscreenTab;
  bool userFullscreen = false;
  bool maximized = false;
  int shellRestarts = 0;
  ULONGLONG lastShellRestartMs = 0;
  WINDOWPLACEMENT placement = {sizeof(WINDOWPLACEMENT)};
};

struct Subscriber {
  SOCKET socket;
  int window;
};

std::wstring gDataRoot;
std::wstring gProfiles;
void StartCdpServer(int port, const std::wstring& dataRoot);
void RunOnUiSync(std::function<void()> fn);
std::wstring gUserKeymap;
std::wstring gCompiledKeymap;
std::wstring gStateFile;
std::wstring gInstallerLangFile;
std::wstring gAppDir;
std::wstring gShellBase;
std::string gAllowedOrigin;
std::string gToken;
int gPort = 0;
int gNextWindow = 1;
std::map<int, Window> gWindows;
std::mutex gWindowHwndsLock;
std::map<int, HWND> gWindowHwnds;
std::atomic<bool> gIsDarkTheme{true};
HBRUSH gThemeBgBrush = nullptr;
std::map<std::wstring, Page> gPages;
std::map<int, Page> gSpareViews;
std::mutex gEventsLock;
std::mutex gFileLock;
std::vector<Subscriber> gEvents;
std::vector<std::pair<int, std::string>> gPendingEvents;
std::map<int, bool> gWindowMaximized;

const char* const kPageCommands[] = {"back",      "forward", "reload",  "reloadBypassingCache",
                                     "stop",      "zoomIn",  "zoomOut", "zoomReset",
                                     "copy",      "cut",     "paste",   "selectAll"};

bool IsPageCommand(const std::string& aName) {
  for (const char* name : kPageCommands) {
    if (aName == name) {
      return true;
    }
  }
  return false;
}

constexpr UINT_PTR kMruCtrlTimerId = 1042;

bool IsFocusCommand(const std::string& aName) {
  return aName == "focusAddress" || aName == "focusSearch" || aName == "newTab" || aName == "closeTab" ||
         aName == "openDownloads" || aName == "mruNextTab" || aName == "mruPreviousTab";
}

std::wstring Widen(const std::string& text) {
  if (text.empty()) {
    return {};
  }
  int size = MultiByteToWideChar(CP_UTF8, 0, text.data(), int(text.size()), nullptr, 0);
  std::wstring out(size, L'\0');
  MultiByteToWideChar(CP_UTF8, 0, text.data(), int(text.size()), out.data(), size);
  return out;
}

std::string Narrow(const std::wstring& text) {
  if (text.empty()) {
    return {};
  }
  int size = WideCharToMultiByte(CP_UTF8, 0, text.data(), int(text.size()), nullptr, 0,
                                 nullptr, nullptr);
  std::string out(size, '\0');
  WideCharToMultiByte(CP_UTF8, 0, text.data(), int(text.size()), out.data(), size,
                      nullptr, nullptr);
  return out;
}

std::string GenerateToken(size_t bytes = 32) {
  std::vector<unsigned char> raw(bytes);
  if (BCryptGenRandom(nullptr, raw.data(), ULONG(raw.size()), BCRYPT_USE_SYSTEM_PREFERRED_RNG) != 0) {
    return {};
  }
  static const char* kHex = "0123456789abcdef";
  std::string out;
  out.reserve(bytes * 2);
  for (unsigned char b : raw) {
    out.push_back(kHex[b >> 4]);
    out.push_back(kHex[b & 15]);
  }
  return out;
}

bool ConstantTimeEqual(const std::string& a, const std::string& b) {
  if (a.size() != b.size() || a.empty()) {
    return false;
  }
  unsigned char diff = 0;
  for (size_t i = 0; i < a.size(); ++i) {
    diff |= static_cast<unsigned char>(a[i] ^ b[i]);
  }
  return diff == 0;
}

std::string ExtractOrigin(const std::string& url) {
  const size_t schemeEnd = url.find("://");
  if (schemeEnd == std::string::npos) {
    return {};
  }
  const size_t authStart = schemeEnd + 3;
  const size_t authEnd = url.find_first_of("/?#", authStart);
  const size_t end = authEnd == std::string::npos ? url.size() : authEnd;
  if (end <= authStart) {
    return {};
  }
  return url.substr(0, end);
}

bool IsValidIdentity(const std::string& id) {
  if (id.empty() || id.size() > 64) {
    return false;
  }
  for (unsigned char c : id) {
    const bool ok = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
                    (c >= '0' && c <= '9') || c == '_' || c == '-';
    if (!ok) {
      return false;
    }
  }
  return true;
}

bool IsAllowedNavigationUrl(const std::string& url, bool allowFile) {
  if (url.empty() || url.size() > 32768) {
    return false;
  }
  for (unsigned char c : url) {
    if (c < 0x20 || c == 0x7f) {
      return false;
    }
  }
  auto startsWithI = [&](const char* prefix) {
    const size_t n = strlen(prefix);
    if (url.size() < n) return false;
    for (size_t i = 0; i < n; ++i) {
      if (tolower(static_cast<unsigned char>(url[i])) != prefix[i]) return false;
    }
    return true;
  };
  if (startsWithI("http://") || startsWithI("https://")) {
    return true;
  }
  if (startsWithI("view-source:")) {
    const std::string inner = url.substr(12);
    return !inner.empty() && !startsWithI("view-source:view-source:") && IsAllowedNavigationUrl(inner, allowFile);
  }
  if (url == "about:blank") {
    return true;
  }
  if (allowFile && startsWithI("file://")) {
    return true;
  }
  return false;
}

std::string ExtractPublicHttpsOrigin(const std::string& url) {
  if (url.size() < 10 || url.size() > 2048) {
    return {};
  }
  const char* pfx = "https://";
  for (size_t i = 0; i < 8; ++i) {
    if (tolower(static_cast<unsigned char>(url[i])) != pfx[i]) {
      return {};
    }
  }
  size_t end = 8;
  while (end < url.size() && url[end] != '/' && url[end] != '?' && url[end] != '#') {
    unsigned char c = static_cast<unsigned char>(url[end]);
    if (c <= 0x20 || c >= 0x7f || c == '@' || c == '[' || c == ']') {
      return {};
    }
    ++end;
  }
  if (end <= 8) {
    return {};
  }
  std::string auth = url.substr(8, end - 8);
  std::string host = auth;
  int port = 443;
  const size_t colon = auth.find(':');
  if (colon != std::string::npos) {
    if (auth.find(':', colon + 1) != std::string::npos) {
      return {};
    }
    host = auth.substr(0, colon);
    const std::string portStr = auth.substr(colon + 1);
    if (portStr.empty() || portStr.size() > 5) {
      return {};
    }
    for (char c : portStr) {
      if (c < '0' || c > '9') return {};
    }
    port = atoi(portStr.c_str());
    if (port < 1 || port > 65535) {
      return {};
    }
  }
  if (host.empty() || host.front() == '.' || host.back() == '.') {
    return {};
  }
  bool hasDot = false;
  bool allDigitsOrDots = true;
  for (size_t i = 0; i < host.size(); ++i) {
    char c = static_cast<char>(tolower(static_cast<unsigned char>(host[i])));
    host[i] = c;
    if (c == '.') {
      if (i > 0 && host[i - 1] == '.') return {};
      hasDot = true;
      continue;
    }
    if (c < '0' || c > '9') {
      allDigitsOrDots = false;
    }
    if (!((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '-')) {
      return {};
    }
  }
  if (!hasDot || allDigitsOrDots) {
    return {};
  }
  const size_t lastDot = host.rfind('.');
  if (lastDot == std::string::npos || lastDot + 1 >= host.size() ||
      (host[lastDot + 1] >= '0' && host[lastDot + 1] <= '9')) {
    return {};
  }
  static const char* const kPrivateSuffixes[] = {
      ".localhost", ".local", ".internal", ".lan", ".home",
      ".arpa",      ".intranet", ".corp",  ".localdomain"};
  for (const char* suf : kPrivateSuffixes) {
    const size_t sn = strlen(suf);
    if (host.size() >= sn && host.compare(host.size() - sn, sn, suf) == 0) {
      return {};
    }
  }
  std::string out = "https://" + host;
  if (port != 443) {
    out += ":" + std::to_string(port);
  }
  out += "/";
  return out;
}

bool IsPathStrictlyInside(const std::wstring& child, const std::wstring& parent) {
  wchar_t fullChild[32768] = {};
  wchar_t fullParent[32768] = {};
  DWORD lc = GetFullPathNameW(child.c_str(), 32768, fullChild, nullptr);
  DWORD lp = GetFullPathNameW(parent.c_str(), 32768, fullParent, nullptr);
  if (lc == 0 || lp == 0 || lc >= 32768 || lp >= 32768) {
    return false;
  }
  std::wstring p(fullParent, lp);
  while (!p.empty() && (p.back() == L'\\' || p.back() == L'/')) {
    p.pop_back();
  }
  p.push_back(L'\\');
  std::wstring c(fullChild, lc);
  if (c.size() <= p.size()) {
    return false;
  }
  return _wcsnicmp(c.c_str(), p.c_str(), p.size()) == 0;
}

void DeleteDirectoryTree(const std::wstring& dir) {
  const DWORD attr = GetFileAttributesW(dir.c_str());
  if (attr == INVALID_FILE_ATTRIBUTES) {
    return;
  }
  if (attr & FILE_ATTRIBUTE_REPARSE_POINT) {
    RemoveDirectoryW(dir.c_str());
    return;
  }
  WIN32_FIND_DATAW fd = {};
  HANDLE h = FindFirstFileW((dir + L"\\*").c_str(), &fd);
  if (h != INVALID_HANDLE_VALUE) {
    do {
      if (wcscmp(fd.cFileName, L".") == 0 || wcscmp(fd.cFileName, L"..") == 0) {
        continue;
      }
      const std::wstring child = dir + L"\\" + fd.cFileName;
      if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) {
        if (fd.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) {
          RemoveDirectoryW(child.c_str());
        } else {
          DeleteDirectoryTree(child);
        }
      } else {
        if (!(fd.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) &&
            (fd.dwFileAttributes & FILE_ATTRIBUTE_READONLY)) {
          SetFileAttributesW(child.c_str(), fd.dwFileAttributes & ~FILE_ATTRIBUTE_READONLY);
        }
        DeleteFileW(child.c_str());
      }
    } while (FindNextFileW(h, &fd));
    FindClose(h);
  }
  const DWORD finalAttr = GetFileAttributesW(dir.c_str());
  if (finalAttr != INVALID_FILE_ATTRIBUTES && !(finalAttr & FILE_ATTRIBUTE_REPARSE_POINT)) {
    SetFileAttributesW(dir.c_str(), FILE_ATTRIBUTE_NORMAL);
  }
  RemoveDirectoryW(dir.c_str());
}

std::wstring CreatePrivateProfileDir(int windowId) {
  wchar_t tmp[MAX_PATH] = {};
  DWORD len = GetTempPathW(MAX_PATH, tmp);
  if (len == 0 || len >= MAX_PATH) {
    return {};
  }
  const std::string randHex = GenerateToken(12);
  if (randHex.empty()) {
    return {};
  }
  std::wstring dir = std::wstring(tmp, len) + L"mb-priv-" + std::to_wstring(GetCurrentProcessId()) +
                     L"-" + std::to_wstring(windowId) + L"-" + Widen(randHex);
  if (!CreateDirectoryW(dir.c_str(), nullptr)) {
    return {};
  }
  return dir;
}

int HexVal(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  return -1;
}

std::string Decode(const std::string& text) {
  std::string out;
  out.reserve(text.size());
  for (size_t i = 0; i < text.size(); ++i) {
    if (text[i] == '%' && i + 2 < text.size()) {
      int hi = HexVal(text[i + 1]);
      int lo = HexVal(text[i + 2]);
      if (hi >= 0 && lo >= 0) {
        char decoded = static_cast<char>((hi << 4) | lo);
        if (decoded != '\0') {
          out.push_back(decoded);
        }
        i += 2;
        continue;
      }
    }
    if (text[i] == '+') {
      out.push_back(' ');
    } else if (text[i] != '\0') {
      out.push_back(text[i]);
    }
  }
  return out;
}

std::map<std::string, std::string> Query(const std::string& query) {
  std::map<std::string, std::string> out;
  size_t start = 0;
  while (start < query.size()) {
    size_t end = query.find('&', start);
    if (end == std::string::npos) {
      end = query.size();
    }
    std::string pair = query.substr(start, end - start);
    size_t eq = pair.find('=');
    if (eq != std::string::npos) {
      out[pair.substr(0, eq)] = Decode(pair.substr(eq + 1));
    }
    start = end + 1;
  }
  return out;
}

std::string QueryEscape(const std::string& text) {
  static const char* digits = "0123456789ABCDEF";
  std::string out;
  for (unsigned char c : text) {
    if ((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') ||
        c == '-' || c == '_' || c == '.' || c == '~') {
      out.push_back(char(c));
    } else {
      out.push_back('%');
      out.push_back(digits[c >> 4]);
      out.push_back(digits[c & 15]);
    }
  }
  return out;
}

std::string JsonString(const std::string& text) {
  std::string out = "\"";
  for (char c : text) {
    if (c == '"' || c == '\\') {
      out.push_back('\\');
      out.push_back(c);
    } else if (static_cast<unsigned char>(c) < 0x20) {
      char escaped[8];
      snprintf(escaped, sizeof(escaped), "\\u%04x", static_cast<unsigned char>(c));
      out += escaped;
    } else {
      out.push_back(c);
    }
  }
  return out + "\"";
}

std::string ReadFileText(const std::wstring& path) {
  std::lock_guard<std::mutex> lock(gFileLock);
  std::string out;
  FILE* file = _wfopen(path.c_str(), L"rb");
  if (!file) {
    return out;
  }
  char buffer[4096];
  size_t read = 0;
  while ((read = fread(buffer, 1, sizeof(buffer), file)) > 0) {
    out.append(buffer, read);
  }
  fclose(file);
  return out;
}

bool WriteFileText(const std::wstring& path, const std::string& text) {
  std::lock_guard<std::mutex> lock(gFileLock);
  const std::wstring temporary = path + L".tmp";
  FILE* file = _wfopen(temporary.c_str(), L"wb");
  if (!file) {
    return false;
  }
  const bool written = fwrite(text.data(), 1, text.size(), file) == text.size();
  fclose(file);
  return written && MoveFileExW(temporary.c_str(), path.c_str(), MOVEFILE_REPLACE_EXISTING);
}

void Broadcast(int window, const std::string& json, int except = 0) {
  const std::string frame = "data: " + json + "\n\n";
  std::lock_guard<std::mutex> lock(gEventsLock);
  for (auto it = gEvents.begin(); it != gEvents.end();) {
    const bool wanted = (window == 0 || it->window == window) && it->window != except;
    if (wanted && send(it->socket, frame.data(), int(frame.size()), 0) == SOCKET_ERROR) {
      closesocket(it->socket);
      it = gEvents.erase(it);
    } else {
      ++it;
    }
  }
}

void QueueOrBroadcast(int window, const std::string& json) {
  const std::string frame = "data: " + json + "\n\n";
  std::lock_guard<std::mutex> lock(gEventsLock);
  bool delivered = false;
  for (auto it = gEvents.begin(); it != gEvents.end();) {
    if (it->window == window) {
      if (send(it->socket, frame.data(), int(frame.size()), 0) == SOCKET_ERROR) {
        closesocket(it->socket);
        it = gEvents.erase(it);
      } else {
        delivered = true;
        ++it;
      }
    } else {
      ++it;
    }
  }
  if (!delivered && gPendingEvents.size() < 64) {
    gPendingEvents.emplace_back(window, json);
  }
}

Window* WindowById(int id) {
  auto it = gWindows.find(id);
  return it == gWindows.end() ? nullptr : &it->second;
}

Window* WindowByHwnd(HWND hwnd) {
  for (auto& [id, window] : gWindows) {
    if (window.hwnd == hwnd) {
      return &window;
    }
  }
  return nullptr;
}

VgeView* PageView(const std::wstring& id) {
  auto it = gPages.find(id);
  return it == gPages.end() ? nullptr : it->second.view;
}

int Scaled(const Window& window, int css) {
  return MulDiv(css, GetDpiForWindow(window.hwnd), 96);
}

bool IsWaitingFirstContent(const Window& window) {
  if (window.home || window.shown.empty()) {
    return false;
  }
  auto activeIt = gPages.find(window.shown);
  return activeIt != gPages.end() && activeIt->second.origin &&
         activeIt->second.origin->window == window.id &&
         activeIt->second.origin->awaitingFirstContent.load(std::memory_order_relaxed);
}

bool IsShellCovering(const Window& window) {
  return window.home || window.overlay || IsWaitingFirstContent(window);
}

void Layout(Window& window) {
  RECT client = {};
  GetClientRect(window.hwnd, &client);
  const int bar = window.fullscreen && !window.home ? 0 : Scaled(window, window.topBarHeight);
  const int width = client.right;
  const bool waitingSparePaint = IsWaitingFirstContent(window);
  const bool covering = window.home || window.overlay || waitingSparePaint;
  const int sbPx = (!window.home && !window.fullscreen && window.sidebarWidth > 0)
                       ? (std::min)((std::max)(Scaled(window, window.sidebarWidth), Scaled(window, 44)),
                                    (std::max)(0, width - Scaled(window, 240)))
                       : 0;
  const int dtPx = (!window.home && !window.fullscreen && window.devtoolsWidth > 0)
                       ? (std::min)((std::max)(Scaled(window, window.devtoolsWidth), Scaled(window, 260)),
                                    (std::max)(0, width - sbPx - Scaled(window, 240)))
                       : 0;
  const int pageWidth = (std::max)(1, width - sbPx - dtPx);
  auto activeIt = (!window.home && !window.shown.empty()) ? gPages.find(window.shown) : gPages.end();
  auto splitIt = (!window.home && !window.domFullscreen && !window.splitTab.empty() && window.splitTab != window.shown)
                     ? gPages.find(window.splitTab)
                     : gPages.end();
  const bool splitIsFs = window.domFullscreen && !window.domFullscreenTab.empty() &&
                         window.domFullscreenTab == window.splitTab && window.splitTab != window.shown;
  if (splitIsFs) {
    activeIt = gPages.find(window.splitTab);
    splitIt = gPages.end();
  }
  const bool hasPrimary = activeIt != gPages.end() && activeIt->second.origin->window == window.id;
  const bool hasSplit = hasPrimary && splitIt != gPages.end() && splitIt->second.origin->window == window.id;
  const int divPx = hasSplit ? Scaled(window, 8) : 0;
  const int minPane = hasSplit ? (std::min)(Scaled(window, 220), (std::max)(1, (pageWidth - divPx) / 2)) : 0;
  const int leftW = hasSplit
                        ? std::clamp(int(std::round((pageWidth - divPx) * window.splitRatio)), minPane,
                                     (std::max)(minPane, pageWidth - divPx - minPane))
                        : pageWidth;
  const int rightX = sbPx + leftW + divPx;
  const int rightW = hasSplit ? (std::max)(1, pageWidth - leftW - divPx) : 0;

  const bool fullHeightShell = covering || dtPx > 0 || sbPx > 0 || hasSplit;

  if (hasPrimary) {
    vge_view_set_bounds(activeIt->second.view, sbPx, bar, leftW, client.bottom - bar);
    vge_view_set_hidden(activeIt->second.view, false);
    if (!fullHeightShell) {
      vge_view_raise(activeIt->second.view);
    }
  }
  if (hasSplit) {
    vge_view_set_bounds(splitIt->second.view, rightX, bar, rightW, client.bottom - bar);
    vge_view_set_hidden(splitIt->second.view, false);
  }
  if (window.shell) {
    vge_view_set_bounds(window.shell, 0, 0, width, fullHeightShell ? client.bottom : bar);
    vge_view_set_hidden(window.shell, bar == 0 && !fullHeightShell);
    if (HWND shellHwnd = static_cast<HWND>(vge_view_native_window(window.shell))) {
      const bool useRegion = !window.home && !waitingSparePaint &&
                             ((window.overlay && window.hasOverlayRect) ||
                              (!window.overlay && (dtPx > 0 || sbPx > 0 || hasSplit)));
      if (useRegion) {
        HRGN rgn = CreateRectRgn(0, 0, width, bar);
        if (sbPx > 0) {
          HRGN sbRgn = CreateRectRgn(0, bar, sbPx, client.bottom);
          CombineRgn(rgn, rgn, sbRgn, RGN_OR);
          DeleteObject(sbRgn);
        }
        if (hasSplit) {
          HRGN divRgn = CreateRectRgn(sbPx + leftW, bar, rightX, client.bottom);
          CombineRgn(rgn, rgn, divRgn, RGN_OR);
          DeleteObject(divRgn);
          const int midY = bar + (client.bottom - bar) / 2;
          const int pillHalfW = Scaled(window, 15);
          const int pillHalfH = Scaled(window, 30);
          HRGN pillRgn = CreateRoundRectRgn(sbPx + leftW + divPx / 2 - pillHalfW, midY - pillHalfH,
                                            sbPx + leftW + divPx / 2 + pillHalfW, midY + pillHalfH,
                                            Scaled(window, 16), Scaled(window, 16));
          CombineRgn(rgn, rgn, pillRgn, RGN_OR);
          DeleteObject(pillRgn);
        }
        if (dtPx > 0) {
          HRGN dtRgn = CreateRectRgn(sbPx + pageWidth, bar, width, client.bottom);
          CombineRgn(rgn, rgn, dtRgn, RGN_OR);
          DeleteObject(dtRgn);
        }
        if (window.overlay && window.hasOverlayRect) {
          const int mx = Scaled(window, window.overlayCssRect.left);
          const int my = Scaled(window, window.overlayCssRect.top);
          const int mw = Scaled(window, window.overlayCssRect.right);
          const int mh = Scaled(window, window.overlayCssRect.bottom);
          const int rad = Scaled(window, 12);
          HRGN menuRgn = (mx <= 0)
                             ? CreateRectRgn(mx, my, mx + mw + 1, my + mh + 1)
                             : CreateRoundRectRgn(mx, my, mx + mw + 1, my + mh + 1, rad * 2, rad * 2);
          CombineRgn(rgn, rgn, menuRgn, RGN_OR);
          DeleteObject(menuRgn);
        }
        SetWindowRgn(shellHwnd, rgn, TRUE);
      } else {
        SetWindowRgn(shellHwnd, nullptr, TRUE);
      }
    }
    if (fullHeightShell) {
      if (HWND shellHwnd = static_cast<HWND>(vge_view_native_window(window.shell))) {
        SetWindowPos(shellHwnd, HWND_TOP, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
      }
      vge_view_raise(window.shell);
    }
  }
  if (window.glanceView) {
    const int gx = Scaled(window, window.glanceCssRect.left);
    const int gy = Scaled(window, window.glanceCssRect.top);
    const int gw = (std::max)(1, Scaled(window, window.glanceCssRect.right));
    const int gh = (std::max)(1, Scaled(window, window.glanceCssRect.bottom));
    const bool hideGlance = window.home || window.fullscreen || window.overlay;
    vge_view_set_bounds(window.glanceView, gx, gy, gw, gh);
    vge_view_set_hidden(window.glanceView, hideGlance);
    if (!hideGlance) {
      if (HWND glanceHwnd = static_cast<HWND>(vge_view_native_window(window.glanceView))) {
        SetWindowPos(glanceHwnd, HWND_TOP, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
      }
      vge_view_raise(window.glanceView);
    }
  }
  const std::wstring& visiblePrimary = splitIsFs ? window.splitTab : window.shown;
  for (auto& [id, page] : gPages) {
    if (page.origin->window != window.id) {
      continue;
    }
    if (!window.home && (id == visiblePrimary || (hasSplit && id == window.splitTab))) {
      continue;
    }
    vge_view_set_bounds(page.view, 0, bar, width, client.bottom - bar);
    vge_view_set_hidden(page.view, true);
  }
  if (auto sp = gSpareViews.find(window.id); sp != gSpareViews.end() && sp->second.view) {
    vge_view_set_bounds(sp->second.view, -width - 1, -client.bottom - 1, width, client.bottom - bar);
    if (sp->second.origin && sp->second.origin->ready.load(std::memory_order_relaxed)) {
      vge_view_set_hidden(sp->second.view, true);
    }
  }
}

void SetFullscreen(Window& window, bool enabled) {
  if (window.fullscreen == enabled) {
    return;
  }
  if (enabled) {
    GetWindowPlacement(window.hwnd, &window.placement);
    MONITORINFO monitor = {sizeof(monitor)};
    GetMonitorInfoW(MonitorFromWindow(window.hwnd, MONITOR_DEFAULTTONEAREST), &monitor);
    window.fullscreen = true;
    if (IsZoomed(window.hwnd)) {
      ShowWindow(window.hwnd, SW_RESTORE);
    }
    SetWindowPos(window.hwnd, HWND_TOP, monitor.rcMonitor.left, monitor.rcMonitor.top,
                 monitor.rcMonitor.right - monitor.rcMonitor.left,
                 monitor.rcMonitor.bottom - monitor.rcMonitor.top,
                 SWP_FRAMECHANGED | SWP_NOOWNERZORDER);
  } else {
    window.fullscreen = false;
    SetWindowPlacement(window.hwnd, &window.placement);
    SetWindowPos(window.hwnd, nullptr, 0, 0, 0, 0,
                 SWP_FRAMECHANGED | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER |
                     SWP_NOOWNERZORDER);
  }
  Layout(window);
  Broadcast(window.id, std::string("{\"type\":\"fullscreen\",\"value\":") +
                           (window.fullscreen ? "true" : "false") + "}");
}

void ToggleFullscreen(Window& window) {
  if (window.fullscreen) {
    window.userFullscreen = false;
    window.domFullscreen = false;
    window.domFullscreenTab.clear();
    SetFullscreen(window, false);
  } else {
    window.userFullscreen = true;
    SetFullscreen(window, true);
  }
}

std::wstring OriginTab(const Origin* origin) {
  std::lock_guard<std::mutex> lock(gOriginLock);
  return origin ? origin->tab : std::wstring();
}

void SetOriginTab(Origin* origin, const std::wstring& tab) {
  if (!origin) return;
  std::lock_guard<std::mutex> lock(gOriginLock);
  origin->tab = tab;
}

bool IsSpareTab(const std::wstring& tab) {
  return tab.rfind(L"__spare__", 0) == 0;
}

std::string TabField(const Origin* origin) {
  return "\"tab\":" + JsonString(Narrow(OriginTab(origin)));
}

void OnState(void* user, const VgeViewState* state) {
  auto* origin = static_cast<Origin*>(user);
  const std::wstring tab = OriginTab(origin);
  if (IsSpareTab(tab)) {
    return;
  }
  origin->hasContent.store(state->has_content != 0, std::memory_order_relaxed);
  const std::string curUrl = state->url ? state->url : "";
  const bool isBlank = curUrl.empty() || curUrl == "about:blank";
  const bool hasErr = state->error && state->error[0] != '\0';
  if (origin->awaitingFirstContent.load(std::memory_order_relaxed) &&
      ((!isBlank && (state->has_content || !state->loading)) || hasErr)) {
    origin->awaitingFirstContent.store(false, std::memory_order_relaxed);
    UiTask task;
    task.kind = UiTask::Kind::LayoutWindow;
    task.windowId = origin->window;
    PostUiTask(std::move(task));
  }
  if (!gNavTracePath.empty()) {
    NavTrace(state->has_content ? "state_has_content" : (state->loading ? "state_loading" : "state_idle"),
             Narrow(tab),
             "\"url\":" + JsonString(state->url ? state->url : "") +
                 ",\"loading\":" + (state->loading ? "true" : "false") +
                 ",\"hasContent\":" + (state->has_content ? "true" : "false"));
  }
  char zoom[32];
  snprintf(zoom, sizeof(zoom), "%.4f", state->zoom);
  const std::string error = state->error ? state->error : "";
  Broadcast(origin->window, "{\"type\":\"state\",\"tab\":" + JsonString(Narrow(tab)) + ",\"url\":" +
                                JsonString(state->url) + ",\"title\":" + JsonString(state->title) +
                                ",\"canGoBack\":" + (state->can_go_back ? "true" : "false") +
                                ",\"canGoForward\":" + (state->can_go_forward ? "true" : "false") +
                                ",\"loading\":" + (state->loading ? "true" : "false") +
                                ",\"error\":" + JsonString(error) +
                                ",\"hasContent\":" + (state->has_content ? "true" : "false") +
                                ",\"audible\":" + (state->audible ? "true" : "false") +
                                ",\"mediaPlaying\":" + (state->media_playing ? "true" : "false") +
                                ",\"zoom\":" + zoom + "}");
  gCdp.NotifyTargetUpdated(Narrow(tab), curUrl, state->title ? state->title : "");
}

void OnCdpMessage(void* user, const char* utf8Json) {
  if (!user || !utf8Json) return;
  auto* origin = static_cast<Origin*>(user);
  const std::wstring tab = OriginTab(origin);
  if (IsSpareTab(tab)) return;
  gCdp.OnTargetCdpMessage(Narrow(tab), utf8Json);
}

void CaptureActiveTabSnapshot(Window& window, const std::wstring& tabId);

void OnCommand(void* user, const char* name) {
  auto* origin = static_cast<Origin*>(user);
  const std::wstring tab = OriginTab(origin);
  if (IsSpareTab(tab)) {
    return;
  }
  Window* window = WindowById(origin->window);
  if (!window) {
    return;
  }
  const std::string command = name;
  if (tab == L"__glance__") {
    if (command == "stop" || command == "closeTab") {
      Broadcast(window->id, "{\"type\":\"command\",\"tab\":\"\",\"command\":\"closeGlance\"}");
      return;
    }
    if (command == "reload" || command == "reloadBypassingCache" || command == "back" || command == "forward") {
      if (window->glanceView) {
        vge_view_command(window->glanceView, name);
      }
      return;
    }
    if (command == "devtools" || command == "find" || command == "findNext" || command == "findPrevious") {
      return;
    }
  }
  if (command.rfind("permitUnload:", 0) == 0) {
    const std::string rest = command.substr(13);
    const size_t sep = rest.rfind(':');
    if (sep != std::string::npos) {
      ResolvePermitUnload(rest.substr(0, sep), rest.substr(sep + 1) != "0");
    }
    return;
  }
  if (command.rfind("permissionPrompt:", 0) == 0) {
    const std::string rest = command.substr(17);
    const size_t p1 = rest.find('|');
    const size_t p2 = p1 != std::string::npos ? rest.find('|', p1 + 1) : std::string::npos;
    if (p1 != std::string::npos && p2 != std::string::npos) {
      const std::string reqId = rest.substr(0, p1);
      const std::string permType = rest.substr(p1 + 1, p2 - p1 - 1);
      const std::string originStr = rest.substr(p2 + 1);
      vge_view_set_focus(window->shell);
      Broadcast(window->id,
                "{\"type\":\"permissionPrompt\",\"tab\":" + JsonString(Narrow(tab)) +
                ",\"reqId\":" + JsonString(reqId) +
                ",\"permission\":" + JsonString(permType) +
                ",\"origin\":" + JsonString(originStr) + "}");
    }
    return;
  }
  if (IsFocusCommand(command)) {
    vge_view_set_focus(window->shell);
  }
  if (command == "mruNextTab" || command == "mruPreviousTab") {
    CaptureActiveTabSnapshot(*window, window->shown);
    SetTimer(window->hwnd, kMruCtrlTimerId, 30, nullptr);
  }
  if (command == "fullscreen") {
    ToggleFullscreen(*window);
    return;
  }
  if (command == "domFullscreenEnter") {
    if (!tab.empty() && (window->shown == tab || window->splitTab == tab)) {
      window->domFullscreen = true;
      window->domFullscreenTab = tab;
      SetFullscreen(*window, true);
    }
    return;
  }
  if (command == "domFullscreenExit") {
    window->domFullscreen = false;
    window->domFullscreenTab.clear();
    if (!window->userFullscreen) {
      SetFullscreen(*window, false);
    }
    return;
  }
  if (tab.empty() && IsPageCommand(command)) {
    if (!window->home) {
      vge_view_command(PageView(window->shown), name);
    }
    return;
  }
  Broadcast(window->id, "{\"type\":\"command\",\"tab\":" + JsonString(Narrow(tab)) +
                            ",\"command\":" + JsonString(command) + "}");
}

void OnOpenUrl(void* user, const char* url, int disposition) {
  if (!url || !IsAllowedNavigationUrl(url, /*allowFile=*/false)) {
    return;
  }
  auto* origin = static_cast<Origin*>(user);
  const std::wstring tab = OriginTab(origin);
  if (IsSpareTab(tab)) {
    return;
  }
  const char* kind = disposition == VGE_OPEN_BACKGROUND ? "background"
                     : disposition == VGE_OPEN_WINDOW   ? "window"
                     : disposition == VGE_OPEN_GLANCE   ? "glance"
                                                        : "foreground";
  Broadcast(origin->window, "{\"type\":\"openTab\",\"tab\":" + JsonString(Narrow(tab)) +
                                ",\"url\":" + JsonString(url) + ",\"disposition\":\"" + kind + "\"}");
}

void OnFindResult(void* user, int found, int current, int total) {
  auto* origin = static_cast<Origin*>(user);
  const std::wstring tab = OriginTab(origin);
  if (IsSpareTab(tab)) {
    return;
  }
  Broadcast(origin->window, "{\"type\":\"findResult\",\"tab\":" + JsonString(Narrow(tab)) +
                                ",\"found\":" + (found ? "true" : "false") + ",\"current\":" +
                                std::to_string(current) + ",\"total\":" + std::to_string(total) +
                                "}");
}

void OnResponsive(void* user, int responding) {
  auto* origin = static_cast<Origin*>(user);
  const std::wstring tab = OriginTab(origin);
  if (IsSpareTab(tab)) {
    return;
  }
  Broadcast(origin->window, std::string("{\"type\":\"") + (responding ? "responding" : "hung") +
                                "\",\"tab\":" + JsonString(Narrow(tab)) + "}");
}

void OnHistory(void* user, const VgeHistoryEntry* entries, int count, int current) {
  auto* origin = static_cast<Origin*>(user);
  const std::wstring tab = OriginTab(origin);
  if (IsSpareTab(tab)) {
    return;
  }
  std::string json = "{\"type\":\"history\",\"tab\":" + JsonString(Narrow(tab)) + ",\"current\":" +
                     std::to_string(current) + ",\"entries\":[";
  for (int i = 0; i < count; ++i) {
    json += (i ? ",{\"title\":" : "{\"title\":") + JsonString(entries[i].title) +
            ",\"url\":" + JsonString(entries[i].url) + "}";
  }
  Broadcast(origin->window, json + "]}");
}

void OnDownload(void* user, const VgeDownloadRequest* req) {
  if (!req || !req->url) {
    return;
  }
  const bool isLocal = strncmp(req->url, "local:", 6) == 0;
  if (!isLocal && !IsAllowedNavigationUrl(req->url, /*allowFile=*/false)) {
    return;
  }
  auto* origin = static_cast<Origin*>(user);
  const std::wstring tab = OriginTab(origin);
  if (IsSpareTab(tab)) {
    return;
  }
  mb_dl::DownloadStartRequest dl;
  dl.url = req->url;
  dl.filename = req->filename ? req->filename : "";
  dl.mime = req->mime ? req->mime : "";
  dl.cookies = req->cookies ? req->cookies : "";
  dl.referer = req->referer ? req->referer : "";
  dl.windowId = origin->window;
  if (auto it = gPages.find(tab); it != gPages.end()) {
    dl.identityId = it->second.identity;
    dl.isPrivate = !it->second.persistent;
  }
  if (Window* win = WindowById(origin->window)) {
    if (win->isPrivate) dl.isPrivate = true;
    if (dl.identityId.empty()) dl.identityId = win->identity;
  }
  gDownloads.StartDownload(dl);
}

void OnContextMenu(void* user, const char* rawJson) {
  if (!rawJson || !*rawJson) {
    return;
  }
  auto* origin = static_cast<Origin*>(user);
  const std::wstring tab = OriginTab(origin);
  if (IsSpareTab(tab)) {
    return;
  }
  Window* window = WindowById(origin->window);
  if (!window || !window->hwnd) {
    return;
  }
  POINT pt = {};
  GetCursorPos(&pt);
  ScreenToClient(window->hwnd, &pt);
  const UINT dpi = GetDpiForWindow(window->hwnd);
  const int cssX = MulDiv(pt.x, 96, dpi ? dpi : 96);
  const int cssY = MulDiv(pt.y, 96, dpi ? dpi : 96);
  mb_import::JsonValue v;
  if (!mb_import::JsonParser(rawJson).Parse(v) || v.kind != mb_import::JsonValue::Object) {
    return;
  }
  std::string linkUrl = v.Str("linkUrl");
  if (!linkUrl.empty() && !IsAllowedNavigationUrl(linkUrl, false)) {
    linkUrl.clear();
  }
  std::string imageUrl = v.Str("imageUrl");
  if (!imageUrl.empty() && !IsAllowedNavigationUrl(imageUrl, false)) {
    imageUrl.clear();
  }
  const std::string selection = v.Str("selection");
  bool editable = false;
  if (const auto* ev = v.Get("editable"); ev && ev->kind == mb_import::JsonValue::Bool) {
    editable = ev->flag;
  }
  std::string msg = "{\"type\":\"contextMenu\",\"tab\":" + JsonString(Narrow(tab)) +
                    ",\"x\":" + std::to_string(cssX) +
                    ",\"y\":" + std::to_string(cssY) +
                    ",\"linkUrl\":" + JsonString(linkUrl) +
                    ",\"imageUrl\":" + JsonString(imageUrl) +
                    ",\"selection\":" + JsonString(selection) +
                    ",\"editable\":" + (editable ? "true}" : "false}");
  Broadcast(origin->window, msg);
}

HWND gMessageWindow = nullptr;

void PostUiTask(UiTask task) {
  {
    std::lock_guard<std::mutex> lock(gUiTasksLock);
    gUiTasks.push_back(std::move(task));
  }
  if (gMessageWindow) {
    PostMessageW(gMessageWindow, kDrainUiTasksMessage, 0, 0);
  }
}

void OnPageExited(void* user, uint32_t code) {
  auto* origin = static_cast<Origin*>(user);
  origin->exited.store(true, std::memory_order_relaxed);
  const std::wstring tab = OriginTab(origin);
  NavTrace("page_exited", Narrow(tab), "\"code\":" + std::to_string(code));
  if (IsSpareTab(tab)) {
    UiTask task;
    task.kind = UiTask::Kind::DestroySpare;
    task.windowId = origin->window;
    task.spareOrigin = origin;
    PostUiTask(std::move(task));
    return;
  }
  Broadcast(origin->window, "{\"type\":\"crashed\",\"tab\":" + JsonString(Narrow(tab)) +
                                ",\"code\":" + std::to_string(code) + "}");
  UiTask task;
  task.kind = UiTask::Kind::DestroyPage;
  task.pageId = tab;
  PostUiTask(std::move(task));
}

void StartShell(Window& window);

void OnShellExited(void* user, uint32_t code) {
  auto* origin = static_cast<Origin*>(user);
  wchar_t local[MAX_PATH] = {};
  if (GetEnvironmentVariableW(L"LOCALAPPDATA", local, MAX_PATH) > 0) {
    std::wstring logPath = std::wstring(local) + L"\\Megabrowser\\shell-exit.log";
    HANDLE f = CreateFileW(logPath.c_str(), FILE_APPEND_DATA, FILE_SHARE_READ | FILE_SHARE_WRITE,
                           nullptr, OPEN_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (f != INVALID_HANDLE_VALUE) {
      char buf[128];
      int n = snprintf(buf, sizeof(buf), "window=%d exit_code=0x%08X (%u)\r\n", origin->window, code, code);
      DWORD written = 0;
      if (n > 0) WriteFile(f, buf, static_cast<DWORD>(n), &written, nullptr);
      CloseHandle(f);
    }
  }
  UiTask task;
  task.kind = UiTask::Kind::RestartShell;
  task.windowId = origin->window;
  PostUiTask(std::move(task));
}

void DestroyPage(const std::wstring& id, bool notifyCdp = true) {
  auto it = gPages.find(id);
  if (it == gPages.end()) {
    return;
  }
  NavTrace("destroy_page", Narrow(id));
  if (Window* window = WindowById(it->second.origin->window)) {
    if (window->shown == id) {
      window->shown.clear();
    }
    if (window->splitTab == id) {
      window->splitTab.clear();
    }
  }
  vge_view_destroy(it->second.view);
  gPages.erase(it);
  if (notifyCdp) {
    gCdp.NotifyTargetDestroyed(Narrow(id));
  }
}

std::wstring ShellProfile(const Window& window) {
  return gProfiles + (window.id == 1 ? L"\\shell" : L"\\shell-" + std::to_wstring(window.id));
}

void StartShell(Window& window) {
  if (window.shell) {
    vge_view_destroy(window.shell);
  }
  window.origin = std::make_unique<Origin>(window.id, L"");
  VgeViewCallbacks callbacks = {};
  callbacks.user = window.origin.get();
  callbacks.command = OnCommand;
  callbacks.exited = OnShellExited;
  const std::string url = Narrow(window.shellUrl);
  const std::wstring profile = ShellProfile(window);
  VgeViewSettings settings = {window.hwnd, url.c_str(), profile.c_str(), 0, 0, 0, 0,
                              VGE_VIEW_SHELL | VGE_VIEW_NO_BRIDGE};
  // Pass session token via ephemeral child environment (never on CLI/URL).
  SetEnvironmentVariableW(L"VGE_HOST_TOKEN", Widen(gToken).c_str());
  window.shell = vge_view_create(&settings, &callbacks);
  SetEnvironmentVariableW(L"VGE_HOST_TOKEN", nullptr);
  Layout(window);
}

void OnPageReady(void* user) {
  auto* origin = static_cast<Origin*>(user);
  origin->ready.store(true, std::memory_order_relaxed);
  const std::wstring tab = OriginTab(origin);
  NavTrace(IsSpareTab(tab) ? "spare_ready" : "view_ready", Narrow(tab));
  UiTask task;
  task.kind = UiTask::Kind::LayoutWindow;
  task.windowId = origin->window;
  PostUiTask(std::move(task));
}

void StartPage(Window& window, const std::wstring& id, const std::string& url,
               const std::string& identity, bool persistent, const std::wstring& profile) {
  if (!IsAllowedNavigationUrl(url, /*allowFile=*/true)) {
    return;
  }
  Page page;
  page.origin = std::make_unique<Origin>(window.id, id);
  page.identity = identity;
  page.persistent = persistent;
  VgeViewCallbacks callbacks = {};
  callbacks.user = page.origin.get();
  callbacks.ready = OnPageReady;
  callbacks.state = OnState;
  callbacks.command = OnCommand;
  callbacks.open_url = OnOpenUrl;
  callbacks.find_result = OnFindResult;
  callbacks.history = OnHistory;
  callbacks.download = OnDownload;
  callbacks.context_menu = OnContextMenu;
  callbacks.responsive = OnResponsive;
  callbacks.exited = OnPageExited;
  callbacks.cdp_message = OnCdpMessage;
  VgeViewSettings settings = {window.hwnd, url.c_str(), profile.empty() ? nullptr : profile.c_str(),
                              0, 0, 0, 0, VGE_VIEW_NO_BRIDGE};
  page.view = vge_view_create(&settings, &callbacks);
  if (page.view) {
    const std::string bindCmd =
        "{\"id\":0,\"method\":\"MB.bindTarget\",\"params\":{\"targetId\":" +
        mb_cdp::JsonEscape(Narrow(id)) + "}}";
    vge_view_cdp_send(page.view, bindCmd.c_str());
    gPages[id] = std::move(page);
    gCdp.NotifyTargetCreated(Narrow(id), url, "", window.id);
  }
}

std::wstring ProfileFor(Window& window, const std::string& identity, bool persistent);

void DestroySpareView(int windowId, const Origin* expectedOrigin = nullptr) {
  auto it = gSpareViews.find(windowId);
  if (it == gSpareViews.end()) {
    return;
  }
  if (expectedOrigin && it->second.origin.get() != expectedOrigin) {
    return;
  }
  if (it->second.view) {
    vge_view_destroy(it->second.view);
  }
  gSpareViews.erase(it);
}

bool IsOobeCompleted() {
  const std::string text = ReadFileText(gStateFile);
  return text.find("\"oobeCompleted\":true") != std::string::npos ||
         text.find("\"oobeCompleted\": true") != std::string::npos;
}

std::string NormalizeSupportedLang(std::string raw) {
  while (!raw.empty() && (raw.front() == ' ' || raw.front() == '\t' || raw.front() == '\r' || raw.front() == '\n')) {
    raw.erase(raw.begin());
  }
  while (!raw.empty() && (raw.back() == ' ' || raw.back() == '\t' || raw.back() == '\r' || raw.back() == '\n')) {
    raw.pop_back();
  }
  raw = mb_actions::ToLowerAscii(raw);
  if (raw.rfind("ru", 0) == 0) return "ru";
  if (raw.rfind("en", 0) == 0) return "en";
  return {};
}

std::string ExtractJsonStringValue(const std::string& json, const std::string& key) {
  const std::string needle = "\"" + key + "\"";
  size_t pos = json.find(needle);
  if (pos == std::string::npos) return {};
  pos = json.find(':', pos + needle.size());
  if (pos == std::string::npos) return {};
  ++pos;
  while (pos < json.size() && (json[pos] == ' ' || json[pos] == '\t' || json[pos] == '\r' || json[pos] == '\n')) {
    ++pos;
  }
  if (pos >= json.size() || json[pos] != '"') return {};
  ++pos;
  std::string out;
  while (pos < json.size() && json[pos] != '"') {
    if (json[pos] == '\\' && pos + 1 < json.size()) {
      ++pos;
    }
    out.push_back(json[pos++]);
  }
  return out;
}

std::string ReadInstallerLang() {
  if (gInstallerLangFile.empty()) return {};
  return NormalizeSupportedLang(ReadFileText(gInstallerLangFile));
}

std::string ResolveInitialLang() {
  const std::string state = ReadFileText(gStateFile);
  const std::string saved = NormalizeSupportedLang(ExtractJsonStringValue(state, "locale"));
  if (!saved.empty()) return saved;
  return ReadInstallerLang();
}

bool IsSystemDarkTheme() {
  DWORD lightTheme = 0;
  DWORD size = sizeof(lightTheme);
  if (RegGetValueW(HKEY_CURRENT_USER,
                   L"Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize",
                   L"AppsUseLightTheme", RRF_RT_REG_DWORD, nullptr, &lightTheme, &size) == ERROR_SUCCESS) {
    return lightTheme == 0;
  }
  return true;
}

bool ResolveThemeIsDark(const std::string& stateJson) {
  const std::string theme = mb_actions::ToLowerAscii(ExtractJsonStringValue(stateJson, "theme"));
  if (theme == "light") return false;
  if (theme == "dark") return true;
  return IsSystemDarkTheme();
}

void ApplyThemeBrush(bool isDark) {
  const COLORREF bgColor = isDark ? RGB(19, 19, 26) : RGB(246, 246, 249);
  HBRUSH nextBrush = CreateSolidBrush(bgColor);
  HBRUSH oldBrush = gThemeBgBrush;
  gThemeBgBrush = nextBrush;
  gIsDarkTheme.store(isDark, std::memory_order_relaxed);
  const BOOL darkAttr = isDark ? TRUE : FALSE;
  std::vector<HWND> hwnds;
  {
    std::lock_guard<std::mutex> lock(gWindowHwndsLock);
    for (const auto& [wid, hwnd] : gWindowHwnds) {
      if (hwnd && IsWindow(hwnd)) hwnds.push_back(hwnd);
    }
  }
  for (HWND hwnd : hwnds) {
    SetClassLongPtrW(hwnd, GCLP_HBRBACKGROUND, reinterpret_cast<LONG_PTR>(nextBrush));
    DwmSetWindowAttribute(hwnd, 20, &darkAttr, sizeof(darkAttr));
    InvalidateRect(hwnd, nullptr, TRUE);
  }
  if (oldBrush) DeleteObject(oldBrush);
}

void ClampWindowRectToWorkArea(int& x, int& y, int& w, int& h, HWND anchor) {
  w = 1440;
  h = 900;
  const bool explicitPos = (x != CW_USEDEFAULT && y != CW_USEDEFAULT);
  HMONITOR mon = nullptr;
  if (explicitPos) {
    POINT pt = {x, y};
    mon = MonitorFromPoint(pt, MONITOR_DEFAULTTONEAREST);
  } else if (anchor && IsWindow(anchor)) {
    mon = MonitorFromWindow(anchor, MONITOR_DEFAULTTONEAREST);
  } else {
    POINT origin = {0, 0};
    mon = MonitorFromPoint(origin, MONITOR_DEFAULTTOPRIMARY);
  }
  MONITORINFO mi = {sizeof(mi)};
  if (!GetMonitorInfoW(mon, &mi)) {
    return;
  }
  const int workW = (std::max)(320, static_cast<int>(mi.rcWork.right - mi.rcWork.left));
  const int workH = (std::max)(240, static_cast<int>(mi.rcWork.bottom - mi.rcWork.top));
  w = (std::min)(w, workW);
  h = (std::min)(h, workH);
  if (!explicitPos) {
    if (anchor && IsWindow(anchor)) {
      RECT rect = {};
      GetWindowRect(anchor, &rect);
      x = rect.left + 32;
      y = rect.top + 32;
    } else {
      x = mi.rcWork.left + (workW - w) / 2;
      y = mi.rcWork.top + (workH - h) / 2;
    }
  }
  const int maxX = static_cast<int>(mi.rcWork.right) - w;
  const int maxY = static_cast<int>(mi.rcWork.bottom) - h;
  x = std::clamp(x, static_cast<int>(mi.rcWork.left), (std::max)(static_cast<int>(mi.rcWork.left), maxX));
  y = std::clamp(y, static_cast<int>(mi.rcWork.top), (std::max)(static_cast<int>(mi.rcWork.top), maxY));
}

bool CaptureTabFrame(Window& window, VgeView* view, mb_snapshots::CapturedFrame& out) {
  if (!window.hwnd || !view) return false;
  HWND pageHwnd = static_cast<HWND>(vge_view_native_window(view));
  const int bar = window.fullscreen ? 0 : Scaled(window, window.topBarHeight);
  const int sbPx = (!window.home && !window.fullscreen && window.sidebarWidth > 0)
                       ? Scaled(window, window.sidebarWidth)
                       : 0;
  const int dtPx = (!window.home && !window.fullscreen && window.devtoolsWidth > 0)
                       ? Scaled(window, window.devtoolsWidth)
                       : 0;
  if (mb_snapshots::CaptureViewportFrame(window.hwnd, pageHwnd, bar, out, sbPx, dtPx)) {
    return true;
  }
  HWND grabHwnd = (pageHwnd && IsWindow(pageHwnd)) ? pageHwnd : window.hwnd;
  RECT rc = {};
  if (!GetClientRect(grabHwnd, &rc)) return false;
  const int w = rc.right - rc.left;
  const int h = rc.bottom - rc.top;
  if (w < 8 || h < 8) return false;
  HDC screenDc = GetDC(nullptr);
  if (!screenDc) return false;
  HDC memDc = CreateCompatibleDC(screenDc);
  BITMAPINFO bmi = {};
  bmi.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
  bmi.bmiHeader.biWidth = w;
  bmi.bmiHeader.biHeight = -h;
  bmi.bmiHeader.biPlanes = 1;
  bmi.bmiHeader.biBitCount = 32;
  bmi.bmiHeader.biCompression = BI_RGB;
  void* bits = nullptr;
  HBITMAP bmp = CreateDIBSection(memDc, &bmi, DIB_RGB_COLORS, &bits, nullptr, 0);
  if (bmp && bits) {
    HGDIOBJ old = SelectObject(memDc, bmp);
    const bool printed = PrintWindow(grabHwnd, memDc, PW_RENDERFULLCONTENT) != 0;
    if (!printed) {
      HDC srcDc = GetDC(grabHwnd);
      if (srcDc) {
        BitBlt(memDc, 0, 0, w, h, srcDc, 0, 0, SRCCOPY);
        ReleaseDC(grabHwnd, srcDc);
      }
    }
    SelectObject(memDc, old);
    out.width = w;
    out.height = h;
    out.bgra.resize(static_cast<size_t>(w) * static_cast<size_t>(h) * 4);
    memcpy(out.bgra.data(), bits, out.bgra.size());
  }
  if (bmp) DeleteObject(bmp);
  if (memDc) DeleteDC(memDc);
  ReleaseDC(nullptr, screenDc);
  return out.width > 0 && out.height > 0 && !out.bgra.empty();
}

void EnsureSpareView(Window& window) {
  if (gDisableSpareView || window.isPrivate || !window.home || !window.hwnd) {
    return;
  }
  if (!IsOobeCompleted()) {
    return;
  }
  const std::string ident = window.identity.empty() ? "default" : window.identity;
  if (_stricmp(ident.c_str(), "private") == 0) {
    DestroySpareView(window.id);
    return;
  }
  auto existing = gSpareViews.find(window.id);
  if (existing != gSpareViews.end()) {
    const bool alive = existing->second.view && existing->second.origin &&
                       !existing->second.origin->exited.load(std::memory_order_relaxed);
    if (alive && existing->second.identity == ident && existing->second.persistent) {
      return;
    }
    DestroySpareView(window.id);
  }
  const std::wstring prof = ProfileFor(window, ident, /*persistent=*/true);
  if (prof.empty()) {
    return;
  }
  RECT client = {};
  GetClientRect(window.hwnd, &client);
  const int bar = Scaled(window, kShellCssHeight);
  const int w = client.right > 0 ? client.right : 1440;
  const int h = client.bottom > bar ? client.bottom - bar : 800;

  Page page;
  page.origin = std::make_unique<Origin>(window.id, L"__spare__" + std::to_wstring(window.id));
  page.identity = ident;
  page.persistent = true;
  VgeViewCallbacks callbacks = {};
  callbacks.user = page.origin.get();
  callbacks.ready = OnPageReady;
  callbacks.state = OnState;
  callbacks.command = OnCommand;
  callbacks.open_url = OnOpenUrl;
  callbacks.find_result = OnFindResult;
  callbacks.history = OnHistory;
  callbacks.download = OnDownload;
  callbacks.context_menu = OnContextMenu;
  callbacks.responsive = OnResponsive;
  callbacks.exited = OnPageExited;
  callbacks.cdp_message = OnCdpMessage;
  VgeViewSettings settings = {window.hwnd, "about:blank", prof.c_str(), -w - 1, -h - 1, w, h, VGE_VIEW_NO_BRIDGE};
  page.view = vge_view_create(&settings, &callbacks);
  if (page.view) {
    // Keep off-screen & active until OnPageReady (widget-first-composite) so VgeFirstFrame
    // cannot be starved by active=0 and Place() never flashes about:blank into viewport.
    gSpareViews[window.id] = std::move(page);
    NavTrace("spare_create", "__spare__", "\"identity\":" + JsonString(ident));
  }
}

bool TryAdoptSpareView(Window& window, const std::wstring& id, const std::string& ident,
                       bool persistent, const std::string& url) {
  if (!IsAllowedNavigationUrl(url, /*allowFile=*/false)) {
    return false;
  }
  auto it = gSpareViews.find(window.id);
  if (it == gSpareViews.end() || !it->second.view || !it->second.origin) {
    return false;
  }
  if (it->second.origin->exited.load(std::memory_order_relaxed)) {
    DestroySpareView(window.id);
    return false;
  }
  if (it->second.identity != ident || it->second.persistent != persistent) {
    return false;
  }
  Page page = std::move(it->second);
  gSpareViews.erase(it);
  page.origin->hasContent.store(false, std::memory_order_relaxed);
  page.origin->awaitingFirstContent.store(true, std::memory_order_relaxed);
  SetOriginTab(page.origin.get(), id);
  VgeView* view = page.view;
  const std::string bindCmd =
      "{\"id\":0,\"method\":\"MB.bindTarget\",\"params\":{\"targetId\":" +
      mb_cdp::JsonEscape(Narrow(id)) + "}}";
  vge_view_cdp_send(view, bindCmd.c_str());
  gPages[id] = std::move(page);
  gCdp.NotifyTargetCreated(Narrow(id), url, "", window.id);
  NavTrace("view_adopt_spare", Narrow(id), "\"url\":" + JsonString(url));
  vge_view_load_url(view, url.c_str());
  return true;
}

std::wstring ProfileFor(Window& window, const std::string& identity, bool persistent) {
  if (!persistent || window.isPrivate) {
    if (window.privateProfileDir.empty()) {
      window.privateProfileDir = CreatePrivateProfileDir(window.id);
    }
    return window.privateProfileDir;
  }
  if (!IsValidIdentity(identity)) {
    return {};
  }
  const std::wstring candidate = gProfiles + L"\\" + Widen(identity);
  if (!IsPathStrictlyInside(candidate, gProfiles)) {
    return {};
  }
  return candidate;
}

Window& OpenWindow(bool private_, const std::string& open, int x = CW_USEDEFAULT, int y = CW_USEDEFAULT, const std::string& identity = "default", const std::string& lang = "");
void CloseWindow(Window& window);

void CaptureActiveTabSnapshot(Window& window, const std::wstring& tabId) {
  if (window.home || window.overlay || tabId.empty() || window.shown != tabId) {
    return;
  }
  auto it = gPages.find(tabId);
  if (it == gPages.end() || it->second.origin->window != window.id ||
      !it->second.origin->hasContent.load(std::memory_order_relaxed)) {
    return;
  }
  const int bar = window.fullscreen ? 0 : Scaled(window, window.topBarHeight);
  const int sbPx = (!window.home && !window.fullscreen && window.sidebarWidth > 0)
                       ? Scaled(window, window.sidebarWidth)
                       : 0;
  const int dtPx = (!window.home && !window.fullscreen && window.devtoolsWidth > 0)
                       ? Scaled(window, window.devtoolsWidth)
                       : 0;
  HWND pageHwnd = static_cast<HWND>(vge_view_native_window(it->second.view));
  mb_snapshots::CapturedFrame frame;
  if (!mb_snapshots::CaptureViewportFrame(window.hwnd, pageHwnd, bar, frame, sbPx, dtPx)) {
    return;
  }
  const bool isPriv = window.isPrivate || !it->second.persistent;
  gSnapshots.EnqueueCapture(window.id, Narrow(tabId), it->second.identity, isPriv, std::move(frame));
}

void Command(const std::string& path, const std::string& query) {
  auto args = Query(query);
  const std::wstring id = Widen(args["id"]);
  if (path == "/keymap-changed") {
    vge_bedrock_keymap_changed();
    return;
  }
  if (path == "/new-window") {
    const bool isPriv = args["private"] == "1";
    const std::string ident = (!isPriv && !args["identity"].empty() && IsValidIdentity(args["identity"]))
                                  ? args["identity"]
                                  : (isPriv ? "private" : "default");
    if (!isPriv && args["reuse"] == "1" && !args["open"].empty() && IsAllowedNavigationUrl(args["open"], /*allowFile=*/true)) {
      for (auto& [wid, win] : gWindows) {
        if (!win.isPrivate && win.hwnd && win.identity == ident) {
          std::string payload = "{\"type\":\"openTabInProfile\",\"url\":" + JsonString(args["open"]) +
                                ",\"identity\":" + JsonString(ident) + "}";
          Broadcast(wid, payload);
          ShowWindow(win.hwnd, SW_RESTORE);
          SetForegroundWindow(win.hwnd);
          return;
        }
      }
    }
    std::string extra;
    if (!args["open"].empty() && IsAllowedNavigationUrl(args["open"], /*allowFile=*/true)) {
      extra += "&open=" + QueryEscape(args["open"]);
    }
    if (!args["group"].empty() && IsValidIdentity(args["group"])) {
      extra += "&group=" + QueryEscape(args["group"]);
    }
    if (!isPriv && !ident.empty()) {
      extra += "&identity=" + QueryEscape(ident);
    }
    const int x = args["x"].empty() ? CW_USEDEFAULT : atoi(args["x"].c_str());
    const int y = args["y"].empty() ? CW_USEDEFAULT : atoi(args["y"].c_str());
    OpenWindow(isPriv, extra, x, y, ident, args["lang"]);
    return;
  }
  if (path == "/open-default-apps" || path == "/openDefaultAppsSettings") {
    ShellExecuteW(nullptr, L"open", L"ms-settings:defaultapps", nullptr, nullptr, SW_SHOWNORMAL);
    return;
  }
  if (path == "/detach-tab") {
    if (!IsAllowedNavigationUrl(args["url"], /*allowFile=*/true)) {
      return;
    }
    const int sourceWin = atoi(args["window"].c_str());
    const int sx = atoi(args["x"].c_str());
    const int sy = atoi(args["y"].c_str());
    const bool isPriv = args["private"] == "1";
    POINT pt = {sx, sy};
    for (auto& [wid, win] : gWindows) {
      if (wid == sourceWin || !win.hwnd || win.isPrivate != isPriv) continue;
      RECT rc = {};
      GetWindowRect(win.hwnd, &rc);
      const int stripH = Scaled(win, kShellCssHeight + 24);
      if (pt.x >= rc.left && pt.x <= rc.right && pt.y >= rc.top && pt.y <= rc.top + stripH) {
        std::string payload = "{\"type\":\"attachTab\",\"tab\":" + JsonString(args["id"]) +
                              ",\"url\":" + JsonString(args["url"]) +
                              ",\"title\":" + JsonString(args["title"]) +
                              ",\"identity\":" + JsonString(args["identity"]) + "}";
        Broadcast(wid, payload);
        SetForegroundWindow(win.hwnd);
        return;
      }
    }
    std::string extra = "&open=" + QueryEscape(args["url"]);
    std::string ident = isPriv ? "private" : "default";
    if (!isPriv && !args["identity"].empty() && IsValidIdentity(args["identity"])) {
      ident = args["identity"];
      extra += "&identity=" + QueryEscape(ident);
    }
    OpenWindow(isPriv, extra, sx - 120, sy - 22, ident);
    return;
  }
  const int reqWinId = atoi(args["window"].c_str());
  Window* found = WindowById(reqWinId);
  if (!found) {
    if (reqWinId > 0 || gWindows.empty()) {
      return;
    }
    found = &gWindows.begin()->second;
  }
  Window& window = *found;
  if (path == "/minimize") {
    ShowWindow(window.hwnd, SW_MINIMIZE);
    return;
  }
  if (path == "/maximize") {
    ShowWindow(window.hwnd, IsZoomed(window.hwnd) ? SW_RESTORE : SW_MAXIMIZE);
    return;
  }
  if (path == "/close" && id.empty()) {
    PostMessageW(window.hwnd, WM_CLOSE, 0, 0);
    return;
  }
  if (path == "/clear-identity") {
    const std::string ident = args["identity"];
    if (!IsValidIdentity(ident) || _stricmp(ident.c_str(), "shell") == 0 ||
        _strnicmp(ident.c_str(), "shell-", 6) == 0) {
      return;
    }
    std::vector<std::wstring> toClose;
    for (auto& [pid, page] : gPages) {
      if (page.persistent && page.identity == ident) {
        toClose.push_back(pid);
      }
    }
    for (const auto& pid : toClose) {
      DestroyPage(pid);
    }
    for (auto sp = gSpareViews.begin(); sp != gSpareViews.end();) {
      if (sp->second.persistent && sp->second.identity == ident) {
        if (sp->second.view) vge_view_destroy(sp->second.view);
        sp = gSpareViews.erase(sp);
      } else {
        ++sp;
      }
    }
    const std::wstring dir = gProfiles + L"\\" + Widen(ident);
    if (IsPathStrictlyInside(dir, gProfiles)) {
      DeleteDirectoryTree(dir);
    }
    gDownloads.ClearIdentity(ident);
    gSnapshots.ClearIdentity(ident);
    return;
  }
  if (path == "/drag") {
    if (window.fullscreen) {
      return;
    }
    ReleaseCapture();
    SendMessageW(window.hwnd, WM_NCLBUTTONDOWN, HTCAPTION, 0);
    return;
  }
  if (path == "/fullscreen") {
    ToggleFullscreen(window);
    return;
  }
  if (path == "/focus-shell") {
    SetForegroundWindow(window.hwnd);
    vge_view_set_focus(window.shell);
    return;
  }
  if (path == "/focus-window") {
    Window* target = WindowById(atoi(args["target"].c_str()));
    if (!target) {
      return;
    }
    if (IsIconic(target->hwnd)) {
      ShowWindow(target->hwnd, SW_RESTORE);
    }
    SetForegroundWindow(target->hwnd);
    if (!args["group"].empty() && IsValidIdentity(args["group"])) {
      std::string payload = "{\"type\":\"focusGroup\",\"group\":" + JsonString(args["group"]) + "}";
      QueueOrBroadcast(target->id, payload);
    }
    return;
  }
  if (path == "/find") {
    vge_view_find(PageView(id), args["close"] == "1" ? nullptr : args["text"].c_str(),
                  args["backwards"] == "1", args["matchCase"] == "1");
    return;
  }
  if (path == "/overlay") {
    window.overlay = args["on"] == "1";
    if (!window.overlay) {
      KillTimer(window.hwnd, kMruCtrlTimerId);
    }
    const int w = atoi(args["w"].c_str());
    const int h = atoi(args["h"].c_str());
    if (window.overlay && w > 0 && h > 0) {
      window.hasOverlayRect = true;
      window.overlayCssRect = {atoi(args["x"].c_str()), atoi(args["y"].c_str()), w, h};
    } else {
      window.hasOverlayRect = false;
      window.overlayCssRect = {};
    }
    Layout(window);
    return;
  }
  if (path == "/preconnect") {
    const std::string ident = args["identity"];
    if (window.isPrivate || args["persistent"] != "1" || !IsValidIdentity(ident) ||
        _stricmp(ident.c_str(), "private") == 0) {
      NavTrace("preconnect_rejected", ident, "\"reason\":\"private_or_invalid\"");
      return;
    }
    const std::string origin = ExtractPublicHttpsOrigin(args["url"]);
    if (origin.empty()) {
      NavTrace("preconnect_rejected", ident, "\"reason\":\"not_public_https\"");
      return;
    }
    const std::wstring prof = gProfiles + L"\\" + Widen(ident);
    const DWORD attr = GetFileAttributesW(prof.c_str());
    if (!IsPathStrictlyInside(prof, gProfiles) || attr == INVALID_FILE_ATTRIBUTES ||
        !(attr & FILE_ATTRIBUTE_DIRECTORY)) {
      NavTrace("preconnect_skipped_cold", ident, "\"origin\":" + JsonString(origin));
      return;
    }
    const int sent = vge_profile_preconnect(prof.c_str(), origin.c_str());
    NavTrace(sent ? "preconnect_sent" : "preconnect_skipped_cold", ident,
             "\"origin\":" + JsonString(origin));
    return;
  }
  if (path == "/preconnect-cancel") {
    const std::string ident = args["identity"];
    if (window.isPrivate || !IsValidIdentity(ident) || _stricmp(ident.c_str(), "private") == 0) {
      return;
    }
    const std::string origin = ExtractPublicHttpsOrigin(args["url"]);
    const std::wstring prof = gProfiles + L"\\" + Widen(ident);
    const DWORD attr = GetFileAttributesW(prof.c_str());
    if (IsPathStrictlyInside(prof, gProfiles) && attr != INVALID_FILE_ATTRIBUTES &&
        (attr & FILE_ATTRIBUTE_DIRECTORY)) {
      vge_profile_cancel_preconnect(prof.c_str(), origin.c_str());
    }
    NavTrace("preconnect_cancel", ident, "\"origin\":" + JsonString(origin));
    return;
  }
  if (path == "/preconnect-metric") {
    if (window.isPrivate || _stricmp(args["identity"].c_str(), "private") == 0) {
      return;
    }
    if (!gNavTracePath.empty()) {
      NavTrace("preconnect_metric", args["identity"],
               "\"kind\":" + JsonString(args["kind"]) +
                   ",\"matched\":" + (args["matched"] == "1" ? "true" : "false") +
                   ",\"reused\":" + (args["reused"] == "1" ? "true" : "false") +
                   ",\"lead_ms\":" + (args["leadMs"].empty() ? "0" : std::to_string(atof(args["leadMs"].c_str()))) +
                   ",\"origin\":" + JsonString(ExtractPublicHttpsOrigin(args["url"])));
    }
    return;
  }
  if (path == "/history") {
    vge_view_request_history(PageView(id));
    return;
  }
  if (path == "/go") {
    vge_view_go(PageView(id), atoi(args["delta"].c_str()));
    return;
  }
  if (path == "/permit-unload-dispatch") {
    const std::string reqId = args["req"];
    auto it = gPages.find(id);
    if (it == gPages.end() || !it->second.view || it->second.suspended ||
        (it->second.origin && it->second.origin->exited.load(std::memory_order_relaxed))) {
      ResolvePermitUnload(reqId, true);
      return;
    }
    const std::string cmd = "permitUnload:" + reqId;
    vge_view_command(it->second.view, cmd.c_str());
    return;
  }
  if (path == "/permission-reply") {
    VgeView* view = PageView(id);
    if (view) {
      const std::string cmd = "permissionReply:" + args["req"] + ":" +
                              (args["allow"] == "1" ? "1" : "0") + ":" +
                              (args["remember"] == "1" ? "1" : "0");
      vge_view_command(view, cmd.c_str());
    }
    return;
  }
  if (path == "/page") {
    auto it = gPages.find(id);
    VgeView* view = it == gPages.end() ? nullptr : it->second.view;
    if (view && (args["command"] == "reload" || args["command"] == "reloadBypassingCache")) {
      it->second.suspended = false;
      vge_view_suspend(view, 0);
    }
    if (view && args["command"] == "print") {
      mb_snapshots::CapturedFrame frame;
      CaptureTabFrame(window, view, frame);
      int winId = window.id;
      UiTask task;
      task.kind = UiTask::Kind::Callback;
      task.callback = [winId, frame = std::move(frame)]() mutable {
        Window* win = WindowById(winId);
        HWND ownerHwnd = (win && win->hwnd && IsWindow(win->hwnd)) ? win->hwnd : nullptr;
        if (ownerHwnd) SetForegroundWindow(ownerHwnd);
        mb_actions::PrintBgraFrame(ownerHwnd, frame.bgra, frame.width, frame.height, L"MegaBrowser");
      };
      PostUiTask(std::move(task));
      return;
    }
    if (view && (args["command"] == "undo" || args["command"] == "redo")) {
      std::string js = std::string("{\"id\":0,\"method\":\"Runtime.evaluate\",\"params\":{\"expression\":\"document.execCommand('") +
                       args["command"] + "')\"}}";
      vge_view_cdp_send(view, js.c_str());
      return;
    }
    vge_view_command(view, args["command"].c_str());
    return;
  }
  if (path == "/devtools/dock") {
    const int reqW = atoi(args["width"].c_str());
    window.devtoolsWidth = reqW <= 0 ? 0 : std::clamp(reqW, 260, 1200);
    Layout(window);
    return;
  }
  if (path == "/sidebar/dock") {
    const int reqW = atoi(args["width"].c_str());
    window.sidebarWidth = reqW <= 0 ? 0 : std::clamp(reqW, 44, 420);
    Layout(window);
    return;
  }
  if (path == "/topbar/height") {
    const int reqH = atoi(args["height"].c_str());
    window.topBarHeight = std::clamp(reqH, kShellCssHeight, 120);
    Layout(window);
    return;
  }
  if (path == "/glance/close") {
    if (window.glanceView) {
      vge_view_destroy(window.glanceView);
      window.glanceView = nullptr;
      window.glanceOrigin.reset();
      window.glanceUrl.clear();
      window.glanceIdentity.clear();
      window.glancePersistent = true;
      window.glanceCssRect = {};
      Layout(window);
    }
    return;
  }
  if (path == "/glance/open") {
    const std::string url = args["url"];
    if (!IsAllowedNavigationUrl(url, /*allowFile=*/false)) {
      return;
    }
    const bool persistent = args["persistent"] == "1" && !window.isPrivate;
    const std::string ident = args["identity"];
    window.glanceCssRect = {atoi(args["x"].c_str()), atoi(args["y"].c_str()),
                            atoi(args["w"].c_str()), atoi(args["h"].c_str())};
    if (window.glanceView &&
        (window.glanceIdentity != ident || window.glancePersistent != persistent)) {
      vge_view_destroy(window.glanceView);
      window.glanceView = nullptr;
      window.glanceOrigin.reset();
      window.glanceUrl.clear();
    }
    if (!window.glanceView) {
      const std::wstring prof = ProfileFor(window, ident, persistent);
      if (prof.empty()) {
        return;
      }
      window.glanceOrigin = std::make_unique<Origin>(window.id, L"__glance__");
      VgeViewCallbacks cb = {};
      cb.user = window.glanceOrigin.get();
      cb.command = OnCommand;
      cb.open_url = OnOpenUrl;
      const int gx = Scaled(window, window.glanceCssRect.left);
      const int gy = Scaled(window, window.glanceCssRect.top);
      const int gw = (std::max)(1, Scaled(window, window.glanceCssRect.right));
      const int gh = (std::max)(1, Scaled(window, window.glanceCssRect.bottom));
      VgeViewSettings settings = {window.hwnd, url.c_str(), prof.c_str(), gx, gy, gw, gh, VGE_VIEW_NO_BRIDGE};
      window.glanceView = vge_view_create(&settings, &cb);
      window.glanceUrl = url;
      window.glanceIdentity = ident;
      window.glancePersistent = persistent;
    } else if (window.glanceUrl != url) {
      window.glanceUrl = url;
      vge_view_load_url(window.glanceView, url.c_str());
    }
    Layout(window);
    return;
  }
  if (path == "/split") {
    if (id.empty()) {
      window.splitTab.clear();
    } else {
      window.splitTab = id;
      const double reqR = atof(args["ratio"].c_str());
      if (reqR > 0.0) {
        window.splitRatio = std::clamp(reqR, 0.2, 0.8);
      }
      if (auto it = gPages.find(id); it != gPages.end()) {
        it->second.suspended = false;
        vge_view_suspend(it->second.view, 0);
      }
    }
    Layout(window);
    return;
  }
  if (path == "/suspend") {
    const bool on = args["on"] == "1";
    if (on) {
      CaptureActiveTabSnapshot(window, id);
    }
    if (auto it = gPages.find(id); it != gPages.end()) {
      it->second.suspended = on;
      vge_view_suspend(it->second.view, on ? 1 : 0);
    }
    if (!on && window.shown == id) {
      Layout(window);
    }
    return;
  }
  if (path == "/snapshot/delete") {
    gSnapshots.DeleteTab(Narrow(id));
    return;
  }
  if (path == "/set-identity") {
    if (!window.isPrivate && !args["identity"].empty() && IsValidIdentity(args["identity"])) {
      window.identity = args["identity"];
      if (window.home) {
        EnsureSpareView(window);
      } else if (auto sp = gSpareViews.find(window.id);
                 sp != gSpareViews.end() && sp->second.identity != window.identity) {
        DestroySpareView(window.id);
      }
    }
    return;
  }
  if (path == "/home") {
    CaptureActiveTabSnapshot(window, window.shown);
    window.home = true;
    EnsureSpareView(window);
  } else if (path == "/show" || path == "/navigate") {
    if (!IsAllowedNavigationUrl(args["url"], /*allowFile=*/true)) {
      return;
    }
    if (args["background"] != "1" && !window.shown.empty() && window.shown != id) {
      CaptureActiveTabSnapshot(window, window.shown);
    }
    const bool persistent = args["persistent"] == "1" && !window.isPrivate;
    const std::string ident = args["identity"];
    auto it = gPages.find(id);
    if (it != gPages.end() &&
        (it->second.origin->window != window.id || it->second.identity != ident || it->second.persistent != persistent)) {
      DestroyPage(id);
      it = gPages.end();
    }
    if (it == gPages.end()) {
      const bool adopted = args["background"] != "1" &&
                           TryAdoptSpareView(window, id, ident, persistent, args["url"]);
      if (!adopted) {
        const std::wstring prof = ProfileFor(window, ident, persistent);
        if (!prof.empty()) {
          NavTrace("view_create_start", args["id"], "\"url\":" + JsonString(args["url"]));
          StartPage(window, id, args["url"], ident, persistent, prof);
          if (args["background"] != "1") {
            if (auto created = gPages.find(id); created != gPages.end() && created->second.origin) {
              created->second.origin->awaitingFirstContent.store(true, std::memory_order_relaxed);
            }
          }
          NavTrace("view_create_done", args["id"]);
        }
      }
    } else {
      if (path == "/navigate") {
        it->second.origin->hasContent.store(false, std::memory_order_relaxed);
        NavTrace("view_load_url", args["id"], "\"url\":" + JsonString(args["url"]));
        vge_view_load_url(it->second.view, args["url"].c_str());
      }
      if (args["background"] != "1") {
        it->second.suspended = false;
        vge_view_suspend(it->second.view, 0);
      }
    }
    if (args["background"] != "1") {
      if (args["overlay"] == "1") {
        window.overlay = true;
        window.hasOverlayRect = false;
        window.overlayCssRect = {};
      }
      if (window.domFullscreen && window.shown != id) {
        window.domFullscreen = false;
        if (!window.userFullscreen) {
          SetFullscreen(window, false);
        }
      }
      window.shown = id;
      window.home = false;
    }
  } else if (path == "/close") {
    if (window.domFullscreen && window.shown == id) {
      window.domFullscreen = false;
      if (!window.userFullscreen) {
        SetFullscreen(window, false);
      }
    }
    if (args["keepSnapshot"] == "1") {
      CaptureActiveTabSnapshot(window, id);
    } else {
      gSnapshots.DeleteTab(Narrow(id));
    }
    DestroyPage(id);
  }
  Layout(window);
}

std::string CorsHeaders() {
  return "Access-Control-Allow-Origin: " + gAllowedOrigin +
         "\r\nAccess-Control-Allow-Headers: X-Megabrowser-Token, Content-Type\r\n"
         "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\nVary: Origin\r\n";
}

void SendStatus(SOCKET client, const char* status, const std::string& body = "",
                const char* contentType = "text/plain; charset=utf-8", bool includeCors = true) {
  std::string head = std::string("HTTP/1.1 ") + status + "\r\n" +
                     (includeCors ? CorsHeaders() : std::string()) +
                     "Connection: close\r\nContent-Length: " + std::to_string(body.size()) + "\r\n";
  if (!body.empty()) {
    head += std::string("Content-Type: ") + contentType + "\r\n";
  }
  head += "\r\n";
  send(client, head.data(), int(head.size()), 0);
  if (!body.empty()) {
    send(client, body.data(), int(body.size()), 0);
  }
  closesocket(client);
}

bool ParseHeaders(const std::string& headerBlock, std::map<std::string, std::string>& headers) {
  headers.clear();
  size_t pos = headerBlock.find("\r\n");
  if (pos == std::string::npos) return true;
  pos += 2;
  while (pos < headerBlock.size()) {
    size_t end = headerBlock.find("\r\n", pos);
    if (end == std::string::npos) end = headerBlock.size();
    std::string line = headerBlock.substr(pos, end - pos);
    size_t colon = line.find(':');
    if (colon != std::string::npos) {
      std::string key = line.substr(0, colon);
      std::transform(key.begin(), key.end(), key.begin(),
                     [](unsigned char c) { return char(tolower(c)); });
      if (key == "transfer-encoding") {
        return false;
      }
      if ((key == "content-length" || key == "host" || key == "origin" ||
           key == "x-megabrowser-token") &&
          headers.count(key)) {
        return false;
      }
      size_t valStart = colon + 1;
      while (valStart < line.size() && (line[valStart] == ' ' || line[valStart] == '\t')) {
        ++valStart;
      }
      headers[key] = line.substr(valStart);
    }
    pos = end + 2;
  }
  return true;
}

struct FaviconEntry {
  std::string body;
  std::string contentType;
  ULONGLONG fetchedAt = 0;
};

std::mutex gFaviconLock;
std::map<std::string, FaviconEntry> gFaviconCache;

bool HttpFetchRaw(const std::string& urlStr, size_t maxBytes, std::string& outBody, std::string& outMime) {
  outBody.clear();
  outMime.clear();
  std::wstring wurl = Widen(urlStr);
  URL_COMPONENTSW uc = {};
  uc.dwStructSize = sizeof(uc);
  wchar_t hostBuf[256] = {};
  wchar_t pathBuf[2048] = {};
  wchar_t extraBuf[2048] = {};
  uc.lpszHostName = hostBuf;
  uc.dwHostNameLength = 256;
  uc.lpszUrlPath = pathBuf;
  uc.dwUrlPathLength = 2048;
  uc.lpszExtraInfo = extraBuf;
  uc.dwExtraInfoLength = 2048;
  if (!WinHttpCrackUrl(wurl.c_str(), 0, 0, &uc)) {
    return false;
  }
  if (uc.nScheme != INTERNET_SCHEME_HTTP && uc.nScheme != INTERNET_SCHEME_HTTPS) {
    return false;
  }
  HINTERNET hSession = WinHttpOpen(L"Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:138.0) Gecko/20100101 Firefox/138.0",
                                   WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
  if (!hSession) return false;
  WinHttpSetTimeouts(hSession, 1500, 1500, 1500, 2000);
  HINTERNET hConnect = WinHttpConnect(hSession, hostBuf, uc.nPort, 0);
  if (!hConnect) {
    WinHttpCloseHandle(hSession);
    return false;
  }
  const DWORD flags = (uc.nScheme == INTERNET_SCHEME_HTTPS) ? WINHTTP_FLAG_SECURE : 0;
  std::wstring fullPath = pathBuf[0] ? std::wstring(pathBuf) : std::wstring(L"/");
  if (extraBuf[0]) fullPath += extraBuf;
  HINTERNET hReq = WinHttpOpenRequest(hConnect, L"GET", fullPath.c_str(), nullptr,
                                      WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, flags);
  bool ok = false;
  if (hReq) {
    DWORD redir = WINHTTP_OPTION_REDIRECT_POLICY_ALWAYS;
    WinHttpSetOption(hReq, WINHTTP_OPTION_REDIRECT_POLICY, &redir, sizeof(redir));
    if (WinHttpSendRequest(hReq, WINHTTP_NO_ADDITIONAL_HEADERS, 0, WINHTTP_NO_REQUEST_DATA, 0, 0, 0) &&
        WinHttpReceiveResponse(hReq, nullptr)) {
      DWORD status = 0;
      DWORD statusSize = sizeof(status);
      WinHttpQueryHeaders(hReq, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                          WINHTTP_HEADER_NAME_BY_INDEX, &status, &statusSize, WINHTTP_NO_HEADER_INDEX);
      if (status >= 200 && status < 300) {
        wchar_t ctBuf[128] = {};
        DWORD ctSize = sizeof(ctBuf);
        if (WinHttpQueryHeaders(hReq, WINHTTP_QUERY_CONTENT_TYPE, WINHTTP_HEADER_NAME_BY_INDEX,
                                ctBuf, &ctSize, WINHTTP_NO_HEADER_INDEX)) {
          outMime = Narrow(ctBuf);
          size_t semi = outMime.find(';');
          if (semi != std::string::npos) outMime.resize(semi);
        }
        char buf[8192];
        DWORD avail = 0;
        while (outBody.size() < maxBytes && WinHttpQueryDataAvailable(hReq, &avail) && avail > 0) {
          DWORD toRead = static_cast<DWORD>(std::min<size_t>(avail, std::min<size_t>(sizeof(buf), maxBytes - outBody.size())));
          DWORD got = 0;
          if (!WinHttpReadData(hReq, buf, toRead, &got) || got == 0) break;
          outBody.append(buf, got);
        }
        ok = !outBody.empty();
      }
    }
    WinHttpCloseHandle(hReq);
  }
  WinHttpCloseHandle(hConnect);
  WinHttpCloseHandle(hSession);
  return ok;
}

std::string ExtractIconHrefFromHtml(const std::string& html) {
  std::string lower = html;
  for (char& c : lower) c = static_cast<char>(tolower(static_cast<unsigned char>(c)));
  size_t pos = 0;
  while ((pos = lower.find("<link", pos)) != std::string::npos) {
    size_t end = lower.find('>', pos);
    if (end == std::string::npos) break;
    const std::string tagLow = lower.substr(pos, end - pos + 1);
    const std::string tagOrig = html.substr(pos, end - pos + 1);
    pos = end + 1;
    if (tagLow.find("rel=") == std::string::npos) continue;
    if (tagLow.find("icon") == std::string::npos) continue;
    size_t hrefPos = tagLow.find("href=");
    if (hrefPos == std::string::npos) continue;
    size_t v = hrefPos + 5;
    while (v < tagOrig.size() && (tagOrig[v] == ' ' || tagOrig[v] == '\t')) ++v;
    if (v >= tagOrig.size()) continue;
    char quote = (tagOrig[v] == '"' || tagOrig[v] == '\'') ? tagOrig[v++] : 0;
    size_t vEnd = v;
    while (vEnd < tagOrig.size() && (quote ? tagOrig[vEnd] != quote : (tagOrig[vEnd] != ' ' && tagOrig[vEnd] != '>'))) ++vEnd;
    if (vEnd > v) {
      return tagOrig.substr(v, vEnd - v);
    }
  }
  return {};
}

std::string ResolveRelativeUrl(const std::string& baseUrl, const std::string& href) {
  if (href.rfind("http://", 0) == 0 || href.rfind("https://", 0) == 0) return href;
  const std::string origin = ExtractOrigin(baseUrl);
  if (origin.empty()) return {};
  if (href.rfind("//", 0) == 0) {
    const size_t colon = baseUrl.find(':');
    return (colon != std::string::npos ? baseUrl.substr(0, colon + 1) : "https:") + href;
  }
  if (!href.empty() && href[0] == '/') return origin + href;
  return origin + "/" + href;
}

bool IsLikelyImageMime(const std::string& mime, const std::string& body) {
  if (mime.rfind("image/", 0) == 0 || mime == "application/octet-stream") return true;
  if (body.size() >= 4 && (unsigned char)body[0] == 0x89 && body[1] == 'P' && body[2] == 'N' && body[3] == 'G') return true;
  if (body.size() >= 4 && body[0] == 0 && body[1] == 0 && body[2] == 1 && body[3] == 0) return true;
  if (body.find("<svg") != std::string::npos) return true;
  return false;
}

FaviconEntry ResolveFavicon(const std::string& pageUrl) {
  {
    std::lock_guard<std::mutex> lock(gFaviconLock);
    auto it = gFaviconCache.find(pageUrl);
    if (it != gFaviconCache.end() && GetTickCount64() - it->second.fetchedAt < 300000) {
      return it->second;
    }
  }
  FaviconEntry entry;
  entry.fetchedAt = GetTickCount64();
  std::string html, htmlMime;
  std::string iconUrl;
  if (HttpFetchRaw(pageUrl, 24 * 1024, html, htmlMime)) {
    std::string href = ExtractIconHrefFromHtml(html);
    if (!href.empty()) {
      iconUrl = ResolveRelativeUrl(pageUrl, href);
    }
  }
  auto tryFetchIcon = [&](const std::string& u) -> bool {
    if (u.empty()) return false;
    std::string b, m;
    if (HttpFetchRaw(u, 256 * 1024, b, m) && IsLikelyImageMime(m, b)) {
      entry.body = std::move(b);
      if (m.rfind("image/", 0) == 0) entry.contentType = std::move(m);
      else if (entry.body.find("<svg") != std::string::npos) entry.contentType = "image/svg+xml";
      else if (entry.body.size() >= 4 && (unsigned char)entry.body[0] == 0x89 && entry.body[1] == 'P') entry.contentType = "image/png";
      else entry.contentType = "image/x-icon";
      return true;
    }
    return false;
  };
  if (!tryFetchIcon(iconUrl)) {
    const std::string origin = ExtractOrigin(pageUrl);
    if (!origin.empty()) {
      tryFetchIcon(origin + "/favicon.ico");
    }
  }
  {
    std::lock_guard<std::mutex> lock(gFaviconLock);
    if (gFaviconCache.size() > 256) gFaviconCache.clear();
    gFaviconCache[pageUrl] = entry;
  }
  return entry;
}

void HandleClient(SOCKET client) {
  struct ActiveGuard {
    ~ActiveGuard() { gActiveClients.fetch_sub(1, std::memory_order_relaxed); }
  } activeGuard;

  DWORD timeoutMs = 3000;
  setsockopt(client, SOL_SOCKET, SO_RCVTIMEO, reinterpret_cast<const char*>(&timeoutMs), sizeof(timeoutMs));
  setsockopt(client, SOL_SOCKET, SO_SNDTIMEO, reinterpret_cast<const char*>(&timeoutMs), sizeof(timeoutMs));

  std::string request;
  char buffer[8192];
  size_t headerEnd = std::string::npos;
  while (headerEnd == std::string::npos) {
    int read = recv(client, buffer, sizeof(buffer), 0);
    if (read <= 0) {
      break;
    }
    request.append(buffer, read);
    if (request.size() > kMaxHeaderBytes) {
      SendStatus(client, "431 Request Header Fields Too Large", "", "text/plain; charset=utf-8", false);
      return;
    }
    headerEnd = request.find("\r\n\r\n");
  }
  if (headerEnd == std::string::npos) {
    closesocket(client);
    return;
  }

  const std::string headerBlock = request.substr(0, headerEnd);
  const size_t lineEnd = headerBlock.find("\r\n");
  const std::string reqLine = headerBlock.substr(0, lineEnd);
  const size_t sp1 = reqLine.find(' ');
  const size_t sp2 = sp1 == std::string::npos ? std::string::npos : reqLine.find(' ', sp1 + 1);
  if (sp1 == std::string::npos || sp2 == std::string::npos) {
    SendStatus(client, "400 Bad Request", "", "text/plain; charset=utf-8", false);
    return;
  }
  const std::string method = reqLine.substr(0, sp1);
  const std::string target = reqLine.substr(sp1 + 1, sp2 - sp1 - 1);
  std::map<std::string, std::string> headers;
  if (!ParseHeaders(headerBlock, headers)) {
    SendStatus(client, "400 Bad Request", "", "text/plain; charset=utf-8", false);
    return;
  }

  const std::string expectedHost = "127.0.0.1:" + std::to_string(gPort);
  if (headers["host"] != expectedHost) {
    SendStatus(client, "403 Forbidden", "", "text/plain; charset=utf-8", false);
    return;
  }

  // Serve built-in shell UI static assets and same-origin favicon proxy when running self-hosted.
  if (method == "GET") {
    const size_t qpos = target.find('?');
    const std::string rawPath = target.substr(0, qpos);
    if (rawPath == "/nr-demo") {
      const std::string html = gExtensions.LoadDemoHtml();
      if (html.empty()) {
        SendStatus(client, "404 Not Found", "Demo not found", "text/plain; charset=utf-8", false);
      } else {
        SendStatus(client, "200 OK", html, "text/html; charset=utf-8", false);
      }
      return;
    }
    if (rawPath == "/favicon") {
      const std::string qstr = qpos == std::string::npos ? std::string() : target.substr(qpos + 1);
      auto q = Query(qstr);
      const std::string pageUrl = q["url"];
      if (!IsAllowedNavigationUrl(pageUrl, /*allowFile=*/false)) {
        SendStatus(client, "204 No Content", "", "image/x-icon", false);
        return;
      }
      FaviconEntry fav = ResolveFavicon(pageUrl);
      if (fav.body.empty()) {
        SendStatus(client, "204 No Content", "", "image/x-icon", false);
      } else {
        SendStatus(client, "200 OK", fav.body, fav.contentType.c_str(), false);
      }
      return;
    }
  }
  if (method == "GET" && !gAppDir.empty()) {
    const size_t qpos = target.find('?');
    const std::string rawPath = target.substr(0, qpos);
    if (rawPath == "/" || rawPath == "/index.html" || rawPath.rfind("/assets/", 0) == 0 ||
        rawPath == "/favicon.ico") {
      if (rawPath.find("..") != std::string::npos || rawPath.find('\\') != std::string::npos) {
        SendStatus(client, "403 Forbidden", "", "text/plain; charset=utf-8", false);
        return;
      }
      if (rawPath == "/favicon.ico") {
        SendStatus(client, "204 No Content", "", "image/x-icon", false);
        return;
      }
      const std::string rel = (rawPath == "/" ? "/index.html" : rawPath);
      std::wstring full = gAppDir;
      for (char c : rel) full.push_back(c == '/' ? L'\\' : static_cast<wchar_t>(c));
      const std::string content = ReadFileText(full);
      if (content.empty()) {
        SendStatus(client, "404 Not Found", "", "text/plain; charset=utf-8", false);
        return;
      }
      const char* mime = "application/octet-stream";
      if (rel.size() >= 5 && rel.compare(rel.size() - 5, 5, ".html") == 0) mime = "text/html; charset=utf-8";
      else if (rel.size() >= 3 && rel.compare(rel.size() - 3, 3, ".js") == 0) mime = "application/javascript; charset=utf-8";
      else if (rel.size() >= 4 && rel.compare(rel.size() - 4, 4, ".css") == 0) mime = "text/css; charset=utf-8";
      else if (rel.size() >= 4 && rel.compare(rel.size() - 4, 4, ".svg") == 0) mime = "image/svg+xml";
      else if (rel.size() >= 4 && rel.compare(rel.size() - 4, 4, ".png") == 0) mime = "image/png";
      SendStatus(client, "200 OK", content, mime, false);
      return;
    }
  }

  const std::string origin = headers["origin"];
  const bool sameOriginSelfHosted = origin.empty() && !gAppDir.empty();
  if (!sameOriginSelfHosted && (origin.empty() || origin != gAllowedOrigin)) {
    SendStatus(client, "403 Forbidden", "", "text/plain; charset=utf-8", false);
    return;
  }
  if (method == "OPTIONS") {
    SendStatus(client, "204 No Content");
    return;
  }

  // Authenticate BEFORE reading any request body (prevents pre-auth memory DoS).
  if (!ConstantTimeEqual(headers["x-megabrowser-token"], gToken)) {
    SendStatus(client, "403 Forbidden", "", "text/plain; charset=utf-8", false);
    return;
  }

  size_t contentLength = 0;
  if (!headers["content-length"].empty()) {
    const std::string& cl = headers["content-length"];
    for (unsigned char c : cl) {
      if (c < '0' || c > '9') {
        SendStatus(client, "400 Bad Request", "", "text/plain; charset=utf-8", false);
        return;
      }
    }
    contentLength = strtoul(cl.c_str(), nullptr, 10);
    if (contentLength > kMaxBodyBytes) {
      SendStatus(client, "413 Payload Too Large");
      return;
    }
  }
  while (request.size() < headerEnd + 4 + contentLength) {
    int read = recv(client, buffer, sizeof(buffer), 0);
    if (read <= 0) {
      closesocket(client);
      return;
    }
    request.append(buffer, read);
  }
  const std::string body = request.substr(headerEnd + 4, contentLength);

  const size_t mark = target.find('?');
  const std::string path = target.substr(0, mark);
  const std::string query = mark == std::string::npos ? std::string() : target.substr(mark + 1);

  if (method == "GET" && path == "/events") {
    auto q = Query(query);
    DWORD noTimeout = 0;
    DWORD shortSendTimeout = 50;
    setsockopt(client, SOL_SOCKET, SO_RCVTIMEO, reinterpret_cast<const char*>(&noTimeout), sizeof(noTimeout));
    setsockopt(client, SOL_SOCKET, SO_SNDTIMEO, reinterpret_cast<const char*>(&shortSendTimeout), sizeof(shortSendTimeout));
    const std::string head =
        "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\n"
        "Cache-Control: no-cache\r\n" + CorsHeaders() +
        "Connection: keep-alive\r\n\r\n: ready\n\n";
    std::lock_guard<std::mutex> lock(gEventsLock);
    if (send(client, head.data(), int(head.size()), 0) == SOCKET_ERROR) {
      closesocket(client);
    } else {
      const int winId = atoi(q["window"].c_str());
      gEvents.push_back({client, winId});
      bool isMax = false;
      if (auto mit = gWindowMaximized.find(winId); mit != gWindowMaximized.end()) {
        isMax = mit->second;
      }
      const std::string initFrame = std::string("data: {\"type\":\"windowState\",\"maximized\":") +
                                    (isMax ? "true}\n\n" : "false}\n\n");
      send(client, initFrame.data(), int(initFrame.size()), 0);
      for (auto it = gPendingEvents.begin(); it != gPendingEvents.end();) {
        if (it->first == winId) {
          const std::string frame = "data: " + it->second + "\n\n";
          send(client, frame.data(), int(frame.size()), 0);
          it = gPendingEvents.erase(it);
        } else {
          ++it;
        }
      }
    }
    return;
  }

  if (method == "GET" && path == "/keymap/user") {
    SendStatus(client, "200 OK", ReadFileText(gUserKeymap), "application/json; charset=utf-8");
    return;
  }
  if (method == "GET" && path == "/clipboard") {
    std::string text;
    if (OpenClipboard(nullptr)) {
      if (HANDLE h = GetClipboardData(CF_UNICODETEXT)) {
        if (const wchar_t* wide = static_cast<const wchar_t*>(GlobalLock(h))) {
          const int need = WideCharToMultiByte(CP_UTF8, 0, wide, -1, nullptr, 0, nullptr, nullptr);
          if (need > 1) {
            text.resize(need - 1);
            WideCharToMultiByte(CP_UTF8, 0, wide, -1, text.data(), need, nullptr, nullptr);
          }
          GlobalUnlock(h);
        }
      }
      CloseClipboard();
    }
    SendStatus(client, "200 OK", text, "text/plain; charset=utf-8");
    return;
  }
  if (method == "GET" && path == "/installer-lang") {
    SendStatus(client, "200 OK", "{\"lang\":" + JsonString(ReadInstallerLang()) + "}",
               "application/json; charset=utf-8");
    return;
  }
  if (method == "GET" && path == "/state") {
    SendStatus(client, "200 OK", ReadFileText(gStateFile), "application/json; charset=utf-8");
    return;
  }
  if (method == "POST" && path == "/state") {
    const bool written = WriteFileText(gStateFile, body);
    SendStatus(client, written ? "204 No Content" : "500 Internal Server Error");
    if (written) {
      const bool nextDark = ResolveThemeIsDark(body);
      if (nextDark != gIsDarkTheme.load(std::memory_order_relaxed)) {
        UiTask task;
        task.kind = UiTask::Kind::Callback;
        task.callback = [nextDark] { ApplyThemeBrush(nextDark); };
        PostUiTask(std::move(task));
      }
      Broadcast(0, "{\"type\":\"stateChanged\",\"tab\":\"\"}", atoi(Query(query)["window"].c_str()));
    }
    return;
  }
  if (method == "POST" && path == "/keymap") {
    const bool written = WriteFileText(gCompiledKeymap, body);
    SendStatus(client, written ? "204 No Content" : "500 Internal Server Error");
    if (written) {
      UiTask task;
      task.kind = UiTask::Kind::Command;
      task.path = "/keymap-changed";
      PostUiTask(std::move(task));
    }
    return;
  }
  if (method == "GET" && path == "/import/sources") {
    SendStatus(client, "200 OK", mb_import::SourcesJson(), "application/json; charset=utf-8");
    return;
  }
  if (method == "POST" && path == "/import/run") {
    auto q = Query(query);
    const bool includeBm = q["bookmarks"] == "1";
    const auto res = mb_import::RunImport(q["source"], includeBm);
    SendStatus(client, "200 OK", mb_import::ResultJson(res), "application/json; charset=utf-8");
    return;
  }
  if (method == "GET" && path == "/downloads") {
    auto q = Query(query);
    const bool isPriv = q["private"] == "1";
    const int winId = atoi(q["window"].c_str());
    SendStatus(client, "200 OK", gDownloads.ListJson(q["identity"], winId, isPriv),
               "application/json; charset=utf-8");
    return;
  }
  if (method == "POST" && path == "/save-as") {
    auto q = Query(query);
    const std::string url = q["url"];
    if (!IsAllowedNavigationUrl(url, /*allowFile=*/false)) {
      SendStatus(client, "400 Bad Request", "{\"error\":\"Invalid URL\"}", "application/json; charset=utf-8");
      return;
    }
    const int winId = atoi(q["window"].c_str());
    const bool isPriv = q["private"] == "1";
    const std::string ident = q["identity"].empty() ? "default" : q["identity"];
    const std::string fallback = q["fallback"].empty() ? "download" : q["fallback"];
    const std::string mime = q["mime"];
    HWND ownerHwnd = nullptr;
    {
      std::lock_guard<std::mutex> lock(gWindowHwndsLock);
      if (auto it = gWindowHwnds.find(winId); it != gWindowHwnds.end()) {
        ownerHwnd = it->second;
      }
    }
    UiTask task;
    task.kind = UiTask::Kind::Callback;
    task.callback = [url, fallback, mime, winId, isPriv, ident] {
      Window* win = WindowById(winId);
      HWND safeOwner = (win && win->hwnd && IsWindow(win->hwnd)) ? win->hwnd : nullptr;
      if (safeOwner) SetForegroundWindow(safeOwner);
      std::wstring suggested = mb_actions::SuggestFilenameFromUrl(url, fallback);
      std::wstring chosen = mb_actions::ShowSaveAsDialog(safeOwner, suggested, mime);
      if (chosen.empty()) return;
      mb_dl::DownloadStartRequest req;
      req.url = url;
      req.windowId = winId;
      req.isPrivate = isPriv;
      req.identityId = ident;
      req.targetPath = chosen;
      gDownloads.StartDownload(req);
    };
    PostUiTask(std::move(task));
    SendStatus(client, "202 Accepted", "{\"ok\":true}", "application/json; charset=utf-8");
    return;
  }
  if (method == "POST" && path == "/copy-image") {
    auto q = Query(query);
    const std::string url = q["url"];
    if (!IsAllowedNavigationUrl(url, /*allowFile=*/false)) {
      SendStatus(client, "400 Bad Request", "{\"error\":\"Invalid image URL\"}", "application/json; charset=utf-8");
      return;
    }
    std::thread([url] { mb_actions::CopyImageUrlToClipboard(url); }).detach();
    SendStatus(client, "202 Accepted", "{\"ok\":true}", "application/json; charset=utf-8");
    return;
  }
  if (method == "POST" && path == "/devtools/attach") {
    auto q = Query(query);
    const std::string tabId = q["id"];
    if (!gCdp.Running()) {
      StartCdpServer(0, gDataRoot);
    }
    if (!gCdp.Running() || gCdp.Port() <= 0 || tabId.empty()) {
      SendStatus(client, "503 Service Unavailable", "{\"error\":\"CDP unavailable\"}", "application/json; charset=utf-8");
      return;
    }
    const int cdpPort = gCdp.Port();
    const std::string wsUrl = "ws://127.0.0.1:" + std::to_string(cdpPort) + "/devtools/page/" + tabId;
    const std::string frontendUrl = "http://127.0.0.1:" + std::to_string(cdpPort) +
                                    "/devtools/devtools_app.html?ws=127.0.0.1:" + std::to_string(cdpPort) +
                                    "/devtools/page/" + tabId;
    SendStatus(client, "200 OK",
               "{\"port\":" + std::to_string(cdpPort) + ",\"targetId\":" + JsonString(tabId) +
                   ",\"wsUrl\":" + JsonString(wsUrl) + ",\"frontendUrl\":" + JsonString(frontendUrl) + "}",
               "application/json; charset=utf-8");
    return;
  }
  if (method == "POST" && path == "/downloads/start") {
    auto q = Query(query);
    mb_dl::DownloadStartRequest req;
    req.windowId = atoi(q["window"].c_str());
    req.isPrivate = q["private"] == "1";
    req.identityId = q["identity"].empty() ? "default" : q["identity"];
    mb_import::JsonValue v;
    if (!body.empty() && mb_import::JsonParser(body).Parse(v) && v.kind == mb_import::JsonValue::Object) {
      req.url = v.Str("url");
      req.filename = v.Str("filename");
      req.mime = v.Str("mime");
      req.cookies = v.Str("cookies");
      req.referer = v.Str("referer");
      if (!v.Str("identity").empty()) req.identityId = v.Str("identity");
      if (const auto* pv = v.Get("private"); pv && pv->kind == mb_import::JsonValue::Bool) {
        req.isPrivate = pv->flag;
      }
    } else if (!q["url"].empty()) {
      req.url = q["url"];
      req.filename = q["filename"];
    }
    if (!IsAllowedNavigationUrl(req.url, /*allowFile=*/false)) {
      SendStatus(client, "400 Bad Request", "{\"error\":\"Invalid download URL\"}",
                 "application/json; charset=utf-8");
      return;
    }
    const std::string dlId = gDownloads.StartDownload(req);
    SendStatus(client, "200 OK", "{\"id\":" + JsonString(dlId) + "}",
               "application/json; charset=utf-8");
    return;
  }
  if (method == "POST" && path == "/downloads/action") {
    auto q = Query(query);
    const bool ok = gDownloads.PerformAction(q["id"], q["action"], q["identity"],
                                             atoi(q["window"].c_str()), q["private"] == "1");
    SendStatus(client, ok ? "200 OK" : "404 Not Found",
               ok ? "{\"ok\":true}" : "{\"ok\":false}", "application/json; charset=utf-8");
    return;
  }
  if (method == "POST" && path == "/downloads/bulk") {
    auto q = Query(query);
    const int count = gDownloads.PerformBulk(q["action"], q["identity"],
                                             atoi(q["window"].c_str()), q["private"] == "1");
    SendStatus(client, "200 OK", "{\"ok\":true,\"count\":" + std::to_string(count) + "}",
               "application/json; charset=utf-8");
    return;
  }
  if (method == "POST" && path == "/downloads/settings") {
    auto q = Query(query);
    gDownloads.SetSpeedLimit(_strtoi64(q["speedLimit"].c_str(), nullptr, 10));
    SendStatus(client, "204 No Content");
    return;
  }
  if (method == "POST" && path == "/downloads/close-private") {
    auto q = Query(query);
    gDownloads.ClosePrivateWindow(atoi(q["window"].c_str()));
    SendStatus(client, "204 No Content");
    return;
  }
  if (method == "GET" && path == "/shader-cache") {
    auto q = Query(query);
    SendStatus(client, "200 OK", gShaderCache.StatusJson(q["identity"]),
               "application/json; charset=utf-8");
    return;
  }
  if (method == "POST" && path == "/shader-cache/policy") {
    auto q = Query(query);
    SendStatus(client, "200 OK", gShaderCache.UpdatePolicy(q["identity"], body),
               "application/json; charset=utf-8");
    return;
  }
  if (method == "POST" && path == "/shader-cache/clear") {
    auto q = Query(query);
    SendStatus(client, "200 OK", gShaderCache.ClearSite(q["identity"], q["prefix"]),
               "application/json; charset=utf-8");
    return;
  }
  if (method == "POST" && path == "/shader-cache/clear-stale") {
    auto q = Query(query);
    SendStatus(client, "200 OK", gShaderCache.ClearStale(q["identity"]),
               "application/json; charset=utf-8");
    return;
  }
  if (method == "POST" && path == "/shader-cache/clear-all") {
    auto q = Query(query);
    SendStatus(client, "200 OK", gShaderCache.ClearAll(q["identity"]),
               "application/json; charset=utf-8");
    return;
  }
  if (method == "GET" && path == "/extensions/status") {
    auto q = Query(query);
    SendStatus(client, "200 OK", gExtensions.StatusJson(q["identity"]),
               "application/json; charset=utf-8");
    return;
  }
  if (method == "POST" && path == "/extensions/nr/recheck") {
    auto q = Query(query);
    SendStatus(client, "200 OK", gExtensions.RecheckJson(q["identity"]),
               "application/json; charset=utf-8");
    return;
  }
  if (method == "POST" && path == "/extensions/nr/install-runtime") {
    auto q = Query(query);
    SendStatus(client, "200 OK",
               gExtensions.InstallNrRuntime(q["identity"], body, nullptr),
               "application/json; charset=utf-8");
    return;
  }
  if (method == "POST" && path == "/extensions/nr/import-model") {
    auto q = Query(query);
    SendStatus(client, "200 OK",
               gExtensions.ImportNrModel(q["identity"], body, nullptr),
               "application/json; charset=utf-8");
    return;
  }
  if (method == "POST" && path == "/extensions/nr/toggle") {
    auto q = Query(query);
    SendStatus(client, "200 OK", gExtensions.ToggleNr(q["identity"], body),
               "application/json; charset=utf-8");
    return;
  }
  if (method == "POST" && path == "/extensions/nr/auto-config") {
    auto q = Query(query);
    SendStatus(client, "200 OK",
               gExtensions.SetAutoNrConfig(q["identity"], body),
               "application/json; charset=utf-8");
    return;
  }
  if (method == "POST" && path == "/extensions/nr/pin") {
    auto q = Query(query);
    SendStatus(client, "200 OK", gExtensions.PinNr(q["identity"], body),
               "application/json; charset=utf-8");
    return;
  }
  if (method == "POST" && path == "/extensions/nr/allow-origin") {
    auto q = Query(query);
    SendStatus(client, "200 OK", gExtensions.AllowNrOrigin(q["identity"], body),
               "application/json; charset=utf-8");
    return;
  }
  if (method == "POST" && path == "/extensions/nr/revoke-origin") {
    auto q = Query(query);
    SendStatus(client, "200 OK",
               gExtensions.RevokeNrOrigin(q["identity"], body),
               "application/json; charset=utf-8");
    return;
  }
  if (method == "POST" && path == "/extensions/nr/uninstall") {
    auto q = Query(query);
    SendStatus(client, "200 OK", gExtensions.UninstallNr(q["identity"]),
               "application/json; charset=utf-8");
    return;
  }
  if (method == "POST" && path == "/extensions/web/inspect-unpacked") {
    auto q = Query(query);
    SendStatus(client, "200 OK",
               gExtensions.InspectOrInstallUnpacked(q["identity"], body,
                                                    nullptr, false),
               "application/json; charset=utf-8");
    return;
  }
  if (method == "POST" && path == "/extensions/web/install-unpacked") {
    auto q = Query(query);
    SendStatus(client, "200 OK",
               gExtensions.InspectOrInstallUnpacked(q["identity"], body,
                                                    nullptr, true),
               "application/json; charset=utf-8");
    return;
  }
  if (method == "POST" && path == "/extensions/web/toggle") {
    auto q = Query(query);
    SendStatus(client, "200 OK", gExtensions.ToggleWebExt(q["identity"], body),
               "application/json; charset=utf-8");
    return;
  }
  if (method == "POST" && path == "/extensions/web/pin") {
    auto q = Query(query);
    SendStatus(client, "200 OK", gExtensions.PinWebExt(q["identity"], body),
               "application/json; charset=utf-8");
    return;
  }
  if (method == "POST" && path == "/extensions/web/remove") {
    auto q = Query(query);
    SendStatus(client, "200 OK", gExtensions.RemoveWebExt(q["identity"], body),
               "application/json; charset=utf-8");
    return;
  }
  if (method == "GET" && path == "/snapshots") {
    auto q = Query(query);
    const int winId = atoi(q["window"].c_str());
    SendStatus(client, "200 OK", gSnapshots.ListRevisionsJson(true, winId),
               "application/json; charset=utf-8");
    return;
  }
  if (method == "GET" && path == "/snapshot") {
    auto q = Query(query);
    const int winId = atoi(q["window"].c_str());
    std::vector<uint8_t> jpeg;
    if (!gSnapshots.GetSnapshot(q["id"], winId, jpeg)) {
      SendStatus(client, "404 Not Found");
      return;
    }
    SendStatus(client, "200 OK", std::string(reinterpret_cast<const char*>(jpeg.data()), jpeg.size()),
               "image/jpeg");
    return;
  }
  if (method == "POST" && path == "/cdp-tabs-sync") {
    auto q = Query(query);
    const int winId = atoi(q["window"].c_str());
    mb_cdp::JsonVal root;
    mb_cdp::JsonParser parser(body);
    if (winId > 0 && parser.Parse(root) && root.kind == mb_cdp::JsonVal::Array) {
      std::vector<mb_cdp::CdpServer::SyncTab> entries;
      entries.reserve(root.arr.size());
      for (const auto& item : root.arr) {
        if (item.kind != mb_cdp::JsonVal::Object) continue;
        std::string tid = item.GetString("id");
        if (tid.empty()) continue;
        entries.push_back({std::move(tid), item.GetString("url"), item.GetString("title")});
      }
      gCdp.SyncWindowTabs(winId, entries);
    }
    SendStatus(client, "204 No Content");
    return;
  }
  if (method == "POST" && path == "/permit-unload") {
    auto q = Query(query);
    const std::string tabId = q["id"];
    if (tabId.empty()) {
      SendStatus(client, "200 OK", "{\"allow\":true}", "application/json; charset=utf-8");
      return;
    }
    const std::string reqId = std::to_string(gNextPermitUnloadId.fetch_add(1, std::memory_order_relaxed));
    auto pending = std::make_shared<PendingPermitUnload>();
    {
      std::lock_guard<std::mutex> lock(gPermitUnloadsLock);
      gPermitUnloads[reqId] = pending;
    }
    UiTask task;
    task.kind = UiTask::Kind::Command;
    task.path = "/permit-unload-dispatch";
    task.query = "window=" + q["window"] + "&id=" + QueryEscape(tabId) + "&req=" + reqId;
    PostUiTask(std::move(task));
    bool allow = true;
    {
      std::unique_lock<std::mutex> lk(pending->lock);
      if (pending->cv.wait_for(lk, std::chrono::milliseconds(1500), [&] { return pending->done; })) {
        allow = pending->allow;
      }
    }
    {
      std::lock_guard<std::mutex> lock(gPermitUnloadsLock);
      gPermitUnloads.erase(reqId);
    }
    SendStatus(client, "200 OK", allow ? "{\"allow\":true}" : "{\"allow\":false}",
               "application/json; charset=utf-8");
    return;
  }
  if (method == "POST") {
    if (!gNavTracePath.empty() && (path == "/show" || path == "/navigate")) {
      auto q = Query(query);
      std::string extra = "\"path\":" + JsonString(path) + ",\"url\":" + JsonString(q["url"]);
      if (!q["shellMs"].empty()) {
        const double delta = NowUtcMs() - atof(q["shellMs"].c_str());
        if (delta >= 0.0 && delta < 10000.0) {
          char dbuf[48];
          snprintf(dbuf, sizeof(dbuf), ",\"shell_to_host_ms\":%.3f", delta);
          extra += dbuf;
        }
      }
      NavTrace("host_recv", q["id"], extra);
    }
    SendStatus(client, "204 No Content");
    UiTask task;
    task.kind = UiTask::Kind::Command;
    task.path = path;
    task.query = query;
    PostUiTask(std::move(task));
    return;
  }
  SendStatus(client, "405 Method Not Allowed");
}

void Serve(SOCKET listener) {
  for (;;) {
    SOCKET client = accept(listener, nullptr, nullptr);
    if (client == INVALID_SOCKET) {
      return;
    }
    if (gActiveClients.fetch_add(1, std::memory_order_relaxed) >= kMaxConcurrentClients) {
      gActiveClients.fetch_sub(1, std::memory_order_relaxed);
      SendStatus(client, "503 Service Unavailable", "", "text/plain; charset=utf-8", false);
      continue;
    }
    std::thread(HandleClient, client).detach();
  }
}

void SyncWindowMaximized(Window& window, bool forceBroadcast = false) {
  if (!window.hwnd || IsIconic(window.hwnd)) {
    return;
  }
  const bool zoomed = IsZoomed(window.hwnd) != FALSE;
  bool changed = false;
  {
    std::lock_guard<std::mutex> lock(gEventsLock);
    auto it = gWindowMaximized.find(window.id);
    if (it == gWindowMaximized.end() || it->second != zoomed) {
      gWindowMaximized[window.id] = zoomed;
      changed = true;
    }
  }
  window.maximized = zoomed;
  if (changed || forceBroadcast) {
    Broadcast(window.id, std::string("{\"type\":\"windowState\",\"maximized\":") +
                             (zoomed ? "true}" : "false}"));
  }
}

void CloseWindow(Window& window) {
  {
    std::lock_guard<std::mutex> lock(gEventsLock);
    gWindowMaximized.erase(window.id);
  }
  if (window.glanceView) {
    vge_view_destroy(window.glanceView);
    window.glanceView = nullptr;
    window.glanceOrigin.reset();
  }
  DestroySpareView(window.id);
  if (window.shell) {
    vge_view_destroy(window.shell);
    window.shell = nullptr;
  }
  for (auto it = gPages.begin(); it != gPages.end();) {
    if (it->second.origin->window == window.id) {
      vge_view_destroy(it->second.view);
      it = gPages.erase(it);
    } else {
      ++it;
    }
  }
  if (window.isPrivate) {
    gDownloads.ClosePrivateWindow(window.id);
  }
  gSnapshots.ClearWindowPrivate(window.id);
  if (!window.privateProfileDir.empty()) {
    DeleteDirectoryTree(window.privateProfileDir);
    window.privateProfileDir.clear();
  }
  {
    std::lock_guard<std::mutex> lock(gWindowHwndsLock);
    gWindowHwnds.erase(window.id);
  }
  gWindows.erase(window.id);
  if (gWindows.empty()) {
    PostQuitMessage(0);
  }
}

LRESULT CALLBACK HostProc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
  Window* window = WindowByHwnd(hwnd);
  switch (msg) {
    case WM_NCCALCSIZE:
      if (wp) {
        if (!window || !window->fullscreen) {
          auto* params = reinterpret_cast<NCCALCSIZE_PARAMS*>(lp);
          const UINT dpi = GetDpiForWindow(hwnd);
          const int frameX = GetSystemMetricsForDpi(SM_CXFRAME, dpi) +
                             GetSystemMetricsForDpi(SM_CXPADDEDBORDER, dpi);
          const int frameY = GetSystemMetricsForDpi(SM_CYFRAME, dpi) +
                             GetSystemMetricsForDpi(SM_CXPADDEDBORDER, dpi);
          params->rgrc[0].left += frameX;
          params->rgrc[0].right -= frameX;
          params->rgrc[0].bottom -= frameY;
          if (IsZoomed(hwnd)) {
            params->rgrc[0].top += frameY;
          }
        }
        return 0;
      }
      return DefWindowProcW(hwnd, msg, wp, lp);
    case WM_NCHITTEST: {
      LRESULT hit = DefWindowProcW(hwnd, msg, wp, lp);
      if (hit != HTCLIENT) {
        return hit;
      }
      if (window && !IsZoomed(hwnd) && !window->fullscreen) {
        POINT p = {GET_X_LPARAM(lp), GET_Y_LPARAM(lp)};
        ScreenToClient(hwnd, &p);
        if (p.y < Scaled(*window, 4)) {
          return HTTOP;
        }
      }
      return HTCLIENT;
    }
    case WM_PARENTNOTIFY: {
      const UINT ev = LOWORD(wp);
      if (ev == WM_CREATE && window && IsShellCovering(*window) && window->shell) {
        if (HWND shellHwnd = static_cast<HWND>(vge_view_native_window(window->shell))) {
          SetWindowPos(shellHwnd, HWND_TOP, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        }
        vge_view_raise(window->shell);
      } else if ((ev == WM_LBUTTONDOWN || ev == WM_RBUTTONDOWN || ev == WM_MBUTTONDOWN) &&
                 window && !window->home && window->overlay && window->hasOverlayRect) {
        const int x = GET_X_LPARAM(lp);
        const int y = GET_Y_LPARAM(lp);
        const int bar = window->fullscreen ? 0 : Scaled(*window, window->topBarHeight);
        const int ox = Scaled(*window, window->overlayCssRect.left);
        const int oy = Scaled(*window, window->overlayCssRect.top);
        const int ow = Scaled(*window, window->overlayCssRect.right);
        const int oh = Scaled(*window, window->overlayCssRect.bottom);
        const bool inOverlay = (x >= ox && x <= ox + ow && y >= oy && y <= oy + oh);
        if (y >= bar && !inOverlay) {
          window->overlay = false;
          window->hasOverlayRect = false;
          window->overlayCssRect = {};
          Layout(*window);
          Broadcast(window->id, "{\"type\":\"dismissOverlay\"}");
        }
      }
      return 0;
    }
    case WM_WINDOWPOSCHANGED:
      if (window) {
        SyncWindowMaximized(*window);
      }
      return DefWindowProcW(hwnd, msg, wp, lp);
    case WM_DPICHANGED:
      if (window && lp) {
        const RECT* suggested = reinterpret_cast<const RECT*>(lp);
        SetWindowPos(hwnd, nullptr, suggested->left, suggested->top,
                     suggested->right - suggested->left,
                     suggested->bottom - suggested->top,
                     SWP_NOZORDER | SWP_NOACTIVATE);
        Layout(*window);
      }
      return 0;
    case WM_SIZE:
      if (window) {
        if (wp != SIZE_MINIMIZED) {
          SyncWindowMaximized(*window);
        }
        Layout(*window);
      }
      return 0;
    case WM_TIMER:
      if (wp == kMruCtrlTimerId && window) {
        if ((GetAsyncKeyState(VK_CONTROL) & 0x8000) == 0) {
          KillTimer(hwnd, kMruCtrlTimerId);
          Broadcast(window->id, "{\"type\":\"command\",\"tab\":\"\",\"command\":\"mruCommit\"}");
        }
        return 0;
      }
      return DefWindowProcW(hwnd, msg, wp, lp);
    case WM_ERASEBKGND: {
      HDC hdc = reinterpret_cast<HDC>(wp);
      RECT rc = {};
      if (hdc && GetClientRect(hwnd, &rc) && gThemeBgBrush) {
        FillRect(hdc, &rc, gThemeBgBrush);
        return 1;
      }
      return DefWindowProcW(hwnd, msg, wp, lp);
    }
    case WM_PAINT: {
      PAINTSTRUCT ps = {};
      HDC hdc = BeginPaint(hwnd, &ps);
      if (hdc && gThemeBgBrush) {
        FillRect(hdc, &ps.rcPaint, gThemeBgBrush);
      }
      EndPaint(hwnd, &ps);
      return 0;
    }
    case WM_DESTROY:
      if (window) {
        CloseWindow(*window);
      }
      return 0;
    default:
      return DefWindowProcW(hwnd, msg, wp, lp);
  }
}

struct CliOptions {
  std::wstring runtime;
  std::wstring shellBase;
  std::vector<std::string> urls;
  bool isPrivate = false;
  bool newWindow = false;
  int remoteDebuggingPort = -1;
};

bool FileExistsRegular(const std::wstring& p) {
  DWORD attr = GetFileAttributesW(p.c_str());
  return attr != INVALID_FILE_ATTRIBUTES && !(attr & FILE_ATTRIBUTE_DIRECTORY);
}

bool EndsWithNoCase(const std::wstring& s, const wchar_t* suffix) {
  const size_t n = wcslen(suffix);
  return s.size() >= n && _wcsicmp(s.c_str() + s.size() - n, suffix) == 0;
}

std::wstring ComputePathHashHex(const std::wstring& path) {
  wchar_t full[32768] = {};
  DWORD len = GetFullPathNameW(path.c_str(), 32768, full, nullptr);
  std::wstring norm = (len > 0 && len < 32768) ? std::wstring(full, len) : path;
  while (!norm.empty() && (norm.back() == L'\\' || norm.back() == L'/')) {
    norm.pop_back();
  }
  uint64_t h = 14695981039346656037ULL;
  for (wchar_t ch : norm) {
    wchar_t lc = towlower(ch);
    h ^= static_cast<uint64_t>(lc & 0xFF);
    h *= 1099511628211ULL;
    h ^= static_cast<uint64_t>((lc >> 8) & 0xFF);
    h *= 1099511628211ULL;
  }
  wchar_t hex[17] = {};
  swprintf_s(hex, L"%016llx", static_cast<unsigned long long>(h));
  return hex;
}

std::string FilePathToFileUrl(const std::wstring& path) {
  wchar_t full[32768] = {};
  DWORD len = GetFullPathNameW(path.c_str(), 32768, full, nullptr);
  if (len == 0 || len >= 32768) {
    return {};
  }
  std::string utf8 = Narrow(std::wstring(full, len));
  for (char& c : utf8) {
    if (c == '\\') c = '/';
  }
  std::string out;
  size_t start = 0;
  if (utf8.size() >= 2 && utf8[0] == '/' && utf8[1] == '/') {
    out = "file://";
    start = 2;
  } else {
    out = "file:///";
  }
  static const char* digits = "0123456789ABCDEF";
  for (size_t i = start; i < utf8.size(); ++i) {
    unsigned char c = static_cast<unsigned char>(utf8[i]);
    const bool isDriveColon = (start == 0 && i == 1 && c == ':');
    if ((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') ||
        c == '-' || c == '_' || c == '.' || c == '~' || c == '/' || isDriveColon) {
      out.push_back(char(c));
    } else {
      out.push_back('%');
      out.push_back(digits[c >> 4]);
      out.push_back(digits[c & 15]);
    }
  }
  return out;
}

std::string NormalizeCliTarget(const std::wstring& raw) {
  if (raw.empty()) {
    return {};
  }
  const std::string utf8 = Narrow(raw);
  if (IsAllowedNavigationUrl(utf8, /*allowFile=*/true)) {
    return utf8;
  }
  if (FileExistsRegular(raw)) {
    const std::string fileUrl = FilePathToFileUrl(raw);
    if (IsAllowedNavigationUrl(fileUrl, /*allowFile=*/true)) {
      return fileUrl;
    }
  }
  return {};
}

CliOptions ParseCliOptions(int argc, wchar_t** argv) {
  CliOptions opts;
  bool endOfFlags = false;
  for (int i = 1; i < argc; ++i) {
    const std::wstring arg = argv[i];
    if (arg.empty()) {
      continue;
    }
    if (!endOfFlags && arg == L"--") {
      endOfFlags = true;
      continue;
    }
    if (!endOfFlags) {
      if (arg.rfind(L"--runtime=", 0) == 0) {
        opts.runtime = arg.substr(10);
        continue;
      }
      if (arg == L"--runtime" && i + 1 < argc) {
        opts.runtime = argv[++i];
        continue;
      }
      if (arg.rfind(L"--shell=", 0) == 0) {
        opts.shellBase = arg.substr(8);
        continue;
      }
      if (arg == L"--shell" && i + 1 < argc) {
        opts.shellBase = argv[++i];
        continue;
      }
      if (arg == L"--private" || arg == L"--incognito") {
        opts.isPrivate = true;
        continue;
      }
      if (arg == L"--new-window") {
        opts.newWindow = true;
        continue;
      }
      if (arg.rfind(L"--remote-debugging-port=", 0) == 0) {
        opts.remoteDebuggingPort = _wtoi(arg.substr(24).c_str());
        continue;
      }
      if (arg == L"--remote-debugging-port" && i + 1 < argc) {
        opts.remoteDebuggingPort = _wtoi(argv[++i]);
        continue;
      }
      if (i == 1 && opts.runtime.empty() && EndsWithNoCase(arg, L".exe") && FileExistsRegular(arg)) {
        opts.runtime = arg;
        if (argc > 2) {
          const std::wstring next = argv[2];
          if (next.rfind(L"http://127.0.0.1:", 0) == 0 || next.rfind(L"http://localhost:", 0) == 0) {
            opts.shellBase = next;
            ++i;
          }
        }
        continue;
      }
      if (arg[0] == L'-') {
        continue;
      }
    }
    const std::string url = NormalizeCliTarget(arg);
    if (!url.empty()) {
      opts.urls.push_back(url);
    }
  }
  return opts;
}

bool ForwardToExistingInstance(const std::wstring& msgTitle, const CliOptions& opts) {
  HWND existing = nullptr;
  for (int attempt = 0; attempt < 30; ++attempt) {
    existing = FindWindowExW(HWND_MESSAGE, nullptr, L"megabrowser_msg", msgTitle.c_str());
    if (existing) {
      break;
    }
    Sleep(50);
  }
  if (!existing) {
    return false;
  }
  DWORD pid = 0;
  GetWindowThreadProcessId(existing, &pid);
  if (pid) {
    AllowSetForegroundWindow(pid);
  }
  std::string wire = opts.isPrivate ? "MODE:PRIVATE" : (opts.newWindow ? "MODE:NEW_WINDOW" : "MODE:DEFAULT");
  for (const std::string& url : opts.urls) {
    if (wire.size() + 1 + url.size() >= kMaxCopyDataBytes) {
      break;
    }
    wire.push_back('\n');
    wire += url;
  }
  COPYDATASTRUCT cds = {};
  cds.dwData = kCopyDataOpenUrls;
  cds.cbData = static_cast<DWORD>(wire.size());
  cds.lpData = const_cast<char*>(wire.data());
  DWORD_PTR res = 0;
  return SendMessageTimeoutW(existing, WM_COPYDATA, 0, reinterpret_cast<LPARAM>(&cds),
                             SMTO_ABORTIFHUNG, 3000, &res) != 0;
}

void HandleExternalOpen(const std::string& wire) {
  bool wantPrivate = false;
  bool wantNewWindow = false;
  std::vector<std::string> urls;
  size_t pos = 0;
  bool firstLine = true;
  while (pos <= wire.size()) {
    size_t nl = wire.find('\n', pos);
    std::string line = (nl == std::string::npos) ? wire.substr(pos) : wire.substr(pos, nl - pos);
    if (firstLine) {
      firstLine = false;
      if (line == "MODE:PRIVATE") {
        wantPrivate = true;
      } else if (line == "MODE:NEW_WINDOW") {
        wantNewWindow = true;
      }
    } else if (IsAllowedNavigationUrl(line, /*allowFile=*/true)) {
      urls.push_back(line);
    }
    if (nl == std::string::npos) {
      break;
    }
    pos = nl + 1;
  }

  Window* target = nullptr;
  if (!wantPrivate && !wantNewWindow) {
    if (Window* fg = WindowByHwnd(GetForegroundWindow()); fg && !fg->isPrivate) {
      target = fg;
    } else {
      for (auto& [wid, win] : gWindows) {
        if (!win.isPrivate && win.hwnd) {
          target = &win;
          break;
        }
      }
    }
  }

  if (!target) {
    const std::string firstOpen = urls.empty() ? std::string() : ("&open=" + QueryEscape(urls[0]));
    Window& win = OpenWindow(wantPrivate, firstOpen);
    for (size_t i = 1; i < urls.size(); ++i) {
      std::string payload = "{\"type\":\"openTabInProfile\",\"url\":" + JsonString(urls[i]) +
                            ",\"identity\":" + JsonString(win.identity) + "}";
      QueueOrBroadcast(win.id, payload);
    }
    SetForegroundWindow(win.hwnd);
    return;
  }

  for (const std::string& url : urls) {
    std::string payload = "{\"type\":\"openTabInProfile\",\"url\":" + JsonString(url) +
                          ",\"identity\":" + JsonString(target->identity) + "}";
    QueueOrBroadcast(target->id, payload);
  }
  if (IsIconic(target->hwnd)) {
    ShowWindow(target->hwnd, SW_RESTORE);
  }
  SetForegroundWindow(target->hwnd);
}

void DrainUiTasks() {
  std::deque<UiTask> batch;
  {
    std::lock_guard<std::mutex> lock(gUiTasksLock);
    batch.swap(gUiTasks);
  }
  for (const auto& task : batch) {
    switch (task.kind) {
      case UiTask::Kind::Command:
        Command(task.path, task.query);
        break;
      case UiTask::Kind::DestroyPage:
        DestroyPage(task.pageId, false);
        break;
      case UiTask::Kind::DestroySpare:
        DestroySpareView(task.windowId, task.spareOrigin);
        break;
      case UiTask::Kind::RestartShell:
        if (Window* restart = WindowById(task.windowId)) {
          const ULONGLONG now = GetTickCount64();
          if (now - restart->lastShellRestartMs > 15000) {
            restart->shellRestarts = 0;
          }
          restart->lastShellRestartMs = now;
          if (++restart->shellRestarts <= 3) {
            StartShell(*restart);
          }
        }
        break;
      case UiTask::Kind::OpenExternal:
        HandleExternalOpen(task.query);
        break;
      case UiTask::Kind::LayoutWindow:
        if (Window* win = WindowById(task.windowId)) {
          Layout(*win);
        }
        break;
      case UiTask::Kind::Callback:
        if (task.callback) {
          task.callback();
        }
        break;
    }
  }
}

LRESULT CALLBACK MessageWindowProc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
  if (msg == kDrainUiTasksMessage) {
    DrainUiTasks();
    return 0;
  }
  if (msg == WM_COPYDATA) {
    const auto* cds = reinterpret_cast<const COPYDATASTRUCT*>(lp);
    if (cds && cds->dwData == kCopyDataOpenUrls && cds->cbData > 0 &&
        cds->cbData <= kMaxCopyDataBytes && cds->lpData) {
      UiTask task;
      task.kind = UiTask::Kind::OpenExternal;
      task.query.assign(static_cast<const char*>(cds->lpData), cds->cbData);
      PostUiTask(std::move(task));
      return TRUE;
    }
    return FALSE;
  }
  return DefWindowProcW(hwnd, msg, wp, lp);
}

Window& OpenWindow(bool private_, const std::string& open, int x, int y, const std::string& identity, const std::string& lang) {
  const int id = gNextWindow++;
  Window& window = gWindows[id];
  window.id = id;
  window.isPrivate = private_;
  window.identity = private_ ? "private" : (identity.empty() ? "default" : identity);
  if (private_) {
    window.privateProfileDir = CreatePrivateProfileDir(id);
  }
  HWND anchor = gWindows.size() > 1 ? GetForegroundWindow() : nullptr;
  if (anchor && !WindowByHwnd(anchor)) {
    anchor = nullptr;
  }
  int w = 1440;
  int h = 900;
  ClampWindowRectToWorkArea(x, y, w, h, anchor);
  window.hwnd = CreateWindowExW(0, L"megabrowser_host", L"MegaBrowser",
                                WS_OVERLAPPEDWINDOW | WS_CLIPCHILDREN, x, y, w, h, nullptr,
                                nullptr, GetModuleHandleW(nullptr), nullptr);
  {
    std::lock_guard<std::mutex> lock(gWindowHwndsLock);
    gWindowHwnds[id] = window.hwnd;
  }
  HINSTANCE hInst = GetModuleHandleW(nullptr);
  if (HICON bigIcon = static_cast<HICON>(LoadImageW(hInst, MAKEINTRESOURCEW(1), IMAGE_ICON, 32, 32, LR_DEFAULTCOLOR))) {
    SendMessageW(window.hwnd, WM_SETICON, ICON_BIG, reinterpret_cast<LPARAM>(bigIcon));
  }
  if (HICON smallIcon = static_cast<HICON>(LoadImageW(hInst, MAKEINTRESOURCEW(1), IMAGE_ICON, 16, 16, LR_DEFAULTCOLOR))) {
    SendMessageW(window.hwnd, WM_SETICON, ICON_SMALL, reinterpret_cast<LPARAM>(smallIcon));
  }
  const BOOL dark = gIsDarkTheme.load(std::memory_order_relaxed) ? TRUE : FALSE;
  DwmSetWindowAttribute(window.hwnd, 20, &dark, sizeof(dark));
  const MARGINS margins = {0, 0, 1, 0};
  DwmExtendFrameIntoClientArea(window.hwnd, &margins);
  SetWindowPos(window.hwnd, nullptr, 0, 0, 0, 0,
               SWP_FRAMECHANGED | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER);
  ShowWindow(window.hwnd, SW_SHOW);
  UpdateWindow(window.hwnd);
  SyncWindowMaximized(window);
  std::string resolvedLang = NormalizeSupportedLang(lang);
  if (resolvedLang.empty()) {
    resolvedLang = ResolveInitialLang();
  }
  const std::wstring query = gShellBase +
                             (gShellBase.find(L'?') == std::wstring::npos ? L"?" : L"&") +
                             L"embedded=1&host=" + std::to_wstring(gPort) + L"&window=" +
                             std::to_wstring(id) + (private_ ? L"&private=1" : L"") +
                             (resolvedLang.empty() ? L"" : (L"&lang=" + Widen(resolvedLang)));
  window.shellUrl = query + Widen(open);
  StartShell(window);
  window.shellUrl = query;
  if (!private_ && open.empty()) {
    EnsureSpareView(window);
  }
  return window;
}

void RunOnUiSync(std::function<void()> fn) {
  auto lock = std::make_shared<std::mutex>();
  auto cv = std::make_shared<std::condition_variable>();
  auto done = std::make_shared<bool>(false);
  UiTask task;
  task.kind = UiTask::Kind::Callback;
  task.callback = [lock, cv, done, fn = std::move(fn)]() mutable {
    fn();
    {
      std::lock_guard<std::mutex> lk(*lock);
      *done = true;
    }
    cv->notify_one();
  };
  PostUiTask(std::move(task));
  std::unique_lock<std::mutex> lk(*lock);
  cv->wait_for(lk, std::chrono::seconds(8), [&] { return *done; });
}

bool CaptureCdpScreenshot(const mb_cdp::ScreenshotRequest& req, std::string& outBase64) {
  mb_snapshots::CapturedFrame frame;
  bool captured = false;
  RunOnUiSync([&] {
    auto pit = gPages.find(Widen(req.targetId));
    if (pit == gPages.end() || !pit->second.view || !pit->second.origin) return;
    Window* win = WindowById(pit->second.origin->window);
    if (!win || !win->hwnd) return;
    HWND pageHwnd = static_cast<HWND>(vge_view_native_window(pit->second.view));
    const int bar = win->fullscreen ? 0 : Scaled(*win, kShellCssHeight);
    if (mb_snapshots::CaptureViewportFrame(win->hwnd, pageHwnd, bar, frame)) {
      captured = true;
      return;
    }
    HWND grabHwnd = (pageHwnd && IsWindow(pageHwnd)) ? pageHwnd : win->hwnd;
    RECT rc = {};
    if (!GetClientRect(grabHwnd, &rc)) return;
    const int w = rc.right - rc.left;
    const int h = rc.bottom - rc.top;
    if (w < 8 || h < 8) return;
    HDC screenDc = GetDC(nullptr);
    if (!screenDc) return;
    HDC memDc = CreateCompatibleDC(screenDc);
    if (!memDc) { ReleaseDC(nullptr, screenDc); return; }
    BITMAPINFO bmi = {};
    bmi.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
    bmi.bmiHeader.biWidth = w;
    bmi.bmiHeader.biHeight = -h;
    bmi.bmiHeader.biPlanes = 1;
    bmi.bmiHeader.biBitCount = 32;
    bmi.bmiHeader.biCompression = BI_RGB;
    void* bits = nullptr;
    HBITMAP dib = CreateDIBSection(screenDc, &bmi, DIB_RGB_COLORS, &bits, nullptr, 0);
    if (dib && bits) {
      HGDIOBJ old = SelectObject(memDc, dib);
      memset(bits, 0xFF, size_t(w) * size_t(h) * 4);
      if (PrintWindow(grabHwnd, memDc, PW_RENDERFULLCONTENT)) {
        GdiFlush();
        frame.width = w;
        frame.height = h;
        frame.bgra.assign(static_cast<uint8_t*>(bits),
                          static_cast<uint8_t*>(bits) + size_t(w) * size_t(h) * 4);
        captured = true;
      }
      SelectObject(memDc, old);
      DeleteObject(dib);
    }
    DeleteDC(memDc);
    ReleaseDC(nullptr, screenDc);
  });
  if (!captured || frame.width <= 0 || frame.height <= 0) return false;
  if (req.hasClip && req.clipW > 0 && req.clipH > 0) {
    const int cx = (std::max)(0, (std::min)(frame.width - 1, int(req.clipX)));
    const int cy = (std::max)(0, (std::min)(frame.height - 1, int(req.clipY)));
    const int cw = (std::max)(1, (std::min)(frame.width - cx, int(req.clipW)));
    const int ch = (std::max)(1, (std::min)(frame.height - cy, int(req.clipH)));
    mb_snapshots::CapturedFrame cropped;
    cropped.width = cw;
    cropped.height = ch;
    cropped.bgra.resize(size_t(cw) * size_t(ch) * 4);
    for (int y = 0; y < ch; ++y) {
      memcpy(cropped.bgra.data() + size_t(y) * size_t(cw) * 4,
             frame.bgra.data() + (size_t(cy + y) * size_t(frame.width) + size_t(cx)) * 4,
             size_t(cw) * 4);
    }
    frame = std::move(cropped);
  }
  std::vector<uint8_t> encoded;
  if (!mb_cdp::EncodeBgraToFormat(frame, req.format, req.quality, encoded)) return false;
  outBase64 = mb_cdp::Base64Encode(encoded.data(), encoded.size());
  return true;
}

void StartCdpServer(int port, const std::wstring& dataRoot) {
  static std::mutex sCdpStartLock;
  std::lock_guard<std::mutex> lock(sCdpStartLock);
  if (gCdp.Running()) return;
  mb_cdp::HostHooks hooks;
  hooks.sendToTarget = [](const std::string& targetId, const std::string& json) {
    UiTask task;
    task.kind = UiTask::Kind::Callback;
    task.callback = [targetId, json] {
      auto it = gPages.find(Widen(targetId));
      if (it != gPages.end() && it->second.view) {
        vge_view_cdp_send(it->second.view, json.c_str());
      }
    };
    PostUiTask(std::move(task));
  };
  hooks.createTarget = [](const std::string& url) -> std::string {
    const std::string tabId = "cdp-" + std::to_string(GetCurrentProcessId()) + "-" +
                              std::to_string(gNextCdpTabSeq.fetch_add(1));
    const std::string safeUrl = IsAllowedNavigationUrl(url, true) ? url : "about:blank";
    bool created = false;
    RunOnUiSync([&] {
      Window* win = nullptr;
      for (auto& [wid, w] : gWindows) {
        if (!w.isPrivate && w.hwnd) { win = &w; break; }
      }
      if (!win && !gWindows.empty()) win = &gWindows.begin()->second;
      if (!win) return;
      const std::string ident = win->identity.empty() ? (win->isPrivate ? "private" : "default") : win->identity;
      const bool persistent = !win->isPrivate;
      std::wstring prof = ProfileFor(*win, ident, persistent);
      StartPage(*win, Widen(tabId), safeUrl, ident, persistent, prof);
      win->shown = Widen(tabId);
      win->home = false;
      Layout(*win);
      std::string payload = "{\"type\":\"cdpOpenTab\",\"tab\":" + JsonString(tabId) +
                            ",\"url\":" + JsonString(safeUrl) + "}";
      QueueOrBroadcast(win->id, payload);
      created = gPages.count(Widen(tabId)) > 0;
    });
    return created ? tabId : std::string();
  };
  hooks.closeTarget = [](const std::string& targetId) -> bool {
    bool existed = false;
    RunOnUiSync([&] {
      auto it = gPages.find(Widen(targetId));
      int winId = 0;
      if (it != gPages.end()) {
        existed = true;
        winId = it->second.origin ? it->second.origin->window : 0;
      } else {
        winId = gCdp.WindowOfTarget(targetId);
        existed = winId != 0;
      }
      if (!existed) return;
      if (winId != 0) {
        Broadcast(winId, "{\"type\":\"cdpCloseTab\",\"tab\":" + JsonString(targetId) + "}");
      }
      if (it != gPages.end()) {
        DestroyPage(Widen(targetId), true);
      } else {
        gCdp.NotifyTargetDestroyed(targetId);
      }
      if (Window* win = WindowById(winId)) Layout(*win);
    });
    return existed;
  };
  hooks.activateTarget = [](const std::string& targetId) -> bool {
    bool existed = false;
    RunOnUiSync([&] {
      auto it = gPages.find(Widen(targetId));
      int winId = 0;
      if (it != gPages.end()) {
        existed = true;
        winId = it->second.origin ? it->second.origin->window : 0;
      } else {
        winId = gCdp.WindowOfTarget(targetId);
        existed = winId != 0;
      }
      if (!existed) return;
      if (winId != 0) {
        Broadcast(winId, "{\"type\":\"cdpActivateTab\",\"tab\":" + JsonString(targetId) + "}");
      }
      if (it != gPages.end()) {
        if (Window* win = WindowById(winId)) {
          win->shown = Widen(targetId);
          win->home = false;
          Layout(*win);
        }
      }
    });
    return existed;
  };
  hooks.captureScreenshot = CaptureCdpScreenshot;
  hooks.resizeTarget = [](const std::string& targetId, int width, int height) {
    RunOnUiSync([&] {
      auto it = gPages.find(Widen(targetId));
      if (it == gPages.end() || !it->second.origin) return;
      Window* win = WindowById(it->second.origin->window);
      if (!win || !win->hwnd) return;
      const int bar = win->fullscreen ? 0 : Scaled(*win, kShellCssHeight);
      RECT rc = {0, 0, width, height + bar};
      AdjustWindowRectEx(&rc, DWORD(GetWindowLongPtrW(win->hwnd, GWL_STYLE)), FALSE,
                         DWORD(GetWindowLongPtrW(win->hwnd, GWL_EXSTYLE)));
      SetWindowPos(win->hwnd, nullptr, 0, 0, rc.right - rc.left, rc.bottom - rc.top,
                   SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE);
      Layout(*win);
    });
  };
  hooks.closeBrowser = [] {
    UiTask task;
    task.kind = UiTask::Kind::Callback;
    task.callback = [] { PostQuitMessage(0); };
    PostUiTask(std::move(task));
  };
  hooks.getWindowBounds = [](int& windowId, int& left, int& top, int& width, int& height) {
    RunOnUiSync([&] {
      Window* win = WindowById(windowId);
      if (!win && !gWindows.empty()) win = &gWindows.begin()->second;
      if (!win || !win->hwnd) return;
      windowId = win->id;
      RECT rc = {};
      if (GetWindowRect(win->hwnd, &rc)) {
        left = rc.left; top = rc.top;
        width = rc.right - rc.left; height = rc.bottom - rc.top;
      }
    });
    return std::vector<int>{};
  };
  hooks.setWindowBounds = [](int windowId, int left, int top, int width, int height) {
    RunOnUiSync([&] {
      Window* win = WindowById(windowId);
      if (!win && !gWindows.empty()) win = &gWindows.begin()->second;
      if (!win || !win->hwnd) return;
      UINT flags = SWP_NOZORDER | SWP_NOACTIVATE;
      if (left < 0 && top < 0) flags |= SWP_NOMOVE;
      if (width <= 0 || height <= 0) flags |= SWP_NOSIZE;
      SetWindowPos(win->hwnd, nullptr, left, top, width, height, flags);
      Layout(*win);
    });
  };
  if (gCdp.Start(port, dataRoot, std::move(hooks))) {
    fprintf(stderr, "DevTools listening on ws://127.0.0.1:%d/devtools/browser/megabrowser-%lu\n",
            gCdp.Port(), static_cast<unsigned long>(GetCurrentProcessId()));
    fflush(stderr);
  }
}

void StartCdpIfConfigured(const CliOptions& cli, const std::wstring& dataRoot) {
  int port = cli.remoteDebuggingPort;
  if (port < 0) {
    wchar_t envPort[32] = {};
    if (GetEnvironmentVariableW(L"MEGABROWSER_REMOTE_DEBUGGING_PORT", envPort, 32) > 0) {
      port = _wtoi(envPort);
    }
  }
  if (port < 0) return;
  StartCdpServer(port, dataRoot);
}

}  // namespace

int wmain(int argc, wchar_t** argv) {
  SetDefaultDllDirectories(LOAD_LIBRARY_SEARCH_APPLICATION_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32);
  SetCurrentProcessExplicitAppUserModelID(L"VibeGameEngine.MegaBrowser");
  SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
  if (HANDLE job = CreateJobObjectW(nullptr, nullptr)) {
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION info = {};
    info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    SetInformationJobObject(job, JobObjectExtendedLimitInformation, &info, sizeof(info));
    AssignProcessToJobObject(job, GetCurrentProcess());
  }
  const CliOptions cli = ParseCliOptions(argc, argv);

  wchar_t local[MAX_PATH] = {};
  GetEnvironmentVariableW(L"LOCALAPPDATA", local, MAX_PATH);
  const std::wstring dataRoot = std::wstring(local) + L"\\Megabrowser";
  gDataRoot = dataRoot;
  const std::wstring instanceHash = ComputePathHashHex(dataRoot);
  const std::wstring mutexName = L"Local\\MegaBrowser.Instance." + instanceHash;
  const std::wstring msgTitle = L"MegaBrowser.Msg." + instanceHash;

  HANDLE instanceMutex = CreateMutexW(nullptr, FALSE, mutexName.c_str());
  if (instanceMutex && GetLastError() == ERROR_ALREADY_EXISTS) {
    if (ForwardToExistingInstance(msgTitle, cli)) {
      CloseHandle(instanceMutex);
      return 0;
    }
  }

  gToken = GenerateToken(32);
  if (gToken.empty()) {
    fwprintf(stderr, L"Failed to generate session token\n");
    if (instanceMutex) CloseHandle(instanceMutex);
    return 1;
  }

  wchar_t exeBuf[MAX_PATH] = {};
  GetModuleFileNameW(nullptr, exeBuf, MAX_PATH);
  std::wstring exeDir(exeBuf);
  if (size_t slash = exeDir.find_last_of(L"\\/"); slash != std::wstring::npos) {
    exeDir.resize(slash);
  }

  std::wstring runtime;
  if (!cli.runtime.empty()) {
    runtime = cli.runtime;
  } else if (FileExistsRegular(exeDir + L"\\MegaBrowserRuntime.exe")) {
    runtime = exeDir + L"\\MegaBrowserRuntime.exe";
  } else if (FileExistsRegular(exeDir + L"\\VgeBedrockTest.exe")) {
    runtime = exeDir + L"\\VgeBedrockTest.exe";
  } else {
    wchar_t rtEnv[MAX_PATH] = {};
    if (GetEnvironmentVariableW(L"MEGABROWSER_RUNTIME", rtEnv, MAX_PATH) > 0) {
      runtime = rtEnv;
    } else {
      fwprintf(stderr, L"MegaBrowserRuntime.exe not found next to MegaBrowser.exe\n");
      if (instanceMutex) CloseHandle(instanceMutex);
      return 1;
    }
  }

  gProfiles = dataRoot + L"\\profiles";
  gUserKeymap = dataRoot + L"\\keymap.json";
  gCompiledKeymap = dataRoot + L"\\keymap.compiled";
  gStateFile = dataRoot + L"\\state.json";
  gInstallerLangFile = dataRoot + L"\\installer-lang.txt";
  CreateDirectoryW(dataRoot.c_str(), nullptr);
  CreateDirectoryW(gProfiles.c_str(), nullptr);
  gDownloads.Init(dataRoot, [] { Broadcast(0, "{\"type\":\"downloadsChanged\",\"tab\":\"\"}"); });
  gShaderCache.Init(gProfiles, [](const std::string& json) { Broadcast(0, json); });
  wchar_t traceBuf[MAX_PATH] = {};
  if (GetEnvironmentVariableW(L"MEGABROWSER_NAV_TRACE", traceBuf, MAX_PATH) > 0) {
    gNavTracePath = traceBuf;
  }
  wchar_t noSpareBuf[16] = {};
  if (GetEnvironmentVariableW(L"MEGABROWSER_DISABLE_SPARE_VIEW", noSpareBuf, 16) > 0 &&
      noSpareBuf[0] == L'1') {
    gDisableSpareView = true;
  }
  gSnapshots.Init(dataRoot, [](int winId, const std::string& tabId, uint64_t rev) {
    Broadcast(winId, "{\"type\":\"snapshot\",\"tab\":" + JsonString(tabId) +
                         ",\"rev\":" + std::to_string(rev) + "}");
  });

  WSADATA wsa;
  WSAStartup(MAKEWORD(2, 2), &wsa);
  SOCKET listener = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
  sockaddr_in address = {};
  address.sin_family = AF_INET;
  address.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  address.sin_port = 0;
  bind(listener, reinterpret_cast<sockaddr*>(&address), sizeof(address));
  listen(listener, 16);
  int length = sizeof(address);
  getsockname(listener, reinterpret_cast<sockaddr*>(&address), &length);
  gPort = ntohs(address.sin_port);
  gExtensions.Init(exeDir, local, gPort);

  if (!cli.shellBase.empty()) {
    gShellBase = cli.shellBase;
  } else if (FileExistsRegular(exeDir + L"\\dist\\index.html")) {
    gAppDir = exeDir + L"\\dist";
    gShellBase = L"http://127.0.0.1:" + std::to_wstring(gPort) + L"/";
  } else if (FileExistsRegular(exeDir + L"\\..\\dist\\index.html")) {
    gAppDir = exeDir + L"\\..\\dist";
    gShellBase = L"http://127.0.0.1:" + std::to_wstring(gPort) + L"/";
  } else {
    wchar_t devShell[512] = {};
    if (GetEnvironmentVariableW(L"MEGABROWSER_DEV_SHELL", devShell, 512) > 0) {
      gShellBase = devShell;
    } else {
      fwprintf(stderr, L"dist\\index.html not found\n");
      closesocket(listener);
      WSACleanup();
      if (instanceMutex) CloseHandle(instanceMutex);
      return 1;
    }
  }
  gAllowedOrigin = ExtractOrigin(Narrow(gShellBase));
  if (gAllowedOrigin.empty()) {
    fwprintf(stderr, L"Invalid shell base URL\n");
    if (instanceMutex) CloseHandle(instanceMutex);
    return 1;
  }

  VgeBedrockSettings settings = {runtime.c_str(), gCompiledKeymap.c_str()};
  if (!vge_bedrock_initialize(&settings)) {
    fwprintf(stderr, L"vge_bedrock_initialize failed\n");
    if (instanceMutex) CloseHandle(instanceMutex);
    return 1;
  }

  ApplyThemeBrush(ResolveThemeIsDark(ReadFileText(gStateFile)));
  WNDCLASSW wc = {};
  wc.lpfnWndProc = HostProc;
  wc.hInstance = GetModuleHandleW(nullptr);
  wc.lpszClassName = L"megabrowser_host";
  wc.hIcon = LoadIconW(wc.hInstance, MAKEINTRESOURCEW(1));
  wc.hCursor = LoadCursor(nullptr, IDC_ARROW);
  wc.hbrBackground = gThemeBgBrush;
  RegisterClassW(&wc);

  WNDCLASSW msgWc = {};
  msgWc.lpfnWndProc = MessageWindowProc;
  msgWc.hInstance = wc.hInstance;
  msgWc.lpszClassName = L"megabrowser_msg";
  RegisterClassW(&msgWc);
  gMessageWindow = CreateWindowExW(0, msgWc.lpszClassName, msgTitle.c_str(), 0, 0, 0, 0, 0,
                                   HWND_MESSAGE, nullptr, wc.hInstance, nullptr);

  const std::string initialOpen = cli.urls.empty() ? std::string() : ("&open=" + QueryEscape(cli.urls[0]));
  Window& initialWin = OpenWindow(cli.isPrivate, initialOpen);
  for (size_t i = 1; i < cli.urls.size(); ++i) {
    std::string payload = "{\"type\":\"openTabInProfile\",\"url\":" + JsonString(cli.urls[i]) +
                          ",\"identity\":" + JsonString(initialWin.identity) + "}";
    QueueOrBroadcast(initialWin.id, payload);
  }
  std::thread(Serve, listener).detach();
  StartCdpIfConfigured(cli, dataRoot);

  MSG msg;
  while (GetMessageW(&msg, nullptr, 0, 0) > 0) {
    TranslateMessage(&msg);
    DispatchMessageW(&msg);
  }
  gCdp.Stop();
  closesocket(listener);
  for (int i = 0; i < 50 && gActiveClients.load(std::memory_order_relaxed) > 0; ++i) {
    Sleep(10);
  }
  std::vector<std::wstring> privDirs;
  for (auto& [wid, win] : gWindows) {
    if (!win.privateProfileDir.empty()) {
      privDirs.push_back(win.privateProfileDir);
    }
  }
  while (!gSpareViews.empty()) {
    DestroySpareView(gSpareViews.begin()->first);
  }
  gSnapshots.Shutdown();
  gShaderCache.Shutdown();
  gDownloads.Shutdown();
  vge_bedrock_shutdown();
  for (const auto& dir : privDirs) {
    DeleteDirectoryTree(dir);
  }
  WSACleanup();
  if (instanceMutex) CloseHandle(instanceMutex);
  return 0;
}
