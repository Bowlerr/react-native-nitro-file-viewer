import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readContextWithReceipt } from './context.mjs';
import { createNativePolicy } from './native-policy.mjs';
import { createNativeHelpers } from './native-helpers.mjs';
export async function runValidation(contextPath, bytes, sha256, marker) {
  const { config, receipt } = await readContextWithReceipt({
    path: contextPath,
    bytes: Number(bytes),
    sha256,
  });
  return createNativeHelpers(createNativePolicy(config)).runValidationChild(
    marker,
    process.env.NFV_DERIVATIVE_GRANT_SHA256,
    receipt
  );
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    process.exitCode = await runValidation(...process.argv.slice(2));
  } catch {
    process.stderr.write('NATIVE_VALIDATION_NOT_ADMITTED\n');
    process.exitCode = 75;
  }
}
