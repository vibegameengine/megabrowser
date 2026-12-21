#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <winsock2.h>
#include <iostream>
#include "../host/extensions.h"

// Build with cl /EHsc /std:c++20 /utf-8 tests\nr_stages_test.cpp
// Run from a fresh temporary directory. No GPU or model is required.
int main() {
  namespace fs = std::filesystem;
  const auto root = fs::current_path() / L"nr-fixture";
  if (!fs::create_directory(root) || !fs::create_directory(root / "model")) return 2;
  auto check = [&](const std::string& json, bool expected) {
    mb_cdp::JsonVal manifest;
    if (!mb_cdp::JsonParser(json).Parse(manifest)) return false;
    return mb_ext::CheckNrStages(manifest, root).empty() == expected;
  };
  const auto valid = R"({"stages":[{"file":"a.bin","packedByteLength":3}],"tensors":[{}]})";
  std::ofstream(root / "a.bin") << "abc";
  if (!check(valid, false)) return 3;  // wrong directory
  std::ofstream(root / "model/a.bin") << "ab";
  if (!check(valid, false)) return 4;
  std::ofstream(root / "model/a.bin") << "abc";
  if (!check(valid, true)) return 5;
  if (!check(R"({"stages":[{"file":"../a.bin","packedByteLength":3}],"tensors":[{}]})", false)) return 6;
  if (!check(R"({"stages":[],"tensors":[]})", false)) return 7;
  if (!check(R"({"files":["a.bin"]})", true)) return 8;  // legacy validation stays separate
  std::cout << "Stage checks passed\n";
}
