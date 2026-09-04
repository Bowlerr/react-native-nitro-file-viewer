import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PROJECT_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
export const GENERATED_COMPONENT_PATH = resolve(
  PROJECT_ROOT,
  'nitrogen/generated/ios/c++/views/HybridNitroFileViewerComponent.mm'
);

const INITIALIZER_ANCHOR = `  if (self = [super init]) {
    std::shared_ptr<HybridNitroFileViewerSpec> hybridView`;
const INITIALIZER_WITH_DEFAULT_PROPS = `  if (self = [super init]) {
    // RN 0.87 requires every RCTViewComponentView subclass to install its
    // concrete default props before the first Fabric update.
    _props = HybridNitroFileViewerShadowNode::defaultSharedProps();
    std::shared_ptr<HybridNitroFileViewerSpec> hybridView`;

export function patchGeneratedIosFabricProps(source) {
  if (source.includes(INITIALIZER_WITH_DEFAULT_PROPS)) return source;

  const occurrences = source.split(INITIALIZER_ANCHOR).length - 1;
  if (occurrences !== 1) {
    throw new Error(
      `Expected one Nitro iOS component initializer anchor, found ${occurrences}.`
    );
  }

  return source.replace(INITIALIZER_ANCHOR, INITIALIZER_WITH_DEFAULT_PROPS);
}

export function patchGeneratedIosFabricPropsFile(
  path = GENERATED_COMPONENT_PATH
) {
  const original = readFileSync(path, 'utf8');
  const patched = patchGeneratedIosFabricProps(original);
  if (patched !== original) writeFileSync(path, patched);
  return patched !== original;
}

if (
  process.argv[1] != null &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  patchGeneratedIosFabricPropsFile();
}
