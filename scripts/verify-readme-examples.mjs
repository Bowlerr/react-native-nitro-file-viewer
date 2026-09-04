#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseNpmPackReport } from './verify-package-boundary.mjs';

const scriptPath = fileURLToPath(import.meta.url);
const projectRoot = dirname(dirname(scriptPath));

function run(command, args, options) {
  const result = spawnSync(command, args, {
    ...options,
    encoding: 'utf8',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    process.stderr.write(result.stdout ?? '');
    process.stderr.write(result.stderr ?? '');
    throw new Error(
      `${basename(command)} exited with status ${String(result.status)}`
    );
  }
  return result.stdout;
}

function extractTypeScriptExamples(readme) {
  const examples = [];
  const block = /```(tsx|ts)\n([\s\S]*?)```/g;
  for (const match of readme.matchAll(block)) {
    const language = match[1];
    const source = match[2];
    if (language == null || source == null) continue;
    examples.push({ language, source });
  }
  if (examples.length !== 4) {
    throw new Error(
      `README TypeScript example count changed: expected 4, found ${examples.length}`
    );
  }
  return examples;
}

function makeStandalone(source) {
  if (source.includes('type FileViewerSource =')) {
    return (
      "import type { SupportedFormat } from 'react-native-nitro-file-viewer';\n\n" +
      source
    );
  }
  if (source.includes('viewerRef.current')) {
    return (
      "import type { NitroFileViewerRef } from 'react-native-nitro-file-viewer';\n" +
      'declare const viewerRef: { current: NitroFileViewerRef | null };\n' +
      'declare const requestId: string;\n' +
      'declare const password: string;\n\n' +
      source
    );
  }
  return source;
}

function runVerification() {
  const temporaryRoot = mkdtempSync(
    join(tmpdir(), 'nitro-file-viewer-readme-consumer-')
  );
  const packDirectory = join(temporaryRoot, 'pack');
  const consumerDirectory = join(temporaryRoot, 'consumer');
  const consumerModules = join(consumerDirectory, 'node_modules');
  const packageParent = join(temporaryRoot, 'unpacked');
  const packageDirectory = join(
    consumerModules,
    'react-native-nitro-file-viewer'
  );
  const npmCache = join(temporaryRoot, 'npm-cache');

  try {
    mkdirSync(packDirectory, { recursive: true });
    mkdirSync(consumerModules, { recursive: true });
    mkdirSync(packageParent, { recursive: true });

    const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    const packOutput = run(
      npmCommand,
      ['pack', '--json', '--silent', '--pack-destination', packDirectory],
      {
        cwd: projectRoot,
        env: {
          ...process.env,
          npm_config_audit: 'false',
          npm_config_cache: npmCache,
          npm_config_fund: 'false',
          npm_config_update_notifier: 'false',
        },
      }
    );
    const report = parseNpmPackReport(packOutput);
    if (
      typeof report.filename !== 'string' ||
      basename(report.filename) !== report.filename ||
      !report.filename.endsWith('.tgz')
    ) {
      throw new Error('npm pack returned an unsafe or unexpected filename');
    }
    const tarball = join(packDirectory, report.filename);
    run('tar', ['-xzf', tarball, '-C', packageParent], {
      cwd: projectRoot,
    });
    const unpackedPackage = join(packageParent, 'package');
    if (!existsSync(join(unpackedPackage, 'lib/typescript/src/index.d.ts'))) {
      throw new Error('packed package is missing its public declaration entrypoint');
    }
    renameSync(unpackedPackage, packageDirectory);

    for (const dependency of [
      '@types/react',
      'react',
      'react-native',
      'react-native-nitro-modules',
    ]) {
      const source = join(projectRoot, 'node_modules', dependency);
      if (!existsSync(source)) {
        throw new Error(`required local peer dependency is missing: ${dependency}`);
      }
      const destination = join(consumerModules, dependency);
      mkdirSync(dirname(destination), { recursive: true });
      symlinkSync(source, destination, 'dir');
    }

    const readme = readFileSync(join(projectRoot, 'README.md'), 'utf8');
    const examples = extractTypeScriptExamples(readme);
    const include = [];
    examples.forEach(({ language, source }, index) => {
      const extension = language === 'tsx' ? 'tsx' : 'ts';
      const filename = `readme-example-${index + 1}.${extension}`;
      include.push(filename);
      writeFileSync(
        join(consumerDirectory, filename),
        makeStandalone(source),
        'utf8'
      );
    });
    writeFileSync(
      join(consumerDirectory, 'tsconfig.json'),
      `${JSON.stringify(
        {
          compilerOptions: {
            forceConsistentCasingInFileNames: true,
            jsx: 'react-jsx',
            lib: ['ES2022', 'DOM'],
            module: 'ESNext',
            moduleResolution: 'bundler',
            noEmit: true,
            noUncheckedIndexedAccess: true,
            skipLibCheck: true,
            strict: true,
            target: 'ES2022',
            verbatimModuleSyntax: true,
          },
          include,
        },
        null,
        2
      )}\n`,
      'utf8'
    );

    const compiler = join(
      projectRoot,
      'node_modules',
      '.bin',
      process.platform === 'win32' ? 'tsc.cmd' : 'tsc'
    );
    run(compiler, ['--project', join(consumerDirectory, 'tsconfig.json')], {
      cwd: consumerDirectory,
      env: process.env,
    });

    const sha256 = createHash('sha256')
      .update(readFileSync(tarball))
      .digest('hex');
    process.stdout.write(
      `Verified ${examples.length} README TypeScript examples against ` +
        `${report.filename} (SHA-256 ${sha256}).\n`
    );
  } finally {
    rmSync(temporaryRoot, { force: true, recursive: true });
  }
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : '';
if (invokedPath === scriptPath) {
  try {
    runVerification();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  }
}
