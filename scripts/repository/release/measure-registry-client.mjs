#!/usr/bin/env node
import { mkdir, realpath, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  MAXIMUM_NPM_PACKAGE_BYTES,
  REQUIRED_SIZE_CATEGORIES,
  measureArtifact,
} from '../../verify-release-size-ceilings.mjs';

export async function measureRegistryClient(root, client) {
  if (client !== 'npm' && client !== 'yarn') {
    throw new Error('Choose npm or yarn');
  }
  const directory = await realpath(root);
  const android = `${client}/android/app/build/outputs`;
  const ios = `${client}-derived/Build/Products/Release-iphoneos/NitroFileViewerExample.app`;
  const paths = {
    'npm-package': 'candidate/react-native-nitro-file-viewer-1.0.1.tgz',
    'android-runtime-aar':
      'candidate/maven/io/github/bowlerr/nitro-file-viewer-libreoffice-runtime/1.0.1/nitro-file-viewer-libreoffice-runtime-1.0.1.aar',
    'android-release-apk': `${android}/apk/release/app-release-unsigned.apk`,
    'android-release-aab': `${android}/bundle/release/app-release.aab`,
    'ios-runtime-archive':
      'candidate/ios/NitroFileViewerLibreOfficeRuntime-1.0.1.zip',
    'ios-app-bundle': ios,
    'ios-release-executable': `${ios}/NitroFileViewerExample`,
    'javascript-bundle': `${ios}/main.jsbundle`,
    'dependency-lockfile':
      client === 'npm' ? 'npm/package-lock.json' : 'yarn/yarn.lock',
  };

  // Check the whole layout before hashing large archives. A previous
  // measurement document cannot stand in for any missing build product.
  for (const path of Object.values(paths)) {
    const input = join(directory, path);
    if ((await realpath(input)) !== input) {
      throw new Error(`Symbolic link in input path: ${path}`);
    }
  }

  const artifacts = [];
  for (const category of REQUIRED_SIZE_CATEGORIES) {
    const item = {
      id: category,
      category,
      path: paths[category],
      measurement: category === 'ios-app-bundle' ? 'tree' : 'file',
    };
    const measured = await measureArtifact(item, directory);
    if (measured.bytes === 0) throw new Error(`Empty input: ${category}`);
    if (
      category === 'npm-package' &&
      measured.bytes > MAXIMUM_NPM_PACKAGE_BYTES
    ) {
      throw new Error('npm package exceeds 576 KiB');
    }
    artifacts.push({ ...item, ...measured });
  }

  return {
    candidate: {
      schemaVersion: 1,
      release: '1.0.1',
      generatedAt: new Date().toISOString(),
      artifacts,
    },
    proposal: {
      schemaVersion: 1,
      release: '1.0.1',
      acceptance: {
        state: 'pending',
        acceptedBy: null,
        acceptedAt: null,
        evidenceSha256: null,
      },
      maximumGrowthBasisPoints: 0,
      artifacts: artifacts.map(({ id, category, bytes, sha256 }) => ({
        id,
        category,
        bytes,
        sha256,
        maximumBytes: bytes,
      })),
    },
  };
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const [root, client, output] = process.argv.slice(2);
  if (process.argv.length !== 5) {
    throw new Error(
      'Usage: measure-registry-client.mjs ROOT npm|yarn NEW_DIRECTORY'
    );
  }
  const { candidate, proposal } = await measureRegistryClient(root, client);
  await mkdir(output);
  for (const [name, value] of Object.entries({ candidate, proposal })) {
    await writeFile(
      join(output, `${name}.json`),
      JSON.stringify(value, null, 2) + '\n',
      {
        flag: 'wx',
      }
    );
  }
  console.log(
    'Measured nine inputs. Proposal pending owner review and signature.'
  );
}
