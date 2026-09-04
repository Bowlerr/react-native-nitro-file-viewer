import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  GENERATED_COMPONENT_PATH,
  patchGeneratedIosFabricProps,
} from '../scripts/patch-nitrogen-ios-fabric-props.mjs';

const unpatchedInitializer = `- (instancetype) init {
  if (self = [super init]) {
    std::shared_ptr<HybridNitroFileViewerSpec> hybridView = makeView();
  }
}`;

test('Nitro iOS generation installs concrete default props for RN Fabric', () => {
  const patched = patchGeneratedIosFabricProps(unpatchedInitializer);
  assert.match(
    patched,
    /_props = HybridNitroFileViewerShadowNode::defaultSharedProps\(\);/
  );
  assert.equal(patchGeneratedIosFabricProps(patched), patched);
});

test('checked-in Nitro iOS component contains the Fabric props fix', () => {
  assert.match(
    readFileSync(GENERATED_COMPONENT_PATH, 'utf8'),
    /_props = HybridNitroFileViewerShadowNode::defaultSharedProps\(\);/
  );
});

test('Nitro iOS generation fails closed if its initializer shape changes', () => {
  assert.throws(
    () => patchGeneratedIosFabricProps('@implementation UnexpectedComponent'),
    /Expected one Nitro iOS component initializer anchor, found 0/
  );
});
