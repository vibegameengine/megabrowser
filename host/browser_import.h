#pragma once

#include <windows.h>

#include <algorithm>
#include <cstdint>
#include <cstring>
#include <map>
#include <set>
#include <string>
#include <vector>

namespace mb_import {

struct ImportedItem {
  std::string url;
  std::string title;
};

struct ImportSource {
  std::string id;
  std::string browser;
  std::string label;
  std::string profile;
  std::wstring dir;
  bool hasTabs = false;
  bool hasBookmarks = false;
};

struct ImportResult {
  bool ok = false;
  std::string browser;
  std::string error;
  std::vector<std::string> warnings;
  std::vector<ImportedItem> tabs;
  std::vector<ImportedItem> bookmarks;
};

inline std::string NarrowUtf8(const std::wstring& w) {
  if (w.empty()) return "";
  int n = WideCharToMultiByte(CP_UTF8, 0, w.data(), int(w.size()), nullptr, 0, nullptr, nullptr);
  if (n <= 0) return "";
  std::string out(size_t(n), '\0');
  WideCharToMultiByte(CP_UTF8, 0, w.data(), int(w.size()), out.data(), n, nullptr, nullptr);
  return out;
}

inline std::string JsonEsc(const std::string& s) {
  std::string out = "\"";
  for (unsigned char c : s) {
    if (c == '\\') out += "\\\\";
    else if (c == '"') out += "\\\"";
    else if (c == '\n') out += "\\n";
    else if (c == '\r') out += "\\r";
    else if (c == '\t') out += "\\t";
    else if (c < 0x20) {
      char buf[8];
      snprintf(buf, sizeof(buf), "\\u%04x", c);
      out += buf;
    } else {
      out.push_back(char(c));
    }
  }
  out.push_back('"');
  return out;
}

inline bool IsHttpUrl(const std::string& url) {
  return url.rfind("http://", 0) == 0 || url.rfind("https://", 0) == 0;
}

inline bool ReadFileShared(const std::wstring& path, std::string& out, size_t maxBytes = 64 * 1024 * 1024) {
  out.clear();
  HANDLE h = CreateFileW(path.c_str(), GENERIC_READ,
                         FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                         nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
  if (h == INVALID_HANDLE_VALUE) return false;
  LARGE_INTEGER sz = {};
  if (!GetFileSizeEx(h, &sz) || sz.QuadPart < 0 || static_cast<uint64_t>(sz.QuadPart) > maxBytes) {
    CloseHandle(h);
    return false;
  }
  out.resize(size_t(sz.QuadPart));
  size_t off = 0;
  while (off < out.size()) {
    DWORD chunk = DWORD(std::min<size_t>(out.size() - off, 1 << 20));
    DWORD got = 0;
    if (!ReadFile(h, out.data() + off, chunk, &got, nullptr) || got == 0) {
      CloseHandle(h);
      out.clear();
      return false;
    }
    off += got;
  }
  CloseHandle(h);
  return true;
}

inline bool FileExists(const std::wstring& path) {
  DWORD attr = GetFileAttributesW(path.c_str());
  return attr != INVALID_FILE_ATTRIBUTES && (attr & FILE_ATTRIBUTE_DIRECTORY) == 0;
}

inline bool DirExists(const std::wstring& path) {
  DWORD attr = GetFileAttributesW(path.c_str());
  return attr != INVALID_FILE_ATTRIBUTES && (attr & FILE_ATTRIBUTE_DIRECTORY) != 0;
}

inline std::wstring NewestFileMatching(const std::wstring& dir, const std::wstring& pattern) {
  WIN32_FIND_DATAW fd = {};
  HANDLE h = FindFirstFileW((dir + L"\\" + pattern).c_str(), &fd);
  if (h == INVALID_HANDLE_VALUE) return L"";
  std::wstring best;
  ULARGE_INTEGER bestTime = {};
  do {
    if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) continue;
    ULARGE_INTEGER t = {};
    t.LowPart = fd.ftLastWriteTime.dwLowDateTime;
    t.HighPart = fd.ftLastWriteTime.dwHighDateTime;
    if (best.empty() || t.QuadPart > bestTime.QuadPart) {
      bestTime = t;
      best = dir + L"\\" + fd.cFileName;
    }
  } while (FindNextFileW(h, &fd));
  FindClose(h);
  return best;
}

inline bool DecompressMozLz4(const std::string& raw, std::string& out) {
  out.clear();
  if (raw.size() < 12 || std::memcmp(raw.data(), "mozLz40\0", 8) != 0) return false;
  uint32_t expected = 0;
  std::memcpy(&expected, raw.data() + 8, 4);
  if (expected > 64 * 1024 * 1024) return false;
  out.reserve(expected);
  const uint8_t* src = reinterpret_cast<const uint8_t*>(raw.data()) + 12;
  const uint8_t* end = reinterpret_cast<const uint8_t*>(raw.data()) + raw.size();
  while (src < end) {
    uint8_t token = *src++;
    size_t litLen = token >> 4;
    if (litLen == 15) {
      uint8_t b = 255;
      while (src < end && b == 255) {
        b = *src++;
        litLen += b;
      }
    }
    if (size_t(end - src) < litLen || out.size() + litLen > expected) {
      out.clear();
      return false;
    }
    out.append(reinterpret_cast<const char*>(src), litLen);
    src += litLen;
    if (src >= end) break;
    if (size_t(end - src) < 2) {
      out.clear();
      return false;
    }
    uint16_t offset = uint16_t(src[0]) | (uint16_t(src[1]) << 8);
    src += 2;
    if (offset == 0 || offset > out.size()) {
      out.clear();
      return false;
    }
    size_t matchLen = (token & 0x0F) + 4;
    if ((token & 0x0F) == 15) {
      uint8_t b = 255;
      while (src < end && b == 255) {
        b = *src++;
        matchLen += b;
      }
    }
    if (out.size() + matchLen > expected) {
      out.clear();
      return false;
    }
    size_t copyPos = out.size() - offset;
    for (size_t i = 0; i < matchLen; ++i) {
      out.push_back(out[copyPos + i]);
    }
  }
  return out.size() == expected;
}

inline void AppendUtf8Codepoint(std::string& out, uint32_t cp) {
  if (cp <= 0x7F) {
    out.push_back(char(cp));
  } else if (cp <= 0x7FF) {
    out.push_back(char(0xC0 | (cp >> 6)));
    out.push_back(char(0x80 | (cp & 0x3F)));
  } else if (cp <= 0xFFFF) {
    out.push_back(char(0xE0 | (cp >> 12)));
    out.push_back(char(0x80 | ((cp >> 6) & 0x3F)));
    out.push_back(char(0x80 | (cp & 0x3F)));
  } else if (cp <= 0x10FFFF) {
    out.push_back(char(0xF0 | (cp >> 18)));
    out.push_back(char(0x80 | ((cp >> 12) & 0x3F)));
    out.push_back(char(0x80 | ((cp >> 6) & 0x3F)));
    out.push_back(char(0x80 | (cp & 0x3F)));
  }
}

struct JsonValue {
  enum Kind { Null, Bool, Number, String, Array, Object } kind = Null;
  double num = 0;
  bool flag = false;
  std::string str;
  std::vector<JsonValue> arr;
  std::map<std::string, JsonValue> obj;

