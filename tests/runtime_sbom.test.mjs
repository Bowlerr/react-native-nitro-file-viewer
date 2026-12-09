import assert from 'node:assert/strict';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

import { createRuntimeBom } from '../scripts/libreoffice/generate-runtime-sbom.mjs';
import { simulatorPathMapMetadata } from '../tools/libreoffice/ios-simulator-build-path-map.mjs';
import {
  writeIosSourceLinkFixture,
  writeSourceLinkFixture,
} from './helpers/write-source-link-fixture.mjs';

const projectRoot = resolve(import.meta.dirname, '..');

function pinnedMetadata() {
  return Object.fromEntries(
    readFileSync(
      join(projectRoot, 'third_party/libreoffice/revision.env'),
      'utf8'
    )
      .split(/\r?\n/u)
      .filter((line) => line && !line.startsWith('#'))
      .map((line) => {
        const separator = line.indexOf('=');
        return [line.slice(0, separator), line.slice(separator + 1)];
      })
  );
}

function pinnedAndroidNdkMetadataLines(overrides = {}) {
  return readFileSync(
    join(projectRoot, 'third_party/libreoffice/revision.env'),
    'utf8'
  )
    .trimEnd()
    .split(/\r?\n/u)
    .filter((line) => line.startsWith('ANDROID_NDK_'))
    .map((line) => {
      const separator = line.indexOf('=');
      const key = line.slice(0, separator);
      return Object.hasOwn(overrides, key) ? `${key}=${overrides[key]}` : line;
    });
}

function pinnedAndroidPackagingMetadataLines(overrides = {}) {
  const pin = pinnedMetadata();
  return [
    'ANDROID_PACKAGING_PATCH_SET_SHA256',
    'ANDROID_PACKAGING_NDK_REVISION',
    'ANDROID_SOURCE_PROJECTION_PATCH_SET_SHA256',
    'ANDROID_SOURCE_PROJECTION_POSTIMAGES_SHA256',
  ].map(
    (key) =>
      `${key}=${Object.hasOwn(overrides, key) ? overrides[key] : pin[key]}`
  );
}

function write(path, contents = 'fixture') {
  mkdirSync(resolve(path, '..'), { recursive: true });
  writeFileSync(path, contents);
}

function writeCommonRuntime(root, extraMetadata = '') {
  const pin = pinnedMetadata();
  write(
    join(root, 'engine-metadata.env'),
    [
      `ENGINE_REPOSITORY=${pin.ENGINE_REPOSITORY}`,
      `ENGINE_REVISION=${pin.ENGINE_REVISION}`,
      `CURL_VERSION=${pin.CURL_VERSION}`,
      `SECURITY_PATCH_SHA256=${pin.SECURITY_PATCH_SHA256}`,
      extraMetadata,
      '',
    ].join('\n')
  );
  for (const name of [
    'COPYING.txt',
    'LICENSE.txt',
    'NOTICE.txt',
    'LICENSE.html',
  ]) {
    write(join(root, 'notices', `LibreOffice-${name}`), name);
  }
}

function writeSimulatorRuntimeFixture(root, overrides = {}) {
  const metadata = {
    IOS_COMPAT_PATCH_SHA256: pinnedMetadata().IOS_COMPAT_PATCH_SHA256,
    ENGINE_DEBUG_SYMBOLS: 'stripped',
    PLATFORM: 'ios-simulator-arm64',
    RUNTIME_VARIANT: 'ios-simulator-arm64',
    MACH_O_PLATFORM: 'IOSSIMULATOR',
    MINIMUM_OS: '15.0',
    SDK: '27.2',
    STATIC_INPUT_PLATFORM_REPORT_SHA256: 'a'.repeat(64),
    ...simulatorPathMapMetadata(),
    ...overrides,
  };
  writeCommonRuntime(
    root,
    Object.entries(metadata)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => `${key}=${value}`)
      .join('\n')
  );
  write(join(root, 'libraries/lib00001-fixture.a'), 'synthetic archive');
  write(
    join(root, 'ios-all-static-libs.list'),
    'libraries/lib00001-fixture.a\n'
  );
  writeIosSourceLinkFixture(root);
}

