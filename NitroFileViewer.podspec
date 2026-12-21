require "json"
require "pathname"
require "digest"

package = JSON.parse(File.read(File.join(__dir__, "package.json")))
libreoffice_runtime = ENV["NITRO_FILE_VIEWER_LIBREOFFICE_IOS_RUNTIME_DIR"]

env_value = lambda do |path, key|
  return nil unless File.file?(path)
  prefix = "#{key}="
  line = File.readlines(path, chomp: true).find { |entry| entry.start_with?(prefix) }
  line&.delete_prefix(prefix)
end

binary_runtime_flag = ENV.fetch("NITRO_FILE_VIEWER_USE_BINARY_RUNTIME", "0")
lite_runtime_flag = ENV.fetch("NITRO_FILE_VIEWER_LITE", "0")
unless ["0", "1"].include?(binary_runtime_flag) && ["0", "1"].include?(lite_runtime_flag)
  raise "NITRO_FILE_VIEWER_USE_BINARY_RUNTIME and NITRO_FILE_VIEWER_LITE must be 0 or 1"
end
if binary_runtime_flag == "1" && lite_runtime_flag == "1"
  raise "binary LibreOffice runtime and lite mode cannot both be enabled"
end
if libreoffice_runtime
  unless libreoffice_runtime.start_with?("/")
    raise "NITRO_FILE_VIEWER_LIBREOFFICE_IOS_RUNTIME_DIR must be a non-empty absolute path; unset it to use the default binary runtime"
  end
  if binary_runtime_flag == "1" || lite_runtime_flag == "1"
    raise "manual LibreOffice runtime cannot be combined with NITRO_FILE_VIEWER_USE_BINARY_RUNTIME=1 or NITRO_FILE_VIEWER_LITE=1"
  end
end


# Package-manager links may resolve only at the installed package root.
private_distribution = package["nitroFileViewerNativeDistribution"]
unless private_distribution.nil? || private_distribution == "embedded-v1"
  raise "Unsupported Nitro File Viewer native distribution"
end
private_native_root = File.join(File.realpath(__dir__), "native")
if private_distribution
  require_relative "scripts/libreoffice/private_native_inventory"
  NitroPrivateNativeInventory.verify(__dir__, package)
end
use_embedded_runtime = private_distribution == "embedded-v1" &&
  libreoffice_runtime.nil? && lite_runtime_flag != "1" && binary_runtime_flag != "1"

distribution_file = File.join(__dir__, "third_party/libreoffice/distribution.env")
artifact_pin_file = File.join(__dir__, "third_party/libreoffice/runtime-artifacts.env")
ios_runtime_pod = env_value.call(distribution_file, "IOS_RUNTIME_POD")
runtime_version = env_value.call(artifact_pin_file, "RUNTIME_VERSION")
ios_archive_sha256 = env_value.call(artifact_pin_file, "IOS_ARCHIVE_SHA256")
stable_default_runtime = package["version"].start_with?("1.")
use_binary_runtime = libreoffice_runtime.nil? && !use_embedded_runtime && lite_runtime_flag != "1" &&
  (stable_default_runtime || binary_runtime_flag == "1")
if use_binary_runtime
  raise "pinned iOS runtime pod identity is missing" if ios_runtime_pod.nil? || ios_runtime_pod.empty?
  unless runtime_version&.match?(/\A[0-9]+\.[0-9]+\.[0-9]+(?:[.-][0-9A-Za-z.-]+)?\z/)
    raise "pinned iOS runtime version is invalid"
  end
  unless ios_archive_sha256&.match?(/\A[0-9a-f]{64}\z/)
    raise "pinned iOS runtime archive checksum is invalid"
  end
end

