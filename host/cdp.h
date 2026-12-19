#pragma once

#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <wincodec.h>

#include <algorithm>
#include <atomic>
#include <cctype>
#include <condition_variable>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <functional>
#include <map>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <unordered_map>
#include <unordered_set>
#include <vector>

#include "snapshots.h"

namespace mb_cdp {

inline std::string JsonEscape(const std::string& in) {
  std::string out;
  out.reserve(in.size() + 8);
  out.push_back('"');
  for (unsigned char c : in) {
    switch (c) {
      case '"': out += "\\\""; break;
      case '\\': out += "\\\\"; break;
      case '\b': out += "\\b"; break;
      case '\f': out += "\\f"; break;
      case '\n': out += "\\n"; break;
      case '\r': out += "\\r"; break;
      case '\t': out += "\\t"; break;
      default:
        if (c < 0x20) {
          char buf[8];
          snprintf(buf, sizeof(buf), "\\u%04x", c);
          out += buf;
        } else {
          out.push_back(static_cast<char>(c));
        }
        break;
    }
  }
  out.push_back('"');
  return out;
}

inline std::string Base64Encode(const uint8_t* data, size_t len) {
  static constexpr char kTbl[] =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  std::string out;
  out.reserve(((len + 2) / 3) * 4);
  for (size_t i = 0; i < len; i += 3) {
    uint32_t v = static_cast<uint32_t>(data[i]) << 16;
    if (i + 1 < len) v |= static_cast<uint32_t>(data[i + 1]) << 8;
    if (i + 2 < len) v |= static_cast<uint32_t>(data[i + 2]);
    out.push_back(kTbl[(v >> 18) & 0x3F]);
    out.push_back(kTbl[(v >> 12) & 0x3F]);
    out.push_back(i + 1 < len ? kTbl[(v >> 6) & 0x3F] : '=');
    out.push_back(i + 2 < len ? kTbl[v & 0x3F] : '=');
  }
  return out;
}

inline void Sha1(const uint8_t* data, size_t len, uint8_t out[20]) {
  auto rol = [](uint32_t v, int bits) { return (v << bits) | (v >> (32 - bits)); };
  uint32_t h0 = 0x67452301u;
  uint32_t h1 = 0xEFCDAB89u;
  uint32_t h2 = 0x98BADCFEu;
  uint32_t h3 = 0x10325476u;
  uint32_t h4 = 0xC3D2E1F0u;

  std::vector<uint8_t> msg(data, data + len);
  msg.push_back(0x80u);
  while ((msg.size() % 64) != 56) msg.push_back(0);
  uint64_t bits = static_cast<uint64_t>(len) * 8ull;
  for (int i = 7; i >= 0; --i) {
    msg.push_back(static_cast<uint8_t>((bits >> (i * 8)) & 0xFFu));
  }

  for (size_t off = 0; off < msg.size(); off += 64) {
    uint32_t w[80];
    for (int i = 0; i < 16; ++i) {
      w[i] = (uint32_t(msg[off + i * 4]) << 24) |
             (uint32_t(msg[off + i * 4 + 1]) << 16) |
             (uint32_t(msg[off + i * 4 + 2]) << 8) |
             uint32_t(msg[off + i * 4 + 3]);
    }
    for (int i = 16; i < 80; ++i) {
      w[i] = rol(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    }
    uint32_t a = h0, b = h1, c = h2, d = h3, e = h4;
    for (int i = 0; i < 80; ++i) {
      uint32_t f = 0, k = 0;
      if (i < 20) {
        f = (b & c) | ((~b) & d);
        k = 0x5A827999u;
      } else if (i < 40) {
        f = b ^ c ^ d;
        k = 0x6ED9EBA1u;
      } else if (i < 60) {
        f = (b & c) | (b & d) | (c & d);
        k = 0x8F1BBCDCu;
      } else {
        f = b ^ c ^ d;
        k = 0xCA62C1D6u;
      }
      uint32_t tmp = rol(a, 5) + f + e + k + w[i];
      e = d;
      d = c;
      c = rol(b, 30);
      b = a;
      a = tmp;
    }
    h0 += a;
    h1 += b;
    h2 += c;
    h3 += d;
    h4 += e;
  }
  uint32_t hs[5] = {h0, h1, h2, h3, h4};
  for (int i = 0; i < 5; ++i) {
    out[i * 4] = static_cast<uint8_t>((hs[i] >> 24) & 0xFFu);
    out[i * 4 + 1] = static_cast<uint8_t>((hs[i] >> 16) & 0xFFu);
    out[i * 4 + 2] = static_cast<uint8_t>((hs[i] >> 8) & 0xFFu);
    out[i * 4 + 3] = static_cast<uint8_t>(hs[i] & 0xFFu);
  }
}

struct JsonVal {
  enum Kind { Null, Bool, Number, String, Array, Object };
  Kind kind = Null;
  bool b = false;
  double num = 0.0;
  std::string str;
  std::vector<JsonVal> arr;
  std::unordered_map<std::string, JsonVal> obj;

  const JsonVal* Get(const char* k) const {
    if (kind != Object) return nullptr;
    auto it = obj.find(k);
    return it == obj.end() ? nullptr : &it->second;
  }
  std::string GetString(const char* k, const std::string& def = "") const {
    const JsonVal* v = Get(k);
    return (v && v->kind == String) ? v->str : def;
  }
  int64_t GetInt(const char* k, int64_t def = 0) const {
    const JsonVal* v = Get(k);
    return (v && v->kind == Number) ? static_cast<int64_t>(v->num) : def;
  }
  double GetNumber(const char* k, double def = 0.0) const {
    const JsonVal* v = Get(k);
    return (v && v->kind == Number) ? v->num : def;
  }
  bool GetBool(const char* k, bool def = false) const {
    const JsonVal* v = Get(k);
    return (v && v->kind == Bool) ? v->b : def;
  }
};

class JsonParser {
 public:
  explicit JsonParser(const std::string& s) : mSrc(s) {}
  bool Parse(JsonVal& out) {
    Skip();
    if (!Val(out, 0)) return false;
    Skip();
    return mPos == mSrc.size();
  }

 private:
  void Skip() {
    while (mPos < mSrc.size()) {
      char c = mSrc[mPos];
      if (c == ' ' || c == '\t' || c == '\r' || c == '\n') ++mPos;
      else break;
    }
  }
  bool Hex4(uint32_t& out) {
    if (mPos + 4 > mSrc.size()) return false;
    uint32_t v = 0;
    for (int i = 0; i < 4; ++i) {
      char c = mSrc[mPos++];
      v <<= 4;
      if (c >= '0' && c <= '9') v |= uint32_t(c - '0');
      else if (c >= 'a' && c <= 'f') v |= uint32_t(c - 'a' + 10);
      else if (c >= 'A' && c <= 'F') v |= uint32_t(c - 'A' + 10);
      else return false;
    }
    out = v;
    return true;
  }
  static void PutUtf8(std::string& out, uint32_t cp) {
    if (cp < 0x80) out.push_back(char(cp));
    else if (cp < 0x800) {
      out.push_back(char(0xC0 | (cp >> 6)));
      out.push_back(char(0x80 | (cp & 0x3F)));
    } else if (cp < 0x10000) {
      out.push_back(char(0xE0 | (cp >> 12)));
      out.push_back(char(0x80 | ((cp >> 6) & 0x3F)));
      out.push_back(char(0x80 | (cp & 0x3F)));
    } else {
      out.push_back(char(0xF0 | (cp >> 18)));
      out.push_back(char(0x80 | ((cp >> 12) & 0x3F)));
      out.push_back(char(0x80 | ((cp >> 6) & 0x3F)));
      out.push_back(char(0x80 | (cp & 0x3F)));
    }
  }
  bool Str(std::string& out) {
    if (mPos >= mSrc.size() || mSrc[mPos] != '"') return false;
    ++mPos;
    out.clear();
    while (mPos < mSrc.size()) {
      char c = mSrc[mPos++];
      if (c == '"') return true;
      if (c == '\\') {
        if (mPos >= mSrc.size()) return false;
        char e = mSrc[mPos++];
        switch (e) {
          case '"': out.push_back('"'); break;
          case '\\': out.push_back('\\'); break;
          case '/': out.push_back('/'); break;
          case 'b': out.push_back('\b'); break;
          case 'f': out.push_back('\f'); break;
          case 'n': out.push_back('\n'); break;
          case 'r': out.push_back('\r'); break;
          case 't': out.push_back('\t'); break;
          case 'u': {
            uint32_t cp = 0;
            if (!Hex4(cp)) return false;
            if (cp >= 0xD800 && cp <= 0xDBFF && mPos + 2 <= mSrc.size() &&
                mSrc[mPos] == '\\' && mSrc[mPos + 1] == 'u') {
              mPos += 2;
              uint32_t lo = 0;
              if (!Hex4(lo)) return false;
              if (lo >= 0xDC00 && lo <= 0xDFFF) {
                cp = 0x10000 + (((cp - 0xD800) << 10) | (lo - 0xDC00));
              }
            }
            PutUtf8(out, cp);
            break;
          }
          default: out.push_back(e); break;
        }
      } else {
        out.push_back(c);
      }
    }
    return false;
  }
  bool Val(JsonVal& out, int depth) {
    if (depth > 64) return false;
    Skip();
    if (mPos >= mSrc.size()) return false;
    char c = mSrc[mPos];
    if (c == '"') {
      out.kind = JsonVal::String;
      return Str(out.str);
    }
    if (c == '{') {
      ++mPos;
      out.kind = JsonVal::Object;
      Skip();
      if (mPos < mSrc.size() && mSrc[mPos] == '}') { ++mPos; return true; }
      while (mPos < mSrc.size()) {
        Skip();
        std::string k;
        if (!Str(k)) return false;
        Skip();
        if (mPos >= mSrc.size() || mSrc[mPos] != ':') return false;
        ++mPos;
        JsonVal v;
        if (!Val(v, depth + 1)) return false;
        out.obj[std::move(k)] = std::move(v);
        Skip();
        if (mPos < mSrc.size() && mSrc[mPos] == ',') { ++mPos; continue; }
        if (mPos < mSrc.size() && mSrc[mPos] == '}') { ++mPos; return true; }
        return false;
      }
      return false;
    }
    if (c == '[') {
      ++mPos;
      out.kind = JsonVal::Array;
      Skip();
      if (mPos < mSrc.size() && mSrc[mPos] == ']') { ++mPos; return true; }
      while (mPos < mSrc.size()) {
        JsonVal e;
        if (!Val(e, depth + 1)) return false;
        out.arr.push_back(std::move(e));
        Skip();
        if (mPos < mSrc.size() && mSrc[mPos] == ',') { ++mPos; continue; }
        if (mPos < mSrc.size() && mSrc[mPos] == ']') { ++mPos; return true; }
        return false;
      }
      return false;
    }
    if (mSrc.compare(mPos, 4, "true") == 0) { mPos += 4; out.kind = JsonVal::Bool; out.b = true; return true; }
    if (mSrc.compare(mPos, 5, "false") == 0) { mPos += 5; out.kind = JsonVal::Bool; out.b = false; return true; }
    if (mSrc.compare(mPos, 4, "null") == 0) { mPos += 4; out.kind = JsonVal::Null; return true; }
    if (c == '-' || (c >= '0' && c <= '9')) {
      const char* s = mSrc.c_str() + mPos;
      char* end = nullptr;
      out.num = strtod(s, &end);
      if (end == s) return false;
      mPos = size_t(end - mSrc.c_str());
      out.kind = JsonVal::Number;
      return true;
    }
    return false;
  }
  const std::string& mSrc;
  size_t mPos = 0;
};

struct TargetInfo {
  std::string targetId;
  std::string url = "about:blank";
  std::string title;
  int windowId = 1;
  bool runtimeEnabled = false;
  std::map<int64_t, std::string> executionContexts;
};

struct ScreenshotRequest {
  std::string targetId;
  std::string format = "png";
  int quality = 80;
  bool hasClip = false;
  double clipX = 0;
  double clipY = 0;
  double clipW = 0;
  double clipH = 0;
  double scale = 1.0;
};

struct HostHooks {
  std::function<void(const std::string& targetId, const std::string& json)> sendToTarget;
  std::function<std::string(const std::string& url)> createTarget;
  std::function<bool(const std::string& targetId)> closeTarget;
  std::function<bool(const std::string& targetId)> activateTarget;
  std::function<bool(const ScreenshotRequest& req, std::string& outBase64)> captureScreenshot;
  std::function<void(const std::string& targetId, int width, int height)> resizeTarget;
  std::function<void()> closeBrowser;
  std::function<std::vector<int>(int& windowId, int& left, int& top, int& width, int& height)> getWindowBounds;
  std::function<void(int windowId, int left, int top, int width, int height)> setWindowBounds;
};

inline bool EncodeBgraToFormat(const mb_snapshots::CapturedFrame& frame,
                               const std::string& format, int quality,
                               std::vector<uint8_t>& outBytes) {
  if (frame.width <= 0 || frame.height <= 0 ||
      frame.bgra.size() < size_t(frame.width) * size_t(frame.height) * 4) {
    return false;
  }
  HRESULT co = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
  bool uninit = SUCCEEDED(co);
  IWICImagingFactory* factory = nullptr;
  HRESULT hr = CoCreateInstance(CLSID_WICImagingFactory, nullptr,
                                CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&factory));
  if (FAILED(hr) || !factory) {
    if (uninit) CoUninitialize();
    return false;
  }
  IWICBitmap* bmp = nullptr;
  hr = factory->CreateBitmapFromMemory(
      UINT(frame.width), UINT(frame.height), GUID_WICPixelFormat32bppBGR,
      UINT(frame.width) * 4, UINT(frame.bgra.size()),
      const_cast<BYTE*>(frame.bgra.data()), &bmp);
  IStream* stream = nullptr;
  IWICBitmapEncoder* encoder = nullptr;
  IWICBitmapFrameEncode* encFrame = nullptr;
  IPropertyBag2* props = nullptr;
  bool ok = false;
  if (SUCCEEDED(hr) && bmp && SUCCEEDED(CreateStreamOnHGlobal(nullptr, TRUE, &stream))) {
    const GUID container = (format == "jpeg") ? GUID_ContainerFormatJpeg
                                              : GUID_ContainerFormatPng;
    if (SUCCEEDED(factory->CreateEncoder(container, nullptr, &encoder)) &&
        SUCCEEDED(encoder->Initialize(stream, WICBitmapEncoderNoCache)) &&
        SUCCEEDED(encoder->CreateNewFrame(&encFrame, &props))) {
      if (format == "jpeg" && props) {
        PROPBAG2 opt = {};
        opt.pstrName = const_cast<LPOLESTR>(L"ImageQuality");
        VARIANT v = {};
        v.vt = VT_R4;
        v.fltVal = float((std::max)(1, (std::min)(100, quality))) / 100.0f;
        props->Write(1, &opt, &v);
      }
      if (SUCCEEDED(encFrame->Initialize(props)) &&
          SUCCEEDED(encFrame->SetSize(UINT(frame.width), UINT(frame.height)))) {
        WICPixelFormatGUID pf = GUID_WICPixelFormat24bppBGR;
        encFrame->SetPixelFormat(&pf);
        if (SUCCEEDED(encFrame->WriteSource(bmp, nullptr)) &&
            SUCCEEDED(encFrame->Commit()) && SUCCEEDED(encoder->Commit())) {
          STATSTG st = {};
          if (SUCCEEDED(stream->Stat(&st, STATFLAG_NONAME)) &&
              st.cbSize.QuadPart > 0) {
            LARGE_INTEGER zero = {};
            stream->Seek(zero, STREAM_SEEK_SET, nullptr);
            outBytes.resize(size_t(st.cbSize.QuadPart));
            ULONG read = 0;
            if (SUCCEEDED(stream->Read(outBytes.data(), ULONG(outBytes.size()),
                                       &read))) {
              outBytes.resize(read);
              ok = !outBytes.empty();
            }
          }
        }
      }
    }
  }
  if (props) props->Release();
  if (encFrame) encFrame->Release();
  if (encoder) encoder->Release();
  if (stream) stream->Release();
  if (bmp) bmp->Release();
  factory->Release();
  if (uninit) CoUninitialize();
  return ok;
}

class CdpServer {
 public:
  bool Start(int requestedPort, const std::wstring& dataRoot, HostHooks hooks) {
    mHooks = std::move(hooks);
    mBrowserId = "megabrowser-" + std::to_string(GetCurrentProcessId());
    mListener = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if (mListener == INVALID_SOCKET) return false;
    int reuse = 1;
    setsockopt(mListener, SOL_SOCKET, SO_REUSEADDR,
               reinterpret_cast<const char*>(&reuse), sizeof(reuse));
    sockaddr_in addr = {};
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    addr.sin_port = htons(static_cast<u_short>(requestedPort));
    if (bind(mListener, reinterpret_cast<sockaddr*>(&addr), sizeof(addr)) != 0 ||
        listen(mListener, 32) != 0) {
      closesocket(mListener);
      mListener = INVALID_SOCKET;
      return false;
    }
    int len = sizeof(addr);
    getsockname(mListener, reinterpret_cast<sockaddr*>(&addr), &len);
    mPort = ntohs(addr.sin_port);
    mDataRoot = dataRoot;
    WriteActivePortFile();
    mRunning.store(true);
    mThread = std::thread(&CdpServer::AcceptLoop, this);
    return true;
  }

