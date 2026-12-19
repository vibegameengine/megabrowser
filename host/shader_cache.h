#pragma once

#include <windows.h>

#include <algorithm>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstdint>
#include <cstdio>
#include <ctime>
#include <filesystem>
#include <fstream>
#include <functional>
#include <map>
#include <mutex>
#include <sstream>
#include <string>
#include <thread>
#include <vector>

#include "browser_import.h"

namespace mb_sc {

struct Policy {
  uint64_t limitMb = 2048;
  uint64_t perOriginLimitMb = 512;
  uint32_t staleDays = 14;
  std::string staleMode = "remind";
  int64_t lastReminderAt = 0;
};

struct SiteEntry {
  std::string prefix;
  std::string origin;
  uint64_t bytes = 0;
  uint64_t entries = 0;
  int64_t createdAt = 0;
  int64_t lastUsedAt = 0;
  int64_t idleDays = 0;
  bool isStale = false;
};

struct QuotaExceeded {
  bool active = false;
  std::string origin;
  uint64_t totalBytes = 0;
  uint64_t limitBytes = 0;
  uint64_t requestedBytes = 0;
  int64_t timestamp = 0;
};

inline std::string JsonEsc(const std::string& s) {
  std::string out = "\"";
  for (unsigned char c : s) {
    if (c == '"' || c == '\\') {
      out.push_back('\\');
      out.push_back(static_cast<char>(c));
    } else if (c == '\n') {
      out += "\\n";
    } else if (c == '\r') {
      out += "\\r";
    } else if (c == '\t') {
      out += "\\t";
    } else if (c >= 0x20) {
      out.push_back(static_cast<char>(c));
    }
  }
  out.push_back('"');
  return out;
}

inline bool IsSafeIdentity(const std::string& id) {
  if (id.empty() || id.size() > 64) return false;
  for (unsigned char c : id) {
    const bool ok = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
                    (c >= '0' && c <= '9') || c == '-' || c == '_';
    if (!ok) return false;
  }
  return true;
}

inline bool IsHexPrefix(const std::string& prefix) {
  if (prefix.size() != 16) return false;
  for (unsigned char c : prefix) {
    const bool ok = (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f');
    if (!ok) return false;
  }
  return true;
}

inline bool IsSystemProfileName(const std::string& name) {
  if (name == "shell" || name.rfind("shell-", 0) == 0) return true;
  if (name == "private" || name.rfind("private-", 0) == 0) return true;
  return false;
}

inline std::wstring Utf8ToWide(const std::string& s) {
  if (s.empty()) return L"";
  int len = MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), nullptr, 0);
  if (len <= 0) return L"";
  std::wstring out(static_cast<size_t>(len), L'\0');
  MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), out.data(), len);
  return out;
}

inline std::string WideToUtf8(const std::wstring& s) {
  if (s.empty()) return "";
  int len = WideCharToMultiByte(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), nullptr, 0, nullptr, nullptr);
  if (len <= 0) return "";
  std::string out(static_cast<size_t>(len), '\0');
  WideCharToMultiByte(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), out.data(), len, nullptr, nullptr);
  return out;
}

inline int64_t FileTimeToUnix(const std::filesystem::file_time_type& ft) {
  using namespace std::chrono;
  const auto sysNow = system_clock::now();
  const auto fileNow = std::filesystem::file_time_type::clock::now();
  const auto sysTime = time_point_cast<seconds>(ft - fileNow + sysNow);
  return sysTime.time_since_epoch().count();
}

inline std::string ReadTextFile(const std::filesystem::path& p) {
  std::ifstream in(p, std::ios::binary);
  if (!in) return "";
  std::ostringstream ss;
  ss << in.rdbuf();
  return ss.str();
}

inline uint64_t ComputePerOriginLimit(uint64_t limitMb) {
  if (limitMb == 0) return 2048;
  const uint64_t half = limitMb / 2;
  const uint64_t floorMb = half > 512 ? half : 512;
  return limitMb < floorMb ? limitMb : floorMb;
}

