Pod::Spec.new do |s|
  s.name = 'NitroFileViewerLibreOfficeRuntime'
  s.version = '1.0.1'
  s.summary = 'Pinned offline LibreOffice runtime for Nitro File Viewer'
  s.homepage = 'https://github.com/Bowlerr/react-native-nitro-file-viewer'
  s.license = { :type => 'MPL-2.0', :file => 'NitroFileViewerLibreOfficeResources.bundle/notices/LibreOffice-LICENSE.txt' }
  s.author = 'Chris Bowler'
  s.source = { :http => "#{s.homepage}/releases/download/v1.0.1/NitroFileViewerLibreOfficeRuntime-1.0.1.zip", :sha256 => '83cc8d3d4a5298d4abcb10be69fb7ea0cb76480ccfbd919149f4c967fe4375c3' }
  s.platform = :ios, '15.1'
  s.vendored_frameworks = 'NitroFileViewerLibreOfficeRuntime.xcframework'
  s.resources = 'NitroFileViewerLibreOfficeResources.bundle'
  s.preserve_paths = 'engine-metadata.env'
  s.frameworks = 'MobileCoreServices', 'UniformTypeIdentifiers'
  s.libraries = 'z', 'iconv', 'sqlite3'
end