  void Stop() {
    if (!mRunning.exchange(false)) return;
    if (mListener != INVALID_SOCKET) {
      closesocket(mListener);
      mListener = INVALID_SOCKET;
    }
    {
      std::lock_guard<std::mutex> lk(mLock);
      for (auto& kv : mClients) {
        if (kv.second->sock != INVALID_SOCKET) {
          shutdown(kv.second->sock, SD_BOTH);
          closesocket(kv.second->sock);
          kv.second->sock = INVALID_SOCKET;
        }
      }
    }
    if (mThread.joinable()) mThread.join();
    if (!mDataRoot.empty()) {
      DeleteFileW((mDataRoot + L"\\DevToolsActivePort").c_str());
    }
  }

  int Port() const { return mPort; }
  bool Running() const { return mRunning.load(); }

  struct SyncTab {
    std::string id;
    std::string url;
    std::string title;
  };

  int WindowOfTarget(const std::string& targetId) {
    std::lock_guard<std::mutex> lk(mLock);
    auto it = mTargets.find(targetId);
    return it == mTargets.end() ? 0 : it->second.windowId;
  }

  void SyncWindowTabs(int windowId, const std::vector<SyncTab>& tabs) {
    if (windowId <= 0) return;
    std::unordered_set<std::string> alive;
    alive.reserve(tabs.size());
    std::vector<std::pair<std::shared_ptr<WsClient>, std::string>> sends;
    {
      std::lock_guard<std::mutex> lk(mLock);
      for (const auto& tab : tabs) {
        if (tab.id.empty()) continue;
        alive.insert(tab.id);
        TargetInfo& info = mTargets[tab.id];
        bool isNew = info.targetId.empty();
        info.targetId = tab.id;
        info.windowId = windowId;
        if (isNew || (!tab.url.empty() && info.url == "about:blank")) {
          if (!tab.url.empty()) info.url = tab.url;
        }
        if (isNew || (!tab.title.empty() && info.title.empty())) {
          if (!tab.title.empty()) info.title = tab.title;
        }
        if (isNew) {
          for (auto& kv : mClients) {
            auto& cl = kv.second;
            if (!cl->isBrowser) continue;
            if (cl->discoverTargets) {
              sends.push_back({cl, MakeEvent("Target.targetCreated",
                                             "{\"targetInfo\":" +
                                                 FormatTargetInfo(info, false) + "}")});
            }
            if (cl->autoAttach) {
              std::string sid = AttachClientToTargetLocked(*cl, tab.id);
              sends.push_back({cl, MakeEvent("Target.attachedToTarget",
                                             "{\"sessionId\":" + JsonEscape(sid) +
                                                 ",\"targetInfo\":" +
                                                 FormatTargetInfo(info, true) +
                                                 ",\"waitingForDebugger\":false}")});
            }
          }
        }
      }
      for (auto it = mTargets.begin(); it != mTargets.end();) {
        if (it->second.windowId == windowId && alive.count(it->first) == 0) {
          std::string removedId = it->first;
          it = mTargets.erase(it);
          for (auto& kv : mClients) {
            auto& cl = kv.second;
            if (!cl->isBrowser) continue;
            auto sit = cl->targetToSession.find(removedId);
            if (sit != cl->targetToSession.end()) {
              std::string sid = sit->second;
              cl->sessionToTarget.erase(sid);
              cl->targetToSession.erase(sit);
              sends.push_back({cl, MakeEvent("Target.detachedFromTarget",
                                             "{\"sessionId\":" + JsonEscape(sid) +
                                                 ",\"targetId\":" + JsonEscape(removedId) + "}")});
            }
            if (cl->discoverTargets) {
              sends.push_back({cl, MakeEvent("Target.targetDestroyed",
                                             "{\"targetId\":" + JsonEscape(removedId) + "}")});
            }
          }
        } else {
          ++it;
        }
      }
    }
    mTargetCv.notify_all();
    for (auto& s : sends) SendWsText(s.first, s.second);
  }