class ShaderCacheManager {
 public:
  void Init(const std::wstring& profilesRoot, std::function<void(const std::string&)> onEvent) {
    {
      std::lock_guard<std::mutex> lk(mLock);
      mProfilesRoot = profilesRoot;
      mOnEvent = std::move(onEvent);
      mStop = false;
    }
    mThread = std::thread([this] { MonitorLoop(); });
  }

  void Shutdown() {
    {
      std::lock_guard<std::mutex> lk(mLock);
      mStop = true;
    }
    mCv.notify_all();
    if (mThread.joinable()) mThread.join();
  }

  std::string StatusJson(const std::string& identity) {
    const std::string id = IsSafeIdentity(identity) ? identity : "default";
    std::lock_guard<std::mutex> lk(mLock);
    const auto dir = SitesDir(id);
    const Policy pol = ReadPolicy(dir);
    const auto sites = ScanSites(dir, pol);
    const auto quota = ReadQuotaExceeded(dir);

    uint64_t totalBytes = 0;
    uint64_t totalEntries = 0;
    uint64_t staleBytes = 0;
    uint64_t staleCount = 0;
    for (const auto& s : sites) {
      totalBytes += s.bytes;
      totalEntries += s.entries;
      if (s.isStale) {
        staleCount++;
        staleBytes += s.bytes;
      }
    }

    std::ostringstream out;
    out << "{\"identity\":" << JsonEsc(id)
        << ",\"policy\":{\"limitMb\":" << pol.limitMb
        << ",\"perOriginLimitMb\":" << pol.perOriginLimitMb
        << ",\"staleDays\":" << pol.staleDays
        << ",\"staleMode\":" << JsonEsc(pol.staleMode)
        << ",\"lastReminderAt\":" << pol.lastReminderAt << "}"
        << ",\"totalBytes\":" << totalBytes
        << ",\"totalEntries\":" << totalEntries
        << ",\"staleCount\":" << staleCount
        << ",\"staleBytes\":" << staleBytes
        << ",\"quotaExceeded\":";
    if (quota.active) {
      out << "{\"origin\":" << JsonEsc(quota.origin)
          << ",\"totalBytes\":" << quota.totalBytes
          << ",\"limitBytes\":" << quota.limitBytes
          << ",\"requestedBytes\":" << quota.requestedBytes
          << ",\"timestamp\":" << quota.timestamp << "}";
    } else {
      out << "null";
    }
    out << ",\"sites\":[";
    for (size_t i = 0; i < sites.size(); ++i) {
      if (i > 0) out << ",";
      const auto& s = sites[i];
      out << "{\"prefix\":" << JsonEsc(s.prefix)
          << ",\"origin\":" << JsonEsc(s.origin)
          << ",\"bytes\":" << s.bytes
          << ",\"entries\":" << s.entries
          << ",\"createdAt\":" << s.createdAt
          << ",\"lastUsedAt\":" << s.lastUsedAt
          << ",\"idleDays\":" << s.idleDays
          << ",\"isStale\":" << (s.isStale ? "true" : "false") << "}";
    }
    out << "]}";
    return out.str();
  }

