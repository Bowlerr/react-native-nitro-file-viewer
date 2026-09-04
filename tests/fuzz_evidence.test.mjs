import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

import {
  createSeedTransformationManifest,
  finalizeFuzzEvidence,
  parseDarwinDfMount,
  parseCampaignResult,
  prepareFuzzEvidence,
  stageFuzzArtifacts,
  validateDarwinExternalSsdInfo,
  validateLinuxExternalSsdInfo,
  validateSeedMultiplicity,
  validateSourceCorpusForCopy,
  verifyFuzzEvidence,
  verifyPreparedInputSnapshot,
} from '../scripts/verify-fuzz-evidence.mjs';
import { runFuzzProcessWithStartupWatchdog } from '../scripts/run-fuzz-process-with-startup-watchdog.mjs';

const CAMPAIGN_ID = '20260828T120000Z';
const STAGED_DIGEST = 'a'.repeat(64);
const sha256Bytes = (bytes) => createHash('sha256').update(bytes).digest('hex');
const sha256 = (path) => sha256Bytes(readFileSync(path));

function removeReadOnlyTree(root) {
  try {
    const metadata = lstatSync(root);
    if (metadata.isDirectory() && !metadata.isSymbolicLink()) {
      chmodSync(root, 0o700);
      for (const name of readdirSync(root)) {
        removeReadOnlyTree(join(root, name));
      }
    } else if (!metadata.isSymbolicLink()) {
      chmodSync(root, 0o600);
    }
  } catch (error) {
    if (!error || error.code !== 'ENOENT') throw error;
  }
  rmSync(root, { recursive: true, force: true });
}

const configurations = {
  'android-detector': {
    requestedMutations: 2_000,
    minimumDurationSeconds: 10,
    engine: 'Jazzer-0.30.0',
    sanitizer: 'Jazzer-libFuzzer-security-hooks',
    coverage: 'Jazzer-libFuzzer',
  },
  'ios-detector': {
    requestedMutations: 2_000,
    minimumDurationSeconds: 10,
    engine: 'swift-coverage-guided',
    sanitizer: 'none',
    coverage: 'llvm-instrumentation-profile',
  },
  'libreoffice-bridge': {
    requestedMutations: 5_000,
    minimumDurationSeconds: 10,
    engine: 'deterministic-coverage-guided',
    sanitizer: 'undefined',
    coverage: 'trace-pc-guard',
  },
};

const securityHeaders = {
  'android-detector': [
    'RANDOM_SEED=1313232458',
    'MAX_INPUT_BYTES=2097152',
    'PER_INPUT_TIMEOUT_SECONDS=2',
    'MAX_PEAK_RSS_BYTES=2147483648',
    'SOURCE_INVARIANT=byte-for-byte',
    'TARGET_TEMP_POLICY=project-artifacts-workspace',
  ],
  'ios-detector': [
    'RANDOM_SEED=4e4656434f56465a',
    'MAX_INPUT_BYTES=2097152',
    'PER_INPUT_TIMEOUT_SECONDS=2',
    'MAX_PEAK_RSS_BYTES=536870912',
    'SOURCE_INVARIANT=byte-for-byte',
    'TARGET_TEMP_POLICY=project-artifacts-workspace',
  ],
  'libreoffice-bridge': [
    'RANDOM_SEED=1313232458',
    'MAX_INPUT_BYTES=8192',
    'SANITIZER_RECOVERY=disabled',
    'SOURCE_INVARIANT=immutable-input-buffer',
    'TARGET_TEMP_POLICY=project-artifacts-workspace',
  ],
};

const fixtureInventories = {
  'android-detector': {
    production: [
      'android/src/main/java/com/margelo/nitro/nitrofileviewer/FileFormatDetector.kt',
    ],
    harness: [
      'android/src/test/java/com/margelo/nitro/nitrofileviewer/FileFormatDetectorFuzzer.kt',
    ],
    tooling: [
      'example/android/gradle/wrapper/gradle-wrapper.jar',
      'example/android/gradle/wrapper/gradle-wrapper.properties',
      'example/android/gradlew',
      'scripts/android/build-detector-fuzz-corpus.mjs',
      'scripts/android/detector-fuzz-build.gradle',
      'scripts/android/detector-fuzz-settings.gradle',
      'scripts/android/run-detector-fuzz.sh',
      'scripts/e2e/seal-evidence-tree.mjs',
      'scripts/verify-fuzz-evidence.mjs',
    ],
    generated: [
      'nitrogen/generated/android/kotlin/com/margelo/nitro/nitrofileviewer/ResolvedFormat.kt',
      'nitrogen/generated/android/kotlin/com/margelo/nitro/nitrofileviewer/SupportedFormat.kt',
    ],
    corpusManifest: 'fixtures/office/manifest.json',
  },
  'ios-detector': {
    production: ['ios/FileFormatDetector.swift'],
    harness: [
      'ios/tests/TestTypes.swift',
      'ios/tests/asan_runtime_probe.c',
      'ios/tests/detector_coverage_fuzz.swift',
      'ios/tests/detector_fuzz_coverage.c',
      'ios/tests/detector_fuzzer.swift',
    ],
    tooling: [
      'scripts/e2e/seal-evidence-tree.mjs',
      'scripts/run-fuzz-process-with-startup-watchdog.mjs',
      'scripts/run-ios-detector-fuzz.sh',
      'scripts/verify-fuzz-evidence.mjs',
    ],
    generated: [],
    corpusManifest: 'fixtures/office/manifest.json',
  },
  'libreoffice-bridge': {
    production: [
      'cpp/libreoffice/NitroLegacyPptCrypto.cpp',
      'cpp/libreoffice/NitroLegacyPptCrypto.hpp',
      'cpp/libreoffice/NitroLibreOfficeKitBridge.cpp',
      'cpp/libreoffice/NitroLibreOfficeKitBridge.hpp',
      'cpp/libreoffice/NitroLibreOfficeKitParsing.cpp',
      'cpp/libreoffice/NitroLibreOfficeKitParsing.hpp',
    ],
    harness: [
      'tests/libreoffice_bridge_fuzz_runner.cpp',
      'tests/libreoffice_bridge_fuzzer.cpp',
    ],
    tooling: [
      'scripts/e2e/seal-evidence-tree.mjs',
      'scripts/run-libreoffice-bridge-fuzz.sh',
      'scripts/verify-fuzz-evidence.mjs',
    ],
    generated: [],
    corpusManifest: 'tests/corpora/libreoffice_bridge.manifest.json',
  },
};

