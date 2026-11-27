// Host test for the per-sheet search merge helper.
#include "NitroLibreOfficeKitParsing.hpp"

#include <cassert>
#include <cstdio>
#include <string>

using margelo::nitro::fileviewer::libreoffice::detail::searchResultSelectionBody;

int main() {
  // Pretty-printed payload, as the engine's JSON writer produces it.
  const std::string pretty =
      "{\n    \"searchString\": \"Gamma\",\n    \"highlightAll\": \"true\",\n"
      "    \"searchResultSelection\": [\n        {\n            \"part\": \"1\",\n"
      "            \"rectangles\": \"0, 255, 1281, 255\"\n        }\n    ]\n}\n";
  const auto body = searchResultSelectionBody(pretty);
  assert(body);
  assert(body->front() == '{' && body->back() == '}');
  assert(body->find("\"part\": \"1\"") != std::string::npos);

  // Compact payload with two hits.
  const auto two = searchResultSelectionBody(
      "{\"searchResultSelection\":[{\"part\":\"0\",\"rectangles\":\"1, 2, 3, 4\"},"
      "{\"part\":\"0\",\"rectangles\":\"5, 6, 7, 8\"}],\"searchString\":\"a\"}");
  assert(two && two->find("5, 6, 7, 8") != std::string::npos);

  // A query that contains the key and brackets must not confuse the scan.
  const auto hostile = searchResultSelectionBody(
      "{\"searchString\":\"\\\"searchResultSelection\\\":[ ] } ]\","
      "\"searchResultSelection\":[{\"part\":\"2\",\"rectangles\":\"9, 9, 9, 9\"}]}");
  assert(hostile && *hostile == "{\"part\":\"2\",\"rectangles\":\"9, 9, 9, 9\"}");

  // The key nested below the root is ignored.
  assert(!searchResultSelectionBody("{\"other\":{\"searchResultSelection\":[1]}}"));
  // Empty array, missing key, wrong type, truncated and non-object payloads.
  const auto empty = searchResultSelectionBody("{\"searchResultSelection\":[ ]}");
  assert(empty && empty->empty());
  assert(!searchResultSelectionBody("{\"searchString\":\"x\"}"));
  assert(!searchResultSelectionBody("{\"searchResultSelection\":\"x\"}"));
  assert(!searchResultSelectionBody("{\"searchResultSelection\":[{\"part\":\"1\""));
  assert(!searchResultSelectionBody("[1,2,3]"));
  assert(!searchResultSelectionBody(""));
  std::puts("search merge helper: all checks passed");
  return 0;
}