  std::string UpdatePolicy(const std::string& identity, const std::string& body) {
    const std::string id = IsSafeIdentity(identity) ? identity : "default";
    bool clearQuota = false;
    bool notify = false;
    {
      std::lock_guard<std::mutex> lk(mLock);
      const auto dir = SitesDir(id);
      std::error_code ec;
      std::filesystem::create_directories(dir, ec);
      Policy pol = ReadPolicy(dir);

      mb_import::JsonValue v;
      if (!body.empty() && mb_import::JsonParser(body).Parse(v) && v.kind == mb_import::JsonValue::Object) {
        if (const auto* lv = v.Get("limitMb"); lv && lv->kind == mb_import::JsonValue::Number) {
          const int64_t nextMb = static_cast<int64_t>(lv->num);
          if (nextMb >= 0 && nextMb <= 65536) {
            if (static_cast<uint64_t>(nextMb) > pol.limitMb || nextMb == 0) {
              clearQuota = true;
            }
            pol.limitMb = static_cast<uint64_t>(nextMb);
            pol.perOriginLimitMb = ComputePerOriginLimit(pol.limitMb);
          }
        }
        if (const auto* dv = v.Get("staleDays"); dv && dv->kind == mb_import::JsonValue::Number) {
          const int64_t d = static_cast<int64_t>(dv->num);
          if (d >= 1 && d <= 365) {
            pol.staleDays = static_cast<uint32_t>(d);
          }
        }
        const std::string mode = v.Str("staleMode");
        if (mode == "remind" || mode == "auto" || mode == "manual") {
          pol.staleMode = mode;
        }
        if (const auto* dq = v.Get("dismissQuota"); dq && dq->kind == mb_import::JsonValue::Bool && dq->flag) {
          clearQuota = true;
        }
        if (const auto* sn = v.Get("snoozeReminder"); sn && sn->kind == mb_import::JsonValue::Bool && sn->flag) {
          pol.lastReminderAt = static_cast<int64_t>(std::time(nullptr));
        }
      }

      WritePolicy(dir, pol);
      if (clearQuota) {
        std::filesystem::remove(dir / L"quota-exceeded.json", ec);
        mLastQuotaSent[id] = 0;
      }
      if (pol.staleMode == "auto") {
        ClearStaleLocked(dir, pol);
      }
      notify = true;
    }
    if (notify) EmitChanged(id);
    return StatusJson(id);
  }

  std::string ClearSite(const std::string& identity, const std::string& prefix) {
    const std::string id = IsSafeIdentity(identity) ? identity : "default";
    if (!IsHexPrefix(prefix)) return "{\"ok\":false,\"removedBytes\":0}";
    uint64_t removedBytes = 0;
    {
      std::lock_guard<std::mutex> lk(mLock);
      const auto dir = SitesDir(id);
      removedBytes = DeletePrefixFiles(dir, prefix);
      std::error_code ec;
      std::filesystem::remove(dir / L"quota-exceeded.json", ec);
      mLastQuotaSent[id] = 0;
    }
    EmitChanged(id);
    return "{\"ok\":true,\"removedBytes\":" + std::to_string(removedBytes) + "}";
  }

  std::string ClearStale(const std::string& identity) {
    const std::string id = IsSafeIdentity(identity) ? identity : "default";
    std::pair<uint64_t, uint64_t> res{0, 0};
    {
      std::lock_guard<std::mutex> lk(mLock);
      const auto dir = SitesDir(id);
      Policy pol = ReadPolicy(dir);
      res = ClearStaleLocked(dir, pol);
      if (res.first > 0) {
        std::error_code ec;
        std::filesystem::remove(dir / L"quota-exceeded.json", ec);
        mLastQuotaSent[id] = 0;
      }
      pol.lastReminderAt = static_cast<int64_t>(std::time(nullptr));
      WritePolicy(dir, pol);
    }
    EmitChanged(id);
    return "{\"ok\":true,\"removedCount\":" + std::to_string(res.first) +
           ",\"removedBytes\":" + std::to_string(res.second) + "}";
  }

  std::string ClearAll(const std::string& identity) {
    const std::string id = IsSafeIdentity(identity) ? identity : "default";
    uint64_t removedBytes = 0;
    uint64_t removedSites = 0;
    {
      std::lock_guard<std::mutex> lk(mLock);
      const auto dir = SitesDir(id);
      const Policy pol = ReadPolicy(dir);
      const auto sites = ScanSites(dir, pol);
      for (const auto& s : sites) {
        removedBytes += DeletePrefixFiles(dir, s.prefix);
        removedSites++;
      }
      std::error_code ec;
      std::filesystem::remove(dir / L"quota-exceeded.json", ec);
      mLastQuotaSent[id] = 0;
    }
    EmitChanged(id);
    return "{\"ok\":true,\"removedCount\":" + std::to_string(removedSites) +
           ",\"removedBytes\":" + std::to_string(removedBytes) + "}";
  }