function headers(configuration, runner, stagedDigest = STAGED_DIGEST) {
  return [
    `CAMPAIGN_STARTED_UTC=${CAMPAIGN_ID}`,
    `REQUESTED_MUTATIONS=${String(configuration.requestedMutations)}`,
    `MINIMUM_DURATION_SECONDS=${String(configuration.minimumDurationSeconds)}`,
    `FUZZ_ENGINE=${configuration.engine}`,
    `SANITIZER=${configuration.sanitizer}`,
    `COVERAGE=${configuration.coverage}`,
    `STAGED_ARTIFACTS_SHA256=${stagedDigest}`,
    ...securityHeaders[runner],
  ].join('\n');
}

function successfulLog(runner, elapsed = 10.125, stagedDigest = STAGED_DIGEST) {
  const configuration = configurations[runner];
  const prefix = headers(configuration, runner, stagedDigest);
  const suffix = [
    'FUZZ_PROCESS_EXIT_CODE=0',
    'FUZZ_SECURITY_FINDINGS=0',
    'FUZZ_CURRENT_REPRODUCERS=0',
    'FUZZ_RESULT=PASS',
  ].join('\n');
  if (runner === 'android-detector') {
    return `${prefix}\n#2000 DONE cov: 100 ft: 150 corp: 20/1Kb lim: 4096 exec/s: 200 rss: 50Mb\nDone 2000 runs in 10 second(s)\nAndroid detector fuzz elapsed ${String(elapsed)} seconds (minimum 10 seconds)\n${suffix}\n`;
  }
  if (runner === 'ios-detector') {
    return `${prefix}\nIOS_FUZZ_RUNTIME_READY=1\nCoverage-guided detector fuzz passed 2000 mutations (requested >=2000, duration >=10s); corpus=17, novel=10, edges=80/100, peakRSSBytes=1000, elapsed=${String(elapsed)}s\n${suffix}\n`;
  }
  return `${prefix}\nBridge fuzz coverage: 100 -> 200/300 counters; retained 10 new inputs from 5000 mutations; elapsed ${String(elapsed)} seconds\n${suffix}\n`;
}

function failedLog(runner, stagedDigest, diagnostic) {
  return `${headers(configurations[runner], runner, stagedDigest)}\n${diagnostic}\nFUZZ_PROCESS_EXIT_CODE=66\nFUZZ_SECURITY_FINDINGS=1\nFUZZ_CURRENT_REPRODUCERS=1\nFUZZ_RESULT=FAIL\n`;
}

