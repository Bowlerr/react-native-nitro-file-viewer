import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import test from 'node:test';

import { createLicenseReviewInventory } from '../scripts/create-license-review-inventory.mjs';

function componentProperties(values) {
  return Object.entries(values).map(([name, value]) => ({ name, value }));
}

function fixture(platform, unmapped = '0') {
  const sourceRef = 'source-archive:library:' + 'a'.repeat(64);
  const fontRef = 'source-archive:font:' + 'b'.repeat(64);
  const runtimeFontRef = `runtime-font:${platform}:font.ttf`;
  const document = {
    bomFormat: 'CycloneDX',
    specVersion: '1.6',
    metadata: {
      component: {
        'bom-ref': `root:${platform}`,
        'hashes': [{ alg: 'SHA-256', content: 'c'.repeat(64) }],
        'properties': componentProperties({
          'nitro-file-viewer:platform': platform,
          'nitro-file-viewer:link-input-count': '1',
          'nitro-file-viewer:packaged-font-count': '1',
          'nitro-file-viewer:unmapped-link-input-count': unmapped,
        }),
      },
    },
    components: [
      {
        'type': 'library',
        'bom-ref': sourceRef,
        'name': 'library',
        'version': '1.0.0',
        'hashes': [{ alg: 'SHA-256', content: 'a'.repeat(64) }],
        'licenses': [{ license: { id: 'MIT' } }],
        'properties': componentProperties({
          'nitro-file-viewer:link-status': 'linked',
          'nitro-file-viewer:distribution-status': 'linked-code',
          'nitro-file-viewer:source-archive': 'library.tar.xz',
        }),
      },
      {
        'type': 'library',
        'bom-ref': fontRef,
        'name': 'font',
        'version': '2.0.0',
        'hashes': [{ alg: 'SHA-256', content: 'b'.repeat(64) }],
        'properties': componentProperties({
          'nitro-file-viewer:link-status': 'not-linked',
          'nitro-file-viewer:distribution-status': 'packaged-resource',
          'nitro-file-viewer:source-archive': 'font.zip',
        }),
      },
      {
        'type': 'file',
        'bom-ref': runtimeFontRef,
        'name': 'resources/fonts/font.ttf',
      },
      {
        'type': 'library',
        'bom-ref': 'source-archive:build-only:' + 'd'.repeat(64),
        'name': 'build-only',
        'version': '3.0.0',
        'properties': componentProperties({
          'nitro-file-viewer:link-status': 'not-linked',
          'nitro-file-viewer:distribution-status': 'build-only',
        }),
      },
    ],
    dependencies: [
      { ref: `root:${platform}`, dependsOn: [sourceRef, runtimeFontRef] },
      { ref: runtimeFontRef, dependsOn: [fontRef] },
      { ref: sourceRef, dependsOn: [] },
      { ref: fontRef, dependsOn: [] },
    ],
  };
  const bytes = Buffer.from(`${JSON.stringify(document)}\n`);
  return { bytes, document, name: `${platform}.cdx.json` };
}

test('licence inventory deduplicates sources and preserves missing-review status', () => {
  const inventory = createLicenseReviewInventory({
    inputs: [fixture('android-arm64-v8a'), fixture('ios-arm64')],
    timestamp: '2026-08-20T00:00:00.000Z',
  });
  assert.equal(inventory.legalApproval, false);
  assert.equal(inventory.licenseConclusionsAssignedByTool, false);
  assert.equal(inventory.summary.platformCount, 2);
  assert.equal(inventory.summary.uniqueDistributedSourceCount, 2);
  assert.equal(inventory.summary.uniqueSourcesWithDeclaredLicense, 1);
  assert.equal(inventory.summary.uniqueSourcesMissingLicenseExpression, 1);
  assert.deepEqual(inventory.uniqueSources[0].platforms, [
    'android-arm64-v8a',
    'ios-arm64',
  ]);
  assert.equal(
    inventory.uniqueSources.find((source) => source.name === 'font')
      .reviewStatus,
    'missing-license-expression'
  );
  assert.equal(
    inventory.platforms[0].sources.find((source) => source.name === 'font')
      .runtimeDependents[0],
    'resources/fonts/font.ttf'
  );
  assert.equal(
    inventory.uniqueSources.some((source) => source.name === 'build-only'),
    false
  );
});

test('licence inventory rejects any unmapped final linker input', () => {
  assert.throws(
    () =>
      createLicenseReviewInventory({
        inputs: [fixture('ios-arm64', '1')],
        timestamp: '2026-08-20T00:00:00.000Z',
      }),
    /does not prove zero unmapped link inputs/u
  );
});

