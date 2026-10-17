import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  GetObjectCommand,
  HeadObjectCommand,
  S3Client,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

export const MAX_FILE_BYTES = 2 * 1024 * 1024 * 1024;
export const PART_SIZE_BYTES = 64 * 1024 * 1024;
export const MAX_PARTS = 32;
export const FILE_TTL_HOURS = 24;

export function validateFile(input) {
  const fileName = typeof input?.fileName === 'string' ? input.fileName.trim() : '';
  const mimeType = typeof input?.mimeType === 'string' && input.mimeType.trim()
    ? input.mimeType.trim()
    : 'application/octet-stream';
  const sizeBytes = Number(input?.sizeBytes);
  if (!fileName || fileName.length > 255 || /[\u0000-\u001f]/.test(fileName)) {
    throw new Error('invalid_file_name');
  }
  if (mimeType.length > 255 || /[\r\n]/.test(mimeType)) throw new Error('invalid_mime_type');
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > MAX_FILE_BYTES) {
    throw new Error('invalid_file_size');
  }
  return { fileName, mimeType, sizeBytes, partCount: Math.ceil(sizeBytes / PART_SIZE_BYTES) };
}

export function validateParts(parts, expectedCount) {
  if (!Array.isArray(parts) || parts.length !== expectedCount || expectedCount < 1 || expectedCount > MAX_PARTS) {
    throw new Error('invalid_parts');
  }
  return parts.map((part, index) => {
    const partNumber = Number(part?.partNumber);
    const etag = typeof part?.etag === 'string' ? part.etag.trim() : '';
    if (partNumber !== index + 1 || !etag || etag.length > 256 || /[\r\n]/.test(etag)) {
      throw new Error('invalid_parts');
    }
    return { PartNumber: partNumber, ETag: etag };
  });
}

export function requiredR2Config(env = process.env) {
  const config = {
    accountId: env.R2_ACCOUNT_ID,
    accessKeyId: env.R2_ACCESS_KEY_ID,
    secretAccessKey: env.R2_SECRET_ACCESS_KEY,
    bucket: env.R2_BUCKET_NAME,
  };
  if (Object.values(config).some((value) => !value)) throw new Error('storage_not_configured');
  return config;
}

export function createR2Client(config) {
  return new S3Client({
    region: 'auto',
    endpoint: `https://${config.accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
  });
}

export async function beginMultipart({ client, bucket, objectKey, mimeType, partCount }) {
  const result = await client.send(new CreateMultipartUploadCommand({
    Bucket: bucket,
    Key: objectKey,
    ContentType: mimeType,
    CacheControl: 'private, no-store',
  }));
  if (!result.UploadId) throw new Error('multipart_start_failed');
  const uploadParts = await Promise.all(Array.from({ length: partCount }, async (_, index) => {
    const partNumber = index + 1;
    const url = await getSignedUrl(client, new UploadPartCommand({
      Bucket: bucket,
      Key: objectKey,
      UploadId: result.UploadId,
      PartNumber: partNumber,
    }), { expiresIn: 24 * 60 * 60 });
    return { partNumber, url };
  }));
  return { uploadId: result.UploadId, uploadParts };
}

export async function finishMultipart({ client, bucket, objectKey, uploadId, parts, expectedSize }) {
  // A repeated completion after a lost HTTP response must also succeed.
  try {
    await client.send(new CompleteMultipartUploadCommand({
    Bucket: bucket,
    Key: objectKey,
    UploadId: uploadId,
    MultipartUpload: { Parts: parts },
    }));
  } catch (error) {
    if (error.name !== 'NoSuchUpload') throw error;
  }
  const object = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: objectKey }));
  if (Number(object.ContentLength) !== expectedSize) throw new Error('file_size_mismatch');
}

export async function cancelMultipart({ client, bucket, objectKey, uploadId }) {
  await client.send(new AbortMultipartUploadCommand({
    Bucket: bucket, Key: objectKey, UploadId: uploadId,
  }));
}

export async function signDownload({ client, bucket, objectKey, fileName }) {
  const asciiName = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return getSignedUrl(client, new GetObjectCommand({
    Bucket: bucket,
    Key: objectKey,
    ResponseContentDisposition: `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
  }), { expiresIn: 5 * 60 });
}