function createPreparedFixture(runner = 'libreoffice-bridge') {
  const temporaryRoot = mkdtempSync(
    join(tmpdir(), 'nitro-fuzz-evidence-test-')
  );
  const repositoryRoot = join(temporaryRoot, 'repository');
  const workRoot = join(repositoryRoot, '.artifacts', 'fuzz', 'tmp', 'work');
  const evidenceRoot = join(
    repositoryRoot,
    '.artifacts',
    'fuzz',
    'test-campaign'
  );
  const inventory = fixtureInventories[runner];
  const createRepositoryFile = (
    repositoryPath,
    contents = 'fixture input\n'
  ) => {
    const path = join(repositoryRoot, repositoryPath);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, contents);
    return path;
  };
  const productionSources = inventory.production.map((path) =>
    createRepositoryFile(path)
  );
  const harnessSources = inventory.harness.map((path) =>
    createRepositoryFile(path)
  );
  const toolingSources = inventory.tooling.map((path) =>
    createRepositoryFile(path, '#!/bin/sh\nexit 0\n')
  );
  const generatedSources = inventory.generated.map((path) =>
    createRepositoryFile(path)
  );
  const corpusManifest = join(repositoryRoot, inventory.corpusManifest);
  const sourceExtension =
    runner === 'ios-detector'
      ? 'pdf'
      : runner === 'android-detector'
        ? 'docx'
        : 'bin';
  const seedRepositoryPath =
    runner === 'libreoffice-bridge'
      ? `tests/corpora/libreoffice_bridge/seed.${sourceExtension}`
      : `fixtures/office/seed.${sourceExtension}`;
  const seedSource = join(repositoryRoot, seedRepositoryPath);
  const seedCorpus = join(workRoot, 'corpus');
  let seedManifest = join(workRoot, 'seed-manifest.json');
  mkdirSync(seedCorpus, { recursive: true });
  mkdirSync(dirname(seedSource), { recursive: true });
  mkdirSync(dirname(corpusManifest), { recursive: true });
  const sourceBytes = Buffer.from('seed bytes\n');
  writeFileSync(seedSource, sourceBytes);
  writeFileSync(
    corpusManifest,
    `${JSON.stringify(
      runner === 'libreoffice-bridge'
        ? {
            schemaVersion: 2,
            runner,
            ordering: 'utf8-bytewise-path',
            licence: 'CC0-1.0',
            sourcePolicy:
              'project-generated; no third-party images or personal data',
            corpus: 'libreoffice_bridge',
            sourceRoot: 'tests/corpora/libreoffice_bridge',
            transformation: { kind: 'identity-copy' },
            files: [
              {
                file: `seed.${sourceExtension}`,
                bytes: sourceBytes.length,
                sha256: sha256Bytes(sourceBytes),
              },
            ],
          }
        : {
            schemaVersion: 1,
            licence: 'CC0-1.0',
            sourcePolicy:
              'project-generated; no third-party images or personal data',
            files: [
              {
                file: `seed.${sourceExtension}`,
                bytes: sourceBytes.length,
                sha256: sha256Bytes(sourceBytes),
              },
            ],
          }
    )}\n`
  );
  if (runner === 'android-detector') {
    const records = [0, 1].map((fileBacked) => {
      const seedBytes = Buffer.concat([
        Buffer.from([2, 0, fileBacked]),
        sourceBytes,
      ]);
      const path = `seed-${String(fileBacked)}`;
      writeFileSync(join(seedCorpus, path), seedBytes);
      return {
        path,
        bytes: seedBytes.length,
        sha256: sha256Bytes(seedBytes),
        source: {
          repositoryPath: seedRepositoryPath,
          bytes: sourceBytes.length,
          sha256: sha256Bytes(sourceBytes),
        },
        transformation: {
          kind: 'android-detector-envelope-v1',
          selector: 2,
          encodingSelector: 0,
          fileBacked,
        },
      };
    });
    writeFileSync(
      seedManifest,
      `${JSON.stringify(
        {
          schemaVersion: 2,
          runner,
          ordering: 'utf8-bytewise-path',
          files: records,
        },
        null,
        2
      )}\n`
    );
  } else if (runner === 'ios-detector') {
    writeFileSync(join(seedCorpus, 'seed'), sourceBytes);
    createSeedTransformationManifest({
      repositoryRoot,
      runner,
      seedCorpus,
      outputPath: seedManifest,
      seedSources: [{ seedPath: 'seed', sourcePath: seedSource }],
    });
  } else {
    writeFileSync(join(seedCorpus, `seed.${sourceExtension}`), sourceBytes);
    seedManifest = corpusManifest;
  }
  prepareFuzzEvidence({
    repositoryRoot,
    evidenceRoot,
    workingRoot: workRoot,
    runner,
    campaignId: CAMPAIGN_ID,
    configuration: configurations[runner],
    productionSources,
    harnessSources,
    toolingSources,
    generatedSources,
    corpusManifest,
    seedManifest,
    seedCorpus,
  });
  return {
    temporaryRoot,
    repositoryRoot,
    evidenceRoot,
    workRoot,
    source: productionSources[0],
    harness: harnessSources[0],
    tooling: toolingSources[0],
    corpusManifest,
    seedManifest,
    seedCorpus,
    productionSources,
    harnessSources,
    toolingSources,
    generatedSources,
  };
}

function stageFixture(fixture, runner) {
  const artifactName = {
    'android-detector': 'android-runtime-classpath',
    'ios-detector': 'detector-coverage-fuzz',
    'libreoffice-bridge': 'libreoffice-bridge-fuzzer',
  }[runner];
  const artifactPath = join(fixture.workRoot, artifactName);
  const label = {
    'android-detector': 'android-runtime-classpath',
    'ios-detector': 'ios-detector-fuzz',
    'libreoffice-bridge': 'libreoffice-bridge-fuzzer',
  }[runner];
  if (runner === 'android-detector') {
    mkdirSync(artifactPath);
    writeFileSync(join(artifactPath, 'classes.jar'), 'fake classpath\n');
    writeFileSync(join(artifactPath, 'classpath-order.txt'), 'classes.jar\n');
  } else {
    writeFileSync(artifactPath, 'deterministic fake binary\n', { mode: 0o755 });
  }
  return stageFuzzArtifacts({
    evidenceRoot: fixture.evidenceRoot,
    builtArtifacts: [{ label, path: artifactPath }],
    execution: {
      launcher:
        runner === 'android-detector'
          ? 'java-classpath'
          : runner === 'ios-detector'
            ? 'node-supervised-native-executable'
            : 'native-executable',
      entrypoint:
        runner === 'android-detector'
          ? 'com.code_intelligence.jazzer.Jazzer'
          : artifactName,
    },
  });
}

function finalizeFixture(fixture, runner = 'libreoffice-bridge') {
  const execution = stageFixture(fixture, runner);
  const logPath = join(fixture.evidenceRoot, 'campaign.log');
  const toolchainPath = join(fixture.workRoot, 'toolchain.txt');
  const outputPath = join(fixture.workRoot, 'campaign-output');
  const outputLabel = {
    'android-detector': 'android-runtime-corpus',
    'ios-detector': 'ios-coverage-profile',
    'libreoffice-bridge': 'bridge-retained-corpus',
  }[runner];
  writeFileSync(
    logPath,
    successfulLog(runner, 10.125, execution.artifactSetSha256)
  );
  writeFileSync(toolchainPath, 'NODE_VERSION=v22.0.0\ncompiler=test-1.0\n');
  writeFileSync(outputPath, 'campaign output\n');
  const manifest = finalizeFuzzEvidence({
    evidenceRoot: fixture.evidenceRoot,
    logPath,
    toolchainPath,
    outputArtifacts: [{ label: outputLabel, path: outputPath }],
  });
  return { manifest, execution };
}