test('licence inventory rejects duplicate platforms and malformed SBOMs', () => {
  assert.throws(
    () =>
      createLicenseReviewInventory({
        inputs: [fixture('ios-arm64'), fixture('ios-arm64')],
        timestamp: '2026-08-20T00:00:00.000Z',
      }),
    /platforms must be unique/u
  );
  const malformed = fixture('ios-arm64');
  delete malformed.document.dependencies;
  assert.throws(
    () =>
      createLicenseReviewInventory({
        inputs: [malformed],
        timestamp: '2026-08-20T00:00:00.000Z',
      }),
    /not a complete CycloneDX 1\.6/u
  );
});

test('licence inventory rejects incomplete distributed-source identity', () => {
  for (const field of ['name', 'version', 'hashes']) {
    const incomplete = fixture('ios-arm64');
    delete incomplete.document.components[0][field];
    assert.throws(
      () =>
        createLicenseReviewInventory({
          inputs: [incomplete],
          timestamp: '2026-08-20T00:00:00.000Z',
        }),
      /distributed source .* has no/u
    );
  }

  const missingArchive = fixture('ios-arm64');
  missingArchive.document.components[0].properties =
    missingArchive.document.components[0].properties.filter(
      (property) => property.name !== 'nitro-file-viewer:source-archive'
    );
  const weakIdentity = createLicenseReviewInventory({
    inputs: [missingArchive],
    timestamp: '2026-08-20T00:00:00.000Z',
  });
  assert.equal(
    weakIdentity.platforms[0].sources.find(
      (candidate) => candidate.name === 'library'
    ).sourceIdentityStatus,
    'name-version-only'
  );
  assert.equal(weakIdentity.summary.uniqueSourcesMissingImmutableProvenance, 1);
});

test('licence inventory accepts an immutable VCS source identity', () => {
  const vcsSource = fixture('ios-arm64');
  const source = vcsSource.document.components[0];
  delete source.hashes;
  source.properties = source.properties.filter(
    (property) => property.name !== 'nitro-file-viewer:source-archive'
  );
  source.externalReferences = [
    {
      type: 'vcs',
      url: `https://example.invalid/source#${'e'.repeat(40)}`,
    },
  ];

  const inventory = createLicenseReviewInventory({
    inputs: [vcsSource],
    timestamp: '2026-08-20T00:00:00.000Z',
  });
  assert.deepEqual(
    inventory.platforms[0].sources.find(
      (candidate) => candidate.name === 'library'
    ).sourceVcsReferences,
    [`https://example.invalid/source#${'e'.repeat(40)}`]
  );
  assert.deepEqual(
    inventory.uniqueSources.find((candidate) => candidate.name === 'library')
      .sourceVcsReferences,
    [`https://example.invalid/source#${'e'.repeat(40)}`]
  );
  assert.equal(
    inventory.uniqueSources.find((candidate) => candidate.name === 'library')
      .sourceIdentityStatuses[0],
    'immutable-vcs'
  );
});

test('licence inventory rejects dangling or duplicate dependency entries', () => {
  const dangling = fixture('ios-arm64');
  dangling.document.dependencies[0].dependsOn.push('unknown:source');
  assert.throws(
    () =>
      createLicenseReviewInventory({
        inputs: [dangling],
        timestamp: '2026-08-20T00:00:00.000Z',
      }),
    /references unknown component unknown:source/u
  );

  const duplicate = fixture('ios-arm64');
  duplicate.document.dependencies.push({
    ref: duplicate.document.dependencies[0].ref,
    dependsOn: [],
  });
  assert.throws(
    () =>
      createLicenseReviewInventory({
        inputs: [duplicate],
        timestamp: '2026-08-20T00:00:00.000Z',
      }),
    /duplicate dependency entry/u
  );
});

test('licence inventory requires declared counts and graph consumers', () => {
  const missingCount = fixture('ios-arm64');
  missingCount.document.metadata.component.properties =
    missingCount.document.metadata.component.properties.filter(
      (property) => property.name !== 'nitro-file-viewer:link-input-count'
    );
  assert.throws(
    () =>
      createLicenseReviewInventory({
        inputs: [missingCount],
        timestamp: '2026-08-20T00:00:00.000Z',
      }),
    /does not declare a valid nitro-file-viewer:link-input-count/u
  );

  const orphan = fixture('ios-arm64');
  orphan.document.dependencies[0].dependsOn =
    orphan.document.dependencies[0].dependsOn.filter(
      (reference) => !reference.startsWith('source-archive:library:')
    );
  assert.throws(
    () =>
      createLicenseReviewInventory({
        inputs: [orphan],
        timestamp: '2026-08-20T00:00:00.000Z',
      }),
    /has no dependency-graph consumer/u
  );
});
