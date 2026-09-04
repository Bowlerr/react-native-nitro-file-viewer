import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';

import {
  inspectZipCentralDirectory,
  isCxxRuntimeSymbol,
  parseArguments,
  parseDynamicSymbolIdentity,
  parseLlvmNm,
  updateCrc32,
  verifyFinalCxxRuntimeCompatibility,
} from '../scripts/android/verify-final-cxx-runtime-compatibility.mjs';

const ABIS = ['arm64-v8a', 'armeabi-v7a', 'x86', 'x86_64'];
const LIBRARIES = {
  bridge: 'libnitrofileviewer.so',
  engine: 'liblo-native-code.so',
  selectedStl: 'libc++_shared.so',
};
const OFFICIAL_R27B_COMPOSITE_IDENTITIES = {
  bridge: { buildNumber: '12297006', release: 'r27b' },
  engine: { buildNumber: '12297006', release: 'r27b' },
  selectedStl: { buildNumber: '11883388', release: 'r27-beta1' },
};

function crc32(bytes) {
  return (updateCrc32(0xffffffff, bytes) ^ 0xffffffff) >>> 0;
}

function createZip(entries) {
  const localParts = [];
  const centralParts = [];
  let localOffset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const contents = Buffer.from(entry.contents || 'fixture');
    const compressed = entry.deflate ? deflateRawSync(contents) : contents;
    const method = entry.deflate ? 8 : 0;
    const checksum = crc32(contents);
    const flags = 0x0800;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(contents.length, 22);
    local.writeUInt16LE(name.length, 26);
    localParts.push(local, name, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    const madeBySystem =
      entry.madeBySystem === undefined ? 3 : entry.madeBySystem;
    central.writeUInt16LE((madeBySystem << 8) | 20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(contents.length, 24);
    central.writeUInt16LE(name.length, 28);
    const externalAttributes =
      entry.externalAttributes === undefined
        ? madeBySystem === 3
          ? ((entry.mode === undefined ? 0o100644 : entry.mode) << 16) >>> 0
          : 0
        : entry.externalAttributes;
    central.writeUInt32LE(externalAttributes, 38);
    central.writeUInt32LE(localOffset, 42);
    centralParts.push(central, name);
    localOffset += local.length + name.length + compressed.length;
  }
  const centralDirectory = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(localOffset, 16);
  return Buffer.concat([...localParts, centralDirectory, end]);
}

function fakeReadobjProgram() {
  const fs = require('node:fs');
  const path = require('node:path');
  const crypto = require('node:crypto');
  const arguments_ = process.argv.slice(2);
  if (arguments_.includes('--version')) {
    process.stdout.write('LLVM version 19.0.1\n');
    return;
  }
  const input = arguments_.at(-1);
  const [abi, library, release, buildNumber] = fs
    .readFileSync(input, 'utf8')
    .trim()
    .split('|');
  if (path.basename(input) !== library) process.exit(2);
  const machines = {
    'arm64-v8a': 'EM_AARCH64',
    'armeabi-v7a': 'EM_ARM',
    'x86': 'EM_386',
    'x86_64': 'EM_X86_64',
  };
  const formats = {
    'arm64-v8a': 'elf64-littleaarch64',
    'armeabi-v7a': 'elf32-littlearm',
    'x86': 'elf32-i386',
    'x86_64': 'elf64-x86-64',
  };
  const description = Buffer.alloc(132);
  description.writeUInt32LE(24, 0);
  description.write(release, 4, 'ascii');
  description.write(buildNumber, 68, 'ascii');
  const descriptionLines = [];
  for (let offset = 0; offset < description.length; offset += 16) {
    const groups = description
      .subarray(offset, Math.min(offset + 16, description.length))
      .toString('hex')
      .match(/.{8}/g)
      .join(' ');
    descriptionLines.push(
      `        ${offset.toString(16).padStart(4, '0')}: ${groups}  |fixture|`
    );
  }
  const needed =
    library === 'libc++_shared.so'
      ? ['libc.so', 'libm.so', 'libdl.so']
      : ['libc++_shared.so', 'libc.so'];
  const neededLines = needed
    .map(
      (dependency) =>
        `  0x0000000000000001 NEEDED Shared library: [${dependency}]`
    )
    .join('\n');
  const buildId = crypto
    .createHash('sha1')
    .update(fs.readFileSync(input))
    .digest('hex');
  process.stdout.write(`
File: fixture
Format: ${formats[abi]}
Arch: fixture
AddressSize: 64bit
LoadName: ${library}
ElfHeader {
  Type: SharedObject (0x3)
  Machine: ${machines[abi]} (0x0)
}
DynamicSection [
${neededLines}
  0x000000000000000E SONAME Library soname: [${library}]
]
Notes [
  NoteSection {
    Name: .note.android.ident
    Description data (
${descriptionLines.join('\n')}
    )
  }
  NoteSection {
    Name: .note.gnu.build-id
    Build ID: ${buildId}
  }
]
`);
}

function fakeNmProgram() {
  const fs = require('node:fs');
  const path = require('node:path');
  const arguments_ = process.argv.slice(2);
  if (arguments_.includes('--version')) {
    process.stdout.write('LLVM version 19.0.1\n');
    return;
  }
  const input = arguments_.at(-1);
  const marker = fs.readFileSync(input, 'utf8').trim().split('|').at(-1);
  const library = path.basename(input);
  if (arguments_.includes('--defined-only')) {
    if (library !== 'libc++_shared.so') process.exit(2);
    process.stdout.write(
      [
        '_ZNSt6__ndk15mutex4lockEv@@LIBCXX_1.0 T 100 10',
        '__emutls_get_address@@LIBCXX_1.0 T 200 10',
        '__gxx_personality_v0@@LIBCXXABI_1.0 T 300 10',
      ].join('\n') + '\n'
    );
    return;
  }
  if (!arguments_.includes('--undefined-only')) process.exit(2);
  if (library === 'libnitrofileviewer.so') {
    const lines = [
      '_ZNSt6__ndk15mutex4lockEv@LIBCXX_1.0 U 0 0',
      '__cxa_atexit@LIBC U 0 0',
      '_ZN7margelo5nitro6bridgeERKNSt6__ndk112basic_stringIcEE U 0 0',
    ];
    if (marker === 'missing') {
      lines.push('_ZNSt6__ndk199future_runtime_symbolEv@LIBCXX_2.0 U 0 0');
    }
    process.stdout.write(`${lines.join('\n')}\n`);
    return;
  }
  if (library === 'liblo-native-code.so') {
    process.stdout.write(
      '__emutls_get_address@LIBCXX_1.0 U 0 0\n__cxa_finalize@LIBC U 0 0\n_ZTH8pNoteURL w 0 0\n'
    );
    return;
  }
  process.exit(2);
}

function writeExecutable(path, body) {
  writeFileSync(path, `#!/usr/bin/env node\n(${body.toString()})();\n`);
  chmodSync(path, 0o755);
}

function createHarness(context) {
  const root = mkdtempSync(join(tmpdir(), 'nfv-final-cxx-runtime-'));
  context.after(() => rmSync(root, { force: true, recursive: true }));
  const readobj = join(root, 'llvm-readobj');
  const nm = join(root, 'llvm-nm');
  writeExecutable(readobj, fakeReadobjProgram);
  writeExecutable(nm, fakeNmProgram);
  return { nm, readobj, root };
}

function finalArtifactEntries({
  abis = ABIS,
  deflate = true,
  identities = {},
  marker = 'normal',
  omit,
} = {}) {
  const entries = [];
  for (const abi of abis) {
    for (const [role, library] of Object.entries(LIBRARIES)) {
      if (omit === `${abi}:${role}`) continue;
      const identity = identities[role] || {
        buildNumber: '14206865',
        release: 'r29',
      };
      entries.push({
        contents: `${abi}|${library}|${identity.release}|${identity.buildNumber}|${marker}`,
        deflate,
        name: `base/lib/${abi}/${library}`,
      });
    }
  }
  return entries;
}

function writeArchive(root, entries, name = 'app-release.aab') {
  const path = join(root, name);
  const bytes = createZip(entries);
  writeFileSync(path, bytes);
  return {
    path,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
}

async function verifyHarnessArtifact(harness, archive, overrides = {}) {
  return verifyFinalCxxRuntimeCompatibility({
    artifact: archive.path,
    expectedAbis: ABIS.join(','),
    expectedSha256: archive.sha256,
    expectedBridgeNdk: 'r29',
    expectedEngineNdk: 'r29',
    expectedStlNdk: 'r29',
    llvmNm: harness.nm,
    llvmReadobj: harness.readobj,
    tempRoot: harness.root,
    ...overrides,
  });
}

test('strict final AAB gate verifies four independent ABI boundaries deterministically', async (context) => {
  const harness = createHarness(context);
  const archive = writeArchive(
    harness.root,
    finalArtifactEntries({ deflate: true })
  );
  const first = await verifyHarnessArtifact(harness, archive);
  const second = await verifyHarnessArtifact(harness, archive);

  assert.deepEqual(second, first);
  assert.equal(first.status, 'passed');
  assert.equal(first.policy.exactNdkIdentityMatch, true);
  assert.equal(first.policy.matchedNdkCompatibilityProfile, null);
  assert.equal(first.policy.mixedNdkIdentities, false);
  assert.equal(first.policy.exactlyOneSelectedStlPerAbi, true);
  assert.equal(first.artifact.sha256, archive.sha256);
  assert.deepEqual(Object.keys(first.abis), ABIS);
  for (const abi of ABIS) {
    const libraries = first.abis[abi].libraries;
    assert.equal(libraries.bridge.cxxRuntimeRequirements.missingCount, 0);
    assert.equal(libraries.engine.cxxRuntimeRequirements.missingCount, 0);
    assert.ok(
      libraries.bridge.cxxRuntimeRequirements.selectedStlSatisfiedCount > 0
    );
  }
  assert.equal(JSON.stringify(first).includes(harness.root), false);
});

test('strict gate accepts only the exact official r27b composite profile', async (context) => {
  const harness = createHarness(context);
  const archive = writeArchive(
    harness.root,
    finalArtifactEntries({ identities: OFFICIAL_R27B_COMPOSITE_IDENTITIES })
  );
  const report = await verifyHarnessArtifact(harness, archive, {
    expectedBridgeNdk: 'r27b',
    expectedEngineNdk: 'r27b',
    expectedStlNdk: 'r27-beta1',
  });

  assert.equal(report.status, 'passed');
  assert.equal(report.policy.exactNdkIdentityMatch, false);
  assert.equal(report.policy.mixedNdkIdentities, false);
  assert.equal(
    report.policy.matchedNdkCompatibilityProfile,
    'android-ndk-r27b-official-composite'
  );
  assert.deepEqual(
    report.policy.identities,
    OFFICIAL_R27B_COMPOSITE_IDENTITIES
  );
});

test('official r27b composite profile rejects release, build, and role near misses', async (context) => {
  const harness = createHarness(context);
  const nearMisses = [
    {
      identities: {
        ...OFFICIAL_R27B_COMPOSITE_IDENTITIES,
        selectedStl: { buildNumber: '11883388', release: 'r27-beta2' },
      },
      name: 'selected-stl-release',
    },
    {
      identities: {
        ...OFFICIAL_R27B_COMPOSITE_IDENTITIES,
        selectedStl: { buildNumber: '11883389', release: 'r27-beta1' },
      },
      name: 'selected-stl-build',
    },
    {
      identities: {
        ...OFFICIAL_R27B_COMPOSITE_IDENTITIES,
        bridge: { buildNumber: '12297006', release: 'r27c' },
      },
      name: 'bridge-release',
    },
    {
      identities: {
        ...OFFICIAL_R27B_COMPOSITE_IDENTITIES,
        bridge: { buildNumber: '12297007', release: 'r27b' },
      },
      name: 'bridge-build',
    },
    {
      identities: {
        ...OFFICIAL_R27B_COMPOSITE_IDENTITIES,
        engine: { buildNumber: '12297006', release: 'r27c' },
      },
      name: 'engine-release',
    },
    {
      identities: {
        ...OFFICIAL_R27B_COMPOSITE_IDENTITIES,
        engine: { buildNumber: '12297007', release: 'r27b' },
      },
      name: 'engine-build',
    },
    {
      identities: {
        bridge: OFFICIAL_R27B_COMPOSITE_IDENTITIES.selectedStl,
        engine: OFFICIAL_R27B_COMPOSITE_IDENTITIES.engine,
        selectedStl: OFFICIAL_R27B_COMPOSITE_IDENTITIES.bridge,
      },
      name: 'selected-stl-bridge-role-swap',
    },
  ];

  for (const nearMiss of nearMisses) {
    const archive = writeArchive(
      harness.root,
      finalArtifactEntries({ identities: nearMiss.identities }),
      `${nearMiss.name}.aab`
    );
    await assert.rejects(
      () =>
        verifyHarnessArtifact(harness, archive, {
          expectedBridgeNdk: nearMiss.identities.bridge.release,
          expectedEngineNdk: nearMiss.identities.engine.release,
          expectedStlNdk: nearMiss.identities.selectedStl.release,
        }).catch((error) => {
          assert.equal(error.report.status, 'failed', nearMiss.name);
          assert.equal(
            error.report.failure.code,
            'NDK_IDENTITY_MISMATCH',
            nearMiss.name
          );
          assert.equal(
            error.report.policy.exactNdkIdentityMatch,
            false,
            nearMiss.name
          );
          assert.equal(
            error.report.policy.matchedNdkCompatibilityProfile,
            null,
            nearMiss.name
          );
          assert.equal(
            error.report.policy.mixedNdkIdentities,
            true,
            nearMiss.name
          );
          throw error;
        }),
      /NDK_IDENTITY_MISMATCH/u,
      nearMiss.name
    );
  }
});

test('strict gate rejects the Candidate-P class of mixed NDK identities', async (context) => {
  const harness = createHarness(context);
  const archive = writeArchive(
    harness.root,
    finalArtifactEntries({
      identities: {
        bridge: { buildNumber: '13676358', release: 'r28c' },
        engine: { buildNumber: '14206865', release: 'r29' },
        selectedStl: { buildNumber: '11883388', release: 'r27-beta1' },
      },
    })
  );

  await assert.rejects(
    () =>
      verifyHarnessArtifact(harness, archive, {
        expectedBridgeNdk: 'r28c',
        expectedEngineNdk: 'r29',
        expectedStlNdk: 'r27-beta1',
      }).catch((error) => {
        assert.equal(error.report.status, 'failed');
        assert.equal(error.report.failure.code, 'NDK_IDENTITY_MISMATCH');
        assert.equal(error.report.artifact.sha256, archive.sha256);
        assert.equal(
          JSON.stringify(error.report).includes(harness.root),
          false
        );
        throw error;
      }),
    /NDK_IDENTITY_MISMATCH/u
  );

  const output = join(harness.root, 'mixed-ndk-report.json');
  const cli = spawnSync(
    process.execPath,
    [
      fileURLToPath(
        new URL(
          '../scripts/android/verify-final-cxx-runtime-compatibility.mjs',
          import.meta.url
        )
      ),
      '--artifact',
      archive.path,
      '--expected-abis',
      ABIS.join(','),
      '--expected-sha256',
      archive.sha256,
      '--expected-stl-ndk',
      'r27-beta1',
      '--expected-bridge-ndk',
      'r28c',
      '--expected-engine-ndk',
      'r29',
      '--llvm-readobj',
      harness.readobj,
      '--llvm-nm',
      harness.nm,
      '--temp-root',
      harness.root,
      '--output',
      output,
    ],
    { encoding: 'utf8' }
  );
  assert.equal(cli.status, 1);
  assert.match(cli.stderr, /NDK_IDENTITY_MISMATCH/u);
  assert.equal(lstatSync(output).mode & 0o077, 0);
  assert.equal(JSON.parse(readFileSync(output, 'utf8')).status, 'failed');
});

test('gate rejects an unresolved versioned C++ runtime requirement', async (context) => {
  const harness = createHarness(context);
  const archive = writeArchive(
    harness.root,
    finalArtifactEntries({ marker: 'missing' })
  );

  await assert.rejects(
    () => verifyHarnessArtifact(harness, archive),
    /future_runtime_symbol.*LIBCXX_2\.0/u
  );
});

test('gate requires exactly one critical native library for every ABI', async (context) => {
  const harness = createHarness(context);
  const missing = writeArchive(
    harness.root,
    finalArtifactEntries({ omit: 'x86:selectedStl' }),
    'missing.aab'
  );
  await assert.rejects(
    () => verifyHarnessArtifact(harness, missing),
    /exactly one libc\+\+_shared\.so for x86; found 0/u
  );

  const entries = finalArtifactEntries();
  entries.push({ ...entries[0] });
  const duplicate = writeArchive(harness.root, entries, 'duplicate.aab');
  await assert.rejects(
    () => verifyHarnessArtifact(harness, duplicate),
    /repeats entry/u
  );
});

test('gate accepts unambiguous FAT-origin critical native regular files', async (context) => {
  const harness = createHarness(context);
  const archive = writeArchive(
    harness.root,
    finalArtifactEntries().map((entry) => ({
      ...entry,
      externalAttributes: 0,
      madeBySystem: 0,
    })),
    'fat-regular.aab'
  );

  const inspected = inspectZipCentralDirectory(archive.path);
  assert.ok(
    inspected.entries.every(
      (entry) =>
        entry.madeBySystem === 0 &&
        entry.externalAttributes === 0 &&
        entry.regularFileEncoding === 'fat-no-attributes'
    )
  );
  assert.equal(
    (await verifyHarnessArtifact(harness, archive)).status,
    'passed'
  );
});

test('gate rejects FAT-origin critical entries with directory or ambiguous attributes', async (context) => {
  const harness = createHarness(context);
  for (const [name, externalAttributes] of [
    ['directory', 0x10],
    ['ambiguous', (0o100644 << 16) >>> 0],
  ]) {
    const entries = finalArtifactEntries().map((entry, index) => ({
      ...entry,
      externalAttributes: index === 0 ? externalAttributes : 0,
      madeBySystem: 0,
    }));
    const archive = writeArchive(harness.root, entries, `fat-${name}.aab`);

    await assert.rejects(
      () => verifyHarnessArtifact(harness, archive),
      /Critical native entry is not an accepted regular file/u,
      name
    );
  }
});

test('ZIP inspection rejects traversal, symlinks, and normalized collisions', (context) => {
  const harness = createHarness(context);
  for (const [name, entries, message] of [
    ['traversal.aab', [{ contents: 'x', name: '../escape' }], /unsafe path/u],
    [
      'symlink.aab',
      [{ contents: 'target', mode: 0o120777, name: 'base/link' }],
      /contains a symlink/u,
    ],
    [
      'collision.aab',
      [
        { contents: 'a', name: 'base/Foo' },
        { contents: 'b', name: 'base/foo' },
      ],
      /normalized path collision/u,
    ],
  ]) {
    const archive = writeArchive(harness.root, entries, name);
    assert.throws(() => inspectZipCentralDirectory(archive.path), message);
  }
});

test('symbol parser preserves ELF versions and avoids nested-std false positives', () => {
  assert.deepEqual(parseDynamicSymbolIdentity('symbol@@LIBCXX_1.0'), {
    baseName: 'symbol',
    defaultVersion: true,
    displayName: 'symbol@@LIBCXX_1.0',
    version: 'LIBCXX_1.0',
  });
  assert.deepEqual(parseLlvmNm('symbol@LIBC U 0 0\n'), [
    {
      baseName: 'symbol',
      defaultVersion: false,
      displayName: 'symbol@LIBC',
      type: 'U',
      version: 'LIBC',
    },
  ]);
  assert.equal(isCxxRuntimeSymbol('_ZNSt6__ndk15mutex4lockEv'), true);
  assert.equal(isCxxRuntimeSymbol('__emutls_get_address'), true);
  assert.equal(
    isCxxRuntimeSymbol(
      '_ZN7margelo5nitro6bridgeERKNSt6__ndk112basic_stringIcEE'
    ),
    false
  );
});

test('CLI is strict by construction and has no mixed-NDK bypass', () => {
  assert.throws(
    () => parseArguments(['--allow-mixed-ndk-identities']),
    /Unknown argument/u
  );
  assert.throws(
    () => parseArguments(['--artifact', 'one.aab', '--artifact', 'two.aab']),
    /was repeated/u
  );
});

test('Android bridge explicitly inherits the consumer NDK with a stable fallback', () => {
  const source = readFileSync(
    new URL('../android/build.gradle', import.meta.url),
    'utf8'
  );
  assert.match(source, /ndkVersion: "27\.1\.12297006"/u);
  assert.match(source, /ndkVersion getExtOrDefault\("ndkVersion"\)/u);
});