test('campaign parser requires every terminal, security, and identity field', () => {
  for (const runner of Object.keys(configurations)) {
    const result = parseCampaignResult(
      runner,
      successfulLog(runner),
      configurations[runner],
      CAMPAIGN_ID,
      STAGED_DIGEST
    );
    assert.ok(
      result.executedMutations >= configurations[runner].requestedMutations
    );
    assert.ok(result.measuredDurationSeconds >= 10);
    assert.equal(result.securityFindings, 0);
    assert.equal(result.currentReproducers, 0);
  }

  assert.throws(
    () =>
      parseCampaignResult(
        'ios-detector',
        successfulLog('ios-detector').replace('edges=80/100', 'edges=59/100'),
        configurations['ios-detector'],
        CAMPAIGN_ID,
        STAGED_DIGEST
      ),
    /coverage or memory contract/u
  );
  assert.throws(
    () =>
      parseCampaignResult(
        'ios-detector',
        successfulLog('ios-detector').replace('IOS_FUZZ_RUNTIME_READY=1\n', ''),
        configurations['ios-detector'],
        CAMPAIGN_ID,
        STAGED_DIGEST
      ),
    /full terminal result/u
  );
  assert.throws(
    () =>
      parseCampaignResult(
        'libreoffice-bridge',
        `${successfulLog('libreoffice-bridge')}sUmMaRy: aDdReSsSaNiTiZeR: heap-use-after-free\n`,
        configurations['libreoffice-bridge'],
        CAMPAIGN_ID,
        STAGED_DIGEST
      ),
    /sanitizer/u
  );
  for (const diagnostic of [
    'WARNING: ThreadSanitizer: data race',
    'wArNiNg: mEmOrYsAnItIzEr: use-of-uninitialized-value',
    'HWAddressSanitizer: tag-mismatch',
    'WARNING: ASan: heap-use-after-free',
    'ERROR: LSan: detected memory leaks',
    'SUMMARY: UBSan: undefined behavior',
    'FATAL: TSan: data race',
    'WARNING: MSan: use-of-uninitialized-value',
    'ERROR: HWASan: tag-mismatch',
  ]) {
    assert.throws(
      () =>
        parseCampaignResult(
          'libreoffice-bridge',
          `${successfulLog('libreoffice-bridge')}${diagnostic}\n`,
          configurations['libreoffice-bridge'],
          CAMPAIGN_ID,
          STAGED_DIGEST
        ),
      /sanitizer/u,
      diagnostic
    );
  }
  for (const malformedTerminal of [
    '#2000 DONE cov: 100 ft: 150 corp: 20/1Kb lim: 4096 exec/s: 200',
    '#2000 DONE cov: 100 ft: 150 corp: 20/1Kb lim: 4096 exec/s: 200 rss: 50Tb',
    '#2000 DONE cov: 100 ft: 150 corp: 20/1Kb lim: 2097153 exec/s: 200 rss: 50Mb',
    '#2000 DONE cov: 100 ft: 150 corp: 20/1Kb lim: 4096 exec/s: unknown rss: 50Mb',
    '#2000 DONE cov: 100 ft: 150 corp: 20/1Kb lim: 4096 exec/s: 1000000000001 rss: 50Mb',
    '#2000 DONE cov: 100 ft: 150 corp: 20/9999Gb lim: 4096 exec/s: 200 rss: 50Mb',
    '#2000 DONE cov: 100 ft: 150 corp: 20/1Kb lim: 4096 exec/s: 200 rss: 3Gb',
  ]) {
    assert.throws(
      () =>
        parseCampaignResult(
          'android-detector',
          successfulLog('android-detector').replace(
            '#2000 DONE cov: 100 ft: 150 corp: 20/1Kb lim: 4096 exec/s: 200 rss: 50Mb',
            malformedTerminal
          ),
          configurations['android-detector'],
          CAMPAIGN_ID,
          STAGED_DIGEST
        ),
      /terminal|missing|invalid|integer|bounds|contract/u,
      malformedTerminal
    );
  }
  assert.throws(
    () =>
      parseCampaignResult(
        'android-detector',
        successfulLog('android-detector'),
        { ...configurations['android-detector'], engine: 'unbound-engine' },
        CAMPAIGN_ID,
        STAGED_DIGEST
      ),
    /runner profile/u
  );
});

test('release-duration iOS campaigns require AddressSanitizer', () => {
  const releaseConfiguration = {
    ...configurations['ios-detector'],
    minimumDurationSeconds: 3_600,
  };
  assert.throws(
    () =>
      parseCampaignResult(
        'ios-detector',
        'unused',
        releaseConfiguration,
        CAMPAIGN_ID,
        STAGED_DIGEST
      ),
    /requires AddressSanitizer/u
  );
});

test('startup watchdog passes readiness, propagates target exits, and kills pre-main hangs', async () => {
  const output = { stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) };
  const options = {
    binary: process.execPath,
    cwd: tmpdir(),
    marker: 'FUZZ_READY',
    timeoutMilliseconds: 1_000,
    diagnosticPrefix: 'TEST_FUZZ',
    writeStdout: (chunk) => {
      output.stdout = Buffer.concat([output.stdout, chunk]);
    },
    writeStderr: (chunk) => {
      output.stderr = Buffer.concat([output.stderr, chunk]);
    },
  };
  const pass = await runFuzzProcessWithStartupWatchdog({
    ...options,
    arguments: ['-e', 'process.stdout.write("FUZZ_READY\\n")'],
  });
  assert.deepEqual(pass, {
    exitCode: 0,
    ready: true,
    signal: null,
    timedOut: false,
  });
  const targetFailure = await runFuzzProcessWithStartupWatchdog({
    ...options,
    arguments: [
      '-e',
      'process.stdout.write("FUZZ_READY\\n"); process.exit(23)',
    ],
  });
  assert.equal(targetFailure.exitCode, 23);
  assert.equal(targetFailure.ready, true);

  const started = Date.now();
  const timeout = await runFuzzProcessWithStartupWatchdog({
    ...options,
    arguments: ['-e', 'setInterval(() => {}, 1000)'],
    timeoutMilliseconds: 100,
  });
  assert.equal(timeout.exitCode, 70);
  assert.equal(timeout.ready, false);
  assert.equal(timeout.timedOut, true);
  assert.ok(Date.now() - started < 2_000);
  assert.match(output.stderr.toString('utf8'), /STARTUP_TIMEOUT/u);
});

