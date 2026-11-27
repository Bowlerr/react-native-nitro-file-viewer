#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { simulatorPathMapMetadata } from '../tools/libreoffice/ios-simulator-build-path-map.mjs';

// Execute only source-derived metadata statements. All engine identities,
// attested platform inputs and the report digest below are fixture values.
const scriptPath = resolve(
  process.env.NFV_IOS_ASSEMBLER_SCRIPT ??
    'scripts/libreoffice/assemble-ios-runtime.sh'
);
const source = readFileSync(scriptPath, 'utf8');
const sourceSha256 = createHash('sha256').update(source).digest('hex');
const outputRoot = process.env.NFV_IOS_ASSEMBLY_METADATA_TEST_OUTPUT_DIR
  ? resolve(process.env.NFV_IOS_ASSEMBLY_METADATA_TEST_OUTPUT_DIR)
  : mkdtempSync(join(tmpdir(), 'nfv-ios-assembly-metadata-'));
mkdirSync(outputRoot, { recursive: true });

function uniqueOffset(marker) {
  const start = source.indexOf(marker);
  assert.notEqual(start, -1, 'missing metadata context: ' + marker);
  assert.equal(
    source.indexOf(marker, start + marker.length),
    -1,
    'ambiguous metadata context: ' + marker
  );
  return start;
}

function sourceLine(prefix) {
  const lines = source.split('\n').filter((line) => line.startsWith(prefix));
  assert.equal(lines.length, 1, 'missing/ambiguous assignment: ' + prefix);
  return lines[0] + '\n';
}

const initialization = 'simulator_metadata=()\n';
const initializationStart = uniqueOffset(initialization);
const conditional =
  'if [[ "$runtime_variant" == ios-simulator-arm64 ]]; then\n';
const conditionalStart = initializationStart + initialization.length;
assert.equal(
  source.slice(conditionalStart, conditionalStart + conditional.length),
  conditional
);
const populatedStart = uniqueOffset('  simulator_metadata=(\n');
assert.ok(populatedStart > conditionalStart);
const emitterEndMarker = ' > "$output_dir/engine-metadata.env"\n';
const emitterStop = uniqueOffset(emitterEndMarker) + emitterEndMarker.length;
const emitterStart = source.lastIndexOf("printf '%s\\n' \\\n", emitterStop);
assert.ok(emitterStart > populatedStart, 'missing complete metadata printf');
const populatedStop = emitterStart;
assert.match(source.slice(populatedStart, populatedStop), /\nfi\n\n$/u);
const transferStart = uniqueOffset("simulator_path_map_fields=''\n");
const transferStop = uniqueOffset('\nmkdir -p \\\n');
assert.ok(transferStart < transferStop && transferStop < populatedStart);
const transferContext = source.slice(transferStart, transferStop);
const pathMapFields = Object.entries(simulatorPathMapMetadata()).map(
  ([key, value]) => key + '=' + value
);
assert.equal(pathMapFields.length, 4);
const emissionContext =
  sourceLine('set -euo pipefail') +
  sourceLine('checkout_dir=') +
  sourceLine('output_dir=') +
  sourceLine('runtime_variant=') +
  sourceLine('keep_debug_symbols=') +
  'printf \'%s\\n\' "$BASH_VERSION" > "$output_dir/bash-version.txt"\n' +
  // Replace only the two helper CLI processes with a fixture. The actual
  // capture, parent-shell transfer, validation, array append and printf below
  // are copied unchanged from the canonical producer.
  'node() {\n' +
  '  [[ "$#" == 3 && "$1" == "$repository_root/tools/libreoffice/ios-simulator-build-path-map.mjs" ]] || return 64\n' +
  '  case "$2" in\n' +
  '    --verify-only) [[ "$3" == "$checkout_dir" ]] ;;\n' +
  '    --verify-metadata)\n' +
  '      [[ "$3" == "$security_metadata" ]] || return 64\n' +
  '      printf \'%s\' "$NFV_FIXTURE_MAP_FIELDS"\n' +
  '      return "$NFV_FIXTURE_MAP_EXIT"\n' +
  '      ;;\n' +
  '    *) return 64 ;;\n' +
  '  esac\n' +
  '}\n' +
  transferContext +
  '\n# NFV_FIXTURE_AFTER_TRANSFER\n' +
  source.slice(initializationStart, conditionalStart + conditional.length) +
  source.slice(populatedStart, populatedStop) +
  source.slice(emitterStart, emitterStop);

