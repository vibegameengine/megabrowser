#pragma once

#include <windows.h>
#include <commdlg.h>
#include <knownfolders.h>
#include <shlobj.h>
#include <shobjidl.h>
#include <wincodec.h>
#include <winhttp.h>

#include <algorithm>
#include <cstdint>
#include <cstring>
#include <string>
#include <vector>

namespace mb_actions {

inline std::wstring Utf8ToWide(const std::string& s) {
  if (s.empty()) return {};
  int need = MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), nullptr, 0);
  if (need <= 0) return {};
  std::wstring out(static_cast<size_t>(need), L'\0');
  MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), out.data(), need);
  return out;
}

inline std::string ToLowerAscii(std::string s) {
  std::transform(s.begin(), s.end(), s.begin(), [](unsigned char c) {
    return (c >= 'A' && c <= 'Z') ? static_cast<char>(c - 'A' + 'a') : static_cast<char>(c);
  });
  return s;
}

inline std::wstring ToLowerWideAscii(std::wstring s) {
  std::transform(s.begin(), s.end(), s.begin(), [](wchar_t c) {
    return (c >= L'A' && c <= L'Z') ? static_cast<wchar_t>(c - L'A' + L'a') : c;
  });
  return s;
}

inline int HexValue(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  return -1;
}

inline std::string PercentDecode(const std::string& input) {
  std::string out;
  out.reserve(input.size());
  for (size_t i = 0; i < input.size(); ++i) {
    if (input[i] == '%' && i + 2 < input.size()) {
      const int hi = HexValue(input[i + 1]);
      const int lo = HexValue(input[i + 2]);
      if (hi >= 0 && lo >= 0) {
        out.push_back(static_cast<char>((hi << 4) | lo));
        i += 2;
        continue;
      }
    }
    out.push_back(input[i]);
  }
  return out;
}

inline bool IsReservedWindowsName(const std::string& name) {
  std::string upper = name;
  if (size_t dot = upper.find('.'); dot != std::string::npos) {
    upper.resize(dot);
  }
  std::transform(upper.begin(), upper.end(), upper.begin(), [](unsigned char c) {
    return (c >= 'a' && c <= 'z') ? static_cast<char>(c - 'a' + 'A') : static_cast<char>(c);
  });
  static const char* const kReserved[] = {
      "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5",
      "COM6", "COM7", "COM8", "COM9", "LPT1", "LPT2", "LPT3", "LPT4",
      "LPT5", "LPT6", "LPT7", "LPT8", "LPT9"};
  for (const char* r : kReserved) {
    if (upper == r) return true;
  }
  return false;
}

inline std::wstring SuggestFilenameFromUrl(const std::string& url, const std::string& fallback) {
  std::string clean = url;
  size_t q = clean.find_first_of("?#");
  if (q != std::string::npos) clean.resize(q);
  while (!clean.empty() && clean.back() == '/') clean.pop_back();
  size_t slash = clean.find_last_of('/');
  std::string rawName = (slash != std::string::npos && slash + 1 < clean.size()) ? clean.substr(slash + 1) : fallback;
  if (rawName.empty() || rawName.find("://") != std::string::npos) rawName = fallback;
  std::string decoded = PercentDecode(rawName);
  size_t decodedSlash = decoded.find_last_of("/\\");
  if (decodedSlash != std::string::npos) decoded = decoded.substr(decodedSlash + 1);
  std::string safe;
  safe.reserve(decoded.size());
  for (unsigned char c : decoded) {
    if (c < 0x20 || c == '<' || c == '>' || c == ':' || c == '"' || c == '/' || c == '\\' || c == '|' || c == '?' || c == '*') {
      safe.push_back('_');
    } else {
      safe.push_back(static_cast<char>(c));
    }
  }
  while (!safe.empty() && (safe.front() == ' ' || safe.front() == '.')) safe.erase(safe.begin());
  while (!safe.empty() && (safe.back() == ' ' || safe.back() == '.')) safe.pop_back();
  if (safe.empty()) safe = fallback;
  if (safe.size() > 180) {
    size_t dot = safe.rfind('.');
    if (dot != std::string::npos && safe.size() - dot <= 16) {
      std::string ext = safe.substr(dot);
      safe = safe.substr(0, 180 - ext.size()) + ext;
    } else {
      safe.resize(180);
    }
  }
  if (IsReservedWindowsName(safe)) safe = "_" + safe;
  return Utf8ToWide(safe);
}

inline std::wstring ResolveDefaultDownloadsDir() {
  PWSTR known = nullptr;
  if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_Downloads, KF_FLAG_CREATE, nullptr, &known)) && known) {
    std::wstring dir(known);
    CoTaskMemFree(known);
    return dir;
  }
  wchar_t profile[MAX_PATH] = {};
  if (GetEnvironmentVariableW(L"USERPROFILE", profile, MAX_PATH) > 0) {
    return std::wstring(profile) + L"\\Downloads";
  }
  return {};
}