test('pre-build input ledger is exclusive, anchored, read-only, and replayable', (t) => {
  const fixture = createPreparedFixture();
  t.after(() => removeReadOnlyTree(fixture.temporaryRoot));
  const request = verifyPreparedInputSnapshot({
    evidenceRoot: fixture.evidenceRoot,
  });
  assert.match(request.inputLedger.sha256, /^[0-9a-f]{64}$/u);
  assert.match(request.inputLedger.anchoredTreeSha256, /^[0-9a-f]{64}$/u);
  assert.equal(request.storage.policy, 'project-artifacts');
  assert.equal(
    readFileSync(join(fixture.evidenceRoot, 'request.json'), 'utf8').includes(
      request.inputLedger.sha256
    ),
    true
  );
});

test('Android and iOS seed transformations both replay from retained sources', (t) => {
  const fixtures = [
    createPreparedFixture('android-detector'),
    createPreparedFixture('ios-detector'),
  ];
  t.after(() => {
    for (const fixture of fixtures) removeReadOnlyTree(fixture.temporaryRoot);
  });
  for (const fixture of fixtures) {
    assert.doesNotThrow(() =>
      verifyPreparedInputSnapshot({ evidenceRoot: fixture.evidenceRoot })
    );
  }
  const iosManifest = JSON.parse(
    readFileSync(join(fixtures[1].workRoot, 'seed-manifest.json'), 'utf8')
  );
  assert.equal(iosManifest.generatedSeeds.length, 5);
  assert.deepEqual(
    iosManifest.generatedSeeds.map(({ label }) => label),
    ['empty-payload', 'ole-header', 'pdf-header', 'rtf-header', 'zip-header']
  );
});

test('seed multiplicity is exact for each runner and source', () => {
  const source = 'fixtures/office/seed.docx';
  const seed = (fileBacked) => ({
    source: { repositoryPath: source },
    transformation: { fileBacked },
  });
  assert.doesNotThrow(() =>
    validateSeedMultiplicity('android-detector', [seed(0), seed(1)], [source])
  );
  assert.throws(
    () =>
      validateSeedMultiplicity(
        'android-detector',
        [seed(0), seed(0)],
        [source]
      ),
    /exactly one fileBacked=0 and one fileBacked=1/u
  );
  assert.throws(
    () =>
      validateSeedMultiplicity(
        'ios-detector',
        [seed(undefined), seed(undefined)],
        [source]
      ),
    /exactly one retained seed/u
  );
});

test('iOS seed manifest generation rejects an executed seed over 2 MiB', (t) => {
  const temporaryRoot = mkdtempSync(join(tmpdir(), 'nitro-ios-seed-limit-'));
  const repositoryRoot = join(temporaryRoot, 'repository');
  const seedCorpus = join(temporaryRoot, 'corpus');
  const source = join(repositoryRoot, 'fixtures', 'office', 'oversized.pdf');
  const seed = join(seedCorpus, 'oversized.pdf');
  mkdirSync(dirname(source), { recursive: true });
  mkdirSync(seedCorpus);
  const bytes = Buffer.alloc(2 * 1024 * 1024 - 1, 0x41);
  writeFileSync(source, bytes);
  writeFileSync(seed, bytes);
  t.after(() => removeReadOnlyTree(temporaryRoot));
  assert.throws(
    () =>
      createSeedTransformationManifest({
        repositoryRoot,
        runner: 'ios-detector',
        seedCorpus,
        outputPath: join(temporaryRoot, 'manifest.json'),
        seedSources: [{ seedPath: 'oversized.pdf', sourcePath: source }],
      }),
    /exceeds the input limit/u
  );
});

test('pre-copy corpus validation rejects traversal before reading a seed', (t) => {
  const temporaryRoot = mkdtempSync(join(tmpdir(), 'nitro-corpus-copy-'));
  const sourceRoot = join(temporaryRoot, 'fixtures');
  const manifestPath = join(temporaryRoot, 'manifest.json');
  mkdirSync(sourceRoot);
  writeFileSync(
    manifestPath,
    `${JSON.stringify({
      schemaVersion: 1,
      licence: 'CC0-1.0',
      sourcePolicy: 'project-generated; no third-party images or personal data',
      files: [
        {
          file: '../escaped.pdf',
          bytes: 1,
          sha256: sha256Bytes(Buffer.from('x')),
        },
      ],
    })}\n`
  );
  t.after(() => removeReadOnlyTree(temporaryRoot));
  assert.throws(
    () => validateSourceCorpusForCopy({ manifestPath, sourceRoot }),
    /unsafe/u
  );
});

test('staged artifact identity is anchored before execution and replayed after', (t) => {
  const fixture = createPreparedFixture();
  t.after(() => removeReadOnlyTree(fixture.temporaryRoot));
  const { manifest, execution } = finalizeFixture(fixture);
  assert.equal(
    manifest.execution.artifactSetSha256,
    execution.artifactSetSha256
  );
  assert.equal(manifest.inputSnapshotReverifiedAfterCampaign, true);
  assert.equal(manifest.stagedArtifactsReverifiedAfterCampaign, true);
  assert.doesNotThrow(() =>
    verifyFuzzEvidence({
      evidenceRoot: fixture.evidenceRoot,
      requiredDurationSeconds: 10,
    })
  );
});

