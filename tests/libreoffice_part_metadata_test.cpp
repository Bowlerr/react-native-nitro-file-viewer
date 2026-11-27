#include "NitroLibreOfficeKitParsing.hpp"
#include <cstdlib>
#include <iostream>
namespace p = margelo::nitro::fileviewer::libreoffice::detail;
int assertions = 0;
void check(bool value) { ++assertions; if (!value) std::exit(1); }
int main() {
  check(!p::parsePartInfo("", true));
  check(!p::parsePartInfo(" \t\r\n ", true));
  check(p::parsePartInfo("") && p::parsePartInfo("")->visible);
  check(p::parsePartInfo(" \t ", false) && p::parsePartInfo(" \t ", false)->visible);
  for (bool worksheet : {false, true}) {
    const auto visible = p::parsePartInfo(R"({"visible":"1","selected":"0","masterPageCount":"3","mode":"0"})", worksheet);
    check(visible && visible->visible && visible->masterPageCount == 3 && visible->mode == 0);
    const auto hidden = p::parsePartInfo(R"({"visible":"0","selected":"1","rtllayout":"1"})", worksheet);
    check(hidden && !hidden->visible && hidden->selected && hidden->rightToLeft);
    check(!p::parsePartInfo(R"({"visible":"maybe"})", worksheet));
    check(!p::parsePartInfo(R"({"selected":"1"})", worksheet));
    check(!p::parsePartInfo("{", worksheet));
  }
  std::cout << "Actual C++ part metadata assertions=" << assertions << " failures=0\n";
  std::cout << "No real LibreOffice engine or absent-API execution; bridge integration is source wiring only\n";
}
