export interface Env {
  ASSETS: Fetcher;
  TURN_KEY_ID?: string;
  TURN_KEY_API_TOKEN?: string;
}

interface IceServerResponse {
  iceServers: Array<{
    urls: string | string[];
    username?: string;
    credential?: string;
  }>;
  fallback?: boolean;
}

const FALLBACK_ICE: IceServerResponse = {
  iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }],
  fallback: true,
};

async function handleTurnRequest(env: Env): Promise<Response> {
  const headers = {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  };

  if (!env.TURN_KEY_ID || !env.TURN_KEY_API_TOKEN) {
    return new Response(JSON.stringify(FALLBACK_ICE), { status: 200, headers });
  }

  try {
    const endpoint = `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(
      env.TURN_KEY_ID
    )}/credentials/generate-ice-servers`;

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ ttl: 3600 }),
    });

    if (!res.ok) {
      return new Response(JSON.stringify(FALLBACK_ICE), { status: 200, headers });
    }

    const payload = (await res.json()) as { iceServers?: IceServerResponse['iceServers'] };
    if (!Array.isArray(payload.iceServers) || payload.iceServers.length === 0) {
      return new Response(JSON.stringify(FALLBACK_ICE), { status: 200, headers });
    }

    return new Response(JSON.stringify({ iceServers: payload.iceServers }), {
      status: 200,
      headers,
    });
  } catch {
    return new Response(JSON.stringify(FALLBACK_ICE), { status: 200, headers });
  }
}

/** Exact production origin allowed to mint TURN credentials. */
const PROD_ORIGIN = 'https://chokepoint.jevoncl.com';

/**
 * True when `candidate` (an Origin or Referer value) belongs to an allowed site:
 * the production domain, any *.workers.dev deployment/preview, localhost / 127.0.0.1 on any
 * port, or the same host that is serving this Worker (custom preview domains).
 */
export function isAllowedOrigin(candidate: string | null, requestUrl: URL): boolean {
  if (!candidate) return false;
  let u: URL;
  try {
    u = new URL(candidate);
  } catch {
    return false;
  }
  if (u.origin === PROD_ORIGIN) return true;
  if (u.protocol === 'https:' && (u.hostname === 'workers.dev' || u.hostname.endsWith('.workers.dev'))) return true;
  if (u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')) return true;
  return u.origin === requestUrl.origin;
}

/**
 * Lightweight anti-scrape guard for GET /api/turn so the TURN allowance can't be farmed by
 * third-party pages. Browsers always attach Origin and/or Referer to our same-origin fetch;
 * a missing or foreign value gets 403. (Headers are spoofable by non-browser clients, so this
 * deters hotlinking rather than authenticating.)
 */
export function isTurnRequestAllowed(request: Request): boolean {
  const url = new URL(request.url);
  const origin = request.headers.get('origin');
  if (origin && origin !== 'null') return isAllowedOrigin(origin, url);
  return isAllowedOrigin(request.headers.get('referer'), url);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/api/turn' && request.method === 'GET') {
      if (!isTurnRequestAllowed(request)) {
        return new Response(JSON.stringify({ error: 'forbidden' }), {
          status: 403,
          headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
        });
      }
      return handleTurnRequest(env);
    }

    if (url.pathname === '/api/health' && request.method === 'GET') {
      return new Response(JSON.stringify({ ok: true, service: 'chokepoint' }), {
        status: 200,
        headers: { 'content-type': 'application/json; charset=utf-8' },
      });
    }

    return env.ASSETS.fetch(request);
  },
};