function runtimeBom(root) {
  return createRuntimeBom({
    platform: 'ios',
    runtimeDirectory: root,
    timestamp: '2026-08-11T00:00:00.000Z',
  });
}

test('Simulator runtime BOM carries its exact platform and provenance without relabelling source-link evidence', async (context) => {
  const root = mkdtempSync(join(tmpdir(), 'nitro-runtime-sbom-simulator-'));
  context.after(() => rmSync(root, { force: true, recursive: true }));
  writeSimulatorRuntimeFixture(root);
  const sourceLinkPath = join(root, 'source-link/ios-arm64.cdx.json');
  const sourceLinkBefore = readFileSync(sourceLinkPath);
  const first = await runtimeBom(root);
  assert.deepEqual(await runtimeBom(root), first);
  assert.equal(first.platformIdentity, 'ios-simulator-arm64');
  assert.match(
    first.bom.metadata.component['bom-ref'],
    /^runtime:libreoffice:ios-simulator-arm64:/u
  );
  assert.ok(
    first.bom.components.every((component) =>
      component['bom-ref'].startsWith('runtime-file:ios-simulator-arm64:')
    )
  );
  const properties = new Map(
    first.bom.metadata.component.properties.map(({ name, value }) => [
      name,
      value,
    ])
  );
  for (const [name, value] of [
    ['platform', 'ios-simulator-arm64'],
    ['ios-runtime-variant', 'ios-simulator-arm64'],
    ['ios-mach-o-platform', 'IOSSIMULATOR'],
    ['ios-minimum-os', '15.0'],
    ['ios-sdk-version', '27.2'],
    ['ios-static-input-platform-report-sha256', 'a'.repeat(64)],
    ['ios-source-link-platform-label', 'ios-arm64'],
    ...Object.entries(simulatorPathMapMetadata()).map(([key, value]) => [
      `ios-${key.toLowerCase().replace('ios_simulator_', '').replaceAll('_', '-')}`,
      value,
    ]),
  ]) {
    assert.equal(properties.get(`nitro-file-viewer:${name}`), value);
  }
  assert.deepEqual(readFileSync(sourceLinkPath), sourceLinkBefore);
});

test('explicit arm64 device identity retains the legacy device BOM platform', async (context) => {
  const root = mkdtempSync(join(tmpdir(), 'nitro-runtime-sbom-device-'));
  context.after(() => rmSync(root, { force: true, recursive: true }));
  writeSimulatorRuntimeFixture(root, {
    PLATFORM: 'ios-arm64',
    RUNTIME_VARIANT: 'ios-device-arm64',
    MACH_O_PLATFORM: 'IOS',
    MINIMUM_OS: undefined,
    SDK: undefined,
    STATIC_INPUT_PLATFORM_REPORT_SHA256: undefined,
    ...Object.fromEntries(
      Object.keys(simulatorPathMapMetadata()).map((key) => [key, undefined])
    ),
  });
  const result = await runtimeBom(root);
  assert.equal(result.platformIdentity, 'ios-arm64');
  assert.ok(
    !result.bom.metadata.component.properties.some(
      ({ name }) =>
        name === 'nitro-file-viewer:ios-static-input-platform-report-sha256'
    )
  );
});

