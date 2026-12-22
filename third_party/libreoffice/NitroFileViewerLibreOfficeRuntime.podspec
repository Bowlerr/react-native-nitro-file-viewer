Pod::Spec.new do |s|
  s.name = 'NitroFileViewerLibreOfficeRuntime'
  s.version = '1.0.1'
  s.summary = 'Pinned offline LibreOffice runtime for Nitro File Viewer'
  s.homepage = 'https://github.com/Bowlerr/react-native-nitro-file-viewer'
  s.license = { :type => 'MPL-2.0', :file => 'NitroFileViewerLibreOfficeResources.bundle/notices/LibreOffice-LICENSE.txt' }
  s.author = 'Chris Bowler'
  s.source = { :http => "#{s.homepage}/releases/download/v1.0.1/NitroFileViewerLibreOfficeRuntime-1.0.1.zip", :sha256 => '610b801169944a7098291a4c3bbb3daba1c135398e84316f14d5c4d255c1e4ec' }
  s.platform = :ios, '15.1'
  s.vendored_frameworks = 'NitroFileViewerLibreOfficeRuntime.xcframework'
  s.resources = 'NitroFileViewerLibreOfficeResources.bundle'
  s.preserve_paths = 'engine-metadata.env'
  s.frameworks = 'MobileCoreServices', 'UniformTypeIdentifiers'
  s.libraries = 'z', 'iconv', 'sqlite3'
end
