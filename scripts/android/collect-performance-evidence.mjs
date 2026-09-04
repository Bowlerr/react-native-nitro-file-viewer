#!/usr/bin/env node

import { fileURLToPath } from 'node:url';

const implementation = new URL(
  '../repository/android/collect-performance-evidence.mjs',
  import.meta.url
);

try {
  const { runCli } = await import(implementation.href);
  await runCli();
} catch (error) {
  const implementationPath = fileURLToPath(implementation);
  if (
    error?.code === 'ERR_MODULE_NOT_FOUND' &&
    String(error.message).includes(implementationPath)
  ) {
    process.stderr.write(
      'Android performance collection is repository-only. Clone ' +
        'https://github.com/chrisbowler/react-native-nitro-file-viewer and run this command from that checkout.\n'
    );
    process.exitCode = 1;
  } else {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`
    );
    process.exitCode = 1;
  }
}
