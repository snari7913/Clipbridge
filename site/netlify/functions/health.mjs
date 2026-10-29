import packageInfo from '../../../package.json' with { type: 'json' };

export default (request) => {
  if (request.method !== 'GET') return new Response(null, { status: 405, headers: { allow: 'GET' } });
  return Response.json({
    ok: true,
    version: packageInfo.version,
    revision: process.env.COMMIT_REF || null,
    fileStorageConfigured: ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET_NAME']
      .every((name) => Boolean(process.env[name])),
  }, { headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
};

export const config = { path: '/api/health' };
