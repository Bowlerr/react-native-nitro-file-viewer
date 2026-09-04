#!/usr/bin/env node

import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createRuntimeBom } from './generate-runtime-sbom.mjs';

const scriptPath = fileURLToPath(import.meta.url);
const projectRoot = dirname(dirname(dirname(scriptPath)));

function readEnvironmentFile(path) {
  const values = {};
  for (const rawLine of readFileSync(path, 'utf8').split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const separator = line.indexOf('=');
    if (separator <= 0) throw new Error(`invalid metadata line in ${path}`);
    const key = line.slice(0, separator);
    if (Object.hasOwn(values, key)) {
      throw new Error(`duplicate metadata key ${key} in ${path}`);
    }
    values[key] = line.slice(separator + 1);
  }
  return values;
}

function parseArguments(arguments_) {
  const values = {};
  for (let index = 0; index < arguments_.length; index += 2) {
    const key = arguments_[index];
    const value = arguments_[index + 1];
    if (!['--runtime', '--platform', '--sbom'].includes(key) || !value) {
      throw new Error(
        'usage: verify-runtime-sbom.mjs --runtime <absolute-dir> --platform <android|ios> --sbom <absolute-file>'
      );
    }
    if (Object.hasOwn(values, key)) {
      throw new Error(`duplicate argument: ${key}`);
    }
    values[key] = value;
  }
  if (!values['--runtime'] || !values['--platform'] || !values['--sbom']) {
    throw new Error(
      'usage: verify-runtime-sbom.mjs --runtime <absolute-dir> --platform <android|ios> --sbom <absolute-file>'
    );
  }
  if (!isAbsolute(values['--runtime']) || !isAbsolute(values['--sbom'])) {
    throw new Error('runtime and SBOM paths must be absolute');
  }
  if (values['--platform'] !== 'android' && values['--platform'] !== 'ios') {
    throw new Error('platform must be android or ios');
  }
  const runtimeDirectory = realpathSync(values['--runtime']);
  const sbomPath = resolve(values['--sbom']);
  const relativeSbom = relative(runtimeDirectory, sbomPath);
  if (
    !relativeSbom ||
    (!relativeSbom.startsWith(`..${sep}`) && relativeSbom !== '..')
  ) {
    throw new Error('runtime SBOM must be outside the inventoried runtime');
  }
  const sbomStatus = lstatSync(sbomPath, { throwIfNoEntry: false });
  if (
    !sbomStatus?.isFile() ||
    sbomStatus.isSymbolicLink() ||
    sbomStatus.size === 0
  ) {
    throw new Error('runtime SBOM must be a non-empty regular file');
  }
  return { platform: values['--platform'], runtimeDirectory, sbomPath };
}

export async function verifyRuntimeBom({
  platform,
  runtimeDirectory,
  sbomPath,
}) {
  const revision = readEnvironmentFile(
    resolve(projectRoot, 'third_party/libreoffice/revision.env')
  );
  if (!/^\d+$/u.test(revision.ENGINE_SOURCE_DATE_EPOCH ?? '')) {
    throw new Error('revision.env has an invalid ENGINE_SOURCE_DATE_EPOCH');
  }
  const timestamp = new Date(
    Number(revision.ENGINE_SOURCE_DATE_EPOCH) * 1_000
  ).toISOString();
  const expected = await createRuntimeBom({
    platform,
    runtimeDirectory,
    timestamp,
  });
  const expectedBytes = `${JSON.stringify(expected.bom, null, 2)}\n`;
  const actualBytes = readFileSync(sbomPath, 'utf8');
  if (actualBytes !== expectedBytes) {
    throw new Error(
      'runtime SBOM does not exactly match the current runtime inventory and pinned provenance'
    );
  }
  return expected;
}

async function main() {
  const arguments_ = parseArguments(process.argv.slice(2));
  const result = await verifyRuntimeBom(arguments_);
  process.stdout.write(
    `Verified ${result.platformIdentity} runtime SBOM (${result.fileCount} files, ${result.treeDigest}).\n`
  );
}

if (resolve(process.argv[1] ?? '') === scriptPath) {
  main().catch((error) => {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`
    );
    process.exitCode = 1;
  });
}
