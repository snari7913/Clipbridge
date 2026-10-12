const SUPABASE_URL = 'https://mlhnaizofrknrydaxpuo.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_PyeNPMJ28i0t-8iBhcvTAQ_T1Hgin5K';

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store, no-cache, must-revalidate',
      'x-content-type-options': 'nosniff',
    },
  });

export default async (request) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return json({ ok: false, error: 'method_not_allowed' }, 405);
  }

  try {
    const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/clipbridge_keepalive`, {
      method: 'POST',
      headers: {
        apikey: SUPABASE_PUBLISHABLE_KEY,
        'content-type': 'application/json',
      },
      body: '{}',
      signal: AbortSignal.timeout(8_000),
    });

    if (!response.ok) {
      return json({ ok: false, database: 'unavailable' }, 503);
    }

    const checkedAt = await response.json();
    return json({ ok: true, service: 'clipbridge-database', checkedAt });
  } catch {
    return json({ ok: false, database: 'unavailable' }, 503);
  }
};

export const config = {
  path: '/api/keepalive',
  rateLimit: {
    windowLimit: 12,
    windowSize: 60,
    aggregateBy: ['ip', 'domain'],
  },
};