 private:
  std::filesystem::path SitesDir(const std::string& id) const {
    return std::filesystem::path(mProfilesRoot) / Utf8ToWide(id) / L"shader-cache" / L"sites";
  }

  Policy ReadPolicy(const std::filesystem::path& dir) const {
    Policy pol;
    const std::string body = ReadTextFile(dir / L"policy.json");
    if (body.empty()) return pol;
    mb_import::JsonValue v;
    if (!mb_import::JsonParser(body).Parse(v) || v.kind != mb_import::JsonValue::Object) return pol;
    if (const auto* lv = v.Get("limitMb"); lv && lv->kind == mb_import::JsonValue::Number && lv->num >= 0) {
      pol.limitMb = static_cast<uint64_t>(lv->num);
      pol.perOriginLimitMb = ComputePerOriginLimit(pol.limitMb);
    }
    if (const auto* pv = v.Get("perOriginLimitMb"); pv && pv->kind == mb_import::JsonValue::Number && pv->num >= 0) {
      pol.perOriginLimitMb = static_cast<uint64_t>(pv->num);
    }
    if (const auto* dv = v.Get("staleDays"); dv && dv->kind == mb_import::JsonValue::Number && dv->num >= 1) {
      pol.staleDays = static_cast<uint32_t>(dv->num);
    }
    const std::string mode = v.Str("staleMode");
    if (mode == "remind" || mode == "auto" || mode == "manual") {
      pol.staleMode = mode;
    }
    if (const auto* rv = v.Get("lastReminderAt"); rv && rv->kind == mb_import::JsonValue::Number && rv->num >= 0) {
      pol.lastReminderAt = static_cast<int64_t>(rv->num);
    }
    return pol;
  }

  void WritePolicy(const std::filesystem::path& dir, const Policy& pol) const {
    std::error_code ec;
    std::filesystem::create_directories(dir, ec);
    std::ofstream out(dir / L"policy.json", std::ios::binary | std::ios::trunc);
    if (!out) return;
    out << "{\"limitMb\":" << pol.limitMb
        << ",\"perOriginLimitMb\":" << pol.perOriginLimitMb
        << ",\"staleDays\":" << pol.staleDays
        << ",\"staleMode\":" << JsonEsc(pol.staleMode)
        << ",\"lastReminderAt\":" << pol.lastReminderAt << "}\n";
    out.flush();
  }

  QuotaExceeded ReadQuotaExceeded(const std::filesystem::path& dir) const {
    QuotaExceeded q;
    const std::string body = ReadTextFile(dir / L"quota-exceeded.json");
    if (body.empty()) return q;
    mb_import::JsonValue v;
    if (!mb_import::JsonParser(body).Parse(v) || v.kind != mb_import::JsonValue::Object) return q;
    q.active = true;
    q.origin = v.Str("origin");
    if (const auto* tv = v.Get("totalBytes"); tv && tv->kind == mb_import::JsonValue::Number) {
      q.totalBytes = static_cast<uint64_t>((std::max)(0.0, tv->num));
    }
    if (const auto* lv = v.Get("limitBytes"); lv && lv->kind == mb_import::JsonValue::Number) {
      q.limitBytes = static_cast<uint64_t>((std::max)(0.0, lv->num));
    }
    if (const auto* rv = v.Get("requestedBytes"); rv && rv->kind == mb_import::JsonValue::Number) {
      q.requestedBytes = static_cast<uint64_t>((std::max)(0.0, rv->num));
    }
    if (const auto* ts = v.Get("timestamp"); ts && ts->kind == mb_import::JsonValue::Number) {
      q.timestamp = static_cast<int64_t>((std::max)(0.0, ts->num));
    }
    return q;
  }