  void NotifyTargetCreated(const std::string& targetId, const std::string& url,
                           const std::string& title, int windowId) {
    std::vector<std::pair<std::shared_ptr<WsClient>, std::string>> sends;
    {
      std::lock_guard<std::mutex> lk(mLock);
      TargetInfo& info = mTargets[targetId];
      bool isNew = info.targetId.empty();
      info.targetId = targetId;
      if (!url.empty()) info.url = url;
      if (!title.empty()) info.title = title;
      info.windowId = windowId;
      for (auto& kv : mClients) {
        auto& cl = kv.second;
        if (!cl->isBrowser) continue;
        if (cl->discoverTargets) {
          sends.push_back({cl, MakeEvent(isNew ? "Target.targetCreated"
                                               : "Target.targetInfoChanged",
                                         "{\"targetInfo\":" +
                                             FormatTargetInfo(info, !cl->targetToSession[targetId].empty()) +
                                             "}")});
        }
        if (isNew && cl->autoAttach) {
          std::string sid = AttachClientToTargetLocked(*cl, targetId);
          sends.push_back(
              {cl, MakeEvent("Target.attachedToTarget",
                             "{\"sessionId\":" + JsonEscape(sid) +
                                 ",\"targetInfo\":" +
                                 FormatTargetInfo(info, true) +
                                 ",\"waitingForDebugger\":false}")});
        }
      }
    }
    mTargetCv.notify_all();
    for (auto& s : sends) SendWsText(s.first, s.second);
  }

  void NotifyTargetUpdated(const std::string& targetId, const std::string& url,
                           const std::string& title) {
    std::vector<std::pair<std::shared_ptr<WsClient>, std::string>> sends;
    {
      std::lock_guard<std::mutex> lk(mLock);
      auto it = mTargets.find(targetId);
      if (it == mTargets.end()) return;
      if (!url.empty()) it->second.url = url;
      if (!title.empty()) it->second.title = title;
      for (auto& kv : mClients) {
        auto& cl = kv.second;
        if (cl->isBrowser && cl->discoverTargets) {
          bool attached = cl->targetToSession.count(targetId) > 0;
          sends.push_back({cl, MakeEvent("Target.targetInfoChanged",
                                         "{\"targetInfo\":" +
                                             FormatTargetInfo(it->second, attached) +
                                             "}")});
        }
      }
    }
    for (auto& s : sends) SendWsText(s.first, s.second);
  }

  void NotifyTargetDestroyed(const std::string& targetId) {
    std::vector<std::pair<std::shared_ptr<WsClient>, std::string>> sends;
    {
      std::lock_guard<std::mutex> lk(mLock);
      mTargets.erase(targetId);
      for (auto& kv : mClients) {
        auto& cl = kv.second;
        if (!cl->isBrowser) continue;
        auto sit = cl->targetToSession.find(targetId);
        if (sit != cl->targetToSession.end()) {
          std::string sid = sit->second;
          cl->sessionToTarget.erase(sid);
          cl->targetToSession.erase(sit);
          sends.push_back({cl, MakeEvent("Target.detachedFromTarget",
                                         "{\"sessionId\":" + JsonEscape(sid) +
                                             ",\"targetId\":" +
                                             JsonEscape(targetId) + "}")});
        }
        if (cl->discoverTargets) {
          sends.push_back(
              {cl, MakeEvent("Target.targetDestroyed",
                             "{\"targetId\":" + JsonEscape(targetId) + "}")});
        }
      }
    }
    for (auto& s : sends) SendWsText(s.first, s.second);
  }

