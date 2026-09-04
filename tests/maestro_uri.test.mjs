import assert from 'node:assert/strict';
import test from 'node:test';

import { encodeMaestroUriPathComponent } from '../scripts/e2e/maestro-uri.mjs';

test('Maestro fixture URI components survive Android text injection', () => {
  assert.equal(
    encodeMaestroUriPathComponent('document-password.doc'),
    'document%2Dpassword.doc'
  );
  assert.equal(
    encodeMaestroUriPathComponent('presentation-unicode-password.pptx'),
    'presentation%2Dunicode%2Dpassword.pptx'
  );
  assert.equal(
    decodeURIComponent(
      encodeMaestroUriPathComponent('spreadsheet-hidden.xlsx')
    ),
    'spreadsheet-hidden.xlsx'
  );
});
