import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_FILE_BYTES,
  PART_SIZE_BYTES,
  validateFile,
  validateParts,
  finishMultipart,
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

test('checks the actual stored file size before marking a transfer ready', async () => {
  const client = { send: async (command) => command.constructor.name === 'HeadObjectCommand' ? { ContentLength: 5 } : {} };
  await assert.rejects(finishMultipart({ client, bucket: 'test', objectKey: 'file', uploadId: 'upload', parts: [], expectedSize: 10 }), /file_size_mismatch/);
});

test('completion can recover when the previous successful response was lost', async () => {
  const client = { send: async (command) => {
    if (command.constructor.name === 'CompleteMultipartUploadCommand') {
      throw Object.assign(new Error('already completed'), { name: 'NoSuchUpload' });
    }
    return { ContentLength: 10 };
  } };
  await finishMultipart({ client, bucket: 'test', objectKey: 'file', uploadId: 'upload', parts: [], expectedSize: 10 });
});

test('completion does not swallow storage failures', async () => {
  const client = { send: async () => { throw new Error('AccessDenied'); } };
  await assert.rejects(finishMultipart({ client, bucket: 'test', objectKey: 'file', uploadId: 'upload', parts: [], expectedSize: 10 }), /AccessDenied/);
});