  bool WaitForTarget(const std::string& targetId, int timeoutMs) {
    std::unique_lock<std::mutex> lk(mLock);
    return mTargetCv.wait_for(lk, std::chrono::milliseconds(timeoutMs),
                              [&] { return mTargets.count(targetId) > 0; });
  }

  void OnTargetCdpMessage(const std::string& targetId, const std::string& json) {
    if (!mRunning.load() || json.empty()) return;
    JsonVal root;
    JsonParser parser(json);
    if (!parser.Parse(root) || root.kind != JsonVal::Object) return;
    const JsonVal* idVal = root.Get("id");
    std::vector<std::pair<std::shared_ptr<WsClient>, std::string>> sends;

    {
      std::lock_guard<std::mutex> lk(mLock);
      if (idVal && idVal->kind == JsonVal::Number) {
        int64_t internalId = static_cast<int64_t>(idVal->num);
        auto pit = mPending.find(internalId);
        if (pit != mPending.end()) {
          PendingCall call = std::move(pit->second);
          mPending.erase(pit);
          auto cit = mClients.find(call.clientId);
          if (cit != mClients.end()) {
            std::string rewritten = RewriteIdAndInjectSession(
                json, internalId, call.origId, call.sessionId);
            sends.push_back({cit->second, std::move(rewritten)});
          }
        }
      } else {
        std::string evMethod = root.GetString("method");
        if (evMethod == "Runtime.executionContextCreated") {
          const JsonVal* p = root.Get("params");
          const JsonVal* ctx = p ? p->Get("context") : nullptr;
          int64_t cid = ctx ? ctx->GetInt("id", 0) : 0;
          if (cid != 0) {
            mTargets[targetId].executionContexts[cid] = json;
          }
        } else if (evMethod == "Runtime.executionContextDestroyed") {
          const JsonVal* p = root.Get("params");
          int64_t cid = p ? p->GetInt("executionContextId", 0) : 0;
          if (cid != 0) {
            mTargets[targetId].executionContexts.erase(cid);
          }
        } else if (evMethod == "Runtime.executionContextsCleared") {
          mTargets[targetId].executionContexts.clear();
        }
        for (auto& kv : mClients) {
          auto& cl = kv.second;
          if (!cl->isBrowser && cl->directTargetId == targetId) {
            sends.push_back({cl, json});
          } else if (cl->isBrowser) {
            auto sit = cl->targetToSession.find(targetId);
            if (sit != cl->targetToSession.end()) {
              sends.push_back({cl, InjectSessionId(json, sit->second)});
            }
          }
        }
      }
    }
    for (auto& s : sends) SendWsText(s.first, s.second);
  }

 private:
  struct WsClient {
    uint64_t id = 0;
    SOCKET sock = INVALID_SOCKET;
    std::mutex sendLock;
    bool isBrowser = false;
    std::string directTargetId;
    bool discoverTargets = false;
    bool autoAttach = false;
    std::unordered_map<std::string, std::string> sessionToTarget;
    std::unordered_map<std::string, std::string> targetToSession;
    std::unordered_set<std::string> runtimeEnabledTargets;
  };

  struct PendingCall {
    uint64_t clientId = 0;
    int64_t origId = 0;
    std::string sessionId;
  };

  static std::string MakeResponse(int64_t id, const std::string& resultJson,
                                  const std::string& sessionId = "") {
    std::string out = "{\"id\":" + std::to_string(id) + ",\"result\":" +
                      resultJson;
    if (!sessionId.empty()) {
      out += ",\"sessionId\":" + JsonEscape(sessionId);
    }
    out.push_back('}');
    return out;
  }

  static std::string MakeError(int64_t id, int code, const std::string& msg,
                               const std::string& sessionId = "") {
    std::string out = "{\"id\":" + std::to_string(id) +
                      ",\"error\":{\"code\":" + std::to_string(code) +
                      ",\"message\":" + JsonEscape(msg) + "}";
    if (!sessionId.empty()) {
      out += ",\"sessionId\":" + JsonEscape(sessionId);
    }
    out.push_back('}');
    return out;
  }

  static std::string MakeEvent(const std::string& method,
                               const std::string& paramsJson,
                               const std::string& sessionId = "") {
    std::string out = "{\"method\":" + JsonEscape(method) + ",\"params\":" +
                      paramsJson;
    if (!sessionId.empty()) {
      out += ",\"sessionId\":" + JsonEscape(sessionId);
    }
    out.push_back('}');
    return out;
  }

  static std::string InjectSessionId(const std::string& json,
                                     const std::string& sessionId) {
    if (sessionId.empty() || json.size() < 2 || json[0] != '{') return json;
    return "{\"sessionId\":" + JsonEscape(sessionId) + "," + json.substr(1);
  }

  static bool FindTopLevelIdSpan(const std::string& json, size_t& valStart,
                                 size_t& valEnd) {
    int depth = 0;
    bool inStr = false;
    bool esc = false;
    for (size_t i = 0; i < json.size(); ++i) {
      char c = json[i];
      if (inStr) {
        if (esc) {
          esc = false;
        } else if (c == '\\') {
          esc = true;
        } else if (c == '"') {
          inStr = false;
        }
        continue;
      }
      if (c == '"') {
        if (depth == 1 && i + 3 < json.size() && json[i + 1] == 'i' &&
            json[i + 2] == 'd' && json[i + 3] == '"') {
          size_t j = i + 4;
          while (j < json.size() &&
                 (json[j] == ' ' || json[j] == '\t' || json[j] == '\r' ||
                  json[j] == '\n')) {
            ++j;
          }
          if (j < json.size() && json[j] == ':') {
            ++j;
            while (j < json.size() &&
                   (json[j] == ' ' || json[j] == '\t' || json[j] == '\r' ||
                    json[j] == '\n')) {
              ++j;
            }
            size_t start = j;
            if (j < json.size() && json[j] == '-') ++j;
            while (j < json.size() && json[j] >= '0' && json[j] <= '9') ++j;
            if (j > start) {
              valStart = start;
              valEnd = j;
              return true;
            }
          }
        }
        inStr = true;
        continue;
      }
      if (c == '{' || c == '[') {
        ++depth;
      } else if (c == '}' || c == ']') {
        --depth;
      }
    }
    return false;
  }

  static std::string RewriteIdAndInjectSession(const std::string& json,
                                               int64_t internalId,
                                               int64_t origId,
                                               const std::string& sessionId) {
    (void)internalId;
    std::string out = json;
    size_t start = 0, end = 0;
    if (FindTopLevelIdSpan(out, start, end)) {
      out.replace(start, end - start, std::to_string(origId));
    }
    return sessionId.empty() ? out : InjectSessionId(out, sessionId);
  }

  static std::string ReplaceIdInRequest(const std::string& json, int64_t origId,
                                        int64_t internalId) {
    (void)origId;
    std::string out = json;
    size_t start = 0, end = 0;
    if (FindTopLevelIdSpan(out, start, end)) {
      out.replace(start, end - start, std::to_string(internalId));
    }
    return out;
  }

  std::string FormatTargetInfo(const TargetInfo& t, bool attached) const {
    return "{\"targetId\":" + JsonEscape(t.targetId) +
           ",\"type\":\"page\",\"title\":" + JsonEscape(t.title) +
           ",\"url\":" + JsonEscape(t.url) + ",\"attached\":" +
           (attached ? "true" : "false") +
           ",\"canAccessOpener\":false,\"browserContextId\":\"default\"}";
  }

  std::string AttachClientToTargetLocked(WsClient& cl,
                                         const std::string& targetId) {
    auto it = cl.targetToSession.find(targetId);
    if (it != cl.targetToSession.end()) return it->second;
    std::string sid = "sess-" + std::to_string(++mNextSessionId);
    cl.targetToSession[targetId] = sid;
    cl.sessionToTarget[sid] = targetId;
    return sid;
  }