inline std::wstring ExtensionOf(const std::wstring& filename) {
  size_t dot = filename.rfind(L'.');
  if (dot == std::wstring::npos || dot + 1 >= filename.size()) return {};
  return ToLowerWideAscii(filename.substr(dot + 1));
}

inline void ApplySaveFilters(IFileSaveDialog* dlg, const std::wstring& suggestedName, const std::string& mime) {
  const std::wstring ext = ExtensionOf(suggestedName);
  const std::string lowerMime = ToLowerAscii(mime);
  const bool isHtml = (ext == L"html" || ext == L"htm" || ext == L"xhtml" || lowerMime == "text/html");
  if (isHtml) {
    static constexpr COMDLG_FILTERSPEC kHtmlFilters[] = {
        {L"HTML Document (*.html;*.htm)", L"*.html;*.htm"},
        {L"All Files (*.*)", L"*.*"},
    };
    dlg->SetFileTypes(static_cast<UINT>(sizeof(kHtmlFilters) / sizeof(kHtmlFilters[0])), kHtmlFilters);
    dlg->SetFileTypeIndex(1);
    dlg->SetDefaultExtension(L"html");
    return;
  }
  UINT imgIndex = 0;
  const wchar_t* defExt = nullptr;
  if (ext == L"png" || lowerMime == "image/png") {
    imgIndex = 1;
    defExt = L"png";
  } else if (ext == L"jpg" || ext == L"jpeg" || lowerMime == "image/jpeg" || lowerMime == "image/jpg") {
    imgIndex = 2;
    defExt = L"jpg";
  } else if (ext == L"webp" || lowerMime == "image/webp") {
    imgIndex = 3;
    defExt = L"webp";
  } else if (ext == L"gif" || lowerMime == "image/gif") {
    imgIndex = 4;
    defExt = L"gif";
  } else if (ext == L"svg" || lowerMime == "image/svg+xml") {
    imgIndex = 5;
    defExt = L"svg";
  } else if (lowerMime.rfind("image/", 0) == 0) {
    imgIndex = 6;
  }
  if (imgIndex > 0) {
    static constexpr COMDLG_FILTERSPEC kImageFilters[] = {
        {L"PNG Image (*.png)", L"*.png"},
        {L"JPEG Image (*.jpg;*.jpeg)", L"*.jpg;*.jpeg"},
        {L"WebP Image (*.webp)", L"*.webp"},
        {L"GIF Image (*.gif)", L"*.gif"},
        {L"SVG Image (*.svg)", L"*.svg"},
        {L"All Files (*.*)", L"*.*"},
    };
    dlg->SetFileTypes(static_cast<UINT>(sizeof(kImageFilters) / sizeof(kImageFilters[0])), kImageFilters);
    dlg->SetFileTypeIndex(imgIndex);
    if (defExt) dlg->SetDefaultExtension(defExt);
    return;
  }
  static constexpr COMDLG_FILTERSPEC kAnyFilters[] = {
      {L"All Files (*.*)", L"*.*"},
  };
  dlg->SetFileTypes(1, kAnyFilters);
  dlg->SetFileTypeIndex(1);
  if (!ext.empty() && ext.size() <= 10) {
    dlg->SetDefaultExtension(ext.c_str());
  }
}

inline std::wstring ShowSaveAsDialog(HWND owner, const std::wstring& suggestedName, const std::string& mime = {}) {
  HRESULT co = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
  bool needUninit = SUCCEEDED(co);
  std::wstring result;
  IFileSaveDialog* dlg = nullptr;
  if (SUCCEEDED(CoCreateInstance(CLSID_FileSaveDialog, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&dlg))) && dlg) {
    DWORD opts = 0;
    if (SUCCEEDED(dlg->GetOptions(&opts))) {
      dlg->SetOptions(opts | FOS_OVERWRITEPROMPT | FOS_FORCEFILESYSTEM | FOS_NOCHANGEDIR);
    }
    const std::wstring downloadsDir = ResolveDefaultDownloadsDir();
    if (!downloadsDir.empty()) {
      IShellItem* folderItem = nullptr;
      if (SUCCEEDED(SHCreateItemFromParsingName(downloadsDir.c_str(), nullptr, IID_PPV_ARGS(&folderItem))) && folderItem) {
        dlg->SetDefaultFolder(folderItem);
        dlg->SetFolder(folderItem);
        folderItem->Release();
      }
    }
    ApplySaveFilters(dlg, suggestedName, mime);
    if (!suggestedName.empty()) {
      dlg->SetFileName(suggestedName.c_str());
    }
    HWND safeOwner = (owner && IsWindow(owner)) ? owner : nullptr;
    HRESULT hr = dlg->Show(safeOwner);
    if (FAILED(hr) && hr != HRESULT_FROM_WIN32(ERROR_CANCELLED) && safeOwner) {
      hr = dlg->Show(nullptr);
    }
    if (SUCCEEDED(hr)) {
      IShellItem* item = nullptr;
      if (SUCCEEDED(dlg->GetResult(&item)) && item) {
        PWSTR path = nullptr;
        if (SUCCEEDED(item->GetDisplayName(SIGDN_FILESYSPATH, &path)) && path) {
          result = path;
          CoTaskMemFree(path);
        }
        item->Release();
      }
    }
    dlg->Release();
  }
  if (needUninit) CoUninitialize();
  return result;
}

