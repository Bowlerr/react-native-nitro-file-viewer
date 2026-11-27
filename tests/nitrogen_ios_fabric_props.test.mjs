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

test('the matched Nitro iOS initializer installs concrete props once before autolinking', () => {
  const versions = ['nitrogen', 'react-native-nitro-modules'].map(name =>
    JSON.parse(readFileSync(new URL('../node_modules/' + name + '/package.json', import.meta.url))).version
  );
  assert.equal(versions[0], versions[1]);
  assert.ok(['0.36.5', '0.37.1'].includes(versions[0]), 'Only the two explicitly evaluated SDK pairs');
  const source = readFileSync(GENERATED_COMPONENT_PATH, 'utf8');
  const start = source.indexOf('- (instancetype) init {');
  const end = source.indexOf('- (void) updateView', start);
  assert.ok(start >= 0 && end > start);
  const initializer = source.slice(start, end);
  const assignment = '_props = HybridNitroFileViewerShadowNode::defaultSharedProps();';
  assert.equal(initializer.split(assignment).length - 1, 1);
  assert.ok(initializer.indexOf(assignment) < initializer.indexOf('NitroFileViewerAutolinking::createNitroFileViewer()'));
  if (versions[0] === '0.37.1') {
    assert.doesNotMatch(initializer, /RN 0\.87 requires every RCTViewComponentView/u,
      'The new generator supplies this upstream; the old postpatch must not run');
  }
});

test('Nitro iOS generation fails closed if its initializer shape changes', () => {
  assert.throws(
    () => patchGeneratedIosFabricProps('@implementation UnexpectedComponent'),
    /Expected one Nitro iOS component initializer anchor, found 0/
  );
});