test('runtime BOM rejects missing, mixed or malformed Simulator identity and provenance', async (context) => {
  const cases = [
    ['missing platform', { PLATFORM: undefined }, /PLATFORM/u],
    ['unknown platform', { PLATFORM: 'ios-simulator-x86_64' }, /PLATFORM/u],
    [
      'missing variant',
      { RUNTIME_VARIANT: undefined },
      /inconsistent device\/Simulator identity/u,
    ],
    [
      'device variant',
      { RUNTIME_VARIANT: 'ios-device-arm64' },
      /inconsistent device\/Simulator identity/u,
    ],
    [
      'missing Mach-O platform',
      { MACH_O_PLATFORM: undefined },
      /inconsistent device\/Simulator identity/u,
    ],
    [
      'device Mach-O platform',
      { MACH_O_PLATFORM: 'IOS' },
      /inconsistent device\/Simulator identity/u,
    ],
    [
      'missing minimum OS',
      { MINIMUM_OS: undefined },
      /pinned platform provenance/u,
    ],
    ['empty minimum OS', { MINIMUM_OS: '' }, /pinned platform provenance/u],
    ['wrong minimum OS', { MINIMUM_OS: '14.6' }, /invalid MINIMUM_OS/u],
    ['malformed minimum OS', { MINIMUM_OS: '15.0.0' }, /invalid MINIMUM_OS/u],
    ['missing SDK', { SDK: undefined }, /pinned platform provenance/u],
    ['empty SDK', { SDK: '' }, /pinned platform provenance/u],
    ['wrong SDK', { SDK: '25.0' }, /pinned platform provenance/u],
    ['malformed SDK', { SDK: '27.2.0' }, /pinned platform provenance/u],
    [
      'missing report',
      { STATIC_INPUT_PLATFORM_REPORT_SHA256: undefined },
      /pinned platform provenance/u,
    ],
    [
      'short report hash',
      { STATIC_INPUT_PLATFORM_REPORT_SHA256: 'a'.repeat(63) },
      /pinned platform provenance/u,
    ],
    [
      'nonhex report hash',
      { STATIC_INPUT_PLATFORM_REPORT_SHA256: 'g'.repeat(64) },
      /pinned platform provenance/u,
    ],
    [
      'uppercase report hash',
      { STATIC_INPUT_PLATFORM_REPORT_SHA256: 'A'.repeat(64) },
      /pinned platform provenance/u,
    ],
    [
      'device platform with Simulator fields',
      { PLATFORM: 'ios-arm64' },
      /inconsistent device\/Simulator identity/u,
    ],
    [
      'device pair with Simulator report',
      {
        PLATFORM: 'ios-arm64',
        RUNTIME_VARIANT: 'ios-device-arm64',
        MACH_O_PLATFORM: 'IOS',
      },
      /must not declare Simulator report/u,
    ],
    [
      'invalid debug-symbol policy',
      { ENGINE_DEBUG_SYMBOLS: 'unknown' },
      /invalid ENGINE_DEBUG_SYMBOLS/u,
    ],
    [
      'device pair with Simulator path-map provenance',
      {
        PLATFORM: 'ios-arm64',
        RUNTIME_VARIANT: 'ios-device-arm64',
        MACH_O_PLATFORM: 'IOS',
        STATIC_INPUT_PLATFORM_REPORT_SHA256: undefined,
      },
      /device runtime must not declare Simulator path-map provenance/u,
    ],
    [
      'stale compatibility pin',
      { IOS_COMPAT_PATCH_SHA256: '0'.repeat(64) },
      /compatibility patch does not match/u,
    ],
    ...Object.keys(simulatorPathMapMetadata()).flatMap((key) => [
      [
        `missing ${key}`,
        { [key]: undefined },
        /Simulator path-map provenance mismatch/u,
      ],
      [
        `stale ${key}`,
        { [key]: '0'.repeat(64) },
        /Simulator path-map provenance mismatch/u,
      ],
    ]),
  ];
  for (const [name, overrides, expectedError] of cases) {
    await context.test(name, async (fixture) => {
      const root = mkdtempSync(
        join(tmpdir(), 'nitro-runtime-sbom-invalid-ios-')
      );
      fixture.after(() => rmSync(root, { force: true, recursive: true }));
      writeSimulatorRuntimeFixture(root, overrides);
      await assert.rejects(runtimeBom(root), expectedError);
    });
  }
});

test('Simulator support preserves exact inventory and source-link content validation', async (context) => {
  for (const mutation of [
    'unlisted archive',
    'changed linked archive',
    'missing notice',
  ]) {
    await context.test(mutation, async (fixture) => {
      const root = mkdtempSync(
        join(tmpdir(), 'nitro-runtime-sbom-ios-integrity-')
      );
      fixture.after(() => rmSync(root, { force: true, recursive: true }));
      writeSimulatorRuntimeFixture(root);
      if (mutation === 'unlisted archive') {
        write(join(root, 'libraries/unlisted.a'), 'unlisted');
      } else if (mutation === 'changed linked archive') {
        write(
          join(root, 'libraries/lib00001-fixture.a'),
          'changed after source-link proof'
        );
      } else {
        rmSync(join(root, 'notices/LibreOffice-NOTICE.txt'));
      }
      await assert.rejects(runtimeBom(root));
    });
  }
});

