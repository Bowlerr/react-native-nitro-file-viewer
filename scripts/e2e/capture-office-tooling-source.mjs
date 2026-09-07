#!/usr/bin/env node

import { createHash } from 'node:crypto';
import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const CODE_ROOTS = [
  'scripts/e2e/run-physical-android-office-documents-e2e.sh',
  'scripts/e2e/run-office-document-e2e.sh',
  'scripts/e2e/run-maestro-matrix.mjs',
  'scripts/e2e/seal-evidence-tree.mjs',
  'scripts/e2e/capture-office-tooling-source.mjs',
];
const TRUST_INPUTS = [
  'fixtures/office/manifest.json',
  'third_party/libreoffice/revision.env',
];
// Endpoint equality is not a continuous immutability proof: a run-wide no-edit
// discipline is required and a transient edit/revert cannot be detected here.
// These audited roots cover local dispatch; arbitrary JS execution, new shell
// dependencies, toolchain internals and future Maestro config need separate review.
const OFFICE_FLOWS = [
  'word-document-rendering.yaml',
  'office-document-rendering.yaml',
  'password-word-document-rendering.yaml',
  'password-office-document-rendering.yaml',
  'spreadsheet-navigation.yaml',
  'presentation-navigation.yaml',
  'presentation-show-navigation.yaml',
  'fixture-source-integrity.yaml',
];

