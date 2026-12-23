import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const patch = readFileSync(
  new URL(
    '../third_party/libreoffice/patches/ios-explicit-hidden-worksheet.patch',
    import.meta.url
  ),
  'utf8'
);
const fixture = readFileSync(
  new URL('./fixtures/libreoffice/hidden-worksheet.cpp.in', import.meta.url),
  'utf8'
);

// Compile each added block directly from the patch. Keep the surrounding Calc
// interfaces in the fixture so public clones need no engine source or iOS SDK.
const blocks = Array.from(
  patch.matchAll(/^(?:\+(?!\+\+ )[^\n]*\n)+/gm),
  ([lines]) => lines.replace(/^\+/gm, '')
);
const slot = /^\/\/ PATCH: .+$/gm;
assert.equal(
  blocks.length,
  fixture.match(slot).length,
  'Update the Calc harness to cover every changed block'
);
let next = 0;
const input = fixture.replace(slot, () => blocks[next++]);

for (const ios of [true, false]) {
  test(
    ios
      ? 'read-only iOS Calc selects hidden sheets and returns to the previous visible tab'
      : 'Calc outside iOS keeps tab-bar navigation and skips hidden sheets',
    (context) => {
      const dir = mkdtempSync(join(tmpdir(), 'nfv-hidden-sheet-'));
      context.after(() => rmSync(dir, { recursive: true, force: true }));
      const binary = join(dir, 'check');
      execFileSync(
        'c++',
        [
          '-std=c++20',
          '-Wall',
          '-Wextra',
          '-Werror',
          ...(ios ? ['-DIOS'] : []),
          '-x',
          'c++',
          '-',
          '-o',
          binary,
        ],
        { cwd: dir, input, timeout: 45000 }
      );
      execFileSync(binary, [], { cwd: dir, timeout: 10000 });
    }
  );
}
