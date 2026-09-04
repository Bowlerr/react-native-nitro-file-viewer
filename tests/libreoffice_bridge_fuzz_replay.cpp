#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <iterator>
#include <vector>

extern "C" int LLVMFuzzerTestOneInput(const std::uint8_t *data,
                                      std::size_t size);

int main(int argumentCount, char **arguments) {
  if (argumentCount != 2) {
    std::cerr << "usage: libreoffice-bridge-fuzz-replay <input>\n";
    return 64;
  }
  const auto inputPath = std::filesystem::path(arguments[1]);
  std::ifstream input(inputPath, std::ios::binary);
  if (!input) {
    std::cerr << "failed to open the reproducer\n";
    return 66;
  }
  std::vector<std::uint8_t> bytes{
      std::istreambuf_iterator<char>(input),
      std::istreambuf_iterator<char>()};
  if (input.bad() || bytes.size() > 8192) {
    std::cerr << "reproducer is unreadable or exceeds 8192 bytes\n";
    return 65;
  }
  return LLVMFuzzerTestOneInput(bytes.data(), bytes.size());
}
