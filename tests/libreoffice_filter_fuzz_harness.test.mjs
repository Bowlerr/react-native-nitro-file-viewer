import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  chmod,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  main,
  mutateCandidate,
  parseBoundedInteger,
} from '../scripts/libreoffice/run-filter-fuzz.mjs';

const fixture = (name) =>
  readFile(new URL(`../fixtures/office/${name}`, import.meta.url));
const sha256 = (contents) =>
  createHash('sha256').update(contents).digest('hex');

test('LibreOffice filter fuzz limits fail closed', () => {
  assert.equal(parseBoundedInteger('3600', 'duration', 0, 86400), 3600);
  for (const value of ['', '-1', '1.5', '86401', ' 1', '01']) {
    assert.throws(
      () => parseBoundedInteger(value, 'duration', 0, 86400),
      /duration must be an integer/
    );
  }
});

test('LibreOffice filter mutations preserve seed bytes and structured container geometry', async () => {
  const [docx, legacyDoc] = await Promise.all([
    fixture('document.docx'),
    fixture('document.doc'),
  ]);
  const originalDocx = Buffer.from(docx);
  const originalLegacyDoc = Buffer.from(legacyDoc);

  const zipMutation = mutateCandidate(docx, 3);
  assert.equal(zipMutation.strategy, 'structured-zip');
  assert.ok(
    zipMutation.contents.subarray(0, 4).equals(Buffer.from('PK\u0003\u0004'))
  );
  assert.notDeepEqual(zipMutation.contents, docx);

  const cfbMutation = mutateCandidate(legacyDoc, 1);
  assert.equal(cfbMutation.strategy, 'structured-cfb');
  assert.deepEqual(
    cfbMutation.contents.subarray(0, 512),
    legacyDoc.subarray(0, 512)
  );
  assert.notDeepEqual(cfbMutation.contents, legacyDoc);

  assert.deepEqual(docx, originalDocx);
  assert.deepEqual(legacyDoc, originalLegacyDoc);
});

test('LibreOffice filter fuzz tooling records isolation, limits, evidence, and reproducers', async () => {
  const [runner, shell, worker] = await Promise.all([
    readFile(
      new URL('../scripts/libreoffice/run-filter-fuzz.mjs', import.meta.url),
      'utf8'
    ),
    readFile(
      new URL('../scripts/libreoffice/run-filter-fuzz.sh', import.meta.url),
      'utf8'
    ),
    readFile(
      new URL('../scripts/libreoffice/filter-fuzz-worker.cpp', import.meta.url),
      'utf8'
    ),
  ]);

  for (const contract of [
    'executed < options.runs ||',
    'SOURCE_FIXTURES_UNCHANGED=true',
    'structured-zip',
    'structured-cfb',
    'retainReproducer(',
    'FILTER_FINDINGS=',
    'RETAINED_FINDINGS=',
    'process.kill(',
    'SIGKILL',
    'maximumCapturedOutputBytes',
  ]) {
    assert.ok(runner.includes(contract), `runner is missing ${contract}`);
  }
  for (const contract of [
    'NITRO_FILE_VIEWER_FILTER_FUZZ_SECONDS',
    'NITRO_FILE_VIEWER_FILTER_FUZZ_MAX_FINDINGS',
    'LIBREOFFICE_SOURCE_ROOT',
    'ENGINE_REVISION=',
    'SECURITY_PATCH_SHA256=',
    'IOS_COMPAT_PATCH_SHA256=',
    'RUNTIME_METADATA_SHA256=',
    'PACKAGE_WORKTREE_STATE=',
    'BRIDGE_SOURCE_SHA256=',
    'BRIDGE_HEADER_SHA256=',
    'PARSING_SOURCE_SHA256=',
    'PARSING_HEADER_SHA256=',
    'WORKER_SOURCE_SHA256=',
    'RUNNER_SOURCE_SHA256=',
    'SHELL_SOURCE_SHA256=',
    'FIXTURE_MANIFEST_SHA256=',
    'RUNTIME_LIBRARY_RELATIVE_PATH=',
    'COKIT_HEADER_SHA256=',
    'COKIT_INIT_HEADER_SHA256=',
    '$include_root/COKit/COKit.hxx',
    '$include_root/COKit/COKitInit.h',
    'git -C "$engine_source_root" apply --reverse --check',
    'DISPOSABLE_PROCESS_PER_INPUT=true',
    'SUCCESSFUL_WORKER_EXIT=explicit-document-and-engine-cleanup-then-_exit',
    'SANITIZER_SCOPE=project-owned-worker-and-bridge',
    'engine_install_path=$(dirname "$runtime_library")',
    'ENGINE_INSTALL_PATH_RELATIVE=',
    '--program "$engine_install_path"',
    'bwrap --unshare-net',
    '(deny network*)',
    'RUNTIME_LIBRARY_SHA256=',
    'WORKER_SHA256=',
  ]) {
    assert.ok(shell.includes(contract), `shell runner is missing ${contract}`);
  }
  for (const contract of [
    'RLIMIT_CPU',
    'RLIMIT_AS',
    'startResidentMemoryWatchdog',
    'FILTER_FUZZ_WORKER_MEMORY_LIMIT_EXCEEDED',
    'RLIMIT_FSIZE',
    'RLIMIT_NOFILE',
    'preflightOfficeContainer',
    'FILTER_PREFLIGHT_REJECTED',
    'maxWorksheetCount = 256',
    "maxRowCount = 1'048'576",
    "maxColumnCount = 16'384",
    'result.document.reset();',
    'engine.reset();',
    '::_exit(EXIT_SUCCESS);',
  ]) {
    assert.ok(worker.includes(contract), `worker is missing ${contract}`);
  }
  assert.ok(
    worker.indexOf('preflightOfficeContainer') <
      worker.indexOf('Engine::create'),
    'worker must preflight each candidate before initializing the engine'
  );
});

