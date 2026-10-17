import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_FILE_BYTES,
  PART_SIZE_BYTES,
  validateFile,
  validateParts,
} from '../site/netlify/functions/file-transfer-core.mjs';

test('accepts a 2 GiB file and creates 32 chunks', () => {
  const file = validateFile({ fileName: 'archive.zip', mimeType: 'application/zip', sizeBytes: MAX_FILE_BYTES });
  assert.equal(file.partCount, 32);
  assert.equal(PART_SIZE_BYTES, 64 * 1024 * 1024);
});

test('rejects files larger than 2 GiB', () => {
  assert.throws(() => validateFile({ fileName: 'too-big.zip', sizeBytes: MAX_FILE_BYTES + 1 }), /invalid_file_size/);
});

test('requires ordered etags for every uploaded chunk', () => {
  assert.deepEqual(validateParts([
    { partNumber: 1, etag: '"first"' },
    { partNumber: 2, etag: '"second"' },
  ], 2), [
    { PartNumber: 1, ETag: '"first"' },
    { PartNumber: 2, ETag: '"second"' },
  ]);
  assert.throws(() => validateParts([{ partNumber: 2, etag: 'x' }], 1), /invalid_parts/);
});