function sourceRange(start, stop) {
  return {
    startLine: source.slice(0, start).split('\n').length,
    endLine: source.slice(0, stop - 1).split('\n').length,
    text: source.slice(start, stop),
  };
}

writeFileSync(join(outputRoot, 'source-under-test.sh'), source);
writeFileSync(
  join(outputRoot, 'extraction.json'),
  JSON.stringify(
    {
      fixtureOnly: true,
      scriptPath,
      sourceSha256,
      verifiedMetadataCaptureAndTransfer: sourceRange(
        transferStart,
        transferStop
      ),
      initializationAndConditional: sourceRange(
        initializationStart,
        conditionalStart + conditional.length
      ),
      populatedAssignmentAndConditionalEnd: sourceRange(
        populatedStart,
        populatedStop
      ),
      completePrintf: sourceRange(emitterStart, emitterStop),
      omittedOperations:
        'Helper CLI processes use fixtures; projection, copying, report hashing, native assembly, SBOM generation and validators are not executed. The real helper producer is covered by ios_simulator_build_path_map.test.mjs.',
    },
    null,
    2
  ) + '\n'
);

function runMetadataFixture(
  name,
  {
    simulator = true,
    fields = pathMapFields.join('\n'),
    helperExit = 0,
    afterTransfer = '',
  } = {}
) {
  const output = join(outputRoot, name);
  mkdirSync(output, { recursive: true });
  const harness = join(output, 'metadata-emission.sh');
  writeFileSync(
    harness,
    emissionContext.replace('# NFV_FIXTURE_AFTER_TRANSFER', afterTransfer)
  );
  const args = [harness, '/fixture-only/checkout', output];
  if (simulator) args.push('ios-simulator-arm64');
  const reportDigest = 'e'.repeat(64);
  const platform = simulator ? 'ios-simulator-arm64' : 'ios-arm64';
  const result = spawnSync('/bin/bash', args, {
    cwd: output,
    encoding: 'utf8',
    timeout: 5_000,
    maxBuffer: 128 * 1024,
    env: {
      PATH: '/usr/bin:/bin',
      LC_ALL: 'C',
      TMPDIR: join(output, 'nonexistent-shell-temp'),
      repository_root: '/fixture-only/repository',
      security_metadata: '/fixture-only/security-build.env',
      NFV_FIXTURE_MAP_FIELDS: fields,
      NFV_FIXTURE_MAP_EXIT: String(helperExit),
      ENGINE_REPOSITORY: 'https://example.invalid/fixture source',
      ENGINE_REVISION: '4'.repeat(40),
      CURL_VERSION: 'fixture-only',
      SECURITY_PATCH_SHA256: 'a'.repeat(64),
      IOS_COMPAT_PATCH_SHA256: 'b'.repeat(64),
      NITRO_FILE_VIEWER_KEEP_ENGINE_DEBUG_SYMBOLS: simulator ? '1' : '0',
      expected_attested_platform: platform,
      simulator_input_report_sha256: reportDigest,
    },
  });
  const shellVersion = readFileSync(
    join(output, 'bash-version.txt'),
    'utf8'
  ).trim();
  writeFileSync(join(output, 'stdout.txt'), result.stdout ?? '');
  writeFileSync(join(output, 'stderr.txt'), result.stderr ?? '');
  writeFileSync(
    join(output, 'execution.json'),
    JSON.stringify(
      {
        fixtureOnly: true,
        scriptPath,
        sourceSha256,
        shell: '/bin/bash',
        shellVersion,
        strictMode: 'set -euo pipefail',
        runtimeVariant: simulator ? 'ios-simulator-arm64' : 'default device',
        exitCode: result.status,
        signal: result.signal,
        error: result.error?.message ?? null,
        nativeProducerExecuted: false,
      },
      null,
      2
    ) + '\n'
  );
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  return { output, result, reportDigest, platform };
}