inline bool PrintBgraFrame(HWND owner, const std::vector<uint8_t>& bgra, int width, int height, const std::wstring& docTitle) {
  PRINTDLGW pd = {};
  pd.lStructSize = sizeof(pd);
  pd.hwndOwner = (owner && IsWindow(owner)) ? owner : nullptr;
  pd.Flags = PD_RETURNDC | PD_NOPAGENUMS | PD_NOSELECTION | PD_USEDEVMODECOPIESANDCOLLATE;
  pd.nCopies = 1;
  if (!PrintDlgW(&pd)) {
    if (pd.hDevMode) GlobalFree(pd.hDevMode);
    if (pd.hDevNames) GlobalFree(pd.hDevNames);
    return false;
  }
  bool ok = false;
  if (pd.hDC && width > 0 && height > 0 && bgra.size() >= static_cast<size_t>(width) * static_cast<size_t>(height) * 4) {
    DOCINFOW di = {};
    di.cbSize = sizeof(di);
    di.lpszDocName = docTitle.empty() ? L"MegaBrowser" : docTitle.c_str();
    if (StartDocW(pd.hDC, &di) > 0) {
      if (StartPage(pd.hDC) > 0) {
        const int pageW = GetDeviceCaps(pd.hDC, HORZRES);
        const int pageH = GetDeviceCaps(pd.hDC, VERTRES);
        const int dpiX = GetDeviceCaps(pd.hDC, LOGPIXELSX);
        const int dpiY = GetDeviceCaps(pd.hDC, LOGPIXELSY);
        const int marginX = dpiX > 0 ? dpiX / 4 : 0;
        const int marginY = dpiY > 0 ? dpiY / 4 : 0;
        const int availW = (std::max)(1, pageW - marginX * 2);
        const int availH = (std::max)(1, pageH - marginY * 2);
        const double scale = (std::min)(static_cast<double>(availW) / width, static_cast<double>(availH) / height);
        const int dstW = (std::max)(1, static_cast<int>(width * scale));
        const int dstH = (std::max)(1, static_cast<int>(height * scale));
        const int dstX = marginX + (availW - dstW) / 2;
        const int dstY = marginY;
        BITMAPINFO bmi = {};
        bmi.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
        bmi.bmiHeader.biWidth = width;
        bmi.bmiHeader.biHeight = -height;
        bmi.bmiHeader.biPlanes = 1;
        bmi.bmiHeader.biBitCount = 32;
        bmi.bmiHeader.biCompression = BI_RGB;
        const int prevMode = SetStretchBltMode(pd.hDC, HALFTONE);
        StretchDIBits(pd.hDC, dstX, dstY, dstW, dstH, 0, 0, width, height, bgra.data(), &bmi, DIB_RGB_COLORS, SRCCOPY);
        SetStretchBltMode(pd.hDC, prevMode);
        EndPage(pd.hDC);
        ok = true;
      }
      EndDoc(pd.hDC);
    }
  }
  if (pd.hDC) DeleteDC(pd.hDC);
  if (pd.hDevMode) GlobalFree(pd.hDevMode);
  if (pd.hDevNames) GlobalFree(pd.hDevNames);
  return ok;
}

