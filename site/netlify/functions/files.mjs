import {
  PART_SIZE_BYTES,
  beginMultipart,
  cancelMultipart,
  createR2Client,
  finishMultipart,
  requiredR2Config,
  signDownload,
  validateFile,
  validateParts,
} from './file-transfer-core.mjs';

const SUPABASE_URL = 'https://mlhnaizofrknrydaxpuo.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_PyeNPMJ28i0t-8iBhcvTAQ_T1Hgin5K';

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store, no-cache, must-revalidate',
    'x-content-type-options': 'nosniff',
  },
});

function bearer(request) {
  const value = request.headers.get('authorization') || '';
  if (!value.startsWith('Bearer ') || value.length < 30) throw new Error('unauthorized');
  return value.slice(7);
}

async function supabaseRequest(path, token, init = {}) {
  return fetch(`${SUPABASE_URL}${path}`, {
    ...init,
    headers: {
      apikey: SUPABASE_PUBLISHABLE_KEY,
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      ...init.headers,
    },
    signal: AbortSignal.timeout(10_000),
  });
}

async function authenticatedUser(token) {
  const response = await supabaseRequest('/auth/v1/user', token);
  if (!response.ok) throw new Error('unauthorized');
  return response.json();
}

async function requirePro(token) {
  const response = await supabaseRequest('/rest/v1/pro_entitlements?select=status,expires_at&limit=1', token);
  if (!response.ok) throw new Error('entitlement_check_failed');
  const rows = await response.json();
  const entitlement = rows[0];
  if (!entitlement || entitlement.status !== 'active' || (entitlement.expires_at && Date.parse(entitlement.expires_at) <= Date.now())) {
    throw new Error('pro_required');
  }
}

async function createTransfer(token, transfer) {
  const response = await supabaseRequest('/rest/v1/file_transfers', token, {
    method: 'POST',
    headers: { prefer: 'return=representation' },
    body: JSON.stringify(transfer),
  });
  if (!response.ok) throw new Error('transfer_create_failed');
  return (await response.json())[0];
}

async function getTransfer(token, transferId) {
  const id = encodeURIComponent(transferId);
  const response = await supabaseRequest(`/rest/v1/file_transfers?id=eq.${id}&select=*&limit=1`, token);
  if (!response.ok) throw new Error('transfer_read_failed');
  const transfer = (await response.json())[0];
  if (!transfer) throw new Error('transfer_not_found');
  return transfer;
}

async function updateTransfer(token, transferId, values) {
  const id = encodeURIComponent(transferId);
  const response = await supabaseRequest(`/rest/v1/file_transfers?id=eq.${id}`, token, {
    method: 'PATCH',
    headers: { prefer: 'return=minimal' },
    body: JSON.stringify(values),
  });
  if (!response.ok) throw new Error('transfer_update_failed');
}

const statusFor = (code) => ({
  unauthorized: 401,
  pro_required: 403,
  invalid_file_name: 400,
  invalid_mime_type: 400,
  invalid_file_size: 400,
  invalid_parts: 400,
  invalid_request: 400,
  file_size_mismatch: 409,
  transfer_not_found: 404,
  transfer_not_ready: 409,
  transfer_expired: 410,
  storage_not_configured: 503,
  forbidden: 403,
}[code] || 500);

export default async (request) => {
  if (request.method !== 'POST') return json({ ok: false, error: 'method_not_allowed' }, 405);
  try {
    const token = bearer(request);
    const user = await authenticatedUser(token);
    const raw = await request.text();
    if (raw.length > 32_768) throw new Error('invalid_request');
    let body;
    try { body = JSON.parse(raw); } catch { throw new Error('invalid_request'); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('invalid_request');
    if (body.action !== 'download') await requirePro(token);
    if (body.action !== 'initiate' && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.transferId || '')) throw new Error('invalid_request');
    const config = requiredR2Config();
    const client = createR2Client(config);

    if (body.action === 'initiate') {
      if (body.targetDeviceId != null && (typeof body.targetDeviceId !== 'string' || !body.targetDeviceId.trim() || body.targetDeviceId.length > 200)) throw new Error('invalid_request');
      const file = validateFile(body);
      const transferId = crypto.randomUUID();
      const objectKey = `${user.id}/${transferId}`;
      const transfer = await createTransfer(token, {
        id: transferId,
        user_id: user.id,
        object_key: objectKey,
        file_name: file.fileName,
        mime_type: file.mimeType,
        size_bytes: file.sizeBytes,
        sender_device_id: typeof body.senderDeviceId === 'string' ? body.senderDeviceId.slice(0, 200) : null,
        target_device_id: body.targetDeviceId || null,
      });
      try {
        const multipart = await beginMultipart({
          client, bucket: config.bucket, objectKey, mimeType: file.mimeType, partCount: file.partCount,
        });
        return json({ ok: true, transfer, partSize: PART_SIZE_BYTES, ...multipart });
      } catch (error) {
        await updateTransfer(token, transferId, { status: 'failed' }).catch(() => {});
        throw error;
      }
    }

    if (body.action === 'complete') {
      const transfer = await getTransfer(token, body.transferId);
      if (transfer.user_id !== user.id) throw new Error('forbidden');
      if (Date.parse(transfer.expires_at) <= Date.now()) throw new Error('transfer_expired');
      if (transfer.status === 'ready') return json({ ok: true, transfer });
      if (transfer.status !== 'uploading') throw new Error('transfer_not_ready');
      const expectedCount = Math.ceil(Number(transfer.size_bytes) / PART_SIZE_BYTES);
      const parts = validateParts(body.parts, expectedCount);
      if (typeof body.uploadId !== 'string' || !body.uploadId || body.uploadId.length > 1024) throw new Error('invalid_parts');
      await finishMultipart({
        client, bucket: config.bucket, objectKey: transfer.object_key, uploadId: body.uploadId, parts, expectedSize: Number(transfer.size_bytes),
      });
      const completedAt = new Date().toISOString();
      await updateTransfer(token, transfer.id, { status: 'ready', completed_at: completedAt });
      return json({ ok: true, transfer: { ...transfer, status: 'ready', completed_at: completedAt } });
    }

    if (body.action === 'abort') {
      const transfer = await getTransfer(token, body.transferId);
      if (transfer.user_id !== user.id) throw new Error('forbidden');
      if (transfer.status === 'uploading' && typeof body.uploadId === 'string' && body.uploadId) {
        await cancelMultipart({
          client, bucket: config.bucket, objectKey: transfer.object_key, uploadId: body.uploadId,
        }).catch(() => {});
        await updateTransfer(token, transfer.id, { status: 'failed' });
      }
      return json({ ok: true });
    }

    if (body.action === 'download') {
      const transfer = await getTransfer(token, body.transferId);
      if (transfer.status !== 'ready') throw new Error('transfer_not_ready');
      if (Date.parse(transfer.expires_at) <= Date.now()) throw new Error('transfer_expired');
      const url = await signDownload({
        client, bucket: config.bucket, objectKey: transfer.object_key, fileName: transfer.file_name,
      });
      return json({ ok: true, url, expiresIn: 300, transfer });
    }

    return json({ ok: false, error: 'unknown_action' }, 400);
  } catch (error) {
    const code = error?.message || 'internal_error';
    console.error('file-transfer-error', code);
    return json({ ok: false, error: code }, statusFor(code));
  }
};

export const config = {
  path: '/api/files',
  rateLimit: {
    windowLimit: 120,
    windowSize: 60,
    aggregateBy: ['ip', 'domain'],
  },
};
