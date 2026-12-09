import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

// Source contracts only: these checks do not compile or run either native view.
const androidSource = await readFile(
  new URL(
    '../android/src/main/java/com/margelo/nitro/nitrofileviewer/NitroFileViewer.kt',
    import.meta.url
  ),
  'utf8'
);
const iosSource = await readFile(
  new URL('../ios/NitroFileViewer.swift', import.meta.url),
  'utf8'
);
const insetsSource = await readFile(
  new URL(
    '../android/src/main/java/com/margelo/nitro/nitrofileviewer/BottomChromeInsets.kt',
    import.meta.url
  ),
  'utf8'
);

function section(source, start, end) {
  const first = source.indexOf(start);
  assert.notEqual(first, -1, `Missing source boundary: ${start}`);
  const last = source.indexOf(end, first + start.length);
  assert.notEqual(last, -1, `Missing source boundary: ${end}`);
  return source.slice(first, last);
}

const androidWorksheet = section(
  androidSource,
  'override fun goToWorksheet(indexOrName: String)',
  'override fun goToCell('
);
const iosWorksheet = section(
  iosSource,
  'func goToWorksheet(indexOrName: String)',
  'func goToCell('
);

test('PDF outer document container protects bottom chrome while keeping its page layout', () => {
  const showPdf = section(androidSource, 'private fun showPdf(', 'private fun ');
  const documentView = section(
    showPdf,
    'val documentView = LinearLayout(context).apply {',
    'pdfBackend = backend'
  );

  assert.match(documentView, /orientation = LinearLayout\.VERTICAL/u);
  // The page list shares a weighted frame with the in-place outline panel; one
  // bottom bar (thumbnails and the outline toggle) sits below it.
  assert.match(
    documentView,
    /addView\(\s*FrameLayout\(context\)\.apply \{\s*addView\(\s*list,\s*FrameLayout\.LayoutParams\(\s*FrameLayout\.LayoutParams\.MATCH_PARENT,\s*FrameLayout\.LayoutParams\.MATCH_PARENT\s*\)\s*\)[\s\S]*?\},\s*LinearLayout\.LayoutParams\(LinearLayout\.LayoutParams\.MATCH_PARENT, 0, 1f\)\s*\)/u
  );
  assert.match(
    showPdf,
    /val chrome = LinearLayout\(context\)\.apply \{[\s\S]*?thumbnailList,/u
  );
  assert.match(
    documentView,
    /addView\(chrome, LinearLayout\.LayoutParams\(\s*LinearLayout\.LayoutParams\.MATCH_PARENT,\s*if \(showsThumbnails \|\| outlinePanel != null\) \(76 \* density\)\.toInt\(\) else 0\s*\)\)/u
  );
  assert.match(
    documentView,
    /addView\(chrome,[\s\S]*\n        protectBottomChromeFromSystemBars\(\)\n      \}\s*$/u,
    'The outer PDF container must install inset protection after its children.'
  );
  assert.equal(
    documentView.match(/protectBottomChromeFromSystemBars\(\)/gu)?.length,
    1,
    'The PDF container must install one inset listener.'
  );
  assert.match(showPdf, /container\.show\(documentView\)/u);
});

test('bottom-chrome inset helper preserves initial padding and forwards host insets', () => {
  for (const edge of ['Left', 'Top', 'Right', 'Bottom']) {
    assert.match(insetsSource, new RegExp(`val initial${edge} = padding${edge}`, 'u'));
  }
  assert.match(
    insetsSource,
    /getInsets\(WindowInsetsCompat\.Type\.navigationBars\(\)\)\s*\.bottom\s*\.coerceAtLeast\(0\)/u
  );
  assert.match(
    insetsSource,
    /view\.setPadding\(\s*initialLeft,\s*initialTop,\s*initialRight,\s*initialBottom \+ navigationBottom\s*\)\s*insets\s*\}/u
  );
  assert.doesNotMatch(insetsSource, /paddingBottom \+ navigationBottom/u);
  assert.match(insetsSource, /if \(isAttachedToWindow\)/u);
  assert.match(insetsSource, /ViewCompat\.requestApplyInsets\(this\)/u);
  assert.match(insetsSource, /view\.removeOnAttachStateChangeListener\(this\)/u);
  assert.match(insetsSource, /ViewCompat\.requestApplyInsets\(view\)/u);
});