test('LibreOffice filter fuzz campaign removes successful inputs and retains exact failures', async () => {
  const temporaryRoot = await mkdtemp(join(tmpdir(), 'nfv-filter-fuzz-test-'));
  const fixtures = new URL('../fixtures/office', import.meta.url).pathname;
  const worker = join(temporaryRoot, 'worker');
  const successArtifacts = join(temporaryRoot, 'success');
  const failureArtifacts = join(temporaryRoot, 'failure');
  const previousAttestation = process.env.NFV_FILTER_FUZZ_EXTERNAL_NETWORK_NONE;
  process.env.NFV_FILTER_FUZZ_EXTERNAL_NETWORK_NONE = '1';
  const argumentsFor = (artifacts, runs = '1', maxFindings = '8') => [
    '--worker',
    worker,
    '--program',
    temporaryRoot,
    '--fixtures',
    fixtures,
    '--artifacts',
    artifacts,
    '--runs',
    runs,
    '--seconds',
    '0',
    '--timeout-ms',
    '1000',
    '--cpu-seconds',
    '1',
    '--address-bytes',
    String(512 * 1024 * 1024),
    '--max-findings',
    maxFindings,
    '--campaign-id',
    `test-${process.pid}`,
    '--network-guard',
    'external-none',
  ];

  try {
    await writeFile(worker, '#!/bin/sh\ncat >/dev/null\nexit 0\n');
    await chmod(worker, 0o700);
    await main(argumentsFor(successArtifacts));
    assert.deepEqual(
      (await readdir(successArtifacts)).filter((name) =>
        name.startsWith('current-input-')
      ),
      []
    );

    await writeFile(
      worker,
      '#!/bin/sh\ncat >/dev/null\nchmod 600 "$3"\nprintf tampered > "$3"\nexit 7\n'
    );
    await assert.rejects(
      main(argumentsFor(failureArtifacts, '3', '2')),
      /found 3 failing input\(s\); retained .*reproducer-/
    );
    const retained = await readdir(failureArtifacts);
    const retainedInputs = retained.filter(
      (name) => name.startsWith('reproducer-') && !name.endsWith('.json')
    );
    assert.equal(retainedInputs.length, 2);
    assert.equal(retained.filter((name) => name.endsWith('.json')).length, 2);
    for (const name of retainedInputs) {
      const report = JSON.parse(
        await readFile(join(failureArtifacts, `${name}.json`), 'utf8')
      );
      assert.equal(
        sha256(await readFile(join(failureArtifacts, name))),
        report.mutationSha256
      );
      assert.equal(report.sourceUnchanged, false);
      assert.equal(report.inputReadableAfterExecution, true);
      assert.notEqual(report.postExecutionSha256, report.mutationSha256);
    }
  } finally {
    if (previousAttestation === undefined) {
      delete process.env.NFV_FILTER_FUZZ_EXTERNAL_NETWORK_NONE;
    } else {
      process.env.NFV_FILTER_FUZZ_EXTERNAL_NETWORK_NONE = previousAttestation;
    }
    await rm(temporaryRoot, { recursive: true, force: true });
  }
});