test('runtime SBOM inventories and hashes every iOS file deterministically', async (context) => {
  const root = mkdtempSync(join(tmpdir(), 'nitro-runtime-sbom-ios-'));
  context.after(() => rmSync(root, { force: true, recursive: true }));
  writeCommonRuntime(
    root,
    [
      `IOS_COMPAT_PATCH_SHA256=${pinnedMetadata().IOS_COMPAT_PATCH_SHA256}`,
      'ENGINE_DEBUG_SYMBOLS=stripped',
      'PLATFORM=ios-arm64',
    ].join('\n')
  );
  const library = join(root, 'libraries', 'lib00001-fixture.a');
  write(library, 'archive');
  write(join(root, 'resources', 'share', 'registry', 'main.xcd'), 'registry');
  write(join(root, 'resources', 'share', 'fonts', 'fixture.ttf'), 'font');
  write(
    join(root, 'ios-all-static-libs.list'),
    'libraries/lib00001-fixture.a\n'
  );
  writeIosSourceLinkFixture(root);

  const first = await createRuntimeBom({
    platform: 'ios',
    runtimeDirectory: root,
    timestamp: '2026-08-11T00:00:00.000Z',
  });
  const second = await createRuntimeBom({
    platform: 'ios',
    runtimeDirectory: root,
    timestamp: '2026-08-11T00:00:00.000Z',
  });
  assert.deepEqual(second, first);
  assert.equal(first.fileCount, 10);
  assert.match(first.treeDigest, /^[a-f0-9]{64}$/u);
  assert.equal(first.bom.specVersion, '1.6');
  assert.equal(
    first.bom.metadata.component.properties.find(
      (property) =>
        property.name === 'nitro-file-viewer:file-inventory-completeness'
    ).value,
    'complete'
  );
  assert.equal(
    first.bom.metadata.component.properties.find(
      (property) =>
        property.name === 'nitro-file-viewer:ios-compatibility-patch-sha256'
    ).value,
    pinnedMetadata().IOS_COMPAT_PATCH_SHA256
  );
  const categories = new Map(
    first.bom.components.map((component) => [
      component.name,
      component.properties.find(
        (property) => property.name === 'nitro-file-viewer:artifact-category'
      ).value,
    ])
  );
  assert.equal(categories.get('libraries/lib00001-fixture.a'), 'native-binary');
  assert.equal(categories.get('resources/share/fonts/fixture.ttf'), 'font');
  assert.equal(
    categories.get('resources/share/registry/main.xcd'),
    'filter-or-service-registry'
  );
  assert.equal(
    categories.get('source-link/ios-arm64.cdx.json'),
    'source-link-sbom'
  );
});

