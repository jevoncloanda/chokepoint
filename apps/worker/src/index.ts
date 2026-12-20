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

const TURN_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', vary: 'Origin' };

function turnResponse(request: Request, data: unknown, status = 200, allowOrigin = false): Response {
  const headers = new Headers(TURN_HEADERS);
  const origin = request.headers.get('origin');
  if (allowOrigin && origin && isAllowedOrigin(origin, new URL(request.url))) {
    headers.set('Access-Control-Allow-Origin', origin);
  }
  if (status === 405) headers.set('Allow', 'GET');
  return new Response(JSON.stringify(data), { status, headers });
}

function normalizeIceServers(value: unknown): IceServerResponse['iceServers'] {
  const entries = Array.isArray(value) ? value : [value];
  const servers: IceServerResponse['iceServers'] = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    const { urls, username, credential } = entry as { urls?: unknown; username?: unknown; credential?: unknown };
    const hasCredentials = typeof username === 'string' && !!username && typeof credential === 'string' && !!credential;
    const valid = (typeof urls === 'string' ? [urls] : Array.isArray(urls) ? urls : []).filter((url): url is string =>
      typeof url === 'string' && (/^stuns?:[^\s]+$/i.test(url) || (hasCredentials && /^turns?:[^\s]+$/i.test(url))),
    );
    if (!valid.length) continue;
    servers.push({
      urls: valid,
      ...(typeof username === 'string' ? { username } : {}),
      ...(typeof credential === 'string' ? { credential } : {}),
    });
  }
  return servers;
}

async function handleTurnRequest(request: Request, env: Env): Promise<Response> {
  const reply = (data: IceServerResponse) => turnResponse(request, data, 200, true);
  if (!env.TURN_KEY_ID || !env.TURN_KEY_API_TOKEN) return reply(FALLBACK_ICE);

  try {
    const endpoint = `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(
      env.TURN_KEY_ID
    )}/credentials/generate-ice-servers`;
    const res = await fetch(endpoint, {
      method: 'POST',
      signal: AbortSignal.timeout(4500),
      headers: {
        authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ ttl: 3600 }),
    });
    if (!res.ok) {
      console.warn(`[TURN] Credential provider returned HTTP ${res.status}`);
      return reply(FALLBACK_ICE);
    }
    const payload = (await res.json()) as { iceServers?: unknown };
    const iceServers = normalizeIceServers(payload?.iceServers);
    if (!iceServers.some((server) => server.credential)) {
      console.warn('[TURN] Credential provider returned no usable relay credentials');
      return reply(FALLBACK_ICE);
    }
    return reply({ iceServers });
  } catch {
    console.warn('[TURN] Credential provider request failed or timed out');
    return reply(FALLBACK_ICE);
  }
}

export function isAllowedOrigin(candidate: string | null, requestUrl: URL): boolean {
  if (!candidate) return false;
  try {
    return new URL(candidate).origin === requestUrl.origin;
  } catch {
    return false;
  }
}

/** Credential issuance is same-origin on production, preview deployments, and the local Worker. */
export function isTurnRequestAllowed(request: Request): boolean {
  const url = new URL(request.url);
  const origin = request.headers.get('origin');
  const referer = request.headers.get('referer');
  const site = request.headers.get('sec-fetch-site');
  if (request.method !== 'GET' || (site && site !== 'same-origin' && site !== 'none')) return false;
  if ((origin && !isAllowedOrigin(origin, url)) || (referer && !isAllowedOrigin(referer, url))) return false;
  return Boolean(origin || referer || site === 'same-origin');
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/api/turn') {
      if (request.method !== 'GET') return turnResponse(request, { error: 'method not allowed' }, 405);
      if (!isTurnRequestAllowed(request)) return turnResponse(request, { error: 'forbidden' }, 403);
      return handleTurnRequest(request, env);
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
