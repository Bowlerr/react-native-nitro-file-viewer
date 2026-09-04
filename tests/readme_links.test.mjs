import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..'
);

const readmes = [
  'README.md',
  'docs/README.md',
  'docs/assets/brand/README.md',
  'docs/assets/screenshots/README.md',
  'example/README.md',
  'fixtures/README.md',
  'scripts/libreoffice/cve-bin-tool/README.md',
  'scripts/repository/cocoapods/README.md',
  'scripts/repository/maven/README.md',
  'scripts/repository/release/README.md',
  'third_party/libreoffice/README.md',
  'third_party/pdfium-android/README.md',
];

function localTargets(markdown) {
  const withoutFencedCode = markdown.replace(/```[\s\S]*?```/g, '');
  const targets = [];
  const inline = /!?\[[^\]]*\]\(([^)]+)\)/g;
  const reference = /^\s*\[[^\]]+\]:\s*(\S+)/gm;
  const html = /\b(?:href|src)=["']([^"']+)["']/g;

  for (const expression of [inline, reference, html]) {
    for (const match of withoutFencedCode.matchAll(expression)) {
      let target = match[1].trim();
      if (target.startsWith('<') && target.endsWith('>')) {
        target = target.slice(1, -1);
      } else {
        target = target.split(/\s+["']/u, 1)[0];
      }
      if (
        target === '' ||
        target.startsWith('#') ||
        /^(?:https?:|mailto:|data:)/iu.test(target)
      ) {
        continue;
      }
      targets.push(decodeURIComponent(target.split(/[?#]/u, 1)[0]));
    }
  }
  return targets;
}

test('every maintained README local link and image resolves', () => {
  const failures = [];

  for (const readme of readmes) {
    const absoluteReadme = path.join(repositoryRoot, readme);
    assert.equal(existsSync(absoluteReadme), true, `missing ${readme}`);

    for (const target of localTargets(readFileSync(absoluteReadme, 'utf8'))) {
      if (path.isAbsolute(target)) {
        failures.push(`${readme}: absolute local target ${target}`);
        continue;
      }
      const resolved = path.resolve(path.dirname(absoluteReadme), target);
      if (!resolved.startsWith(`${repositoryRoot}${path.sep}`)) {
        failures.push(`${readme}: target escapes repository: ${target}`);
      } else if (!existsSync(resolved)) {
        failures.push(`${readme}: missing target ${target}`);
      }
    }
  }

  assert.deepEqual(failures, []);
});