  const JsonValue* Get(const std::string& k) const {
    if (kind != Object) return nullptr;
    auto it = obj.find(k);
    return it == obj.end() ? nullptr : &it->second;
  }
  std::string Str(const std::string& k) const {
    const JsonValue* v = Get(k);
    return (v && v->kind == String) ? v->str : "";
  }
};

class JsonParser {
 public:
  explicit JsonParser(const std::string& s) : s_(s) {}

  bool Parse(JsonValue& out) {
    SkipWs();
    if (!ParseVal(out, 0)) return false;
    SkipWs();
    return pos_ == s_.size();
  }

 private:
  const std::string& s_;
  size_t pos_ = 0;

  void SkipWs() {
    while (pos_ < s_.size() && (s_[pos_] == ' ' || s_[pos_] == '\t' || s_[pos_] == '\n' || s_[pos_] == '\r')) {
      ++pos_;
    }
  }

  bool ParseVal(JsonValue& out, int depth) {
    if (depth > 64 || pos_ >= s_.size()) return false;
    SkipWs();
    if (pos_ >= s_.size()) return false;
    char c = s_[pos_];
    if (c == '{') return ParseObj(out, depth + 1);
    if (c == '[') return ParseArr(out, depth + 1);
    if (c == '"') {
      out.kind = JsonValue::String;
      return ParseStr(out.str);
    }
    if (c == 't' && s_.compare(pos_, 4, "true") == 0) {
      pos_ += 4;
      out.kind = JsonValue::Bool;
      out.flag = true;
      return true;
    }
    if (c == 'f' && s_.compare(pos_, 5, "false") == 0) {
      pos_ += 5;
      out.kind = JsonValue::Bool;
      out.flag = false;
      return true;
    }
    if (c == 'n' && s_.compare(pos_, 4, "null") == 0) {
      pos_ += 4;
      out.kind = JsonValue::Null;
      return true;
    }
    if (c == '-' || (c >= '0' && c <= '9')) {
      size_t start = pos_;
      if (s_[pos_] == '-') ++pos_;
      while (pos_ < s_.size() && ((s_[pos_] >= '0' && s_[pos_] <= '9') || s_[pos_] == '.' || s_[pos_] == 'e' || s_[pos_] == 'E' || s_[pos_] == '+' || s_[pos_] == '-')) {
        ++pos_;
      }
      out.kind = JsonValue::Number;
      out.num = strtod(s_.substr(start, pos_ - start).c_str(), nullptr);
      return true;
    }
    return false;
  }