test('runtime SBOM validates Android ABI metadata and packaged attestation', async (context) => {
  const root = mkdtempSync(join(tmpdir(), 'nitro-runtime-sbom-android-'));
  context.after(() => rmSync(root, { force: true, recursive: true }));
  writeCommonRuntime(root);
  writeFileSync(
    join(root, 'engine-metadata.env'),
    `${readFileSync(join(root, 'engine-metadata.env'), 'utf8').trimEnd()}\nANDROID_COMPAT_PATCH_SHA256=${pinnedMetadata().ANDROID_COMPAT_PATCH_SHA256}\n${pinnedAndroidPackagingMetadataLines().join('\n')}\n`
  );
  const metadata = readFileSync(join(root, 'engine-metadata.env'));
  write(join(root, 'assets/nitro-file-viewer/engine-metadata.env'), metadata);
  write(join(root, 'assets/share/registry/main.xcd'), 'registry');
  write(join(root, 'jniLibs/arm64-v8a/liblo-native-code.so'), 'elf');
  write(
    join(root, 'abis/arm64-v8a.env'),
    [
      `ENGINE_REVISION=${pinnedMetadata().ENGINE_REVISION}`,
      `CURL_VERSION=${pinnedMetadata().CURL_VERSION}`,
      `SECURITY_PATCH_SHA256=${pinnedMetadata().SECURITY_PATCH_SHA256}`,
      `ANDROID_COMPAT_PATCH_SHA256=${pinnedMetadata().ANDROID_COMPAT_PATCH_SHA256}`,
      ...pinnedAndroidPackagingMetadataLines(),
      'ANDROID_ABI=arm64-v8a',
      ...pinnedAndroidNdkMetadataLines(),
      '',
    ].join('\n')
  );
  writeSourceLinkFixture(root, 'arm64-v8a');

  const result = await createRuntimeBom({
    platform: 'android',
    runtimeDirectory: root,
    timestamp: '2026-08-11T00:00:00.000Z',
  });
  assert.equal(result.platformIdentity, 'android-arm64-v8a');
  assert.equal(
    result.bom.metadata.component.properties.find(
      (property) => property.name === 'nitro-file-viewer:android-ndk-revision'
    ).value,
    '27.1.12297006'
  );
  assert.equal(
    result.bom.metadata.component.properties.find(
      (property) =>
        property.name === 'nitro-file-viewer:android-ndk-archive-sha256'
    ).value,
    '33e16af1a6bbabe12cad54b2117085c07eab7e4fa67cdd831805f0e94fd826c1'
  );
  assert.equal(
    result.bom.metadata.component.properties.find(
      (property) =>
        property.name === 'nitro-file-viewer:android-compat-patch-sha256'
    ).value,
    pinnedMetadata().ANDROID_COMPAT_PATCH_SHA256
  );
  assert.equal(
    result.bom.metadata.component.properties.find(
      (property) =>
        property.name === 'nitro-file-viewer:android-packaging-patch-set-sha256'
    ).value,
    pinnedMetadata().ANDROID_PACKAGING_PATCH_SET_SHA256
  );
  assert.equal(
    result.bom.metadata.component.properties.find(
      (property) =>
        property.name === 'nitro-file-viewer:android-packaging-ndk-revision'
    ).value,
    pinnedMetadata().ANDROID_NDK_REVISION
  );
  assert.ok(
    result.bom.components.some(
      (component) =>
        component.name === 'jniLibs/arm64-v8a/liblo-native-code.so' &&
        component.properties.some(
          (property) =>
            property.name === 'nitro-file-viewer:artifact-category' &&
            property.value === 'native-binary'
        )
    )
  );

  const metadataPath = join(root, 'engine-metadata.env');
  const validMetadata = readFileSync(metadataPath, 'utf8');
  const missingPackagingPatch = validMetadata.replace(
    /^ANDROID_PACKAGING_PATCH_SET_SHA256=.*\n/mu,
    ''
  );
  writeFileSync(metadataPath, missingPackagingPatch);
  write(
    join(root, 'assets/nitro-file-viewer/engine-metadata.env'),
    missingPackagingPatch
  );
  await assert.rejects(
    createRuntimeBom({
      platform: 'android',
      runtimeDirectory: root,
      timestamp: '2026-08-11T00:00:00.000Z',
    }),
    /ANDROID_PACKAGING_PATCH_SET_SHA256 does not match revision\.env/u
  );
  writeFileSync(metadataPath, validMetadata);
  write(
    join(root, 'assets/nitro-file-viewer/engine-metadata.env'),
    validMetadata
  );
  const abiPath = join(root, 'abis/arm64-v8a.env');
  writeFileSync(
    abiPath,
    readFileSync(abiPath, 'utf8').replace(
      /^ANDROID_PACKAGING_NDK_REVISION=.*$/mu,
      'ANDROID_PACKAGING_NDK_REVISION=29.0.14206865'
    )
  );
  await assert.rejects(
    createRuntimeBom({
      platform: 'android',
      runtimeDirectory: root,
      timestamp: '2026-08-11T00:00:00.000Z',
    }),
    /ANDROID_PACKAGING_NDK_REVISION does not match revision\.env/u
  );
});

