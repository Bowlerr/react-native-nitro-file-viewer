import test from 'node:test';
import assert from 'node:assert/strict';
import {nodesFromXml} from '../scripts/repository/android/retained-memory/hierarchy.mjs';

test('bounded node API decodes attributes', () => {
  const nodes = nodesFromXml('<hierarchy><node text="A &amp; B" /></hierarchy>');
  assert.equal(nodes.length, 1);
  assert.equal(nodes[0].text, 'A & B');
});

test('bounded node API rejects malformed or oversized input', () => {
  for (const raw of [
    '<hierarchy><node></hierarchy>',
    '<hierarchy><node text="a" text="b" /></hierarchy>',
    '<!DOCTYPE hierarchy><hierarchy />',
    ' '.repeat(2 * 1024 * 1024 + 1),
  ]) assert.throws(() => nodesFromXml(raw));
});
