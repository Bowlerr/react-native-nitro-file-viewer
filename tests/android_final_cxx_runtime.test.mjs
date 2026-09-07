import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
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
    const localName = Buffer.from(entry.localName ?? entry.name, 'utf8');
    const contents = Buffer.from(entry.contents || 'fixture');
    const compressed = entry.deflate ? deflateRawSync(contents) : contents;
    const method = entry.compressionMethod ?? (entry.deflate ? 8 : 0);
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
    local.writeUInt16LE(localName.length, 26);
    localParts.push(local, localName, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    const madeBySystem =
      entry.madeBySystem === undefined ? 3 : entry.madeBySystem;
    central.writeUInt16LE((madeBySystem << 8) | 20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(entry.centralCrc32 ?? checksum, 16);
    central.writeUInt32LE(
      entry.centralCompressedBytes ?? compressed.length,
      20
    );
    central.writeUInt32LE(
      entry.centralUncompressedBytes ?? contents.length,
      24
    );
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
    localOffset += local.length + localName.length + compressed.length;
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
  const extractionRoot = path.dirname(path.dirname(input));
  const extractedPaths = fs.readdirSync(extractionRoot).flatMap((directory) =>
    fs.readdirSync(path.join(extractionRoot, directory)).map((file) => {
      const relative = `${directory}/${file}`;
      const metadata = fs.lstatSync(path.join(extractionRoot, relative));
      if (!metadata.isFile() || metadata.isSymbolicLink()) process.exit(3);
      return relative;
    })
  );
  fs.appendFileSync(
    path.join(path.dirname(process.argv[1]), 'extraction-observations.jsonl'),
    `${JSON.stringify(extractedPaths.sort())}\n`
  );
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
  kind = 'aab',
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
        name: `${kind === 'aab' ? 'base/' : ''}lib/${abi}/${library}`,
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
  assert.equal(
    first.policy.archiveEntryNames.name,
    'strict-case-unicode-collisions'
  );
  assert.deepEqual(first.policy.archiveEntryNames.acceptedCollisionGroups, []);
  assert.equal(first.policy.archiveEntryNames.allowedShape, undefined);
  assert.equal(first.policy.archiveEntryNames.designReference, undefined);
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

const RESOURCE_CASE_PAIR = [{ name: 'res/Ab.png' }, { name: 'res/ab.png' }];

test('APK gate reports every allowed resource group and extracts only selected natives', async (context) => {
  const harness = createHarness(context);
  const resourceNames = [
    'res/z-123.xml',
    'res/AA.png',
    'res/a_.9.png',
    'res/0a.JPG',
    'res/aA.png',
    'res/A_.9.png',
    'res/Z-123.xml',
    'res/Aa.png',
    'res/0A.JPG',
  ];
  const resources = resourceNames.map((name, index) => ({
    name,
    contents: 'This is not a native library or a valid PNG.',
    // Accepted naming does not verify resource payloads. Deliberately invalid
    // CRC/size and an unsupported compression method must never be extracted.
    centralCrc32: 0,
    centralUncompressedBytes: 123456,
    compressionMethod: 99,
    ...(index % 2 === 0 ? { madeBySystem: 0, externalAttributes: 0 } : {}),
  }));
  const entries = [...resources, ...finalArtifactEntries({ kind: 'apk' })];
  const archive = writeArchive(harness.root, entries, 'resources.apk');
  assert.throws(
    () => inspectZipCentralDirectory(archive.path),
    /normalized path collision/u
  );
  const report = await verifyHarnessArtifact(harness, archive);
  assert.equal(report.status, 'passed');
  assert.equal(report.artifact.kind, 'apk');
  assert.equal(report.artifact.entryCount, 21);
  assert.equal(report.artifact.sha256, archive.sha256);
  assert.equal(
    report.policy.archiveEntryNames.name,
    'apk-flat-ascii-resource-stem-case'
  );
  assert.equal(
    report.policy.archiveEntryNames.allowedShape,
    /^res\/([A-Za-z0-9_-]{2,3}(?:[1-9][0-9]*)?)(\.(?:9\.)?[A-Za-z0-9]+)$/u
      .source
  );
  assert.deepEqual(report.policy.archiveEntryNames.designReference, {
    url: 'https://android.googlesource.com/platform/frameworks/base/+/e4e2fbe1e38c/tools/aapt2/optimize/ResourcePathShortener.cpp',
    revision: 'e4e2fbe1e38c',
    scope:
      'Design reference for the bounded naming policy only; it does not establish the producer or provenance of this artifact.',
  });
  assert.deepEqual(report.policy.archiveEntryNames.acceptedCollisionGroups, [
    { normalizedPath: 'res/0a.jpg', entries: ['res/0A.JPG', 'res/0a.JPG'] },
    {
      normalizedPath: 'res/a_.9.png',
      entries: ['res/A_.9.png', 'res/a_.9.png'],
    },
    {
      normalizedPath: 'res/aa.png',
      entries: ['res/AA.png', 'res/Aa.png', 'res/aA.png'],
    },
    {
      normalizedPath: 'res/z-123.xml',
      entries: ['res/Z-123.xml', 'res/z-123.xml'],
    },
  ]);
  assert.match(report.policy.archiveEntryNames.scope, /not proof of AAPT2/u);
  assert.match(
    report.policy.archiveEntryNames.payloadIntegrityScope,
    /Resource payloads are not extracted or verified/u
  );
  const expectedExtracted = ABIS.flatMap((abi) =>
    Object.values(LIBRARIES).map((library) => `${abi}/${library}`)
  ).sort();
  const observations = readFileSync(
    join(harness.root, 'extraction-observations.jsonl'),
    'utf8'
  )
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  assert.equal(observations.length, 12);
  assert.deepEqual([...new Set(observations.flat())].sort(), expectedExtracted);
  for (const observation of observations) {
    assert.ok(observation.every((path) => expectedExtracted.includes(path)));
  }
  assert.ok(
    readdirSync(harness.root).every(
      (name) => !name.startsWith('nitro-final-cxx-runtime-')
    ),
    'private native extraction root was removed'
  );
  const reordered = writeArchive(
    harness.root,
    [...entries].reverse(),
    'reordered.apk'
  );
  assert.deepEqual(
    (await verifyHarnessArtifact(harness, reordered)).policy.archiveEntryNames,
    report.policy.archiveEntryNames
  );
});

test('resource case policy is unavailable to generic inspection, AABs, or kind overrides', async (context) => {
  const harness = createHarness(context);
  for (const [filename, overrides] of [
    ['strict.aab', {}],
    ['declared-apk.aab', { artifactKind: 'apk' }],
    ['declared-aab.apk', { artifactKind: 'aab' }],
    ['unnamed.zip', { artifactKind: 'apk' }],
  ]) {
    const archive = writeArchive(harness.root, RESOURCE_CASE_PAIR, filename);
    assert.throws(
      () => inspectZipCentralDirectory(archive.path),
      /normalized path collision/u
    );
    await assert.rejects(
      () => verifyHarnessArtifact(harness, archive, overrides),
      /normalized path collision/u,
      filename
    );
  }
  for (const argument of [
    '--archive-entry-name-policy',
    '--allow-resource-case-collisions',
  ]) {
    assert.throws(
      () => parseArguments([argument, 'unknown']),
      /Unknown argument/u
    );
  }
});

test('APK resource policy rejects every out-of-scope normalized collision', async (context) => {
  const harness = createHarness(context);
  const cases = [
    [
      'native',
      ['lib/arm64-v8a/libc++_shared.so', 'lib/arm64-v8a/LIBC++_shared.so'],
    ],
    ['assets', ['assets/Ab.png', 'assets/ab.png']],
    ['prefix', ['Res/Ab.png', 'res/ab.png']],
    ['nested', ['res/drawable/Ab.png', 'res/drawable/ab.png']],
    ['extension-case', ['res/Ab.PNG', 'res/ab.png']],
    ['nine-patch-extension-case', ['res/Ab.9.PNG', 'res/ab.9.png']],
    ['short-stem', ['res/A.png', 'res/a.png']],
    ['long-stem', ['res/Abcd.png', 'res/abcd.png']],
    ['leading-zero-suffix', ['res/Abc01.png', 'res/abc01.png']],
    ['non-base64-stem', ['res/A+.png', 'res/a+.png']],
    ['non-ascii-extension', ['res/Ab.pñg', 'res/ab.pñg']],
    ['extra-extension', ['res/Ab.tar.gz', 'res/ab.tar.gz']],
    ['no-extension', ['res/Ab', 'res/ab']],
    ['unicode-nfc', ['res/éA.png', 'res/e\u0301A.png']],
    ['unicode-case', ['res/ÉA.png', 'res/éa.png']],
    ['directory-path', ['res/Ab.png/', 'res/ab.png/']],
  ];
  for (const [label, names] of cases) {
    const archive = writeArchive(
      harness.root,
      names.map((name) => ({ name })),
      `${label}.apk`
    );
    await assert.rejects(
      () => verifyHarnessArtifact(harness, archive),
      /normalized path collision/u,
      label
    );
  }
  // Validate all members, independent of order: Kelvin-sign NFC aliases K.
  for (const names of [
    ['res/KK.png', 'res/Kk.png', 'res/KK.png'],
    ['res/KK.png', 'res/KK.png', 'res/Kk.png'],
  ]) {
    const archive = writeArchive(
      harness.root,
      names.map((name) => ({ name })),
      'third-unicode.apk'
    );
    await assert.rejects(
      () => verifyHarnessArtifact(harness, archive),
      /normalized path collision/u
    );
  }
  const duplicate = writeArchive(
    harness.root,
    [RESOURCE_CASE_PAIR[0], RESOURCE_CASE_PAIR[0]],
    'duplicate-resource.apk'
  );
  await assert.rejects(
    () => verifyHarnessArtifact(harness, duplicate),
    /repeats entry/u
  );
});

test('APK resource collisions require unambiguous regular-file metadata for every member', async (context) => {
  const harness = createHarness(context);
  const metadataCases = [
    ['unix-directory', { mode: 0o040755 }],
    ['unix-unspecified', { mode: 0o644 }],
    ['unix-fifo', { mode: 0o010644 }],
    [
      'unix-dos-directory',
      { externalAttributes: ((0o100644 << 16) | 0x10) >>> 0 },
    ],
    ['fat-directory', { madeBySystem: 0, externalAttributes: 0x10 }],
    [
      'fat-ambiguous',
      { madeBySystem: 0, externalAttributes: (0o100644 << 16) >>> 0 },
    ],
    ['unknown-system', { madeBySystem: 7, externalAttributes: 0 }],
  ];
  for (const [label, metadata] of metadataCases) {
    for (const badIndex of [0, 2]) {
      const entries = ['res/AB.png', 'res/Ab.png', 'res/ab.png'].map(
        (name, index) => ({
          name,
          ...(index === badIndex ? metadata : {}),
        })
      );
      const archive = writeArchive(
        harness.root,
        entries,
        `${label}-${badIndex}.apk`
      );
      await assert.rejects(
        () => verifyHarnessArtifact(harness, archive),
        /normalized path collision/u,
        label
      );
    }
  }
});

test('accepted APK resource names do not relax path, symlink, local-header, or overlap checks', async (context) => {
  const harness = createHarness(context);
  for (const [label, entries, expected] of [
    [
      'traversal',
      [...RESOURCE_CASE_PAIR, { name: 'res/../escape' }],
      /unsafe path/u,
    ],
    [
      'symlink',
      [{ ...RESOURCE_CASE_PAIR[0], mode: 0o120777 }, RESOURCE_CASE_PAIR[1]],
      /contains a symlink/u,
    ],
    [
      'local-name',
      [
        { ...RESOURCE_CASE_PAIR[0], localName: 'res/AB.png' },
        RESOURCE_CASE_PAIR[1],
      ],
      /local.*name|names disagree/u,
    ],
    [
      'overlap',
      [
        { ...RESOURCE_CASE_PAIR[0], centralCompressedBytes: 8 },
        RESOURCE_CASE_PAIR[1],
      ],
      /local entries overlap/u,
    ],
  ]) {
    const archive = writeArchive(harness.root, entries, `${label}.apk`);
    await assert.rejects(
      () => verifyHarnessArtifact(harness, archive),
      expected,
      label
    );
  }
});

test('accepted APK resource groups do not relax native CRC, size, uniqueness, ELF, or symbols', async (context) => {
  const harness = createHarness(context);
  for (const [label, mutate, expected] of [
    [
      'crc',
      (entries) => {
        entries[0].centralCrc32 = 0;
      },
      /CRC-32 mismatch/u,
    ],
    [
      'size',
      (entries) => {
        entries[0].centralUncompressedBytes =
          Buffer.byteLength(entries[0].contents) + 1;
      },
      /size mismatch/u,
    ],
    [
      'duplicate',
      (entries) => {
        entries.push({ ...entries[0] });
      },
      /repeats entry/u,
    ],
    [
      'elf',
      (entries) => {
        entries[0].contents = entries[0].contents.replace('arm64-v8a|', 'x86|');
      },
      /machine mismatch/u,
    ],
    [
      'symbol',
      (entries) => {
        entries[0].contents = entries[0].contents.replace(
          '|normal',
          '|missing'
        );
      },
      /future_runtime_symbol.*LIBCXX_2\.0/u,
    ],
  ]) {
    const entries = finalArtifactEntries({ kind: 'apk' });
    mutate(entries);
    const archive = writeArchive(
      harness.root,
      [...RESOURCE_CASE_PAIR, ...entries],
      `${label}.apk`
    );
    await assert.rejects(
      () => verifyHarnessArtifact(harness, archive),
      expected,
      label
    );
  }
  const mixed = writeArchive(
    harness.root,
    [
      ...RESOURCE_CASE_PAIR,
      ...finalArtifactEntries({
        kind: 'apk',
        identities: { bridge: { release: 'r28c', buildNumber: '13676358' } },
      }),
    ],
    'mixed-resource.apk'
  );
  await assert.rejects(
    () =>
      verifyHarnessArtifact(harness, mixed, {
        expectedBridgeNdk: 'r28c',
      }).catch((error) => {
        assert.equal(
          error.report.policy.archiveEntryNames.acceptedCollisionGroups.length,
          1
        );
        assert.equal(error.report.status, 'failed');
        throw error;
      }),
    /NDK_IDENTITY_MISMATCH/u
  );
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