test('Android delimited worksheet guard accepts only zero or the case-insensitive Sheet1 name', () => {
  const delimited = section(
    androidWorksheet,
    'if (delimitedDocument != null) {',
    'val session = providerSession'
  );
  assert.match(
    delimited,
    /if \(indexOrName != "0" && !indexOrName\.equals\("Sheet1", ignoreCase = true\)\) \{\s*throw IllegalArgumentException\("Worksheet not found\."\)\s*\}/u,
    'Index 1 and unknown targets must reject; Sheet1 names must ignore case.'
  );
  assert.match(
    delimited,
    /main\.post \{ onWorksheetChange\?\.invoke\(WorksheetChangeEvent\(0\.0, "Sheet1", 1\.0\)\) \}\s*return/u
  );
});

test('iOS delimited worksheet guard accepts only zero or the case-insensitive Sheet1 name', () => {
  const delimited = section(
    iosWorksheet,
    'if delimitedDocument != nil {',
    'guard let providerSession'
  );
  assert.match(
    delimited,
    /guard indexOrName == "0" \|\|\s*indexOrName\.caseInsensitiveCompare\("Sheet1"\) == \.orderedSame else \{\s*throw ViewerNativeError\.worksheetNotFound\("Worksheet not found\."\)\s*\}/u,
    'Index 1 and unknown targets must reject; Sheet1 names must ignore case.'
  );
  assert.match(
    delimited,
    /DispatchQueue\.main\.async \{ \[weak self\] in\s*self\?\.onWorksheetChange\?\(WorksheetChangeEvent\(index: 0, name: "Sheet1", worksheetCount: 1\)\)\s*\}\s*return/u
  );
});

test('worksheet guards retain bounded validation before delimited routing and provider dispatch', () => {
  assert.match(
    androidWorksheet,
    /requireImperativeInput\(\s*indexOrName,\s*"worksheet target",\s*MAXIMUM_WORKSHEET_TARGET_LENGTH_UTF16,\s*allowEmpty = false\s*\)\s*if \(delimitedDocument != null\)/u
  );
  assert.match(
    androidWorksheet,
    /val session = providerSession \?: return\s*postProviderAction\(NitroImperativeAction\.GO_TO_WORKSHEET, session\) \{\s*it\.goToWorksheet\(indexOrName\)\s*\}/u
  );
  assert.match(
    iosWorksheet,
    /try Self\.validateImperativeInput\(\s*indexOrName,\s*name: "worksheet target",\s*maximumLengthUTF16: Self\.maximumWorksheetTargetLengthUTF16,\s*allowEmpty: false\s*\)\s*if delimitedDocument != nil/u
  );
  assert.match(
    iosWorksheet,
    /guard let providerSession else \{\s*return\s*\}\s*dispatchProviderAction\(\.goToWorksheet, session: providerSession\) \{\s*try \$0\.goToWorksheet\(indexOrName\)\s*\}/u
  );
});

test('provider-only entry points safely return after loss without replacing their live dispatchers', () => {
  const boundaries = [
    ['goToWorksheet', 'goToCell'],
    ['goToCell', 'goToRange'],
    ['goToRange', 'goToSlide'],
    ['goToSlide', 'nextSlide'],
    ['nextSlide', 'previousSlide'],
    ['previousSlide', 'enterPresentationMode'],
    ['enterPresentationMode', 'exitPresentationMode'],
  ];
  for (const [name, next] of boundaries) {
    const ios = section(iosSource, `func ${name}(`, `func ${next}(`);
    const android = section(
      androidSource,
      `override fun ${name}(`,
      `override fun ${next}(`
    );
    assert.match(ios, /guard let providerSession else \{\s*return\s*\}/u, name);
    assert.match(android, /val session = providerSession \?: return/u, name);
    assert.match(ios, /dispatchProviderAction\(/u, name);
    assert.match(android, /postProviderAction\(/u, name);
    assert.doesNotMatch(ios, /throw ViewerNativeError\.unsupported\(/u, name);
    assert.doesNotMatch(android, /providerSession \?: unsupported\(/u, name);
  }
  // These are source assertions, not compiled native teardown/fatal proof.
});
