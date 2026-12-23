import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { gzipSync } from 'node:zlib';

import { verifyNpmStagingEvidence } from '../scripts/verify-npm-staging-evidence.mjs';

const reactNativePeerRange = '>=0.82.1 <0.88.0';
const legacyStaging = {
  runner: { os: 'linux', architecture: 'x64' },
  toolchain: { node: 'v24.13.0', npm: '11.6.2', corepack: '0.34.5' },
};

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function tarOctal(value, length) {
  return `${value.toString(8).padStart(length - 1, '0')}\0`;
}

function createTar(path, content) {
  const body = Buffer.from(content);
  const header = Buffer.alloc(512);
  header.write(path, 0, 100, 'utf8');
  header.write(tarOctal(0o644, 8), 100, 8, 'ascii');
  header.write(tarOctal(0, 8), 108, 8, 'ascii');
  header.write(tarOctal(0, 8), 116, 8, 'ascii');
  header.write(tarOctal(body.length, 12), 124, 12, 'ascii');
  header.write(tarOctal(0, 12), 136, 12, 'ascii');
  header.fill(32, 148, 156);
  header[156] = '0'.charCodeAt(0);
  header.write('ustar\0', 257, 6, 'ascii');
  header.write('00', 263, 2, 'ascii');
  const checksum = header.reduce((total, byte) => total + byte, 0);
  header.write(`${checksum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii');
  const padding = Buffer.alloc(
    Math.ceil(body.length / 512) * 512 - body.length
  );
  return gzipSync(Buffer.concat([header, body, padding, Buffer.alloc(1024)]), {
    level: 9,
  });
}

function write(root, path, bytes) {
  const destination = join(root, path);
  mkdirSync(dirname(destination), { recursive: true });
  writeFileSync(destination, bytes);
  return destination;
}

function fixture(
  root,
  {
    release = '1.0.1',
    runner = { os: 'darwin', architecture: 'arm64' },
    toolchain = { node: 'v24.22.3', npm: '11.19.1', corepack: '0.36.0' },
    reactNativePeer = reactNativePeerRange,
    github,
  } = {}
) {
  const sourceSha = 'a'.repeat(40);
  const archiveName = `react-native-nitro-file-viewer-${release}.tgz`;
  const tarball = createTar(
    'package/package.json',
    `${JSON.stringify({
      name: 'react-native-nitro-file-viewer',
      peerDependencies: {
        'react': '*',
        'react-native': reactNativePeer,
        'react-native-nitro-modules':
          release === '1.0.1' ? '0.37.1' : '^0.36.5',
      },
      publishConfig: { access: 'public' },
      version: release,
    })}\n`
  );
  const tarballSha256 = sha256(tarball);
  write(root, `run-a/${archiveName}`, tarball);
  write(root, `run-b/${archiveName}`, tarball);

  const sbomName = `${archiveName}.cdx.json`;
  const sbom = Buffer.from(
    `${JSON.stringify({
      metadata: {
        component: {
          hashes: [{ alg: 'SHA-256', content: tarballSha256 }],
          name: 'react-native-nitro-file-viewer',
          version: release,
        },
      },
    })}\n`
  );
  write(root, sbomName, sbom);
  const provenance = Buffer.from(
    `${JSON.stringify(
      {
        schemaVersion: 1,
        release,
        status: 'staged, unpublished',
        publicationApproved: false,
        source: { commitSha: sourceSha, sourceDateEpoch: 1786358179 },
        runner,
        toolchain,
        tarball: {
          name: archiveName,
          bytes: tarball.length,
          sha256: tarballSha256,
          independentRuns: 2,
          byteIdentical: true,
        },
        sbom: {
          name: sbomName,
          bytes: sbom.length,
          sha256: sha256(sbom),
          boundTarballSha256: tarballSha256,
        },
        github: {
          repository: 'Bowlerr/react-native-nitro-file-viewer',
          runId: '1',
          runAttempt: '1',
          workflowRef:
            'Bowlerr/react-native-nitro-file-viewer/.github/workflows/stage-npm-release-candidate.yml@refs/heads/main',
          ...github,
        },
      },
      null,
      2
    )}\n`
  );
  write(root, 'provenance.json', provenance);
  const sums = [
    [sha256(tarball), `run-a/${archiveName}`],
    [sha256(tarball), `run-b/${archiveName}`],
    [sha256(sbom), sbomName],
    [sha256(provenance), 'provenance.json'],
  ]
    .map(([digest, path]) => `${digest}  ${path}\n`)
    .join('');
  write(root, 'SHA256SUMS', sums);
  return { archiveName, sourceSha, tarballSha256 };
}

test('1.0.1 staging rejects a different repository, workflow, branch or run identity even with matching checksums', (t) => {
  for (const [field, value] of [
    ['repository', 'another/repository'],
    [
      'workflowRef',
      'Bowlerr/react-native-nitro-file-viewer/.github/workflows/ci.yml@refs/heads/main',
    ],
    [
      'workflowRef',
      'Bowlerr/react-native-nitro-file-viewer/.github/workflows/stage-npm-release-candidate.yml@refs/heads/review',
    ],
    ['runId', '0'],
    ['runAttempt', '1.5'],
    ['runAttempt', 1],
  ]) {
    const root = mkdtempSync(join(tmpdir(), 'nfv-stage-origin-'));
    t.after(() => rmSync(root, { force: true, recursive: true }));
    const expected = fixture(root, { github: { [field]: value } });
    assert.deepEqual(
      verifyNpmStagingEvidence({
        evidenceRoot: root,
        expectedSha256: expected.tarballSha256,
        expectedSourceSha: expected.sourceSha,
      }),
      [`provenance GitHub ${field} is invalid`]
    );
  }
});

for (const release of ['1.0.0-rc.1', '1.0.0', '1.0.1']) {
  test(`npm staging binds ${release} to its exact runner and toolchain`, (t) => {
    const verify = (environment) => {
      const root = mkdtempSync(join(tmpdir(), 'nfv-npm-stage-'));
      t.after(() => rmSync(root, { force: true, recursive: true }));
      const expected = fixture(root, { release, ...environment });
      return verifyNpmStagingEvidence({
        evidenceRoot: root,
        expectedSha256: expected.tarballSha256,
        expectedSourceSha: expected.sourceSha,
      });
    };
    const current = release === '1.0.1';
    assert.deepEqual(verify(current ? {} : legacyStaging), []);
    const errors = verify(current ? legacyStaging : {}).join('\n');
    assert.match(errors, /provenance runner must be/u);
    assert.match(errors, /provenance toolchain does not match/u);
  });
}

test('npm staging verifier rejects an unconfigured release', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'nfv-npm-stage-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const expected = fixture(root, { release: '1.0.2' });
  assert.deepEqual(
    verifyNpmStagingEvidence({
      evidenceRoot: root,
      expectedSha256: expected.tarballSha256,
      expectedSourceSha: expected.sourceSha,
    }),
    ['provenance release is invalid']
  );
});

test('npm staging verifier rejects a widened React Native peer range', () => {
  const root = mkdtempSync(join(tmpdir(), 'nfv-npm-stage-peer-range-'));
  try {
    const expected = fixture(root, { reactNativePeer: '>=0.82.1' });
    const errors = verifyNpmStagingEvidence({
      evidenceRoot: root,
      expectedSha256: expected.tarballSha256,
      expectedSourceSha: expected.sourceSha,
    }).join('\n');
    assert.match(
      errors,
      /peerDependencies\.react-native must equal >=0\.82\.1 <0\.88\.0/u
    );
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('npm staging verifier rejects tarball and SBOM tampering', () => {
  const root = mkdtempSync(join(tmpdir(), 'nfv-npm-stage-tamper-'));
  try {
    const expected = fixture(root);
    write(root, `run-b/${expected.archiveName}`, 'tampered');
    write(root, `${expected.archiveName}.cdx.json`, '{}\n');
    const errors = verifyNpmStagingEvidence({
      evidenceRoot: root,
      expectedSha256: expected.tarballSha256,
      expectedSourceSha: expected.sourceSha,
    }).join('\n');
    assert.match(
      errors,
      /run-b.+does not match SHA256SUMS|not byte-identical/u
    );
    assert.match(errors, /cdx\.json does not match SHA256SUMS|SBOM digest/u);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test('npm staging verifier rejects extra files and premature approval', () => {
  const root = mkdtempSync(join(tmpdir(), 'nfv-npm-stage-extra-'));
  try {
    const expected = fixture(root);
    write(root, 'unexpected.txt', 'unexpected');
    const provenancePath = join(root, 'provenance.json');
    const provenance = JSON.parse(readFileSync(provenancePath, 'utf8'));
    provenance.publicationApproved = true;
    writeFileSync(provenancePath, `${JSON.stringify(provenance, null, 2)}\n`);
    const errors = verifyNpmStagingEvidence({
      evidenceRoot: root,
      expectedSha256: expected.tarballSha256,
    }).join('\n');
    assert.match(errors, /publicationApproved to false/u);
    assert.match(errors, /evidence inventory is not exact/u);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test(
  'npm staging verifier rejects symlinks and a mismatched source commit',
  { skip: process.platform === 'win32' },
  () => {
    const root = mkdtempSync(join(tmpdir(), 'nfv-npm-stage-link-'));
    try {
      const expected = fixture(root);
      write(root, 'outside.bin', 'outside');
      symlinkSync('../outside.bin', join(root, 'run-a', 'link.bin'));
      const errors = verifyNpmStagingEvidence({
        evidenceRoot: root,
        expectedSha256: expected.tarballSha256,
        expectedSourceSha: 'b'.repeat(40),
      }).join('\n');
      assert.match(errors, /symbolic link/u);
      assert.match(errors, /does not match the expected commit/u);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  }
);
