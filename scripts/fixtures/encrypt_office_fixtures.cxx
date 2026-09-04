#include <com/sun/star/beans/PropertyValue.hpp>
#include <com/sun/star/bridge/UnoUrlResolver.hpp>
#include <com/sun/star/connection/NoConnectException.hpp>
#include <com/sun/star/frame/Desktop.hpp>
#include <com/sun/star/frame/XComponentLoader.hpp>
#include <com/sun/star/frame/XStorable.hpp>
#include <com/sun/star/lang/XComponent.hpp>
#include <com/sun/star/util/XCloseable.hpp>
#include <cppuhelper/bootstrap.hxx>
#include <osl/file.hxx>
#include <rtl/ustring.hxx>

#include <array>
#include <chrono>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <iterator>
#include <string>
#include <string_view>
#include <thread>
#include <vector>

namespace css = com::sun::star;

namespace {

struct FixtureSpec {
  std::string_view source;
  std::string_view destination;
  std::string_view filter;
};

constexpr std::array<FixtureSpec, 9> kFixtureSpecs{{
    {"document.doc", "document-password.doc", "MS Word 97"},
    {"document.docx", "document-password.docx", "Office Open XML Text"},
    {"document.odt", "document-password.odt", "writer8"},
    {"spreadsheet.xls", "spreadsheet-password.xls", "MS Excel 97"},
    {"spreadsheet.xlsx", "spreadsheet-password.xlsx", "Calc Office Open XML"},
    {"spreadsheet.ods", "spreadsheet-password.ods", "calc8"},
    {"presentation.pptx", "presentation-password.pptx", "Impress MS PowerPoint 2007 XML"},
    {"presentation.ppsx", "presentation-password.ppsx", "Impress MS PowerPoint 2007 XML AutoPlay"},
    {"presentation.odp", "presentation-password.odp", "impress8"},
}};

OUString fromUtf8(std::string_view value) {
  return OUString::fromUtf8(value);
}

OUString fileUrl(const OUString& path) {
  OUString url;
  const osl::FileBase::RC result = osl::FileBase::getFileURLFromSystemPath(path, url);
  if (result != osl::FileBase::E_None) {
    throw css::uno::RuntimeException(u"Could not convert system path to file URL: "_ustr + path);
  }
  return url;
}

css::uno::Reference<css::uno::XComponentContext> connect(const OUString& unoUrl) {
  const auto localContext = cppu::defaultBootstrap_InitialComponentContext();
  const auto resolver = css::bridge::UnoUrlResolver::create(localContext);

  for (int attempt = 0; attempt < 100; ++attempt) {
    try {
      return css::uno::Reference<css::uno::XComponentContext>(
          resolver->resolve(unoUrl), css::uno::UNO_QUERY_THROW);
    } catch (const css::connection::NoConnectException&) {
      std::this_thread::sleep_for(std::chrono::milliseconds(100));
    }
  }

  throw css::uno::RuntimeException(u"Timed out connecting to LibreOffice"_ustr);
}

void closeDocument(const css::uno::Reference<css::lang::XComponent>& component) {
  const css::uno::Reference<css::util::XCloseable> closeable(component, css::uno::UNO_QUERY);
  if (closeable.is()) {
    closeable->close(true);
  } else if (component.is()) {
    component->dispose();
  }
}

void encryptFixture(
    const css::uno::Reference<css::frame::XComponentLoader>& loader,
    const OUString& sourceDirectory,
    const OUString& outputDirectory,
    const OUString& password,
    const FixtureSpec& spec,
    std::string_view destination) {
  css::uno::Sequence<css::beans::PropertyValue> loadProperties(2);
  auto* loadPropertyArray = loadProperties.getArray();
  loadPropertyArray[0].Name = u"Hidden"_ustr;
  loadPropertyArray[0].Value <<= true;
  loadPropertyArray[1].Name = u"ReadOnly"_ustr;
  loadPropertyArray[1].Value <<= true;

  const OUString sourcePath = sourceDirectory + u"/"_ustr + fromUtf8(spec.source);
  const OUString destinationPath = outputDirectory + u"/"_ustr + fromUtf8(destination);
  const auto component = loader->loadComponentFromURL(
      fileUrl(sourcePath), u"_blank"_ustr, 0, loadProperties);
  if (!component.is()) {
    throw css::uno::RuntimeException(u"LibreOffice returned no document for "_ustr + sourcePath);
  }

  try {
    css::uno::Sequence<css::beans::PropertyValue> saveProperties(3);
    auto* savePropertyArray = saveProperties.getArray();
    savePropertyArray[0].Name = u"FilterName"_ustr;
    savePropertyArray[0].Value <<= fromUtf8(spec.filter);
    savePropertyArray[1].Name = u"Overwrite"_ustr;
    savePropertyArray[1].Value <<= true;
    savePropertyArray[2].Name = u"Password"_ustr;
    savePropertyArray[2].Value <<= password;

    const css::uno::Reference<css::frame::XStorable> storable(
        component, css::uno::UNO_QUERY_THROW);
    storable->storeAsURL(fileUrl(destinationPath), saveProperties);
    closeDocument(component);
  } catch (...) {
    closeDocument(component);
    throw;
  }
}

bool canOpenWithPassword(
    const css::uno::Reference<css::frame::XComponentLoader>& loader,
    const OUString& path,
    const OUString& password) {
  css::uno::Sequence<css::beans::PropertyValue> properties(3);
  auto* propertyArray = properties.getArray();
  propertyArray[0].Name = u"Hidden"_ustr;
  propertyArray[0].Value <<= true;
  propertyArray[1].Name = u"ReadOnly"_ustr;
  propertyArray[1].Value <<= true;
  propertyArray[2].Name = u"Password"_ustr;
  propertyArray[2].Value <<= password;

  try {
    const auto component = loader->loadComponentFromURL(
        fileUrl(path), u"_blank"_ustr, 0, properties);
    if (!component.is()) {
      return false;
    }
    closeDocument(component);
    return true;
  } catch (const css::uno::Exception&) {
    return false;
  }
}

void verifyFixture(
    const css::uno::Reference<css::frame::XComponentLoader>& loader,
    const OUString& outputDirectory,
    const OUString& password,
    std::string_view destination) {
  const OUString destinationPath = outputDirectory + u"/"_ustr + fromUtf8(destination);
  if (!canOpenWithPassword(loader, destinationPath, password)) {
    throw css::uno::RuntimeException(
        u"Encrypted fixture did not open with the documented password: "_ustr + destinationPath);
  }
}

void verifyRejectedPassword(
    const css::uno::Reference<css::frame::XComponentLoader>& loader,
    const OUString& outputDirectory,
    std::string_view destination) {
  const OUString destinationPath = outputDirectory + u"/"_ustr + fromUtf8(destination);
  if (canOpenWithPassword(loader, destinationPath, u"definitely-wrong"_ustr)) {
    throw css::uno::RuntimeException(
        u"Encrypted fixture accepted an incorrect password: "_ustr + destinationPath);
  }
}

std::string destinationName(const FixtureSpec& spec, std::string_view variant) {
  std::string destination(spec.destination);
  const auto marker = destination.find("-password.");
  if (marker == std::string::npos) {
    throw std::runtime_error("Fixture destination is missing its password marker");
  }
  destination.insert(marker, variant);
  return destination;
}

std::vector<char> readFileBytes(const std::filesystem::path& path) {
  std::ifstream stream(path, std::ios::binary);
  if (!stream) {
    throw std::runtime_error("Could not read generated fixture: " + path.string());
  }
  return std::vector<char>(
      std::istreambuf_iterator<char>(stream), std::istreambuf_iterator<char>());
}

}  // namespace