  void WriteActivePortFile() {
    if (mDataRoot.empty()) return;
    std::wstring path = mDataRoot + L"\\DevToolsActivePort";
    HANDLE f = CreateFileW(path.c_str(), GENERIC_WRITE, FILE_SHARE_READ,
                           nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL,
                           nullptr);
    if (f != INVALID_HANDLE_VALUE) {
      std::string content = std::to_string(mPort) + "\n/devtools/browser/" +
                            mBrowserId + "\n";
      DWORD written = 0;
      WriteFile(f, content.data(), DWORD(content.size()), &written, nullptr);
      CloseHandle(f);
    }
  }

  static bool SendAll(SOCKET s, const char* data, size_t len) {
    size_t sent = 0;
    while (sent < len) {
      int n = send(s, data + sent, int((std::min)(len - sent, size_t(65536))), 0);
      if (n <= 0) return false;
      sent += size_t(n);
    }
    return true;
  }

  static void SendWsFrame(const std::shared_ptr<WsClient>& cl, uint8_t opcode,
                          const void* payload, size_t len) {
    if (!cl) return;
    std::lock_guard<std::mutex> lk(cl->sendLock);
    if (cl->sock == INVALID_SOCKET) return;
    std::vector<uint8_t> hdr;
    hdr.push_back(static_cast<uint8_t>(0x80u | (opcode & 0x0Fu)));
    if (len < 126) {
      hdr.push_back(static_cast<uint8_t>(len));
    } else if (len <= 0xFFFF) {
      hdr.push_back(126);
      hdr.push_back(static_cast<uint8_t>((len >> 8) & 0xFF));
      hdr.push_back(static_cast<uint8_t>(len & 0xFF));
    } else {
      hdr.push_back(127);
      for (int i = 7; i >= 0; --i) {
        hdr.push_back(static_cast<uint8_t>((uint64_t(len) >> (i * 8)) & 0xFF));
      }
    }
    if (!SendAll(cl->sock, reinterpret_cast<const char*>(hdr.data()), hdr.size())) return;
    if (len > 0) {
      SendAll(cl->sock, reinterpret_cast<const char*>(payload), len);
    }
  }

  static void SendWsText(const std::shared_ptr<WsClient>& cl,
                         const std::string& text) {
    SendWsFrame(cl, 0x1, text.data(), text.size());
  }

  static bool RecvExact(SOCKET s, void* buf, size_t len) {
    char* p = static_cast<char*>(buf);
    size_t got = 0;
    while (got < len) {
      int n = recv(s, p + got, int((std::min)(len - got, size_t(65536))), 0);
      if (n <= 0) return false;
      got += size_t(n);
    }
    return true;
  }

  static bool IsLoopbackHostHeader(const std::string& host) {
    std::string h = host;
    std::transform(h.begin(), h.end(), h.begin(),
                   [](unsigned char c) { return char(std::tolower(c)); });
    if (h.empty()) return false;
    std::string name;
    std::string portPart;
    if (h.front() == '[') {
      size_t close = h.find(']');
      if (close == std::string::npos) return false;
      name = h.substr(0, close + 1);
      if (close + 1 < h.size()) {
        if (h[close + 1] != ':') return false;
        portPart = h.substr(close + 2);
      }
      if (name != "[::1]") return false;
    } else {
      size_t col = h.find(':');
      if (col != std::string::npos) {
        name = h.substr(0, col);
        portPart = h.substr(col + 1);
      } else {
        name = h;
      }
      if (name != "127.0.0.1" && name != "localhost") return false;
    }
    if (!portPart.empty()) {
      for (char c : portPart) {
        if (c < '0' || c > '9') return false;
      }
    }
    return true;
  }

  bool IsAllowedOriginHeader(const std::string& origin) const {
    if (origin.empty()) return true;
    std::string o = origin;
    std::transform(o.begin(), o.end(), o.begin(),
                   [](unsigned char c) { return char(std::tolower(c)); });
    const std::string portStr = std::to_string(mPort);
    return o == ("http://127.0.0.1:" + portStr) ||
           o == ("http://localhost:" + portStr) ||
           o == ("http://[::1]:" + portStr);
  }

  void SendHttp(SOCKET s, const char* status, const char* contentType,
                const std::string& body) {
    std::string resp = std::string("HTTP/1.1 ") + status +
                       "\r\nContent-Type: " + contentType +
                       "\r\nContent-Length: " + std::to_string(body.size()) +
                       "\r\nConnection: close\r\nCache-Control: no-cache\r\n\r\n" +
                       body;
    SendAll(s, resp.data(), resp.size());
  }

  std::string VersionJson() const {
    std::string wsUrl = "ws://127.0.0.1:" + std::to_string(mPort) +
                        "/devtools/browser/" + mBrowserId;
    return "{\"Browser\":\"Chrome/138.0.0.0\",\"Protocol-Version\":\"1.3\","
           "\"User-Agent\":\"Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
           "MegaBrowser/0.1.0 Chrome/138.0.0.0\","
           "\"V8-Version\":\"14.8.0\",\"webSocketDebuggerUrl\":" +
           JsonEscape(wsUrl) + "}";
  }

  std::string TargetListJson() {
    std::lock_guard<std::mutex> lk(mLock);
    std::string out = "[";
    bool first = true;
    for (const auto& kv : mTargets) {
      const TargetInfo& t = kv.second;
      if (!first) out.push_back(',');
      first = false;
      std::string wsUrl = "ws://127.0.0.1:" + std::to_string(mPort) +
                          "/devtools/page/" + t.targetId;
      out += "{\"description\":\"\",\"devtoolsFrontendUrl\":\"/devtools/devtools_app.html?ws=127.0.0.1:" +
             std::to_string(mPort) + "/devtools/page/" + t.targetId +
             "\",\"id\":" + JsonEscape(t.targetId) +
             ",\"title\":" + JsonEscape(t.title) +
             ",\"type\":\"page\",\"url\":" + JsonEscape(t.url) +
             ",\"webSocketDebuggerUrl\":" + JsonEscape(wsUrl) + "}";
    }
    out.push_back(']');
    return out;
  }

  void AcceptLoop() {
    while (mRunning.load()) {
      SOCKET client = accept(mListener, nullptr, nullptr);
      if (client == INVALID_SOCKET) {
        if (!mRunning.load()) break;
        continue;
      }
      int nodelay = 1;
      setsockopt(client, IPPROTO_TCP, TCP_NODELAY,
                 reinterpret_cast<const char*>(&nodelay), sizeof(nodelay));
      std::thread(&CdpServer::HandleConnection, this, client).detach();
    }
  }

