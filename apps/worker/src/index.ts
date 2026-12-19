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

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/api/turn' && request.method === 'GET') {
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