Pod::Spec.new do |s|
  s.name         = "NitroFileViewer"
  s.version      = package["version"]
  s.summary      = package["description"]
  s.homepage     = package["homepage"]
  # The package core is MIT. The embedded engines keep their own licences;
  # LICENSE ends with a note that points to docs/THIRD_PARTY_NOTICES.md.
  s.license      = { :type => "MIT (package core); bundled native engines under MPL-2.0 and other licences, see docs/THIRD_PARTY_NOTICES.md", :file => "LICENSE" }
  s.authors      = package["author"]

  s.platforms    = { :ios => min_ios_version_supported }
  s.source       = { :git => "https://github.com/Bowlerr/react-native-nitro-file-viewer.git", :tag => "v#{s.version}" }

  s.source_files = [
    "ios/**/*.{h,m,mm,swift}",
    "cpp/**/*.{h,hpp,cpp}",
  ]
  s.exclude_files = [
    "ios/tests/**/*",
    "cpp/libreoffice/NitroLibreOfficeKitJni.*",
  ]
  s.public_header_files = "ios/NitroLibreOfficeKitAdapter.h"

  s.dependency 'React-jsi'
  s.dependency 'React-callinvoker'
  s.frameworks = 'PDFKit'
  s.libraries = ['z']

  if libreoffice_runtime
    runtime = File.expand_path(libreoffice_runtime)
    raise "LibreOffice iOS runtime directory does not exist: #{runtime}" unless File.directory?(runtime)

    revision_file = File.join(__dir__, "third_party/libreoffice/revision.env")
    runtime_metadata_file = File.join(runtime, "engine-metadata.env")
    expected_revision = env_value.call(revision_file, "ENGINE_REVISION")
    actual_revision = env_value.call(
      runtime_metadata_file,
      "ENGINE_REVISION"
    )
    raise "LibreOffice iOS runtime revision mismatch: expected #{expected_revision}, found #{actual_revision}" unless actual_revision == expected_revision

    expected_patch = env_value.call(revision_file, "SECURITY_PATCH_SHA256")
    actual_patch = env_value.call(
      runtime_metadata_file,
      "SECURITY_PATCH_SHA256"
    )
    raise "LibreOffice iOS runtime security patch mismatch: expected #{expected_patch}, found #{actual_patch}" unless actual_patch == expected_patch

    expected_ios_compat = env_value.call(revision_file, "IOS_COMPAT_PATCH_SHA256")
    actual_ios_compat = env_value.call(runtime_metadata_file, "IOS_COMPAT_PATCH_SHA256")
    raise "LibreOffice iOS runtime compatibility patch mismatch: expected #{expected_ios_compat}, found #{actual_ios_compat}" unless actual_ios_compat == expected_ios_compat

    expected_curl = env_value.call(revision_file, "CURL_VERSION")
    actual_curl = env_value.call(runtime_metadata_file, "CURL_VERSION")
    raise "LibreOffice iOS runtime curl mismatch: expected #{expected_curl}, found #{actual_curl}" unless actual_curl == expected_curl

    file_list = File.join(runtime, "ios-all-static-libs.list")
    library_entries = File.readlines(file_list, chomp: true).reject(&:empty?)
    raise "LibreOffice iOS runtime has no static libraries" if library_entries.empty?
    runtime_path = Pathname.new(runtime).realpath
    libraries = library_entries.map do |entry|
      raise "LibreOffice iOS runtime library path must be relative: #{entry}" if Pathname.new(entry).absolute?
      library_path = Pathname.new(File.expand_path(entry, runtime)).realpath
      runtime_relative = library_path.relative_path_from(runtime_path).to_s
      unless runtime_relative.match?(%r{\Alibraries/lib[^/]+\.a\z}) && File.file?(library_path)
        raise "LibreOffice iOS runtime library is outside the canonical library directory: #{entry}"
      end
      library_path.to_s
    end

    spec_root = Pathname.new(__dir__)
    relative_libraries = libraries.map do |library|
      Pathname.new(library).relative_path_from(spec_root).to_s
    end
    # Materialize each top-level entry once. A recursive CocoaPods resource
    # glob also matches nested directories, causing their contents to be copied
    # repeatedly and flattening a 148 MB runtime into a 500+ MB app payload.
    # Explicit paths also make newly assembled bootstrap files such as ICU.dat
    # visible to CocoaPods' input-file lists instead of hiding behind a cached
    # wildcard expansion.
    relative_resources = Dir[File.join(runtime, "resources", "*")].sort.map do |resource|
      Pathname.new(resource).relative_path_from(spec_root).to_s
    end
    relative_notices = Pathname.new(
      File.join(runtime, "notices", "LibreOffice-*")
    ).relative_path_from(spec_root).to_s

    s.vendored_libraries = relative_libraries
    s.resources = relative_resources + [relative_notices]
    s.pod_target_xcconfig = {
      "GCC_PREPROCESSOR_DEFINITIONS" => "$(inherited) NITRO_FILE_VIEWER_ENABLE_LIBREOFFICEKIT=1 NITRO_FILE_VIEWER_INCLUDE_LIBREOFFICE_NATIVE_CODE=1 IOS=1 DISABLE_DYNLOADING=1",
      "HEADER_SEARCH_PATHS" => "$(inherited) \"#{File.join(runtime, 'include')}\"",
    }
    s.frameworks = ['PDFKit', 'MobileCoreServices', 'UniformTypeIdentifiers']
    s.libraries = ['z', 'iconv', 'sqlite3']
  elsif use_embedded_runtime
    runtime = File.join(private_native_root, "ios/libreoffice")
    framework = File.join(runtime, "NitroFileViewerLibreOfficeRuntime.xcframework")
    resources = File.join(runtime, "NitroFileViewerLibreOfficeResources.bundle")
    unless File.file?(File.join(framework, "Info.plist")) && File.directory?(resources)
      raise "Private Nitro File Viewer bundle is missing its iOS runtime or resources"
    end
    revision_file = File.join(__dir__, "third_party/libreoffice/revision.env")
    metadata_file = File.join(runtime, "engine-metadata.env")
    ["ENGINE_REVISION", "SECURITY_PATCH_SHA256", "IOS_COMPAT_PATCH_SHA256", "CURL_VERSION"].each do |key|
      expected = env_value.call(revision_file, key)
      unless expected && env_value.call(metadata_file, key) == expected
        raise "Private LibreOffice iOS runtime metadata mismatch: #{key}"
      end
    end
    unless env_value.call(metadata_file, "RUNTIME_VERSION") == runtime_version
      raise "Private LibreOffice iOS runtime version mismatch"
    end
    s.vendored_frameworks = "native/ios/libreoffice/NitroFileViewerLibreOfficeRuntime.xcframework"
    s.resources = "native/ios/libreoffice/NitroFileViewerLibreOfficeResources.bundle"
    s.preserve_paths = "native/**/*"
    s.pod_target_xcconfig = {
      "GCC_PREPROCESSOR_DEFINITIONS" => "$(inherited) NITRO_FILE_VIEWER_ENABLE_LIBREOFFICEKIT=1 NITRO_FILE_VIEWER_INCLUDE_LIBREOFFICE_NATIVE_CODE=1 IOS=1 DISABLE_DYNLOADING=1",
    }
    s.frameworks = ['PDFKit', 'MobileCoreServices', 'UniformTypeIdentifiers']
    s.libraries = ['z', 'iconv', 'sqlite3']
  elsif use_binary_runtime
    s.dependency ios_runtime_pod, "= #{runtime_version}"
    s.pod_target_xcconfig = {
      "GCC_PREPROCESSOR_DEFINITIONS" => "$(inherited) NITRO_FILE_VIEWER_ENABLE_LIBREOFFICEKIT=1 NITRO_FILE_VIEWER_INCLUDE_LIBREOFFICE_NATIVE_CODE=1 IOS=1 DISABLE_DYNLOADING=1",
    }
    s.frameworks = ['PDFKit', 'MobileCoreServices', 'UniformTypeIdentifiers']
    s.libraries = ['z', 'iconv', 'sqlite3']
  end

  load 'nitrogen/generated/ios/NitroFileViewer+autolinking.rb'
  add_nitrogen_files(s)

  install_modules_dependencies(s)
end