  void HandleConnection(SOCKET s) {
    std::string req;
    req.reserve(2048);
    char buf[1024];
    while (req.find("\r\n\r\n") == std::string::npos && req.size() < 16384) {
      int n = recv(s, buf, sizeof(buf), 0);
      if (n <= 0) {
        closesocket(s);
        return;
      }
      req.append(buf, size_t(n));
    }
    size_t hdrEnd = req.find("\r\n\r\n");
    if (hdrEnd == std::string::npos) {
      closesocket(s);
      return;
    }
    size_t firstLineEnd = req.find("\r\n");
    std::string firstLine = req.substr(0, firstLineEnd);
    size_t sp1 = firstLine.find(' ');
    size_t sp2 = sp1 == std::string::npos ? std::string::npos : firstLine.find(' ', sp1 + 1);
    if (sp1 == std::string::npos || sp2 == std::string::npos) {
      closesocket(s);
      return;
    }
    std::string method = firstLine.substr(0, sp1);
    std::string target = firstLine.substr(sp1 + 1, sp2 - sp1 - 1);

    std::unordered_map<std::string, std::string> headers;
    size_t pos = firstLineEnd + 2;
    while (pos < hdrEnd) {
      size_t nl = req.find("\r\n", pos);
      if (nl == std::string::npos || nl > hdrEnd) nl = hdrEnd;
      std::string line = req.substr(pos, nl - pos);
      size_t col = line.find(':');
      if (col != std::string::npos) {
        std::string k = line.substr(0, col);
        std::transform(k.begin(), k.end(), k.begin(),
                       [](unsigned char c) { return char(std::tolower(c)); });
        std::string v = line.substr(col + 1);
        while (!v.empty() && (v.front() == ' ' || v.front() == '\t')) v.erase(v.begin());
        headers[k] = v;
      }
      pos = nl + 2;
    }

    if (!IsLoopbackHostHeader(headers["host"]) ||
        !IsAllowedOriginHeader(headers["origin"])) {
      SendHttp(s, "403 Forbidden", "text/plain", "Forbidden");
      closesocket(s);
      return;
    }

    std::string upgrade = headers["upgrade"];
    std::transform(upgrade.begin(), upgrade.end(), upgrade.begin(),
                   [](unsigned char c) { return char(std::tolower(c)); });
    if (upgrade == "websocket" && !headers["sec-websocket-key"].empty()) {
      HandleWebSocket(s, target, headers["sec-websocket-key"]);
      return;
    }

    std::string path = target;
    std::string query;
    size_t q = path.find('?');
    if (q != std::string::npos) {
      query = path.substr(q + 1);
      path = path.substr(0, q);
    }

    if (path == "/json/version" || path == "/json/version/") {
      SendHttp(s, "200 OK", "application/json; charset=UTF-8", VersionJson());
    } else if (path == "/json" || path == "/json/" || path == "/json/list" ||
               path == "/json/list/") {
      SendHttp(s, "200 OK", "application/json; charset=UTF-8", TargetListJson());
    } else if (path == "/json/protocol" || path == "/json/protocol/") {
      SendHttp(s, "200 OK", "application/json; charset=UTF-8",
               "{\"version\":{\"major\":\"1\",\"minor\":\"3\"},\"domains\":[]}");
    } else if (path == "/json/new" || path == "/json/new/") {
      std::string url = query.empty() ? "about:blank" : query;
      std::string tid = mHooks.createTarget ? mHooks.createTarget(url) : "";
      if (tid.empty()) {
        SendHttp(s, "500 Internal Server Error", "text/plain", "Failed to create target");
      } else {
        std::string wsUrl = "ws://127.0.0.1:" + std::to_string(mPort) +
                            "/devtools/page/" + tid;
        std::string body = "{\"id\":" + JsonEscape(tid) +
                           ",\"title\":\"\",\"type\":\"page\",\"url\":" +
                           JsonEscape(url) + ",\"webSocketDebuggerUrl\":" +
                           JsonEscape(wsUrl) + "}";
        SendHttp(s, "200 OK", "application/json; charset=UTF-8", body);
      }
    } else if (path.rfind("/json/activate/", 0) == 0) {
      std::string tid = path.substr(15);
      bool ok = mHooks.activateTarget && mHooks.activateTarget(tid);
      SendHttp(s, ok ? "200 OK" : "404 Not Found", "text/plain",
               ok ? "Target activated" : "No such target id");
    } else if (path.rfind("/json/close/", 0) == 0) {
      std::string tid = path.substr(12);
      bool ok = mHooks.closeTarget && mHooks.closeTarget(tid);
      SendHttp(s, ok ? "200 OK" : "404 Not Found", "text/plain",
               ok ? "Target is closing" : "No such target id");
    } else if (path.rfind("/devtools/", 0) == 0) {
      ServeDevToolsAsset(s, path);
    } else {
      SendHttp(s, "404 Not Found", "text/plain", "Not Found");
    }
    closesocket(s);
  }

  static std::string MimeForPath(const std::string& rel) {
    size_t dot = rel.rfind('.');
    std::string ext = dot == std::string::npos ? "" : rel.substr(dot);
    std::transform(ext.begin(), ext.end(), ext.begin(), [](unsigned char c) { return char(std::tolower(c)); });
    if (ext == ".html") return "text/html; charset=UTF-8";
    if (ext == ".js" || ext == ".mjs") return "application/javascript; charset=UTF-8";
    if (ext == ".css") return "text/css; charset=UTF-8";
    if (ext == ".json") return "application/json; charset=UTF-8";
    if (ext == ".svg") return "image/svg+xml";
    if (ext == ".png") return "image/png";
    if (ext == ".woff2") return "font/woff2";
    if (ext == ".avif") return "image/avif";
    if (ext == ".wasm") return "application/wasm";
    return "application/octet-stream";
  }

  static std::wstring ResolveDevToolsRoot() {
    wchar_t exeBuf[MAX_PATH] = {};
    GetModuleFileNameW(nullptr, exeBuf, MAX_PATH);
    std::wstring exeDir(exeBuf);
    if (size_t slash = exeDir.find_last_of(L"\\/"); slash != std::wstring::npos) {
      exeDir.resize(slash);
    }
    const std::wstring candidates[] = {
        exeDir + L"\\devtools",
        exeDir + L"\\..\\node_modules\\chii\\public\\front_end",
        exeDir + L"\\..\\..\\node_modules\\chii\\public\\front_end",
    };
    for (const auto& dir : candidates) {
      DWORD attr = GetFileAttributesW((dir + L"\\inspector.html").c_str());
      if (attr != INVALID_FILE_ATTRIBUTES && !(attr & FILE_ATTRIBUTE_DIRECTORY)) {
        return dir;
      }
    }
    return {};
  }