test('staged replay rejects extra files and arbitrary execution entrypoints', (t) => {
  const extraFixture = createPreparedFixture();
  const contractFixture = createPreparedFixture('ios-detector');
  t.after(() => {
    removeReadOnlyTree(extraFixture.temporaryRoot);
    removeReadOnlyTree(contractFixture.temporaryRoot);
  });
  stageFixture(extraFixture, 'libreoffice-bridge');
  const stagedDirectory = join(
    extraFixture.evidenceRoot,
    'staged',
    'libreoffice-bridge-fuzzer'
  );
  chmodSync(stagedDirectory, 0o755);
  writeFileSync(join(stagedDirectory, 'injected-binary'), 'unrecorded\n');
  assert.throws(
    () =>
      finalizeFuzzEvidence({
        evidenceRoot: extraFixture.evidenceRoot,
        logPath: join(extraFixture.evidenceRoot, 'campaign.log'),
        toolchainPath: join(extraFixture.workRoot, 'toolchain.txt'),
      }),
    /inventory/u
  );

  assert.throws(
    () =>
      stageFuzzArtifacts({
        evidenceRoot: contractFixture.evidenceRoot,
        builtArtifacts: [
          {
            label: 'ios-detector-fuzz',
            path: contractFixture.source,
          },
        ],
        execution: {
          launcher: 'node-supervised-native-executable',
          entrypoint: 'unhashed-other-binary',
        },
      }),
    /runner profile/u
  );
});

test('staging and finalization reject work products outside retained .artifacts', (t) => {
  const stageFixtureInput = createPreparedFixture();
  const outputFixture = createPreparedFixture('ios-detector');
  t.after(() => {
    removeReadOnlyTree(stageFixtureInput.temporaryRoot);
    removeReadOnlyTree(outputFixture.temporaryRoot);
  });

  const outsideBinary = join(stageFixtureInput.temporaryRoot, 'outside-binary');
  writeFileSync(outsideBinary, 'outside build product\n');
  assert.throws(
    () =>
      stageFuzzArtifacts({
        evidenceRoot: stageFixtureInput.evidenceRoot,
        builtArtifacts: [
          { label: 'libreoffice-bridge-fuzzer', path: outsideBinary },
        ],
        execution: {
          launcher: 'native-executable',
          entrypoint: 'libreoffice-bridge-fuzzer',
        },
      }),
    /working root/u
  );

  const execution = stageFixture(outputFixture, 'ios-detector');
  const logPath = join(outputFixture.evidenceRoot, 'campaign.log');
  const toolchainPath = join(outputFixture.workRoot, 'toolchain.txt');
  const outsideOutput = join(outputFixture.temporaryRoot, 'outside-output');
  writeFileSync(
    logPath,
    successfulLog('ios-detector', 10.125, execution.artifactSetSha256)
  );
  writeFileSync(toolchainPath, 'compiler=test-1.0\n');
  writeFileSync(outsideOutput, 'outside output\n');
  assert.throws(
    () =>
      finalizeFuzzEvidence({
        evidenceRoot: outputFixture.evidenceRoot,
        logPath,
        toolchainPath,
        outputArtifacts: [
          { label: 'ios-coverage-profile', path: outsideOutput },
        ],
      }),
    /working root/u
  );
});

test('prepared replay rejects falsified or incomplete repository provenance', (t) => {
  const fixture = createPreparedFixture();
  t.after(() => removeReadOnlyTree(fixture.temporaryRoot));
  const requestPath = join(fixture.evidenceRoot, 'request.json');
  const request = JSON.parse(readFileSync(requestPath, 'utf8'));
  request.inputs.production[0].snapshotPath =
    request.inputs.harness[0].snapshotPath;
  chmodSync(requestPath, 0o600);
  writeFileSync(requestPath, `${JSON.stringify(request, null, 2)}\n`);
  assert.throws(
    () => verifyPreparedInputSnapshot({ evidenceRoot: fixture.evidenceRoot }),
    /not bound to its source/u
  );
});

test('prepared replay rejects downgraded storage claims', (t) => {
  const fixture = createPreparedFixture();
  t.after(() => removeReadOnlyTree(fixture.temporaryRoot));
  const requestPath = join(fixture.evidenceRoot, 'request.json');
  const request = JSON.parse(readFileSync(requestPath, 'utf8'));
  request.storage.policy = 'path-prefix-only';
  chmodSync(requestPath, 0o600);
  writeFileSync(requestPath, `${JSON.stringify(request, null, 2)}\n`);
  assert.throws(
    () => verifyPreparedInputSnapshot({ evidenceRoot: fixture.evidenceRoot }),
    /storage record policy/u
  );
});

test('seed provenance requires a one-to-one source-manifest inventory', (t) => {
  const fixture = createPreparedFixture('ios-detector');
  t.after(() => removeReadOnlyTree(fixture.temporaryRoot));
  const requestPath = join(fixture.evidenceRoot, 'request.json');
  const request = JSON.parse(readFileSync(requestPath, 'utf8'));
  request.inputs.seedSources = [];
  chmodSync(requestPath, 0o600);
  writeFileSync(requestPath, `${JSON.stringify(request, null, 2)}\n`);
  assert.throws(
    () => verifyPreparedInputSnapshot({ evidenceRoot: fixture.evidenceRoot }),
    /not one-to-one/u
  );
});

test('failed fuzz runs retain a sealed replayable evidence bundle', (t) => {
  const fixture = createPreparedFixture();
  t.after(() => removeReadOnlyTree(fixture.temporaryRoot));
  const execution = stageFixture(fixture, 'libreoffice-bridge');
  const logPath = join(fixture.evidenceRoot, 'campaign.log');
  const toolchainPath = join(fixture.workRoot, 'toolchain.txt');
  const failureArtifacts = join(fixture.workRoot, 'failure-artifacts');
  mkdirSync(failureArtifacts);
  writeFileSync(
    join(failureArtifacts, 'current-input.bin'),
    'deterministic reproducer\n'
  );
  writeFileSync(
    logPath,
    failedLog(
      'libreoffice-bridge',
      execution.artifactSetSha256,
      'WARNING: UndefinedBehaviorSanitizer: signed integer overflow'
    )
  );
  writeFileSync(toolchainPath, 'compiler=test-1.0\n');
  const manifest = finalizeFuzzEvidence({
    evidenceRoot: fixture.evidenceRoot,
    logPath,
    toolchainPath,
    outputArtifacts: [{ label: 'failure-artifacts', path: failureArtifacts }],
    status: 'FAIL',
  });
  assert.equal(manifest.status, 'FAIL');
  assert.equal(manifest.releaseDurationSatisfied, false);
  assert.doesNotThrow(() =>
    verifyFuzzEvidence({ evidenceRoot: fixture.evidenceRoot })
  );
  assert.throws(
    () =>
      verifyFuzzEvidence({
        evidenceRoot: fixture.evidenceRoot,
        requiredDurationSeconds: 10,
      }),
    /duration/u
  );
});