int main(int argc, char** argv) {
  if (argc != 5 && argc != 6) {
    std::cerr << "usage: encrypt-office-fixtures UNO_URL BASE_DIR OUTPUT_DIR PASSWORD [VARIANT]\n";
    return 64;
  }

  try {
    const OUString unoUrl = fromUtf8(argv[1]);
    const OUString sourceDirectory = fromUtf8(argv[2]);
    const OUString outputDirectory = fromUtf8(argv[3]);
    const OUString password = fromUtf8(argv[4]);
    const std::string_view variant = argc == 6 ? argv[5] : "";
    const auto context = connect(unoUrl);
    const auto desktop = css::frame::Desktop::create(context);
    const css::uno::Reference<css::frame::XComponentLoader> loader(
        desktop, css::uno::UNO_QUERY_THROW);

    for (const auto& spec : kFixtureSpecs) {
      const std::string destination = destinationName(spec, variant);
      std::cout << "GENERATING|" << destination << std::endl;
      encryptFixture(loader, sourceDirectory, outputDirectory, password, spec, destination);
      const std::filesystem::path generatedPath =
          std::filesystem::path(argv[3]) / destination;
      const auto bytesBeforeOpen = readFileBytes(generatedPath);
      std::cout << "OPENING|" << destination << std::endl;
      verifyFixture(loader, outputDirectory, password, destination);
      std::cout << "REJECTING-WRONG-PASSWORD|" << destination << std::endl;
      verifyRejectedPassword(loader, outputDirectory, destination);
      if (bytesBeforeOpen != readFileBytes(generatedPath)) {
        throw std::runtime_error(
            "Password verification mutated generated fixture: " + generatedPath.string());
      }
      std::cout << "VERIFIED|" << destination << std::endl;
    }
  } catch (const css::uno::Exception& error) {
    std::cerr << "LibreOffice UNO error: " << error.Message << '\n';
    return 1;
  } catch (const std::exception& error) {
    std::cerr << "Generator error: " << error.what() << '\n';
    return 1;
  }

  return 0;
}