  std::vector<SiteEntry> ScanSites(const std::filesystem::path& dir, const Policy& pol) const {
    std::map<std::string, SiteEntry> byPrefix;
    std::error_code ec;
    if (!std::filesystem::exists(dir, ec)) return {};

    for (const auto& item : std::filesystem::directory_iterator(dir, ec)) {
      if (ec) break;
      if (!item.is_regular_file(ec)) continue;
      const std::string name = WideToUtf8(item.path().filename().wstring());
      if (name.size() < 18 || name[16] != '-') continue;
      const std::string prefix = name.substr(0, 16);
      if (!IsHexPrefix(prefix)) continue;

      SiteEntry& s = byPrefix[prefix];
      s.prefix = prefix;
      const std::string suffix = name.substr(17);
      const uint64_t fsize = item.file_size(ec);
      const int64_t mtime = FileTimeToUnix(item.last_write_time(ec));

      if (suffix == "cache.pack" || item.path().extension() == L".bin") {
        s.bytes += fsize;
        if (s.lastUsedAt < mtime) s.lastUsedAt = mtime;
        if (s.createdAt == 0 || mtime < s.createdAt) s.createdAt = mtime;
        if (item.path().extension() == L".bin") s.entries++;
      } else if (suffix == "meta.tsv") {
        const std::string line = ReadTextFile(item.path());
        std::istringstream ss(line);
        std::string orig, bytesStr, countStr, createdStr, lastStr;
        std::getline(ss, orig, '\t');
        std::getline(ss, bytesStr, '\t');
        std::getline(ss, countStr, '\t');
        std::getline(ss, createdStr, '\t');
        std::getline(ss, lastStr, '\t');
        if (!orig.empty()) s.origin = orig;
        const uint64_t c = _strtoui64(countStr.c_str(), nullptr, 10);
        if (c > 0) s.entries = c;
        const int64_t cr = _strtoi64(createdStr.c_str(), nullptr, 10);
        const int64_t lu = _strtoi64(lastStr.c_str(), nullptr, 10);
        if (cr > 0) s.createdAt = cr;
        if (lu > 0) s.lastUsedAt = lu;
      } else if (suffix == "index.tsv") {
        if (s.entries == 0) {
          std::ifstream in(item.path());
          std::string line;
          uint64_t lines = 0;
          while (std::getline(in, line)) lines++;
          if (lines > 1) s.entries = lines - 1;
        }
      }
    }

    const int64_t now = static_cast<int64_t>(std::time(nullptr));
    std::vector<SiteEntry> list;
    list.reserve(byPrefix.size());
    for (auto& [prefix, s] : byPrefix) {
      if (s.bytes == 0) continue;
      if (s.origin.empty()) s.origin = "Site #" + prefix.substr(0, 8);
      if (s.lastUsedAt == 0) s.lastUsedAt = now;
      if (s.createdAt == 0) s.createdAt = s.lastUsedAt;
      const int64_t diffDays = (now - s.lastUsedAt) / 86400;
      s.idleDays = diffDays > 0 ? diffDays : 0;
      s.isStale = s.idleDays >= static_cast<int64_t>(pol.staleDays);
      list.push_back(std::move(s));
    }
    std::sort(list.begin(), list.end(), [](const SiteEntry& a, const SiteEntry& b) {
      return a.bytes > b.bytes;
    });
    return list;
  }

  uint64_t DeletePrefixFiles(const std::filesystem::path& dir, const std::string& prefix) const {
    uint64_t removed = 0;
    std::error_code ec;
    if (!std::filesystem::exists(dir, ec)) return 0;
    const std::string start = prefix + "-";
    std::vector<std::filesystem::path> targets;
    for (const auto& item : std::filesystem::directory_iterator(dir, ec)) {
      if (ec) break;
      const std::string name = WideToUtf8(item.path().filename().wstring());
      if (name.rfind(start, 0) == 0) {
        targets.push_back(item.path());
      }
    }
    for (const auto& p : targets) {
      const uint64_t sz = std::filesystem::file_size(p, ec);
      if (std::filesystem::remove(p, ec)) {
        removed += sz;
      }
    }
    return removed;
  }

  std::pair<uint64_t, uint64_t> ClearStaleLocked(const std::filesystem::path& dir, const Policy& pol) const {
    const auto sites = ScanSites(dir, pol);
    uint64_t count = 0;
    uint64_t bytes = 0;
    for (const auto& s : sites) {
      if (s.isStale) {
        bytes += DeletePrefixFiles(dir, s.prefix);
        count++;
      }
    }
    return {count, bytes};
  }