test('Darwin storage validation requires external solid-state hardware facts', (t) => {
  const temporaryRoot = mkdtempSync(
    join(tmpdir(), 'nitro ssd facts test with spaces-')
  );
  const repositoryRoot = join(temporaryRoot, 'repository with spaces');
  const unrelatedRoot = join(temporaryRoot, 'unrelated mount');
  mkdirSync(repositoryRoot);
  mkdirSync(unrelatedRoot);
  t.after(() => removeReadOnlyTree(temporaryRoot));
  const dfOutput = [
    'Filesystem   512-blocks Used Available Capacity  Mounted on',
    `/dev/disk7s1 2000000 1000000 1000000 50% ${temporaryRoot}`,
    '',
  ].join('\n');
  const resolvedMount = parseDarwinDfMount(dfOutput, repositoryRoot);
  assert.deepEqual(resolvedMount, {
    source: '/dev/disk7s1',
    mountPoint: realpathSync(temporaryRoot),
    totalBlocks512: 2_000_000,
    usedBlocks512: 1_000_000,
    availableBlocks512: 1_000_000,
    capacityPercent: 50,
  });
  const valid = {
    Internal: false,
    OSInternalMedia: false,
    RemovableMediaOrExternalDevice: true,
    SolidState: true,
    BusProtocol: 'USB',
    MountPoint: temporaryRoot,
    DeviceIdentifier: 'disk7s1',
    DeviceNode: '/dev/disk7s1',
    VolumeUUID: '11111111-2222-3333-4444-555555555555',
  };
  const attestation = validateDarwinExternalSsdInfo(
    valid,
    repositoryRoot,
    resolvedMount
  );
  assert.equal(attestation.schemaVersion, 2);
  assert.equal(attestation.method, 'darwin-df-diskutil-plist-v2');
  assert.equal(attestation.filesystemSource, '/dev/disk7s1');
  assert.equal(attestation.solidState, true);
  assert.equal(attestation.externalDevice, true);
  assert.match(attestation.factsSha256, /^[0-9a-f]{64}$/u);
  assert.throws(
    () =>
      validateDarwinExternalSsdInfo(
        { ...valid, SolidState: false },
        repositoryRoot,
        resolvedMount
      ),
    /external solid-state/u
  );
  assert.throws(
    () =>
      validateDarwinExternalSsdInfo(
        { ...valid, BusProtocol: 'Network' },
        repositoryRoot,
        resolvedMount
      ),
    /external solid-state/u
  );
  assert.throws(
    () =>
      validateDarwinExternalSsdInfo(
        { ...valid, Internal: true },
        repositoryRoot,
        resolvedMount
      ),
    /external solid-state/u
  );
  assert.throws(
    () =>
      validateDarwinExternalSsdInfo(valid, repositoryRoot, {
        ...resolvedMount,
        source: '/dev/disk99s1',
      }),
    /external solid-state/u
  );
  assert.throws(
    () =>
      validateDarwinExternalSsdInfo(
        { ...valid, MountPoint: unrelatedRoot },
        repositoryRoot,
        resolvedMount
      ),
    /external solid-state/u
  );
  assert.throws(
    () =>
      parseDarwinDfMount(
        dfOutput.replace('Mounted on', 'Mounted somewhere'),
        repositoryRoot
      ),
    /unsupported schema/u
  );
  assert.throws(
    () =>
      parseDarwinDfMount(
        dfOutput.replace('/dev/disk7s1', 'server:/share'),
        repositoryRoot
      ),
    /unsupported filesystem row/u
  );
  assert.throws(
    () =>
      parseDarwinDfMount(
        `${dfOutput}/dev/disk8s1 1 0 1 0% ${temporaryRoot}\n`,
        repositoryRoot
      ),
    /unsupported schema/u
  );
  assert.throws(
    () =>
      parseDarwinDfMount(
        dfOutput.replace(temporaryRoot, unrelatedRoot),
        repositoryRoot
      ),
    /repository filesystem/u
  );
});

test('Linux storage validation rejects rotational, internal, and network media', (t) => {
  const temporaryRoot = mkdtempSync(join(tmpdir(), 'nitro-linux-ssd-test-'));
  const repositoryRoot = join(temporaryRoot, 'repository');
  mkdirSync(repositoryRoot);
  t.after(() => removeReadOnlyTree(temporaryRoot));
  const mount = {
    source: '/dev/sdz1',
    target: temporaryRoot,
    fstype: 'ext4',
  };
  const topology = {
    blockdevices: [
      { path: '/dev/sdz', type: 'disk', rota: false, tran: 'usb' },
    ],
  };
  const attestation = validateLinuxExternalSsdInfo(
    mount,
    topology,
    repositoryRoot
  );
  assert.equal(attestation.physicalDevices[0].rotational, 0);
  assert.equal(attestation.physicalDevices[0].transport, 'usb');
  assert.throws(
    () =>
      validateLinuxExternalSsdInfo(
        mount,
        {
          blockdevices: [
            { path: '/dev/sdz', type: 'disk', rota: true, tran: 'usb' },
          ],
        },
        repositoryRoot
      ),
    /non-rotational/u
  );
  assert.throws(
    () =>
      validateLinuxExternalSsdInfo(
        mount,
        {
          blockdevices: [
            { path: '/dev/nvme0n1', type: 'disk', rota: false, tran: 'nvme' },
          ],
        },
        repositoryRoot
      ),
    /external non-rotational/u
  );
  assert.throws(
    () =>
      validateLinuxExternalSsdInfo(
        { ...mount, source: 'server:/share', fstype: 'nfs' },
        topology,
        repositoryRoot
      ),
    /local block-device/u
  );
});