test('metadata transfer has no shell-temporary-file or subshell-array mechanism', () => {
  assert.doesNotMatch(transferContext, /<<<|<<|<\(|>\(|\bmapfile\b/u);
  assert.doesNotMatch(transferContext, /\|\s*while\b/u);
});

for (const simulator of [false, true]) {
  test(
    simulator
      ? 'Simulator emits eight common and nine derived fields, including all five provenance fields'
      : 'default device emits exactly eight common fields with no optional array entries',
    () => {
      const { output, result, reportDigest, platform } = runMetadataFixture(
        simulator ? 'simulator' : 'device',
        { simulator }
      );
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stderr, '');
      assert.equal(result.stdout, '');

      const expected = [
        'ENGINE_REPOSITORY=https://example.invalid/fixture source',
        'ENGINE_REVISION=' + '4'.repeat(40),
        'CURL_VERSION=fixture-only',
        'SECURITY_PATCH_SHA256=' + 'a'.repeat(64),
        'IOS_COMPAT_PATCH_SHA256=' + 'b'.repeat(64),
        'ENGINE_DEBUG_SYMBOLS=' + (simulator ? 'kept' : 'stripped'),
        'NSS_FREEBL_LINKAGE=direct-static',
        'PLATFORM=' + platform,
        ...(simulator
          ? [
              'RUNTIME_VARIANT=ios-simulator-arm64',
              'MACH_O_PLATFORM=IOSSIMULATOR',
              'MINIMUM_OS=14.5',
              'SDK=26.0',
              'STATIC_INPUT_PLATFORM_REPORT_SHA256=' + reportDigest,
              ...pathMapFields,
            ]
          : []),
      ];
      const emitted = readFileSync(join(output, 'engine-metadata.env'), 'utf8');
      assert.equal(emitted, expected.join('\n') + '\n');
      if (simulator && process.env.NFV_IOS_ASSEMBLY_BASELINE_OUTPUT_DIR) {
        assert.equal(
          emitted,
          readFileSync(
            join(
              resolve(process.env.NFV_IOS_ASSEMBLY_BASELINE_OUTPUT_DIR),
              'simulator',
              'engine-metadata.env'
            ),
            'utf8'
          ),
          'populated Simulator metadata must remain byte-identical'
        );
      }
    }
  );
}

for (const [name, fields] of [
  ['empty', ''],
  ['missing', pathMapFields.slice(0, 3).join('\n')],
  [
    'duplicate',
    [pathMapFields[0], pathMapFields[0], ...pathMapFields.slice(2)].join('\n'),
  ],
  ['extra', [...pathMapFields, 'UNEXPECTED=fixture'].join('\n')],
  [
    'empty-value',
    [pathMapFields[0].split('=')[0] + '=', ...pathMapFields.slice(1)].join(
      '\n'
    ),
  ],
  [
    'out-of-order',
    [pathMapFields[1], pathMapFields[0], ...pathMapFields.slice(2)].join('\n'),
  ],
]) {
  test(
    'rejects ' + name + ' verified-field transfer before metadata emission',
    () => {
      const { output, result } = runMetadataFixture('reject-' + name, {
        fields,
      });
      assert.equal(result.status, 65, result.stderr);
      assert.match(result.stderr, /Simulator path-map metadata/u);
      assert.equal(existsSync(join(output, 'engine-metadata.env')), false);
    }
  );
}

test('nonzero metadata helper exit aborts despite complete stdout', () => {
  const { output, result } = runMetadataFixture('helper-failure', {
    helperExit: 69,
  });
  assert.equal(result.status, 69, result.stderr);
  assert.equal(existsSync(join(output, 'engine-metadata.env')), false);
});

test('pre-emission postcondition rejects a lost transferred field', () => {
  const { output, result } = runMetadataFixture('lost-transferred-field', {
    afterTransfer: "simulator_path_map_metadata=('fixture=one')",
  });
  assert.equal(result.status, 65, result.stderr);
  assert.match(result.stderr, /all nine derived fields/u);
  assert.equal(existsSync(join(output, 'engine-metadata.env')), false);
});