test('runtime SBOM rejects stale or mixed Android NDK provenance', async (context) => {
  const root = mkdtempSync(join(tmpdir(), 'nitro-runtime-sbom-android-ndk-'));
  context.after(() => rmSync(root, { force: true, recursive: true }));
  writeCommonRuntime(root);
  writeFileSync(
    join(root, 'engine-metadata.env'),
    `${readFileSync(join(root, 'engine-metadata.env'), 'utf8').trimEnd()}\nANDROID_COMPAT_PATCH_SHA256=${pinnedMetadata().ANDROID_COMPAT_PATCH_SHA256}\n${pinnedAndroidPackagingMetadataLines().join('\n')}\n`
  );
  const metadata = readFileSync(join(root, 'engine-metadata.env'));
  write(join(root, 'assets/nitro-file-viewer/engine-metadata.env'), metadata);
  write(join(root, 'jniLibs/arm64-v8a/liblo-native-code.so'), 'elf');
  write(
    join(root, 'abis/arm64-v8a.env'),
    [
      `ENGINE_REVISION=${pinnedMetadata().ENGINE_REVISION}`,
      `CURL_VERSION=${pinnedMetadata().CURL_VERSION}`,
      `SECURITY_PATCH_SHA256=${pinnedMetadata().SECURITY_PATCH_SHA256}`,
      `ANDROID_COMPAT_PATCH_SHA256=${pinnedMetadata().ANDROID_COMPAT_PATCH_SHA256}`,
      ...pinnedAndroidPackagingMetadataLines(),
      'ANDROID_ABI=arm64-v8a',
      ...pinnedAndroidNdkMetadataLines({
        ANDROID_NDK_REVISION: '29.0.14206865',
      }),
      '',
    ].join('\n')
  );

  await assert.rejects(
    createRuntimeBom({
      platform: 'android',
      runtimeDirectory: root,
      timestamp: '2026-08-11T00:00:00.000Z',
    }),
    /ANDROID_NDK_REVISION does not match/u
  );

  write(
    join(root, 'abis/arm64-v8a.env'),
    [
      `ENGINE_REVISION=${pinnedMetadata().ENGINE_REVISION}`,
      `CURL_VERSION=${pinnedMetadata().CURL_VERSION}`,
      `SECURITY_PATCH_SHA256=${pinnedMetadata().SECURITY_PATCH_SHA256}`,
      `ANDROID_COMPAT_PATCH_SHA256=${pinnedMetadata().ANDROID_COMPAT_PATCH_SHA256}`,
      ...pinnedAndroidPackagingMetadataLines(),
      'ANDROID_ABI=arm64-v8a',
      ...pinnedAndroidNdkMetadataLines({
        ANDROID_NDK_ARCHIVE_SHA256: '0'.repeat(64),
      }),
      '',
    ].join('\n')
  );
  await assert.rejects(
    createRuntimeBom({
      platform: 'android',
      runtimeDirectory: root,
      timestamp: '2026-08-11T00:00:00.000Z',
    }),
    /ANDROID_NDK_ARCHIVE_SHA256 does not match/u
  );
});

test('runtime SBOM rejects stale engine metadata', async (context) => {
  const root = mkdtempSync(join(tmpdir(), 'nitro-runtime-sbom-stale-'));
  context.after(() => rmSync(root, { force: true, recursive: true }));
  writeCommonRuntime(root, 'ENGINE_DEBUG_SYMBOLS=stripped\nPLATFORM=ios-arm64');
  const metadataPath = join(root, 'engine-metadata.env');
  writeFileSync(
    metadataPath,
    readFileSync(metadataPath, 'utf8').replace(
      /^ENGINE_REVISION=.*$/mu,
      'ENGINE_REVISION=0000000000000000000000000000000000000000'
    )
  );
  await assert.rejects(
    createRuntimeBom({
      platform: 'ios',
      runtimeDirectory: root,
      timestamp: '2026-08-11T00:00:00.000Z',
    }),
    /does not match revision\.env/u
  );
});