test('staging fails closed after any prepared-input mutation', (t) => {
  const fixture = createPreparedFixture();
  t.after(() => removeReadOnlyTree(fixture.temporaryRoot));
  const request = JSON.parse(
    readFileSync(join(fixture.evidenceRoot, 'request.json'), 'utf8')
  );
  const retainedSource = join(
    fixture.evidenceRoot,
    request.inputs.production[0].snapshotPath
  );
  chmodSync(retainedSource, 0o644);
  appendFileSync(retainedSource, '// changed after preparation\n');
  assert.throws(
    () => stageFixture(fixture, 'libreoffice-bridge'),
    /input ledger identity mismatch/u
  );
});

test('finalization rejects any mutation of a staged executable', (t) => {
  const fixture = createPreparedFixture();
  t.after(() => removeReadOnlyTree(fixture.temporaryRoot));
  const execution = stageFixture(fixture, 'libreoffice-bridge');
  const stagedPath = join(
    fixture.evidenceRoot,
    execution.stagedArtifacts[0].files[0].path
  );
  chmodSync(stagedPath, 0o755);
  appendFileSync(stagedPath, 'tampered\n');
  assert.throws(() => {
    const logPath = join(fixture.evidenceRoot, 'campaign.log');
    const toolchainPath = join(fixture.workRoot, 'toolchain.txt');
    writeFileSync(
      logPath,
      successfulLog('libreoffice-bridge', 10.125, execution.artifactSetSha256)
    );
    writeFileSync(toolchainPath, 'compiler=test\n');
    finalizeFuzzEvidence({
      evidenceRoot: fixture.evidenceRoot,
      logPath,
      toolchainPath,
    });
  }, /identity mismatch/u);
});

test('release campaigns reject temporary or evidence roots outside project artifacts', (t) => {
  const fixture = createPreparedFixture();
  removeReadOnlyTree(fixture.evidenceRoot);
  t.after(() => removeReadOnlyTree(fixture.temporaryRoot));
  const outsideEvidence = join(fixture.temporaryRoot, 'outside-evidence');
  const outsideWork = join(fixture.temporaryRoot, 'outside-work');
  mkdirSync(outsideWork);
  assert.throws(
    () =>
      prepareFuzzEvidence({
        repositoryRoot: fixture.repositoryRoot,
        evidenceRoot: outsideEvidence,
        workingRoot: outsideWork,
        runner: 'libreoffice-bridge',
        campaignId: CAMPAIGN_ID,
        configuration: {
          ...configurations['libreoffice-bridge'],
          minimumDurationSeconds: 3_600,
        },
        productionSources: fixture.productionSources,
        harnessSources: fixture.harnessSources,
        toolingSources: fixture.toolingSources,
        generatedSources: fixture.generatedSources,
        corpusManifest: fixture.corpusManifest,
        seedManifest: fixture.seedManifest,
        seedCorpus: fixture.seedCorpus,
      }),
    /project \.artifacts filesystem/u
  );
});

test('preparation rejects symbolic links in the seed corpus', (t) => {
  const fixture = createPreparedFixture();
  removeReadOnlyTree(fixture.evidenceRoot);
  t.after(() => removeReadOnlyTree(fixture.temporaryRoot));
  symlinkSync(fixture.source, join(fixture.seedCorpus, 'linked'));
  assert.throws(
    () =>
      prepareFuzzEvidence({
        repositoryRoot: fixture.repositoryRoot,
        evidenceRoot: fixture.evidenceRoot,
        workingRoot: fixture.workRoot,
        runner: 'libreoffice-bridge',
        campaignId: CAMPAIGN_ID,
        configuration: configurations['libreoffice-bridge'],
        productionSources: fixture.productionSources,
        harnessSources: fixture.harnessSources,
        toolingSources: fixture.toolingSources,
        generatedSources: fixture.generatedSources,
        corpusManifest: fixture.corpusManifest,
        seedManifest: fixture.seedManifest,
        seedCorpus: fixture.seedCorpus,
      }),
    /symbolic link/u
  );
});

test('LibreOffice bridge manifest exactly identifies a bytewise-sorted corpus', () => {
  const manifestPath = new URL(
    '../tests/corpora/libreoffice_bridge.manifest.json',
    import.meta.url
  );
  const corpusDirectory = new URL(
    '../tests/corpora/libreoffice_bridge/',
    import.meta.url
  );
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const actualNames = readdirSync(corpusDirectory).sort((left, right) =>
    Buffer.compare(Buffer.from(left, 'utf8'), Buffer.from(right, 'utf8'))
  );
  assert.equal(manifest.schemaVersion, 2);
  assert.equal(manifest.runner, 'libreoffice-bridge');
  assert.equal(manifest.ordering, 'utf8-bytewise-path');
  assert.deepEqual(manifest.transformation, { kind: 'identity-copy' });
  assert.deepEqual(
    manifest.files.map(({ file }) => file),
    actualNames
  );
  for (const entry of manifest.files) {
    const path = new URL(entry.file, corpusDirectory);
    assert.equal(readFileSync(path).length, entry.bytes, entry.file);
    assert.equal(sha256(path), entry.sha256, entry.file);
  }
});
