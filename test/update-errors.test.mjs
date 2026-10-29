import test from 'node:test';
import assert from 'node:assert/strict';
import { updateErrorMessage } from '../src/update-errors.js';

test('preserves native updater rejection strings instead of displaying undefined', () => {
  assert.equal(updateErrorMessage('Permission denied (os error 13)'), 'Permission denied (os error 13)');
  assert.equal(updateErrorMessage('signature verification failed'), 'signature verification failed');
});

test('preserves Error and structured error details', () => {
  assert.equal(updateErrorMessage(new Error('network timeout')), 'network timeout');
  assert.equal(updateErrorMessage({ error: 'updater command is not allowed' }), 'updater command is not allowed');
});

test('missing errors always have a usable fallback', () => {
  for (const error of [undefined, null, {}, '', 'undefined']) {
    assert.match(updateErrorMessage(error), /최신 설치 파일/);
    assert.doesNotMatch(updateErrorMessage(error), /undefined/);
  }
});