  void ServeDevToolsAsset(SOCKET s, const std::string& path) {
    std::string rel = path.substr(10);
    if (rel.empty()) rel = "inspector.html";
    if (rel.find("..") != std::string::npos || rel.find('\\') != std::string::npos ||
        rel.find(':') != std::string::npos || rel[0] == '/') {
      SendHttp(s, "403 Forbidden", "text/plain", "Forbidden");
      return;
    }
    std::wstring root = ResolveDevToolsRoot();
    if (root.empty()) {
      SendHttp(s, "404 Not Found", "text/plain", "DevTools assets not found");
      return;
    }
    std::wstring full = root + L"\\";
    for (char c : rel) full.push_back(c == '/' ? L'\\' : static_cast<wchar_t>(static_cast<unsigned char>(c)));
    HANDLE h = CreateFileW(full.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (h == INVALID_HANDLE_VALUE) {
      SendHttp(s, "404 Not Found", "text/plain", "Not Found");
      return;
    }
    LARGE_INTEGER sz = {};
    if (!GetFileSizeEx(h, &sz) || sz.QuadPart < 0 || sz.QuadPart > 16 * 1024 * 1024) {
      CloseHandle(h);
      SendHttp(s, "404 Not Found", "text/plain", "Not Found");
      return;
    }
    std::string body(static_cast<size_t>(sz.QuadPart), '\0');
    DWORD got = 0;
    bool ok = body.empty() || (ReadFile(h, body.data(), static_cast<DWORD>(body.size()), &got, nullptr) && got == body.size());
    CloseHandle(h);
    if (!ok) {
      SendHttp(s, "500 Internal Server Error", "text/plain", "Read failed");
      return;
    }
    SendHttp(s, "200 OK", MimeForPath(rel).c_str(), body);
  }

  void HandleWebSocket(SOCKET s, const std::string& rawPath,
                       const std::string& wsKey) {
    std::string path = rawPath;
    if (size_t q = path.find('?'); q != std::string::npos) {
      path.resize(q);
    }
    const std::string browserPath = "/devtools/browser/" + mBrowserId;
    bool isBrowser = (path == browserPath);
    std::string directTarget;
    if (!isBrowser && path.rfind("/devtools/page/", 0) == 0) {
      directTarget = path.substr(15);
    } else if (!isBrowser) {
      SendHttp(s, "404 Not Found", "text/plain", "Unknown endpoint");
      closesocket(s);
      return;
    }

    std::string acceptSrc = wsKey + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
    uint8_t digest[20];
    Sha1(reinterpret_cast<const uint8_t*>(acceptSrc.data()), acceptSrc.size(),
         digest);
    std::string acceptVal = Base64Encode(digest, 20);
    std::string hs =
        "HTTP/1.1 101 Switching Protocols\r\n"
        "Upgrade: websocket\r\n"
        "Connection: Upgrade\r\n"
        "Sec-WebSocket-Accept: " +
        acceptVal + "\r\n\r\n";
    if (!SendAll(s, hs.data(), hs.size())) {
      closesocket(s);
      return;
    }

    auto cl = std::make_shared<WsClient>();
    cl->sock = s;
    cl->isBrowser = isBrowser;
    cl->directTargetId = directTarget;
    {
      std::lock_guard<std::mutex> lk(mLock);
      cl->id = ++mNextClientId;
      mClients[cl->id] = cl;
    }

    std::string fragBuf;
    while (mRunning.load()) {
      uint8_t h2[2];
      if (!RecvExact(s, h2, 2)) break;
      bool fin = (h2[0] & 0x80u) != 0;
      uint8_t opcode = h2[0] & 0x0Fu;
      bool masked = (h2[1] & 0x80u) != 0;
      uint64_t payloadLen = h2[1] & 0x7Fu;
      if (payloadLen == 126) {
        uint8_t ext[2];
        if (!RecvExact(s, ext, 2)) break;
        payloadLen = (uint64_t(ext[0]) << 8) | uint64_t(ext[1]);
      } else if (payloadLen == 127) {
        uint8_t ext[8];
        if (!RecvExact(s, ext, 8)) break;
        payloadLen = 0;
        for (int i = 0; i < 8; ++i) payloadLen = (payloadLen << 8) | ext[i];
      }
      if (payloadLen > 32ull * 1024ull * 1024ull) break;
      uint8_t maskKey[4] = {};
      if (masked && !RecvExact(s, maskKey, 4)) break;
      std::string payload(size_t(payloadLen), '\0');
      if (payloadLen > 0 && !RecvExact(s, payload.data(), size_t(payloadLen))) break;
      if (masked) {
        for (size_t i = 0; i < payload.size(); ++i) {
          payload[i] = static_cast<char>(static_cast<uint8_t>(payload[i]) ^ maskKey[i & 3]);
        }
      }
      if (opcode == 0x8) {
        SendWsFrame(cl, 0x8, nullptr, 0);
        break;
      }
      if (opcode == 0x9) {
        SendWsFrame(cl, 0xA, payload.data(), payload.size());
        continue;
      }
      if (opcode == 0xA) continue;
      if (opcode == 0x1 || opcode == 0x2) {
        fragBuf = std::move(payload);
      } else if (opcode == 0x0) {
        fragBuf += payload;
      }
      if (fin && !fragBuf.empty()) {
        std::string msg = std::move(fragBuf);
        fragBuf.clear();
        HandleClientMessage(cl, msg);
      }
    }

    {
      std::lock_guard<std::mutex> lk(mLock);
      mClients.erase(cl->id);
      for (auto it = mPending.begin(); it != mPending.end();) {
        if (it->second.clientId == cl->id) it = mPending.erase(it);
        else ++it;
      }
      if (cl->sock != INVALID_SOCKET) {
        closesocket(cl->sock);
        cl->sock = INVALID_SOCKET;
      }
    }
  }

  void HandleClientMessage(const std::shared_ptr<WsClient>& cl,
                           const std::string& raw) {
    JsonVal root;
    JsonParser parser(raw);
    if (!parser.Parse(root) || root.kind != JsonVal::Object) return;
    int64_t id = root.GetInt("id", 0);
    std::string method = root.GetString("method");
    std::string sessionId = root.GetString("sessionId");
    const JsonVal* params = root.Get("params");

    std::string targetId;
    if (!cl->isBrowser) {
      targetId = cl->directTargetId;
    } else if (!sessionId.empty()) {
      std::lock_guard<std::mutex> lk(mLock);
      auto it = cl->sessionToTarget.find(sessionId);
      if (it != cl->sessionToTarget.end()) targetId = it->second;
    }

    if (method == "Browser.getVersion") {
      SendWsText(cl, MakeResponse(
          id,
          "{\"protocolVersion\":\"1.3\",\"product\":\"Chrome/138.0.0.0\","
          "\"revision\":\"@megabrowser\",\"userAgent\":\"Mozilla/5.0 "
          "(Windows NT 10.0; Win64; x64) MegaBrowser/0.1.0 Chrome/138.0.0.0\","
          "\"jsVersion\":\"14.8.0\"}",
          sessionId));
      return;
    }
    if (method == "Browser.close") {
      SendWsText(cl, MakeResponse(id, "{}", sessionId));
      if (mHooks.closeBrowser) mHooks.closeBrowser();
      return;
    }
    if (method == "Browser.getWindowForTarget" ||
        method == "Browser.getWindowBounds") {
      int wid = 1, l = 0, t = 0, w = 1280, h = 800;
      if (mHooks.getWindowBounds) mHooks.getWindowBounds(wid, l, t, w, h);
      char buf[256];
      snprintf(buf, sizeof(buf),
               "{\"windowId\":%d,\"bounds\":{\"left\":%d,\"top\":%d,"
               "\"width\":%d,\"height\":%d,\"windowState\":\"normal\"}}",
               wid, l, t, w, h);
      SendWsText(cl, MakeResponse(id, buf, sessionId));
      return;
    }
    if (method == "Browser.setWindowBounds") {
      int wid = params ? int(params->GetInt("windowId", 1)) : 1;
      const JsonVal* b = params ? params->Get("bounds") : nullptr;
      if (b && mHooks.setWindowBounds) {
        mHooks.setWindowBounds(wid, int(b->GetInt("left", -1)),
                               int(b->GetInt("top", -1)),
                               int(b->GetInt("width", 0)),
                               int(b->GetInt("height", 0)));
      }
      SendWsText(cl, MakeResponse(id, "{}", sessionId));
      return;
    }
    if (method == "Browser.setDownloadBehavior" ||
        method == "Browser.grantPermissions" ||
        method == "Browser.resetPermissions") {
      SendWsText(cl, MakeResponse(id, "{}", sessionId));
      return;
    }
    if (method == "SystemInfo.getProcessInfo") {
      SendWsText(cl, MakeResponse(id, "{\"processInfo\":[]}", sessionId));
      return;
    }

    if (method == "Target.getBrowserContexts") {
      SendWsText(cl, MakeResponse(id, "{\"browserContextIds\":[]}", sessionId));
      return;
    }
    if (method == "Target.createBrowserContext") {
      std::string cid = "ctx-" + std::to_string(++mNextContextId);
      SendWsText(cl, MakeResponse(
          id, "{\"browserContextId\":" + JsonEscape(cid) + "}", sessionId));
      return;
    }
    if (method == "Target.disposeBrowserContext") {
      SendWsText(cl, MakeResponse(id, "{}", sessionId));
      return;
    }
    if (method == "Target.getTargets") {
      std::string arr = "[";
      bool first = true;
      {
        std::lock_guard<std::mutex> lk(mLock);
        for (const auto& kv : mTargets) {
          if (!first) arr.push_back(',');
          first = false;
          bool attached = cl->targetToSession.count(kv.first) > 0;
          arr += FormatTargetInfo(kv.second, attached);
        }
      }
      arr.push_back(']');
      SendWsText(cl, MakeResponse(id, "{\"targetInfos\":" + arr + "}", sessionId));
      return;
    }
    if (method == "Target.getTargetInfo") {
      std::string reqTid = params ? params->GetString("targetId") : "";
      if (reqTid.empty()) reqTid = targetId;
      std::string infoJson;
      {
        std::lock_guard<std::mutex> lk(mLock);
        auto it = mTargets.find(reqTid);
        if (it != mTargets.end()) {
          infoJson = FormatTargetInfo(it->second,
                                      cl->targetToSession.count(reqTid) > 0);
        } else {
          infoJson = "{\"targetId\":" + JsonEscape(mBrowserId) +
                     ",\"type\":\"browser\",\"title\":\"\",\"url\":\"\","
                     "\"attached\":true,\"canAccessOpener\":false}";
        }
      }
      SendWsText(cl, MakeResponse(id, "{\"targetInfo\":" + infoJson + "}", sessionId));
      return;
    }
    if (method == "Target.setRemoteLocations") {
      SendWsText(cl, MakeResponse(id, "{}"));
      return;
    }
    if (method == "Target.setDiscoverTargets") {
      bool discover = params ? params->GetBool("discover", false) : false;
      std::vector<std::string> evs;
      {
        std::lock_guard<std::mutex> lk(mLock);
        cl->discoverTargets = discover;
        if (discover) {
          for (const auto& kv : mTargets) {
            evs.push_back(MakeEvent("Target.targetCreated",
                                    "{\"targetInfo\":" +
                                        FormatTargetInfo(kv.second, cl->targetToSession.count(kv.first) > 0) +
                                        "}"));
          }
        }
      }
      for (const auto& e : evs) SendWsText(cl, e);
      SendWsText(cl, MakeResponse(id, "{}", sessionId));
      return;
    }
    if (method == "Target.setAutoAttach") {
      bool autoAttach = params ? params->GetBool("autoAttach", false) : false;
      if (!sessionId.empty()) {
        SendWsText(cl, MakeResponse(id, "{}", sessionId));
        return;
      }
      std::vector<std::string> evs;
      {
        std::lock_guard<std::mutex> lk(mLock);
        cl->autoAttach = autoAttach;
        if (autoAttach) {
          for (const auto& kv : mTargets) {
            std::string sid = AttachClientToTargetLocked(*cl, kv.first);
            evs.push_back(MakeEvent("Target.attachedToTarget",
                                    "{\"sessionId\":" + JsonEscape(sid) +
                                        ",\"targetInfo\":" +
                                        FormatTargetInfo(kv.second, true) +
                                        ",\"waitingForDebugger\":false}"));
          }
        }
      }
      for (const auto& e : evs) SendWsText(cl, e);
      SendWsText(cl, MakeResponse(id, "{}", sessionId));
      return;
    }
    if (method == "Target.attachToTarget") {
      std::string tid = params ? params->GetString("targetId") : "";
      std::string sid;
      std::string ev;
      {
        std::lock_guard<std::mutex> lk(mLock);
        auto it = mTargets.find(tid);
        if (it == mTargets.end()) {
          SendWsText(cl, MakeError(id, -32000, "No target with given id found",
                                   sessionId));
          return;
        }
        sid = AttachClientToTargetLocked(*cl, tid);
        ev = MakeEvent("Target.attachedToTarget",
                       "{\"sessionId\":" + JsonEscape(sid) +
                           ",\"targetInfo\":" + FormatTargetInfo(it->second, true) +
                           ",\"waitingForDebugger\":false}");
      }
      SendWsText(cl, ev);
      SendWsText(cl, MakeResponse(id, "{\"sessionId\":" + JsonEscape(sid) + "}",
                                  sessionId));
      return;
    }
    if (method == "Target.detachFromTarget") {
      std::string sid = params ? params->GetString("sessionId") : "";
      {
        std::lock_guard<std::mutex> lk(mLock);
        auto it = cl->sessionToTarget.find(sid);
        if (it != cl->sessionToTarget.end()) {
          cl->targetToSession.erase(it->second);
          cl->sessionToTarget.erase(it);
        }
      }
      SendWsText(cl, MakeResponse(id, "{}", sessionId));
      return;
    }
    if (method == "Target.createTarget") {
      std::string url = params ? params->GetString("url", "about:blank") : "about:blank";
      if (url.empty()) url = "about:blank";
      std::string tid = mHooks.createTarget ? mHooks.createTarget(url) : "";
      if (tid.empty()) {
        SendWsText(cl, MakeError(id, -32000, "Failed to create target", sessionId));
      } else {
        SendWsText(cl, MakeResponse(
            id, "{\"targetId\":" + JsonEscape(tid) + "}", sessionId));
      }
      return;
    }
    if (method == "Target.closeTarget") {
      std::string tid = params ? params->GetString("targetId") : "";
      bool ok = mHooks.closeTarget && mHooks.closeTarget(tid);
      SendWsText(cl, MakeResponse(
          id, ok ? "{\"success\":true}" : "{\"success\":false}", sessionId));
      return;
    }
    if (method == "Target.activateTarget") {
      std::string tid = params ? params->GetString("targetId") : "";
      if (mHooks.activateTarget) mHooks.activateTarget(tid);
      SendWsText(cl, MakeResponse(id, "{}", sessionId));
      return;
    }

    if (method == "Page.bringToFront" && !targetId.empty()) {
      if (mHooks.activateTarget) mHooks.activateTarget(targetId);
      SendWsText(cl, MakeResponse(id, "{}", sessionId));
      return;
    }
    if (method == "Page.captureScreenshot" && !targetId.empty()) {
      ScreenshotRequest req;
      req.targetId = targetId;
      if (params) {
        req.format = params->GetString("format", "png");
        req.quality = int(params->GetInt("quality", 80));
        if (const JsonVal* clip = params->Get("clip"); clip && clip->kind == JsonVal::Object) {
          req.hasClip = true;
          req.clipX = clip->GetNumber("x", 0.0);
          req.clipY = clip->GetNumber("y", 0.0);
          req.clipW = clip->GetNumber("width", 0.0);
          req.clipH = clip->GetNumber("height", 0.0);
          req.scale = clip->GetNumber("scale", 1.0);
        }
      }
      std::string b64;
      if (mHooks.captureScreenshot && mHooks.captureScreenshot(req, b64)) {
        SendWsText(cl, MakeResponse(id, "{\"data\":" + JsonEscape(b64) + "}",
                                    sessionId));
      } else {
        SendWsText(cl, MakeError(id, -32000, "Failed to capture screenshot",
                                 sessionId));
      }
      return;
    }
    if (method == "Runtime.enable" && !targetId.empty()) {
      std::vector<std::string> replay;
      bool alreadyEnabled = false;
      {
        std::lock_guard<std::mutex> lk(mLock);
        cl->runtimeEnabledTargets.insert(targetId);
        TargetInfo& info = mTargets[targetId];
        if (info.runtimeEnabled && !info.executionContexts.empty()) {
          alreadyEnabled = true;
          for (const auto& kv : info.executionContexts) {
            replay.push_back(sessionId.empty()
                                 ? kv.second
                                 : InjectSessionId(kv.second, sessionId));
          }
        } else {
          info.runtimeEnabled = true;
        }
      }
      if (alreadyEnabled) {
        for (const auto& ev : replay) SendWsText(cl, ev);
        SendWsText(cl, MakeResponse(id, "{}", sessionId));
        return;
      }
    }
    if (method == "Runtime.disable" && !targetId.empty()) {
      bool othersNeedRuntime = false;
      {
        std::lock_guard<std::mutex> lk(mLock);
        cl->runtimeEnabledTargets.erase(targetId);
        for (const auto& kv : mClients) {
          if (kv.second->runtimeEnabledTargets.count(targetId) > 0) {
            othersNeedRuntime = true;
            break;
          }
        }
        if (!othersNeedRuntime) {
          auto tit = mTargets.find(targetId);
          if (tit != mTargets.end()) {
            tit->second.runtimeEnabled = false;
            tit->second.executionContexts.clear();
          }
        }
      }
      if (othersNeedRuntime) {
        SendWsText(cl, MakeResponse(id, "{}", sessionId));
        return;
      }
    }
    if (method == "Emulation.setDeviceMetricsOverride" && !targetId.empty()) {
      if (params && mHooks.resizeTarget) {
        int w = int(params->GetInt("width", 0));
        int h = int(params->GetInt("height", 0));
        if (w > 0 && h > 0) mHooks.resizeTarget(targetId, w, h);
      }
    }

    if (targetId.empty()) {
      if (method == "Storage.getCookies" || method == "Storage.setCookies" ||
          method == "Storage.clearCookies") {
        std::lock_guard<std::mutex> lk(mLock);
        if (!mTargets.empty()) targetId = mTargets.begin()->first;
      }
    }
    if (targetId.empty()) {
      SendWsText(cl, MakeError(id, -32601, "No active target for " + method,
                               sessionId));
      return;
    }

    int64_t internalId = 0;
    {
      std::lock_guard<std::mutex> lk(mLock);
      internalId = ++mNextInternalId;
      mPending[internalId] = {cl->id, id, sessionId};
    }
    std::string forwarded = ReplaceIdInRequest(raw, id, internalId);
    if (mHooks.sendToTarget) {
      mHooks.sendToTarget(targetId, forwarded);
    }
  }

  HostHooks mHooks;
  std::string mBrowserId;
  std::wstring mDataRoot;
  SOCKET mListener = INVALID_SOCKET;
  int mPort = 0;
  std::atomic<bool> mRunning{false};
  std::thread mThread;

  std::mutex mLock;
  std::condition_variable mTargetCv;
  std::map<std::string, TargetInfo> mTargets;
  std::unordered_map<uint64_t, std::shared_ptr<WsClient>> mClients;
  std::unordered_map<int64_t, PendingCall> mPending;
  uint64_t mNextClientId = 0;
  uint64_t mNextSessionId = 0;
  uint64_t mNextContextId = 0;
  int64_t mNextInternalId = 0;
};

}