  void EmitChanged(const std::string& id) {
    std::function<void(const std::string&)> cb;
    {
      std::lock_guard<std::mutex> lk(mLock);
      cb = mOnEvent;
    }
    if (cb) {
      cb("{\"type\":\"shaderCacheChanged\",\"identity\":" + JsonEsc(id) + "}");
    }
  }

  void MonitorLoop() {
    std::unique_lock<std::mutex> lk(mLock);
    mCv.wait_for(lk, std::chrono::seconds(4), [this] { return mStop; });
    while (!mStop) {
      std::vector<std::string> events;
      const auto root = std::filesystem::path(mProfilesRoot);
      std::error_code ec;
      if (std::filesystem::exists(root, ec)) {
        for (const auto& entry : std::filesystem::directory_iterator(root, ec)) {
          if (ec) break;
          if (!entry.is_directory(ec)) continue;
          const std::string id = WideToUtf8(entry.path().filename().wstring());
          if (!IsSafeIdentity(id) || IsSystemProfileName(id)) continue;
          const auto dir = entry.path() / L"shader-cache" / L"sites";
          if (!std::filesystem::exists(dir, ec)) continue;

          Policy pol = ReadPolicy(dir);
          const auto quota = ReadQuotaExceeded(dir);
          if (quota.active && quota.timestamp > mLastQuotaSent[id]) {
            mLastQuotaSent[id] = quota.timestamp;
            std::ostringstream ev;
            ev << "{\"type\":\"shaderCacheAlert\",\"kind\":\"quota\""
               << ",\"identity\":" << JsonEsc(id)
               << ",\"origin\":" << JsonEsc(quota.origin)
               << ",\"totalBytes\":" << quota.totalBytes
               << ",\"limitBytes\":" << quota.limitBytes
               << ",\"limitMb\":" << pol.limitMb << "}";
            events.push_back(ev.str());
          }

          const auto sites = ScanSites(dir, pol);
          uint64_t staleCount = 0;
          uint64_t staleBytes = 0;
          for (const auto& s : sites) {
            if (s.isStale) {
              staleCount++;
              staleBytes += s.bytes;
            }
          }
          if (staleCount > 0) {
            if (pol.staleMode == "auto") {
              const auto res = ClearStaleLocked(dir, pol);
              if (res.first > 0) {
                std::ostringstream ev;
                ev << "{\"type\":\"shaderCacheChanged\",\"identity\":" << JsonEsc(id)
                   << ",\"autoCleanedCount\":" << res.first
                   << ",\"autoCleanedBytes\":" << res.second << "}";
                events.push_back(ev.str());
              }
            } else if (pol.staleMode == "remind") {
              const int64_t now = static_cast<int64_t>(std::time(nullptr));
              if (now - pol.lastReminderAt >= 86400 && now - mLastStaleSent[id] >= 86400) {
                mLastStaleSent[id] = now;
                std::ostringstream ev;
                ev << "{\"type\":\"shaderCacheAlert\",\"kind\":\"stale\""
                   << ",\"identity\":" << JsonEsc(id)
                   << ",\"staleCount\":" << staleCount
                   << ",\"staleBytes\":" << staleBytes
                   << ",\"staleDays\":" << pol.staleDays << "}";
                events.push_back(ev.str());
              }
            }
          }
        }
      }
      auto cb = mOnEvent;
      lk.unlock();
      if (cb) {
        for (const auto& e : events) cb(e);
      }
      lk.lock();
      mCv.wait_for(lk, std::chrono::seconds(20), [this] { return mStop; });
    }
  }

  std::wstring mProfilesRoot;
  std::function<void(const std::string&)> mOnEvent;
  std::mutex mLock;
  std::condition_variable mCv;
  bool mStop = false;
  std::thread mThread;
  std::map<std::string, int64_t> mLastQuotaSent;
  std::map<std::string, int64_t> mLastStaleSent;
};

}
