import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { extname, join, relative, resolve } from 'node:path';
import test from 'node:test';

const PROJECT = resolve(import.meta.dirname, '..');
const RUNTIME_ROOTS = ['src', 'android/src/main', 'ios', 'cpp'];
const SOURCE_EXTENSIONS = new Set([
  '.c', '.cpp', '.h', '.hpp', '.java', '.kt', '.m', '.mm', '.swift', '.ts', '.tsx',
]);

const FORBIDDEN_LOGGERS = [
  ['JavaScript console logging', /\bconsole\.(?:debug|error|info|log|warn)\s*\(/],
  ['Android platform logging', /\b(?:android\.util\.)?Log\.(?:d|e|i|v|w|wtf)\s*\(/],
  ['standard-output logging', /\b(?:print|println)\s*\(/],
  ['Apple platform logging', /\b(?:NSLog|os_log|os_log_with_type)\s*\(/],
  ['C standard-output logging', /\b(?:fprintf|printf|puts)\s*\(/],
  ['C++ stream logging', /\bstd::(?:cerr|clog|cout)\b/],
];

const KNOWN_FIXTURE_SECRETS = ['nitro-viewer', 'nitro-文書-🔐'];

function sourceFiles(directory) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory() && entry.name !== 'tests') {
      files.push(...sourceFiles(path));
    } else if (entry.isFile() && SOURCE_EXTENSIONS.has(extname(entry.name))) {
      files.push(path);
    }
  }
  return files;
}

test('published runtime sources contain no logging sinks or fixture passwords', () => {
  const violations = [];
  for (const root of RUNTIME_ROOTS) {
    for (const path of sourceFiles(join(PROJECT, root))) {
      const source = readFileSync(path, 'utf8');
      const displayPath = relative(PROJECT, path);
      for (const [label, pattern] of FORBIDDEN_LOGGERS) {
        if (pattern.test(source)) violations.push(`${displayPath}: ${label}`);
      }
      for (const secret of KNOWN_FIXTURE_SECRETS) {
        if (source.includes(secret)) {
          violations.push(`${displayPath}: contains a known fixture password`);
        }
      }
    }
  }

  assert.deepEqual(
    violations,
    [],
    `Runtime logging/secret policy violations:\n${violations.join('\n')}`
  );
});
