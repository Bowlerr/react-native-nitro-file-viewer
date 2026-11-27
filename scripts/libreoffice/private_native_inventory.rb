require "json"
require "digest"

module NitroPrivateNativeInventory
  REQUIRED = ["ios/libreoffice/engine-metadata.env","ios/libreoffice/NitroFileViewerLibreOfficeRuntime.xcframework/Info.plist","ios/libreoffice/NitroFileViewerLibreOfficeResources.bundle/Info.plist","ios/libreoffice/NitroFileViewerLibreOfficeResources.bundle/program/bootstraprc","ios/libreoffice/NitroFileViewerLibreOfficeResources.bundle/services.rdb","ios/libreoffice/NitroFileViewerLibreOfficeResources.bundle/ICU.dat","ios/libreoffice/NitroFileViewerLibreOfficeResources.bundle/share/registry/main.xcd"].freeze

  def self.verify(package_root, package, platform = "ios")
    root = File.realpath(package_root)
    native = File.join(root, "native")
    root_stat = File.lstat(native)
    raise "PRIVATE_NATIVE: native root is not ordinary" unless root_stat.directory? && !root_stat.symlink?
    manifest_file = File.join(native, "manifest.json")
    manifest_stat = File.lstat(manifest_file)
    raise "PRIVATE_NATIVE: manifest is not ordinary" unless manifest_stat.file? && !manifest_stat.symlink?
    bytes = File.binread(manifest_file)
    expected_sha = package["nitroFileViewerNativeManifestSha256"]
    unless package["nitroFileViewerNativeDistribution"] == "embedded-v1" &&
        expected_sha.is_a?(String) && expected_sha.match?(/\A[0-9a-f]{64}\z/) &&
        Digest::SHA256.hexdigest(bytes) == expected_sha
      raise "PRIVATE_NATIVE: manifest binding mismatch"
    end
    manifest = JSON.parse(bytes)
    unless manifest.is_a?(Hash) && manifest["schemaVersion"] == 1 &&
        manifest["channel"] == "private-embedded" && manifest["coreVersion"] == package["version"] &&
        manifest["state"] == "VERIFIED_NATIVE_PAYLOAD" &&
        manifest["requiredTargets"].is_a?(Array) && !manifest["requiredTargets"].empty? &&
        manifest["functionalTargets"].is_a?(Array) &&
        (manifest["requiredTargets"] + manifest["functionalTargets"]).all? { |item| item.is_a?(String) && !item.empty? } &&
        (manifest["requiredTargets"] - manifest["functionalTargets"]).empty? &&
        manifest["files"].is_a?(Array) && !manifest["files"].empty?
      raise "PRIVATE_NATIVE: invalid manifest header"
    end
    expected = {}
    manifest["files"].each do |row|
      unless row.is_a?(Hash) && row["path"].is_a?(String) && !row["path"].empty? &&
          !row["path"].start_with?("/") && !row["path"].codepoints.any? { |point| point <= 31 || point == 92 || point == 127 } &&
          row["path"].split("/", -1).none? { |part| ["", ".", ".."].include?(part) } &&
          row["path"] != "manifest.json" && row["bytes"].is_a?(Integer) && row["bytes"] >= 0 &&
          [0644, 0755].include?(row["mode"]) && row["sha256"].is_a?(String) && row["sha256"].match?(/\A[0-9a-f]{64}\z/)
        raise "PRIVATE_NATIVE: invalid file row"
      end
      raise "PRIVATE_NATIVE: duplicate inventory path" if expected.key?(row["path"])
      expected[row["path"]] = row
    end
    actual = {}
    directories = [""]
    pending = [[native, ""]]
    until pending.empty?
      directory, prefix = pending.pop
      Dir.children(directory).sort.each do |name|
        relative = prefix.empty? ? name : prefix + "/" + name
        absolute = File.join(directory, name)
        metadata = File.lstat(absolute)
        raise "PRIVATE_NATIVE: internal symlink" if metadata.symlink?
        if metadata.directory?
          directories << relative
          pending << [absolute, relative]
        elsif metadata.file?
          actual[relative] = [absolute, metadata] unless relative == "manifest.json"
        else
          raise "PRIVATE_NATIVE: non-regular entry"
        end
      end
    end
    raise "PRIVATE_NATIVE: exact tree coverage mismatch" unless actual.keys.sort == expected.keys.sort
    expected_directories = [""]
    expected.each_key do |name|
      parent = File.dirname(name)
      until parent == "."
        expected_directories << parent
        parent = File.dirname(parent)
      end
    end
    raise "PRIVATE_NATIVE: unlisted directory" unless directories.sort == expected_directories.uniq.sort
    REQUIRED.each { |name| raise "PRIVATE_NATIVE: missing consumed file" unless expected.key?(name) }
    expected.each do |name, row|
      absolute, metadata = actual.fetch(name)
      unless metadata.size == row["bytes"] && (metadata.mode & 0777) == row["mode"]
        raise "PRIVATE_NATIVE: size/mode mismatch"
      end
      if name.start_with?(platform + "/") && Digest::SHA256.file(absolute).hexdigest != row["sha256"]
        raise "PRIVATE_NATIVE: hash mismatch"
      end
    end
    manifest
  end
end