  bool ParseHex4(uint32_t& out) {
    if (pos_ + 4 > s_.size()) return false;
    out = 0;
    for (int i = 0; i < 4; ++i) {
      char c = s_[pos_++];
      out <<= 4;
      if (c >= '0' && c <= '9') out |= uint32_t(c - '0');
      else if (c >= 'a' && c <= 'f') out |= uint32_t(c - 'a' + 10);
      else if (c >= 'A' && c <= 'F') out |= uint32_t(c - 'A' + 10);
      else return false;
    }
    return true;
  }

  bool ParseStr(std::string& out) {
    out.clear();
    if (pos_ >= s_.size() || s_[pos_] != '"') return false;
    ++pos_;
    while (pos_ < s_.size()) {
      char c = s_[pos_++];
      if (c == '"') return true;
      if (c == '\\') {
        if (pos_ >= s_.size()) return false;
        char e = s_[pos_++];
        if (e == '"' || e == '\\' || e == '/') out.push_back(e);
        else if (e == 'b') out.push_back('\b');
        else if (e == 'f') out.push_back('\f');
        else if (e == 'n') out.push_back('\n');
        else if (e == 'r') out.push_back('\r');
        else if (e == 't') out.push_back('\t');
        else if (e == 'u') {
          uint32_t cp = 0;
          if (!ParseHex4(cp)) return false;
          if (cp >= 0xD800 && cp <= 0xDBFF && pos_ + 2 <= s_.size() && s_[pos_] == '\\' && s_[pos_ + 1] == 'u') {
            pos_ += 2;
            uint32_t low = 0;
            if (!ParseHex4(low)) return false;
            cp = 0x10000 + (((cp - 0xD800) << 10) | (low - 0xDC00));
          }
          AppendUtf8Codepoint(out, cp);
        } else {
          return false;
        }
      } else {
        out.push_back(c);
      }
    }
    return false;
  }

  bool ParseArr(JsonValue& out, int depth) {
    out.kind = JsonValue::Array;
    ++pos_;
    SkipWs();
    if (pos_ < s_.size() && s_[pos_] == ']') {
      ++pos_;
      return true;
    }
    while (pos_ < s_.size()) {
      JsonValue elem;
      if (!ParseVal(elem, depth)) return false;
      out.arr.push_back(std::move(elem));
      SkipWs();
      if (pos_ < s_.size() && s_[pos_] == ',') {
        ++pos_;
        continue;
      }
      if (pos_ < s_.size() && s_[pos_] == ']') {
        ++pos_;
        return true;
      }
      return false;
    }
    return false;
  }

