#include "NitroLibreOfficeKitParsing.hpp"
#include <cstdlib>
#include <iostream>
#include <string>
#include <string_view>

namespace p = margelo::nitro::fileviewer::libreoffice::detail;
int assertions = 0;
void check(bool result, std::string_view label) {
  ++assertions;
  if (!result) { std::cerr << "FAIL " << label << "\n"; std::exit(1); }
}
void reject(std::string_view input, std::string_view label) {
  check(!p::parsePartInfo(input, true), label);
}
void accept(std::string_view input, bool visible, std::string_view label) {
  const auto parsed = p::parsePartInfo(input, true);
  check(parsed && parsed->visible == visible, label);
}
int main() {
  for (const auto input : {
      R"({"nested":{"visible":"1"}})", R"({"visible":"1",})",
      R"({"array":[{"visible":1}]})", R"({"name":"visible"})",
      R"({"name":"text \"visible\":\"1\""})",
      R"({"visible":1 "name":"missing comma"})", R"({"visible":})",
      R"({"visible":1} trailing)", R"({"visible":1}{})",
      R"({"visible":1,"x":[1 2]})", R"({"visible":1,"x":[1,]})",
      R"({"visible":1,"x":{"a":1,}})", R"({"visible":1,"x":})",
      R"({"visible":null})", R"({"visible":[]})", R"({"visible":{}})",
      R"({"visible":2})", R"({"visible":1.0})", R"({"visible":1e0})",
      R"({"visible":truefalse})", R"({"visible":True})",
      R"({"visible":1,"mode":-1})", R"({"visible":1,"mode":2147483648})",
      R"({"visible":1,"masterPageCount":"2147483648"})",
      R"({"visible":1,"masterPageCount":1.2})", R"({"visible":1,"mode":true})",
      R"({"visible":1,"name":"\q"})", R"({"visible":1,"name":"\u12"})",
      R"({"visible":1,"name":"\uZZZZ"})", R"({"visible":1,"name":"\uD800"})",
      R"({"visible":1,"name":"\uDC00"})", R"({"visible":1,"name":"\uD800\u0041"})",
      R"({"visible":1,"x":01})", R"({"visible":1,"x":-})",
      R"({"visible":1,"x":.1})", R"({"visible":1,"x":1.})",
      R"({"visible":1,"x":1e})", R"({"visible":1,"x":1e+})",
      R"({"visible":1,"x":NaN})", R"({"visible":1,"x":Infinity})",
      R"({"visible":1/*comment*/})", R"([{"visible":1}])", R"(null)",
      R"({})", "", " \t\r\n "}) {
    reject(input, input);
  }

  for (const auto scalar : {"true", "1", "\"true\"", "\"1\"", "\"\\u0031\""}) {
    accept(std::string("{\"visible\":") + scalar + "}", true, scalar);
  }
  for (const auto scalar : {"false", "0", "\"false\"", "\"0\""}) {
    accept(std::string("{\"visible\":") + scalar + "}", false, scalar);
  }
  accept(R"({"\u0076isible":"1"})", true, "decoded key is a real top-level decision");
  reject(R"({"visible":1,"\u0076isible":0})", "escaped duplicate decision");
  for (const auto key : {"visible", "selected", "rtllayout", "masterPageCount", "mode"}) {
    const std::string prefix = std::string(key) == "visible" ? "{" : "{\"visible\":1,";
    reject(prefix + "\"" + key + "\":0,\"" + key + "\":0}", "duplicate relevant member");
  }

  accept(R"({"visible":0,"nested":{"visible":1,"selected":true,"mode":999}})", false, "top before nested conflict");
  accept(R"({"nested":{"visible":1,"selected":true},"visible":0})", false, "nested before top conflict");
  accept(R"({"nested":[{"visible":false}],"visible":true})", true, "array nested conflict ignored");
  accept(R"({"visible":1,"name":"quote \"visible\":\"0\" and \\ slash"})", true, "escaped quoted text is not a decision");
  accept(R"({"visible":1,"name":"} end-looking text","\\unknown":null})", true, "braces in strings");
  accept(R"({"visible":1,"name":"Escapes: \" \\ \/ \b \f \n \r \t \u0041 \uD83D\uDCC4"})", true, "all JSON escapes");
  accept(R"({"visible":1,"name":"Ж表📄"})", true, "valid raw Unicode");
  accept(R"({"visible":1,"name":"\u0000"})", true, "escaped zero in unknown string");
  reject(std::string("{\"visible\":1,\"name\":\"bad\nnewline\"}"), "unescaped control");
  for (const auto badUtf8 : {std::string("\xc0\xaf"), std::string("\xed\xa0\x80"),
      std::string("\xf4\x90\x80\x80"), std::string("\xe2\x82"), std::string("\xff")}) {
    reject(std::string("{\"visible\":1,\"name\":\"") + badUtf8 + "\"}", "invalid UTF8 value");
    reject(std::string("{\"visible\":1,\"") + badUtf8 + "\":0}", "invalid UTF8 key");
  }

  const auto producer = p::parsePartInfo(
      R"({"visible":1,"selected":0,"rtllayout":1,"masterPageCount":"3","mode":"0","name":"Summary \"Q1\" \\ West Ж","sheetviewid":-42,"hash":123456789012345678901234567890,"extra":[true,false,null,-1.25e+99999,{"selected":999,"mode":-9}]})",
      true);
  check(producer && producer->visible && !producer->selected && producer->rightToLeft &&
      producer->masterPageCount == 3 && producer->mode == 0, "producer-shaped visible metadata and unrestricted unknowns");
  const auto hidden = p::parsePartInfo(
      R"({"visible":"0","selected":"1","rtllayout":"0","masterPageCount":2147483647,"mode":2147483647,"name":"Hidden","sheetviewid":123,"hash":"abcd"})", true);
  check(hidden && !hidden->visible && hidden->selected && !hidden->rightToLeft &&
      hidden->masterPageCount == 2147483647 && hidden->mode == 2147483647, "producer-shaped known hidden");

  for (const auto number : {"0", "-0", "1", "-12", "1.0", "-1.25e-30", "0e+9",
      "9999999999999999999999999999999999999999999999999999999999999999", "1E99999"}) {
    accept(std::string("{\"visible\":1,\"unknown\":") + number + "}", true, "unknown number grammar without flag/range restrictions");
  }
  for (const auto wrongNumber : {"+1", "00", "-01", "1E", "1E-", "--1", "0x01", "1_000"}) {
    reject(std::string("{\"visible\":1,\"unknown\":") + wrongNumber + "}", "invalid JSON number grammar");
  }
  accept(R"({"visible":1,"unknown":{"a":1,"a":2}})", true, "unknown duplicate keys do not create decision ambiguity");
  accept(" \n\t{\"visible\":1}\r\n ", true, "valid JSON outer whitespace");
  reject("\v{\"visible\":1}", "non-JSON outer whitespace");
  reject(std::string("{\"visible\":1}") + '\0', "trailing zero byte");

  const std::string prefix = "{\"visible\":1,\"name\":\"", suffix = "\"}";
  const auto limit = prefix + std::string(4096 - prefix.size() - suffix.size(), 'x') + suffix;
  check(limit.size() == 4096, "byte-limit construction");
  accept(limit, true, "whole JSON at4096-byte ceiling");
  reject(" " + limit, "whole bytes include leading whitespace");
  reject(limit + " ", "whole bytes include trailing whitespace");
  for (const int depth : {31, 32}) {
    const auto arrays = std::string("{\"visible\":1,\"x\":") + std::string(depth, '[') + "0" + std::string(depth, ']') + "}";
    const auto result = p::parsePartInfo(arrays, true);
    check(bool(result) == (depth == 31), "container depth includes root:32 accepted33 rejected");
    std::string objects = "{\"visible\":1,\"x\":";
    for (int i = 0; i < depth; ++i) objects += "{\"x\":";
    objects += "0";
    objects += std::string(depth, '}') + "}";
    check(bool(p::parsePartInfo(objects, true)) == (depth == 31), "object depth boundary");
  }
  reject(std::string("{\"visible\":1,\"x\":") + std::string(1000, '[') + "0" + std::string(1000, ']') + "}", "bounded deeply nested work");

  // Minimal compatibility controls, not a replay of the unrelated generic suite.
  check(bool(p::parsePartInfo(R"({"nested":{"visible":"1"}})")), "legacy one-arg nested behavior unchanged");
  check(bool(p::parsePartInfo(R"({"visible":"1",})")), "legacy one-arg trailing comma behavior unchanged");
  const auto genericHidden = p::parsePartInfo(R"({"visible":"0"})");
  check(genericHidden && !genericHidden->visible, "generic known-hidden unchanged");

  std::cout << "Production strict JSON assertions=" << assertions << " failures=0\n";
  std::cout << "Limits:4096 total bytes,32 containers including root; real parser only, no engine/UIKit/runtime proof\n";
}