// Keep these roots aligned with the existing matrix scope routing; a dry-run
// regression below checks the actual selected roots for every supported scope.
export function matrixFlowRoots(scope) {
  if (scope === 'android-office-documents') {
    return [
      'word-document-rendering.yaml',
      'password-word-document-rendering.yaml',
      'fixture-source-integrity.yaml',
    ];
  }
  if (scope === 'android-office-all') return [...OFFICE_FLOWS];
  if (scope === 'android-release-all') {
    return [
      ...OFFICE_FLOWS,
      'open-local-document.yaml',
      'password-local-document.yaml',
      'search-pdf-local-document-android.yaml',
      'search-local-document-android.yaml',
      'pdf-navigation-android.yaml',
      'source-replacement.yaml',
      'theme-reload-cleanup.yaml',
      'pdf-capabilities-android.yaml',
      'spreadsheet-hidden-navigation.yaml',
      'presentation-hidden-navigation.yaml',
    ];
  }
  throw new Error(`Unsupported tooling-source scope: ${scope}`);
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function safeRelative(value) {
  if (
    typeof value !== 'string' ||
    !/^[A-Za-z0-9_.\/-]+$/u.test(value) ||
    isAbsolute(value) ||
    value.split('/').some((part) => !part || part === '.' || part === '..')
  ) {
    throw new Error(`Unsafe tooling-source path: ${String(value)}`);
  }
  return value;
}

function sourceBytes(root, path) {
  requireDirectory(root);
  safeRelative(path);
  const parts = path.split('/');
  let current = root;
  for (const [index, part] of parts.entries()) {
    current = join(current, part);
    const metadata = lstatSync(current);
    if (
      metadata.isSymbolicLink() ||
      (index === parts.length - 1
        ? !metadata.isFile()
        : !metadata.isDirectory())
    ) {
      throw new Error(`Unsafe tooling-source entry: ${path}`);
    }
  }
  return readFileSync(current);
}

function requireDirectory(path) {
  const metadata = lstatSync(path);
  if (!metadata.isDirectory() || metadata.isSymbolicLink()) {
    throw new Error(`Unsafe tooling-source directory: ${path}`);
  }
}

function javascriptDependencies(source, path) {
  const unsupported = () => {
    throw new Error(
      `Unsupported tooling-source JavaScript loading syntax: ${path}`
    );
  };
  // Deliberately not a general lexer: only leading, literal ESM declarations
  // are supported. The raw-token veto is conservative even inside text/comments.
  // Escaped identifiers and alternate runtime loaders need an explicit audit.
  // Encoded reserved tokens let this scanner bind its own source without an exemption.
  if (
    source.includes(String.fromCharCode(92, 117)) ||
    /\b(?:\x72equire|\x63reateRequire|\x65val|\x46unction)\b/u.test(source)
  )
    unsupported();
  let rest = source.replace(/^#![^\n]*(?:\n|$)/u, '');
  const dependencies = [];
  while (true) {
    const trivia = /^(?:\s+|\/\/[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)+/u.exec(rest);
    if (trivia) rest = rest.slice(trivia[0].length);
    const declaration =
      /^\x69mport\s+(?:\{[\sA-Za-z0-9_$,]+\}\s+from\s+)?(['"])([A-Za-z0-9_./:-]+)\1\s*;/u.exec(
        rest
      );
    if (!declaration) break;
    dependencies.push(declaration[2]);
    rest = rest.slice(declaration[0].length);
  }
  // Only the currently used metadata property and declarations are allowed.
  // Re-exports, late declarations, dynamic expressions and CommonJS are rejected.
  rest = rest
    .replace(/\b\x69mport\.meta\.url\b/gu, '')
    .replace(/\b\x65xport(?=\s+(?:function|const)\b)/gu, '');
  if (/\b(?:\x69mport|\x65xport)\b/u.test(rest)) unsupported();
  return dependencies;
}

function yamlDependencies(source, path) {
  const unsupported = () => {
    throw new Error(
      `Unsupported tooling-source YAML dependency syntax: ${path}`
    );
  };
  const records = [];
  for (const line of source.split(/\r?\n/u)) {
    if (/\t/u.test(line)) unsupported();
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed === '---') continue;
    const mapping = /^( *)(?:- +)?([A-Za-z][A-Za-z0-9]*):(?: +(.*))?$/u.exec(
      line
    );
    const item = /^( *)- +([A-Za-z][A-Za-z0-9_-]*)$/u.exec(line);
    if (!mapping && !item) unsupported();
    const key = mapping?.[2];
    const raw = mapping?.[3]?.trim() ?? '';
    // Quoted one-line values are data, never keys; YAML aliases/tags/merges,
    // flow collections, multiline scalars and non-plain keys are unsupported.
    let scalar = raw;
    if (raw.startsWith("'")) {
      if (!/^'(?:[^']|'')*'(?: +#.*)?$/u.test(raw)) unsupported();
      scalar = raw
        .replace(/'(?: +#.*)?$/u, '')
        .slice(1)
        .replaceAll("''", "'");
    } else if (raw.startsWith('"')) {
      const quoted = /^"(?:[^"\\]|\\.)*"(?: +#.*)?$/u.exec(raw);
      if (!quoted) unsupported();
      try {
        scalar = JSON.parse(raw.replace(/ +#.*$/u, ''));
      } catch {
        unsupported();
      }
    } else {
      scalar = raw.replace(/(?:^| +)#.*$/u, '').trim();
      if (/^[&*!|>{\[?]/u.test(scalar) || /: +/u.test(scalar)) unsupported();
    }
    if (
      /\b(?:runFlow|runScript)\b/u.test(line) &&
      !['runFlow', 'runScript'].includes(key)
    )
      unsupported();
    records.push({ indent: (mapping ?? item)[1].length, key, scalar });
  }
  const dependencies = [];
  for (const [index, record] of records.entries()) {
    if (record.key === 'runScript') unsupported();
    if (record.key === 'runFlow') {
      const child = records[index + 1];
      const after = records[index + 2];
      if (
        record.scalar ||
        child?.key !== 'file' ||
        child.indent <= record.indent ||
        (after && after.indent > record.indent) ||
        !child.scalar.endsWith('.yaml')
      )
        unsupported();
      dependencies.push(safeRelative(child.scalar));
    } else if (record.key === 'file' && records[index - 1]?.key !== 'runFlow') {
      unsupported();
    }
  }
  return dependencies;
}

function toolingSources(repositoryRoot, scope) {
  const root = resolve(repositoryRoot);
  const pending = [
    ...CODE_ROOTS,
    ...TRUST_INPUTS,
    ...matrixFlowRoots(scope).map((name) => `.maestro/${name}`),
  ];
  const paths = new Map();
  while (pending.length > 0) {
    const path = safeRelative(pending.pop());
    if (paths.has(path)) continue;
    const bytes = sourceBytes(root, path);
    paths.set(path, bytes);
    const source = bytes.toString('utf8');
    if (path.endsWith('.mjs') || path.endsWith('.js')) {
      for (const specifier of javascriptDependencies(source, path)) {
        if (specifier.startsWith('node:')) continue;
        if (!specifier.startsWith('./') && !specifier.startsWith('../')) {
          throw new Error(
            `External tooling-source dependency needs explicit binding: ${specifier}`
          );
        }
        pending.push(
          safeRelative(relative(root, resolve(root, dirname(path), specifier)))
        );
      }
    } else if (path.endsWith('.yaml')) {
      for (const target of yamlDependencies(source, path)) {
        const child = safeRelative(
          relative(root, resolve(root, dirname(path), target))
        );
        if (!child.startsWith('.maestro/')) {
          throw new Error(
            `Maestro file dependency escapes its source root: ${child}`
          );
        }
        pending.push(child);
      }
    }
  }
  return new Map(
    [...paths].sort(([left], [right]) =>
      left < right ? -1 : left > right ? 1 : 0
    )
  );
}

export function toolingSourcePaths(repositoryRoot, scope) {
  return [...toolingSources(repositoryRoot, scope).keys()];
}

export function captureToolingSource(
  repositoryRoot,
  evidenceRoot,
  scope,
  { editFreezeConfirmed = false } = {}
) {
  if (editFreezeConfirmed !== true) {
    throw new Error(
      'An explicit tooling-source edit freeze is required for the full run'
    );
  }
  const root = resolve(repositoryRoot);
  requireDirectory(resolve(evidenceRoot));
  const output = join(resolve(evidenceRoot), 'tooling-source');
  // Discover before publishing any snapshot, retaining exactly the bytes parsed.
  const sources = toolingSources(root, scope);
  mkdirSync(output); // Existing snapshots are never overwritten.
  const files = [...sources].map(([path, bytes]) => {
    const snapshot = join(output, 'source', path);
    mkdirSync(dirname(snapshot), { recursive: true });
    writeFileSync(snapshot, bytes, { flag: 'wx' });
    return { path, sha256: sha256(bytes) };
  });
  const manifest = {
    schemaVersion: 1,
    scope,
    policy: 'PRE_POST_WITH_REQUIRED_EDIT_FREEZE',
    files,
  };
  const preBytes = `${JSON.stringify(manifest, null, 2)}\n`;
  writeFileSync(join(output, 'pre.json'), preBytes, { flag: 'wx' });
  return { ...manifest, preSha256: sha256(preBytes) };
}

function exactKeys(value, keys) {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    JSON.stringify(Object.keys(value).sort()) ===
      JSON.stringify([...keys].sort())
  );
}

function readPinnedPre(evidenceRoot, expectedPreSha256) {
  const preBytes = sourceBytes(
    resolve(evidenceRoot),
    'tooling-source/pre.json'
  );
  // The live shell retains this capture-time digest independently of pre.json.
  // Do not accept a reduced or rewritten inventory as a new expected identity.
  if (
    !/^[0-9a-f]{64}$/u.test(expectedPreSha256 ?? '') ||
    sha256(preBytes) !== expectedPreSha256
  ) {
    throw new Error(
      'Tooling-source pre-manifest identity changed or is unbound'
    );
  }
  const pre = JSON.parse(preBytes);
  if (
    !exactKeys(pre, ['schemaVersion', 'scope', 'policy', 'files']) ||
    pre.schemaVersion !== 1 ||
    pre.policy !== 'PRE_POST_WITH_REQUIRED_EDIT_FREEZE' ||
    !Array.isArray(pre.files) ||
    pre.files.length === 0
  ) {
    throw new Error('Invalid tooling-source pre-manifest');
  }
  matrixFlowRoots(pre.scope);
  const seen = new Set();
  let previous = '';
  for (const entry of pre.files) {
    if (!exactKeys(entry, ['path', 'sha256']))
      throw new Error('Invalid tooling-source identity fields');
    const path = safeRelative(entry.path);
    if (
      seen.has(path) ||
      path <= previous ||
      !/^[0-9a-f]{64}$/u.test(entry.sha256)
    ) {
      throw new Error('Invalid or duplicate tooling-source identity');
    }
    seen.add(path);
    previous = path;
  }
  return { pre, preBytes };
}

function sourceSummary(pre, preBytes, postBytes, passed) {
  return [
    `TOOLING_SOURCE_RESULT=${passed ? 'PASS' : 'FAILED'}`,
    `TOOLING_SOURCE_POLICY=${pre.policy}`,
    `TOOLING_SOURCE_FILE_COUNT=${pre.files.length}`,
    `TOOLING_SOURCE_PRE_SHA256=${sha256(preBytes)}`,
    `TOOLING_SOURCE_POST_SHA256=${sha256(postBytes)}`,
    '',
  ].join('\n');
}

export function verifyToolingSource(
  repositoryRoot,
  evidenceRoot,
  expectedPreSha256
) {
  const root = resolve(repositoryRoot);
  const output = join(resolve(evidenceRoot), 'tooling-source');
  const { pre, preBytes } = readPinnedPre(evidenceRoot, expectedPreSha256);
  const files = pre.files.map((entry) => {
    const path = entry.path;
    try {
      const observed = sha256(sourceBytes(root, path));
      const retained = sha256(sourceBytes(join(output, 'source'), path));
      return {
        path,
        sha256: observed,
        result:
          observed === entry.sha256 && retained === entry.sha256
            ? 'PASS'
            : 'CHANGED',
      };
    } catch (error) {
      return {
        path,
        sha256: null,
        result: 'UNAVAILABLE',
        error: error.message,
      };
    }
  });
  const passed = files.every(({ result }) => result === 'PASS');
  const postBytes = `${JSON.stringify({ schemaVersion: 1, scope: pre.scope, result: passed ? 'PASS' : 'FAILED', files }, null, 2)}\n`;
  writeFileSync(join(output, 'post.json'), postBytes, { flag: 'wx' });
  const summary = sourceSummary(pre, preBytes, postBytes, passed);
  writeFileSync(join(output, 'result.env'), summary, { flag: 'wx' });
  return { passed, summary, files };
}

export function verifyRetainedToolingSource(evidenceRoot, expectedPreSha256) {
  const root = resolve(evidenceRoot);
  const { pre, preBytes } = readPinnedPre(root, expectedPreSha256);
  const postBytes = sourceBytes(root, 'tooling-source/post.json');
  const post = JSON.parse(postBytes);
  if (
    !exactKeys(post, ['schemaVersion', 'scope', 'result', 'files']) ||
    post.schemaVersion !== 1 ||
    post.scope !== pre.scope ||
    post.result !== 'PASS' ||
    !Array.isArray(post.files) ||
    post.files.length !== pre.files.length
  ) {
    throw new Error('Invalid or failed retained tooling-source post-manifest');
  }
  const snapshotRoot = join(root, 'tooling-source/source');
  for (const [index, entry] of pre.files.entries()) {
    const observed = post.files[index];
    if (
      !exactKeys(observed, ['path', 'sha256', 'result']) ||
      observed.path !== entry.path ||
      observed.sha256 !== entry.sha256 ||
      observed.result !== 'PASS' ||
      sha256(sourceBytes(snapshotRoot, entry.path)) !== entry.sha256
    ) {
      throw new Error(
        `Retained tooling-source identity mismatch: ${entry.path}`
      );
    }
  }
  const retainedPaths = [];
  function walk(directory, prefix = '') {
    requireDirectory(directory);
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = safeRelative(
        prefix ? `${prefix}/${entry.name}` : entry.name
      );
      if (entry.isDirectory()) walk(join(directory, entry.name), path);
      else if (entry.isFile()) retainedPaths.push(path);
      else throw new Error(`Unsafe retained tooling-source entry: ${path}`);
    }
  }
  walk(snapshotRoot);
  if (
    JSON.stringify(retainedPaths.sort()) !==
    JSON.stringify(pre.files.map(({ path }) => path))
  ) {
    throw new Error('Retained tooling-source inventory mismatch');
  }
  const summary = sourceSummary(pre, preBytes, postBytes, true);
  if (
    sourceBytes(root, 'tooling-source/result.env').toString('utf8') !== summary
  ) {
    throw new Error('Retained tooling-source summary mismatch');
  }
  return { passed: true, summary, files: post.files, scope: pre.scope };
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const [command, repositoryRoot, evidenceRoot, scopeOrPreSha256] =
    process.argv.slice(2);
  if (
    !repositoryRoot ||
    !evidenceRoot ||
    !['capture', 'verify', 'retained'].includes(command)
  ) {
    process.stderr.write(
      'Usage: capture-office-tooling-source.mjs <capture|verify> <repository-root> <evidence-root> <scope|capture-pre-sha256>; or retained <evidence-root> <capture-pre-sha256>\n'
    );
    process.exitCode = 65;
  } else if (command === 'capture') {
    const result = captureToolingSource(
      repositoryRoot,
      evidenceRoot,
      scopeOrPreSha256,
      {
        editFreezeConfirmed: process.env.NFV_E2E_TOOLING_EDIT_FREEZE === '1',
      }
    );
    process.stdout.write(`${result.preSha256}\n`);
  } else {
    try {
      const result =
        command === 'retained'
          ? verifyRetainedToolingSource(repositoryRoot, evidenceRoot)
          : verifyToolingSource(repositoryRoot, evidenceRoot, scopeOrPreSha256);
      process.stdout.write(result.summary);
      process.exitCode = result.passed ? 0 : 65;
    } catch (error) {
      process.stderr.write(`${error.message}\n`);
      process.exitCode = 65;
    }
  }
}