  bool ParseObj(JsonValue& out, int depth) {
    out.kind = JsonValue::Object;
    ++pos_;
    SkipWs();
    if (pos_ < s_.size() && s_[pos_] == '}') {
      ++pos_;
      return true;
    }
    while (pos_ < s_.size()) {
      SkipWs();
      std::string key;
      if (!ParseStr(key)) return false;
      SkipWs();
      if (pos_ >= s_.size() || s_[pos_] != ':') return false;
      ++pos_;
      JsonValue val;
      if (!ParseVal(val, depth)) return false;
      out.obj[std::move(key)] = std::move(val);
      SkipWs();
      if (pos_ < s_.size() && s_[pos_] == ',') {
        ++pos_;
        continue;
      }
      if (pos_ < s_.size() && s_[pos_] == '}') {
        ++pos_;
        return true;
      }
      return false;
    }
    return false;
  }
};

inline bool ParseChromeSnss(const std::string& data, std::vector<ImportedItem>& outTabs) {
  outTabs.clear();
  if (data.size() < 8 || std::memcmp(data.data(), "SNSS", 4) != 0) return false;
  struct TabRec {
    int32_t winId = 0;
    int32_t index = 0;
    int32_t lastNav = -1;
    bool closed = false;
    std::string url;
    std::string title;
  };
  std::map<int32_t, TabRec> tabs;
  std::set<int32_t> closedWins;
  size_t off = 8;
  while (off + 3 <= data.size()) {
    uint16_t recSize = 0;
    std::memcpy(&recSize, data.data() + off, 2);
    off += 2;
    if (recSize == 0 || off + recSize > data.size()) break;
    const uint8_t cmd = static_cast<uint8_t>(data[off]);
    const uint8_t* p = reinterpret_cast<const uint8_t*>(data.data() + off + 1);
    const size_t len = recSize - 1;
    off += recSize;

    auto readI32 = [&](size_t& cur, int32_t& v) -> bool {
      if (cur + 4 > len) return false;
      std::memcpy(&v, p + cur, 4);
      cur += 4;
      return true;
    };

    if (cmd == 0 && len >= 8) {
      size_t c = 0;
      int32_t winId = 0, tabId = 0;
      if (readI32(c, winId) && readI32(c, tabId)) {
        tabs[tabId].winId = winId;
        tabs[tabId].closed = false;
      }
    } else if (cmd == 2 && len >= 8) {
      size_t c = 0;
      int32_t tabId = 0, idx = 0;
      if (readI32(c, tabId) && readI32(c, idx)) {
        tabs[tabId].index = idx;
      }
    } else if (cmd == 6 && len >= 20) {
      size_t c = 0;
      int32_t pickleSize = 0, tabId = 0, navIdx = 0, urlLen = 0;
      if (!readI32(c, pickleSize) || !readI32(c, tabId) || !readI32(c, navIdx) || !readI32(c, urlLen)) {
        continue;
      }
      if (urlLen < 0 || c + size_t(urlLen) > len) continue;
      std::string url(reinterpret_cast<const char*>(p + c), size_t(urlLen));
      c += (size_t(urlLen) + 3) & ~size_t(3);
      int32_t titleChars = 0;
      std::string title;
      if (readI32(c, titleChars) && titleChars > 0 && c + size_t(titleChars) * 2 <= len) {
        std::wstring wt(size_t(titleChars), L'\0');
        std::memcpy(wt.data(), p + c, size_t(titleChars) * 2);
        title = NarrowUtf8(wt);
      }
      auto& rec = tabs[tabId];
      if (navIdx >= rec.lastNav) {
        rec.lastNav = navIdx;
        rec.url = std::move(url);
        rec.title = std::move(title);
      }
    } else if (cmd == 16 && len >= 4) {
      size_t c = 0;
      int32_t tabId = 0;
      if (readI32(c, tabId)) tabs[tabId].closed = true;
    } else if (cmd == 17 && len >= 4) {
      size_t c = 0;
      int32_t winId = 0;
      if (readI32(c, winId)) closedWins.insert(winId);
    }
  }
  std::vector<const TabRec*> ordered;
  for (const auto& [id, rec] : tabs) {
    if (rec.closed || closedWins.count(rec.winId) || !IsHttpUrl(rec.url)) continue;
    ordered.push_back(&rec);
  }
  std::sort(ordered.begin(), ordered.end(), [](const TabRec* a, const TabRec* b) {
    if (a->winId != b->winId) return a->winId < b->winId;
    return a->index < b->index;
  });
  for (const TabRec* r : ordered) {
    outTabs.push_back({r->url, r->title});
  }
  return true;
}

inline void CollectChromeBookmarks(const JsonValue& node, std::vector<ImportedItem>& out) {
  if (node.kind == JsonValue::Object) {
    if (node.Str("type") == "url") {
      std::string url = node.Str("url");
      if (IsHttpUrl(url)) out.push_back({url, node.Str("name")});
    }
    if (const JsonValue* children = node.Get("children")) {
      CollectChromeBookmarks(*children, out);
    }
    if (const JsonValue* roots = node.Get("roots")) {
      for (const auto& [k, v] : roots->obj) CollectChromeBookmarks(v, out);
    }
  } else if (node.kind == JsonValue::Array) {
    for (const auto& elem : node.arr) CollectChromeBookmarks(elem, out);
  }
}

inline void CollectFirefoxBookmarks(const JsonValue& node, std::vector<ImportedItem>& out) {
  if (node.kind == JsonValue::Object) {
    if (node.Str("type") == "text/x-moz-place") {
      std::string uri = node.Str("uri");
      if (IsHttpUrl(uri)) out.push_back({uri, node.Str("title")});
    }
    if (const JsonValue* children = node.Get("children")) {
      CollectFirefoxBookmarks(*children, out);
    }
  } else if (node.kind == JsonValue::Array) {
    for (const auto& elem : node.arr) CollectFirefoxBookmarks(elem, out);
  }
}

inline bool ParseFirefoxSessionJson(const std::string& jsonText, std::vector<ImportedItem>& outTabs) {
  outTabs.clear();
  JsonValue root;
  if (!JsonParser(jsonText).Parse(root) || root.kind != JsonValue::Object) return false;
  const JsonValue* windows = root.Get("windows");
  if (!windows || windows->kind != JsonValue::Array) return true;
  for (const auto& win : windows->arr) {
    const JsonValue* tabs = win.Get("tabs");
    if (!tabs || tabs->kind != JsonValue::Array) continue;
    for (const auto& tab : tabs->arr) {
      const JsonValue* entries = tab.Get("entries");
      if (!entries || entries->kind != JsonValue::Array || entries->arr.empty()) continue;
      const JsonValue* idxVal = tab.Get("index");
      size_t idx = entries->arr.size() - 1;
      if (idxVal && idxVal->kind == JsonValue::Number) {
        int rawIdx = int(idxVal->num) - 1;
        if (rawIdx >= 0 && size_t(rawIdx) < entries->arr.size()) idx = size_t(rawIdx);
      }
      const JsonValue& entry = entries->arr[idx];
      std::string url = entry.Str("url");
      if (IsHttpUrl(url)) {
        outTabs.push_back({url, entry.Str("title")});
      }
    }
  }
  return true;
}

inline std::wstring EnvDir(const wchar_t* name) {
  wchar_t buf[MAX_PATH * 2] = {};
  DWORD n = GetEnvironmentVariableW(name, buf, MAX_PATH * 2);
  return (n > 0 && n < MAX_PATH * 2) ? std::wstring(buf, n) : L"";
}

inline std::vector<ImportSource> DiscoverSources() {
  std::vector<ImportSource> sources;

  // 1. Chrome
  std::wstring chromeRoot = EnvDir(L"MEGABROWSER_IMPORT_CHROME_DIR");
  if (chromeRoot.empty()) {
    std::wstring local = EnvDir(L"LOCALAPPDATA");
    if (!local.empty()) chromeRoot = local + L"\\Google\\Chrome\\User Data";
  }
  if (!chromeRoot.empty() && DirExists(chromeRoot)) {
    WIN32_FIND_DATAW fd = {};
    HANDLE h = FindFirstFileW((chromeRoot + L"\\*").c_str(), &fd);
    if (h != INVALID_HANDLE_VALUE) {
      do {
        if (!(fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY)) continue;
        std::wstring name = fd.cFileName;
        if (name != L"Default" && name.rfind(L"Profile ", 0) != 0) continue;
        std::wstring pdir = chromeRoot + L"\\" + name;
        bool hasTabs = !NewestFileMatching(pdir + L"\\Sessions", L"Session_*").empty();
        bool hasBm = FileExists(pdir + L"\\Bookmarks");
        if (!hasTabs && !hasBm) continue;
        std::string pname = NarrowUtf8(name);
        sources.push_back({
            "chrome:" + pname, "chrome", "Chrome", pname, pdir, hasTabs, hasBm,
        });
      } while (FindNextFileW(h, &fd));
      FindClose(h);
    }
  }

  // 2. Firefox
  std::wstring ffRoot = EnvDir(L"MEGABROWSER_IMPORT_FIREFOX_DIR");
  if (ffRoot.empty()) {
    std::wstring roaming = EnvDir(L"APPDATA");
    if (!roaming.empty()) ffRoot = roaming + L"\\Mozilla\\Firefox\\Profiles";
  }
  if (!ffRoot.empty() && DirExists(ffRoot)) {
    WIN32_FIND_DATAW fd = {};
    HANDLE h = FindFirstFileW((ffRoot + L"\\*").c_str(), &fd);
    if (h != INVALID_HANDLE_VALUE) {
      do {
        if (!(fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY)) continue;
        std::wstring name = fd.cFileName;
        if (name == L"." || name == L"..") continue;
        std::wstring pdir = ffRoot + L"\\" + name;
        bool hasTabs = FileExists(pdir + L"\\sessionstore-backups\\recovery.jsonlz4") ||
                       FileExists(pdir + L"\\sessionstore.jsonlz4") ||
                       FileExists(pdir + L"\\sessionstore-backups\\recovery.baklz4");
        bool hasBm = !NewestFileMatching(pdir + L"\\bookmarkbackups", L"*.jsonlz4").empty();
        if (!hasTabs && !hasBm) continue;
        std::string pname = NarrowUtf8(name);
        sources.push_back({
            "firefox:" + pname, "firefox", "Firefox", pname, pdir, hasTabs, hasBm,
        });
      } while (FindNextFileW(h, &fd));
      FindClose(h);
    }
  }

  return sources;
}

inline ImportResult RunImport(const std::string& sourceId, bool includeBookmarks) {
  ImportResult res;
  auto sources = DiscoverSources();
  const ImportSource* src = nullptr;
  for (const auto& s : sources) {
    if (s.id == sourceId) {
      src = &s;
      break;
    }
  }
  if (!src) {
    res.error = "Selected browser profile is no longer available.";
    return res;
  }
  res.browser = src->label;
  bool tabsAttempted = false;
  bool tabsFailed = false;
  bool bmFailed = false;

  if (src->browser == "chrome") {
    std::wstring sess = NewestFileMatching(src->dir + L"\\Sessions", L"Session_*");
    if (!sess.empty()) {
      tabsAttempted = true;
      std::string raw;
      if (!ReadFileShared(sess, raw) || !ParseChromeSnss(raw, res.tabs)) {
        tabsFailed = true;
        res.warnings.push_back("Could not read open tabs from Chrome.");
      }
    }
    if (includeBookmarks && FileExists(src->dir + L"\\Bookmarks")) {
      std::string raw;
      JsonValue bmRoot;
      if (!ReadFileShared(src->dir + L"\\Bookmarks", raw) || !JsonParser(raw).Parse(bmRoot)) {
        bmFailed = true;
        res.warnings.push_back("Could not read bookmarks from Chrome.");
      } else {
        CollectChromeBookmarks(bmRoot, res.bookmarks);
      }
    }
  } else if (src->browser == "firefox") {
    std::wstring sess;
    if (FileExists(src->dir + L"\\sessionstore-backups\\recovery.jsonlz4")) {
      sess = src->dir + L"\\sessionstore-backups\\recovery.jsonlz4";
    } else if (FileExists(src->dir + L"\\sessionstore.jsonlz4")) {
      sess = src->dir + L"\\sessionstore.jsonlz4";
    } else if (FileExists(src->dir + L"\\sessionstore-backups\\recovery.baklz4")) {
      sess = src->dir + L"\\sessionstore-backups\\recovery.baklz4";
    }
    if (!sess.empty()) {
      tabsAttempted = true;
      std::string raw, jsonText;
      if (!ReadFileShared(sess, raw) || !DecompressMozLz4(raw, jsonText) ||
          !ParseFirefoxSessionJson(jsonText, res.tabs)) {
        tabsFailed = true;
        res.warnings.push_back("Could not read open tabs from Firefox.");
      }
    }
    if (includeBookmarks) {
      std::wstring bmFile = NewestFileMatching(src->dir + L"\\bookmarkbackups", L"*.jsonlz4");
      if (!bmFile.empty()) {
        std::string raw, jsonText;
        JsonValue bmRoot;
        if (!ReadFileShared(bmFile, raw) || !DecompressMozLz4(raw, jsonText) ||
            !JsonParser(jsonText).Parse(bmRoot)) {
          bmFailed = true;
          res.warnings.push_back("Could not read bookmarks from Firefox.");
        } else {
          CollectFirefoxBookmarks(bmRoot, res.bookmarks);
        }
      }
    }
  }

  if (tabsFailed && (!includeBookmarks || bmFailed || res.bookmarks.empty())) {
    res.ok = false;
    res.error = "Could not read data from " + src->label + ". Your " + src->label + " files were not modified.";
    return res;
  }
  if (!tabsAttempted && !includeBookmarks) {
    res.ok = true;
    return res;
  }
  res.ok = true;
  return res;
}

inline std::string SourcesJson() {
  auto sources = DiscoverSources();
  std::string out = "{\"sources\":[";
  for (size_t i = 0; i < sources.size(); ++i) {
    if (i) out += ",";
    const auto& s = sources[i];
    out += "{\"id\":" + JsonEsc(s.id) +
           ",\"browser\":" + JsonEsc(s.browser) +
           ",\"label\":" + JsonEsc(s.label) +
           ",\"profile\":" + JsonEsc(s.profile) +
           ",\"hasTabs\":" + (s.hasTabs ? "true" : "false") +
           ",\"hasBookmarks\":" + (s.hasBookmarks ? "true" : "false") + "}";
  }
  out += "]}";
  return out;
}

inline std::string ResultJson(const ImportResult& res) {
  std::string out = "{\"ok\":" + std::string(res.ok ? "true" : "false") +
                    ",\"browser\":" + JsonEsc(res.browser) +
                    ",\"error\":" + JsonEsc(res.error) + ",\"warnings\":[";
  for (size_t i = 0; i < res.warnings.size(); ++i) {
    if (i) out += ",";
    out += JsonEsc(res.warnings[i]);
  }
  out += "],\"tabs\":[";
  for (size_t i = 0; i < res.tabs.size(); ++i) {
    if (i) out += ",";
    out += "{\"url\":" + JsonEsc(res.tabs[i].url) + ",\"title\":" + JsonEsc(res.tabs[i].title) + "}";
  }
  out += "],\"bookmarks\":[";
  for (size_t i = 0; i < res.bookmarks.size(); ++i) {
    if (i) out += ",";
    out += "{\"url\":" + JsonEsc(res.bookmarks[i].url) + ",\"title\":" + JsonEsc(res.bookmarks[i].title) + "}";
  }
  out += "]}";
  return out;
}

}  // namespace mb_import
