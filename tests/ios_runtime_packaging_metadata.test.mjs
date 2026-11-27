#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

// Override only selects the isolated script under test, not a substitute emitter.
// Native validation/assembly is excluded: all native identities below are fixtures.
const scriptPath = resolve(
  process.env.NFV_IOS_PACKAGER_SCRIPT ??
    'scripts/libreoffice/package-ios-runtime-xcframework.sh'
);
const source = readFileSync(scriptPath, 'utf8');
const outputRoot = process.env.NFV_IOS_METADATA_TEST_OUTPUT_DIR
  ? resolve(process.env.NFV_IOS_METADATA_TEST_OUTPUT_DIR)
  : mkdtempSync(join(tmpdir(), 'nfv-ios-packaging-metadata-'));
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

function printfBlock(endMarker) {
  const end = uniqueOffset(endMarker) + endMarker.length;
  const start = source.lastIndexOf("printf '%s\\n' \\\n", end);
  assert.notEqual(start, -1, 'missing complete printf statement');
  return source.slice(start, end);
}

const argumentAssignments = ['runtime_version=', 'simulator_runtime_dir=']
  .map((prefix) => {
    const matches = source.split('\n').filter((line) => line.startsWith(prefix));
    assert.equal(matches.length, 1, 'missing/ambiguous argument assignment');
    return matches[0];
  })
  .join('\n');

// Keep the actual slice/support selection tail, omitting the native compilation
// between its original if header and tail. Only fixture library paths are used.
const supportStart = uniqueOffset(
  '  simulator_libraries=("$real_simulator_library")\n'
);
const supportEndMarker = '  simulator_support=explicit-unavailable-stub\nfi\n';
const supportEnd = uniqueOffset(supportEndMarker) + supportEndMarker.length;
const ifHeader = 'if [[ -n "$simulator_runtime_dir" ]]; then\n';
const headerStart = source.lastIndexOf(ifHeader, supportStart);
assert.notEqual(headerStart, -1, 'missing actual Simulator selection header');
assert.ok(supportStart < supportEnd);
const supportSelection =
  source.slice(headerStart, headerStart + ifHeader.length) +
  source.slice(supportStart, supportEnd);

const engineMetadata = printfBlock(
  '  "SIMULATOR_SUPPORT=$simulator_support" > "$payload/engine-metadata.env"\n'
);
const provenance = printfBlock(
  "  '}' > \"$temporary_root/$provenance_name\"\n"
);
const emissionContext =
  'set -euo pipefail\n' +
  argumentAssignments +
  '\n' +
  supportSelection +
  engineMetadata +
  provenance;

for (const supplied of [false, true]) {
  test(
    supplied
      ? 'supplied arm64 Simulator preserves device, real Simulator and x86_64 stub metadata'
      : 'omitted optional Simulator emits unavailable stubs and rendering=false',
    () => {
      const output = mkdtempSync(
        join(outputRoot, supplied ? 'present-' : 'omitted-')
      );
      const harness = join(output, 'metadata-emission.sh');
      writeFileSync(harness, emissionContext);
      const simulatorInput = supplied
        ? '/metadata-fixture/genuine arm64 Simulator'
        : null;
      const args = [
        harness,
        '/metadata-fixture/genuine-device',
        '/metadata-fixture/output',
        '1.0.0-rc.1',
      ];
      if (supplied) args.push(simulatorInput);
      const simulatorRuntimeSha = supplied ? 'c'.repeat(64) : 'not-applicable';
      const simulatorSourceSha = supplied ? 'e'.repeat(64) : 'not-applicable';
      const result = spawnSync('/bin/bash', args, {
        cwd: output,
        encoding: 'utf8',
        timeout: 5_000,
        maxBuffer: 128 * 1024,
        env: {
          PATH: '/usr/bin:/bin',
          LC_ALL: 'C',
          temporary_root: output,
          payload: output,
          provenance_name: 'provenance.json',
          IOS_RUNTIME_POD: 'NitroFileViewerLibreOfficeRuntime',
          ENGINE_REPOSITORY: 'https://example.invalid/metadata-fixture',
          ENGINE_REVISION: '4'.repeat(40),
          CURL_VERSION: 'fixture-only',
          SECURITY_PATCH_SHA256: 'a'.repeat(64),
          IOS_COMPAT_PATCH_SHA256: 'f'.repeat(64),
          archive_sha256: 'd'.repeat(64),
          archive_size: '123',
          source_link_sbom_sha256: 'b'.repeat(64),
          simulator_runtime_sbom_sha256: simulatorRuntimeSha,
          simulator_source_link_sbom_sha256: simulatorSourceSha,
          real_simulator_library: '/metadata-fixture/genuine-arm64.a',
        },
      });
      writeFileSync(
        join(output, 'execution.json'),
        JSON.stringify(
          {
            fixtureOnly: true,
            scriptPath,
            scriptSha256: createHash('sha256').update(source).digest('hex'),
            simulatorInput,
            exitCode: result.status,
            signal: result.signal,
            error: result.error?.message ?? null,
          },
          null,
          2
        ) + '\n'
      );
      assert.ifError(result.error);
      assert.equal(result.signal, null);
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stderr, '');
      const emitted = JSON.parse(readFileSync(join(output, 'provenance.json')));
      const env = Object.fromEntries(
        readFileSync(join(output, 'engine-metadata.env'), 'utf8')
          .trim()
          .split('\n')
          .map((line) => {
            const equals = line.indexOf('=');
            return [line.slice(0, equals), line.slice(equals + 1)];
          })
      );
      assert.equal(env.DEVICE_SUPPORT, 'ios-arm64');
      assert.equal(
        env.SIMULATOR_SUPPORT,
        supplied
          ? 'arm64-real-x86_64-unavailable-stub'
          : 'explicit-unavailable-stub'
      );
      assert.equal(env.SIMULATOR_RUNTIME_SBOM_SHA256, simulatorRuntimeSha);
      assert.equal(env.SIMULATOR_SOURCE_LINK_SBOM_SHA256, simulatorSourceSha);
      assert.deepEqual(
        {
          deviceSlices: emitted.deviceSlices,
          simulatorSlices: emitted.simulatorSlices,
          simulatorOfficeRendering: emitted.simulatorOfficeRendering,
          simulatorRuntimeSbomSha256: emitted.simulatorRuntimeSbomSha256,
          simulatorSourceLinkSbomSha256: emitted.simulatorSourceLinkSbomSha256,
        },
        {
          deviceSlices: ['ios-arm64'],
          simulatorSlices: [
            supplied ? 'ios-arm64-real' : 'ios-arm64-stub',
            'ios-x86_64-stub',
          ],
          simulatorOfficeRendering: supplied,
          simulatorRuntimeSbomSha256: simulatorRuntimeSha,
          simulatorSourceLinkSbomSha256: simulatorSourceSha,
        }
      );
    }
  );
}