inline bool FetchUrlBytes(const std::string& url, std::vector<uint8_t>& out) {
  std::wstring wurl = Utf8ToWide(url);
  if (wurl.empty()) return false;
  URL_COMPONENTS uc = {};
  uc.dwStructSize = sizeof(uc);
  wchar_t host[256] = {};
  wchar_t path[4096] = {};
  uc.lpszHostName = host;
  uc.dwHostNameLength = 255;
  uc.lpszUrlPath = path;
  uc.dwUrlPathLength = 4095;
  if (!WinHttpCrackUrl(wurl.c_str(), 0, 0, &uc)) return false;
  if (uc.nScheme != INTERNET_SCHEME_HTTP && uc.nScheme != INTERNET_SCHEME_HTTPS) return false;
  HINTERNET session = WinHttpOpen(L"MegaBrowser/0.1", WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
                                  WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
  if (!session) return false;
  bool ok = false;
  HINTERNET conn = WinHttpConnect(session, host, uc.nPort, 0);
  if (conn) {
    DWORD flags = (uc.nScheme == INTERNET_SCHEME_HTTPS) ? WINHTTP_FLAG_SECURE : 0;
    HINTERNET req = WinHttpOpenRequest(conn, L"GET", path[0] ? path : L"/", nullptr,
                                       WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, flags);
    if (req) {
      if (WinHttpSendRequest(req, WINHTTP_NO_ADDITIONAL_HEADERS, 0, WINHTTP_NO_REQUEST_DATA, 0, 0, 0) &&
          WinHttpReceiveResponse(req, nullptr)) {
        constexpr size_t kMaxImageBytes = 32 * 1024 * 1024;
        for (;;) {
          DWORD avail = 0;
          if (!WinHttpQueryDataAvailable(req, &avail) || avail == 0) {
            ok = !out.empty();
            break;
          }
          if (out.size() + avail > kMaxImageBytes) break;
          size_t prev = out.size();
          out.resize(prev + avail);
          DWORD read = 0;
          if (!WinHttpReadData(req, out.data() + prev, avail, &read)) {
            out.clear();
            break;
          }
          out.resize(prev + read);
        }
      }
      WinHttpCloseHandle(req);
    }
    WinHttpCloseHandle(conn);
  }
  WinHttpCloseHandle(session);
  return ok;
}

inline bool PutImageBytesOnClipboard(const std::vector<uint8_t>& encoded) {
  if (encoded.empty()) return false;
  HRESULT co = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
  bool needUninit = SUCCEEDED(co);
  bool copied = false;
  IWICImagingFactory* factory = nullptr;
  if (SUCCEEDED(CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&factory))) && factory) {
    IWICStream* stream = nullptr;
    if (SUCCEEDED(factory->CreateStream(&stream)) && stream) {
      if (SUCCEEDED(stream->InitializeFromMemory(const_cast<BYTE*>(encoded.data()), static_cast<DWORD>(encoded.size())))) {
        IWICBitmapDecoder* decoder = nullptr;
        if (SUCCEEDED(factory->CreateDecoderFromStream(stream, nullptr, WICDecodeMetadataCacheOnDemand, &decoder)) && decoder) {
          IWICBitmapFrameDecode* frame = nullptr;
          if (SUCCEEDED(decoder->GetFrame(0, &frame)) && frame) {
            IWICFormatConverter* conv = nullptr;
            if (SUCCEEDED(factory->CreateFormatConverter(&conv)) && conv) {
              if (SUCCEEDED(conv->Initialize(frame, GUID_WICPixelFormat32bppBGRA, WICBitmapDitherTypeNone, nullptr, 0.0, WICBitmapPaletteTypeCustom))) {
                UINT w = 0, h = 0;
                if (SUCCEEDED(conv->GetSize(&w, &h)) && w > 0 && h > 0 && w <= 8192 && h <= 8192) {
                  const size_t stride = static_cast<size_t>(w) * 4;
                  const size_t pixelsSize = stride * h;
                  HGLOBAL hMem = GlobalAlloc(GMEM_MOVEABLE, sizeof(BITMAPINFOHEADER) + pixelsSize);
                  if (hMem) {
                    if (auto* ptr = static_cast<uint8_t*>(GlobalLock(hMem))) {
                      BITMAPINFOHEADER bmi = {};
                      bmi.biSize = sizeof(BITMAPINFOHEADER);
                      bmi.biWidth = static_cast<LONG>(w);
                      bmi.biHeight = -static_cast<LONG>(h);
                      bmi.biPlanes = 1;
                      bmi.biBitCount = 32;
                      bmi.biCompression = BI_RGB;
                      bmi.biSizeImage = static_cast<DWORD>(pixelsSize);
                      memcpy(ptr, &bmi, sizeof(bmi));
                      HRESULT cp = conv->CopyPixels(nullptr, static_cast<UINT>(stride), static_cast<UINT>(pixelsSize), ptr + sizeof(bmi));
                      GlobalUnlock(hMem);
                      if (SUCCEEDED(cp) && OpenClipboard(nullptr)) {
                        EmptyClipboard();
                        if (SetClipboardData(CF_DIB, hMem)) {
                          copied = true;
                          hMem = nullptr;
                        }
                        CloseClipboard();
                      }
                    }
                    if (hMem) GlobalFree(hMem);
                  }
                }
              }
              conv->Release();
            }
            frame->Release();
          }
          decoder->Release();
        }
      }
      stream->Release();
    }
    factory->Release();
  }
  if (needUninit) CoUninitialize();
  return copied;
}

inline bool CopyImageUrlToClipboard(const std::string& url) {
  std::vector<uint8_t> bytes;
  if (!FetchUrlBytes(url, bytes)) return false;
  return PutImageBytesOnClipboard(bytes);
}

}
