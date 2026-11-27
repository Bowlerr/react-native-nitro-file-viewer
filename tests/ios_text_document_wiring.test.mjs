import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

// Wiring assertions only. These do not compile UIKit or establish visual,
// accessibility, policy, Dynamic Type, wrapping, or device acceptance.
const read = (path) => readFile(new URL('../' + path, import.meta.url), 'utf8');
const [viewer, document, podspec] = await Promise.all([
  read('ios/NitroFileViewer.swift'),
  read('ios/NitroTextDocument.swift'),
  read('NitroFileViewer.podspec'),
]);
const acceptStart = viewer.indexOf('  private func acceptText(');
assert.notEqual(acceptStart, -1);
const acceptEnd = viewer.indexOf('  private func acceptPagedText(', acceptStart);
assert.notEqual(acceptEnd, -1);
const accept = viewer.slice(acceptStart, acceptEnd);

test('all built-in attributed text paths enter the production document boundary', () => {
  assert.match(viewer, /acceptText\(\s*NitroTextDocument\(attributed\),/u);
  assert.match(
    viewer,
    /acceptText\(\s*NitroTextDocument\(NSAttributedString\(string: text\)\),/u
  );
  assert.match(
    viewer,
    /interpretedSyntax: \.full[\s\S]*?acceptText\(\s*NitroTextDocument\(markdown: parsed\),/u
  );
  assert.match(accept, /_ document: NitroTextDocument/u);
});

test('RTF retains its byte limit before either provider or lightweight routing', () => {
  const prepare = viewer.slice(viewer.indexOf('  private func prepare('), viewer.indexOf('  private func openWithProvider('));
  assert.match(prepare, /if format == \.rtf \{\s*guard fileSize <= options\.maxDecodedTextBytes else \{\s*throw ViewerNativeError\.securityLimit\("The RTF exceeds maxDecodedTextBytes\."\)\s*\}\s*\}\s*let rendererProvider:/u);
});

test('RTF uses attributed text only when no provider exists, never on a provider failure', () => {
  const prepare = viewer.slice(viewer.indexOf('  private func prepare('), viewer.indexOf('  private func openWithProvider('));
  const open = viewer.slice(viewer.indexOf('  private func openWithProvider('), viewer.indexOf('  private func handleProviderResult('));
  assert.match(prepare, /case \.rtf where rendererProvider == nil:/u);
  assert.match(prepare, /switch format \{\s*case \.pdf, \.txt, \.markdown, \.csv, \.tsv:\s*rendererProvider = nil\s*default:\s*rendererProvider = NitroRendererProviderRegistry\.shared\.provider\(for: format\.stringValue\)\s*\}/u);
  assert.equal((prepare.match(/NitroRendererProviderRegistry\.shared\.provider\(/gu) ?? []).length, 1);
  assert.match(prepare, /default:\s*guard let rendererProvider else \{\s*throw ViewerNativeError\.unsupported[\s\S]*?try openWithProvider\(\s*provider: rendererProvider,/u);
  assert.match(open, /provider: any NitroDocumentRendererProvider/u);
  assert.doesNotMatch(open, /NitroRendererProviderRegistry/u);
  assert.match(open, /ProviderPasswordContext\(\s*provider: provider,/u);
  assert.match(viewer, /try openWithProvider\(\s*provider: context\.provider,/u);
  assert.doesNotMatch(open, /acceptText|NSAttributedString|NitroTextDocument/u);
  assert.match(open, /allowCopy: options\.allowCopy/u);
  assert.match(open, /allowExternalLinks: options\.allowExternalLinks/u);
  assert.match(open, /maxDecodedTextBytes: Int64\(options\.maxDecodedTextBytes\)/u);
  assert.match(open, /if !isCurrent\(generation\) \{ task\.cancel\(\) \}/u);
  assert.match(viewer, /guard isCurrent\(context\.generation\) else \{\s*if case \.success\(let session\) = result \{ session\.close\(\) \}/u);
});

test('full-Office RTF uses the public Writer page-one/two/return route', async () => {
  const ui = await read('example/ios/NitroFileViewerExampleUITests/OfficeDocumentRenderingUITests.swift');
  assert.match(ui, /Fixture\(fileName: "document\.rtf", format: "RTF", family: \.writer, password: nil\)/u);
  const writer = ui.match(/case \.writer:\s*XCTAssertTrue\([\s\S]*?case \.nativeText, \.delimited:/u)?.[0];
  assert.ok(writer, 'the Writer route must exercise public page controls, not just search');
  assert.equal((writer.match(/Page 1 of 2/gu) ?? []).length, 2);
  assert.match(writer, /assertNextPageNavigation\(app: app, file: file, line: line\)/u);
  assert.match(writer, /app\.buttons\["page-previous-button"\]/u);
  assert.match(writer, /previousPage\.tap\(\)/u);
  assert.match(ui, /private func assertNextPageNavigation[\s\S]*?nextPage\.tap\(\)[\s\S]*?"Page 2 of 2"/u);
});

test('current-generation main-thread acceptance assigns concrete styles without flattening runs', () => {
  assert.match(
    accept,
    /DispatchQueue\.main\.async[\s\S]*?guard let self, self\.isCurrent\(generation\)[\s\S]*?textView\.attributedText = document\.rendered\(\s*baseFont: UIFont\.preferredFont\(forTextStyle: \.body\),\s*textScale: CGFloat\(options\.textScale\)\s*\)/u
  );
  assert.doesNotMatch(accept, /textView\.(?:font|textColor)\s*=/u);
  assert.match(document, /let font = attributes\[\.font\] as\? UIFont \?\? baseFont/u);
  assert.match(document, /font\.withSize\(font\.pointSize \* textScale\)/u);
  assert.match(document, /if attributes\[\.foregroundColor\] == nil/u);
});

test('text acceptance retains read-only and host-controlled copy/link boundaries', () => {
  assert.match(accept, /copyingPermitted: options\.allowCopy/u);
  assert.match(accept, /externalLinksPermitted: options\.allowExternalLinks/u);
  assert.match(accept, /containsLinks: document\.containsLinks/u);
  assert.match(accept, /textView\.isEditable = false/u);
  assert.match(accept, /textView\.isSelectable = interactionPolicy\.enablesSelection/u);
  assert.match(accept, /self\.emitExternalLink\(url, allowExternalLinks: options\.allowExternalLinks\)/u);
  assert.match(accept, /textView\.dataDetectorTypes = \[\]/u);
});

test('podspec includes the production helper and excludes the native test harness', () => {
  assert.match(podspec, /"ios\/\*\*\/\*\.\{h,m,mm,swift\}"/u);
  assert.match(podspec, /"ios\/tests\/\*\*\/\*"/u);
});

test('isolated Simulator XCTest target compiles the actual production helper without an app dependency', async () => {
  const [project, scheme, cases] = await Promise.all([
    read('ios/tests/NitroTextDocumentTests.xcodeproj/project.pbxproj'),
    read('ios/tests/NitroTextDocumentTests.xcodeproj/xcshareddata/xcschemes/NitroTextDocumentTests.xcscheme'),
    read('ios/tests/AttributedTextRenderingTests.swift'),
  ]);
  assert.match(project, /path = \.\.\/NitroTextDocument\.swift;/u);
  assert.match(project, /NitroTextDocument\.swift in Sources/u);
  assert.match(project, /AttributedTextRenderingTests\.swift in Sources/u);
  assert.match(project, /productType = "com\.apple\.product-type\.bundle\.unit-test"/u);
  assert.match(project, /dependencies = \(\);/u);
  assert.match(project, /SUPPORTED_PLATFORMS = iphonesimulator;/u);
  assert.match(project, /CODE_SIGNING_ALLOWED = NO;/u);
  assert.match(project, /TEST_HOST = "";/u);
  assert.doesNotMatch(project, /Pods|libreoffice|\.app\b/iu);
  assert.match(scheme, /BlueprintName="NitroTextDocumentTests"/u);
  assert.match(scheme, /TestableReference skipped="NO"/u);
  assert.match(cases, /NitroTextDocument\(markdown: parsed\)\.rendered/u);
  assert.match(cases, /textView\.attributedText = rendered/u);
});
