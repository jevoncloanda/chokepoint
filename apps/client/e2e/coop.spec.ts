import { expect, test } from '@playwright/test';
import type { Room } from 'trystero/nostr';
import worker from '../../worker/src/index';
import { COOP_PROTOCOL_VERSION, normalizeRoomCode, VERSION_MISMATCH, type LobbyUpdate } from '../src/net/transport';
import { TrysteroHostTransport } from '../src/net/trystero-host';
import { TrysteroPeerTransport } from '../src/net/trystero-peer';

function fakeRoom() {
  const receivers = new Map<string, (payload: string, id: string) => void>();
  const sent: Array<{ action: string; payload: string; target?: string | string[] }> = [];
  let joined: (id: string) => void = () => {};
  let left: (id: string) => void = () => {};
  const room = {
    makeAction: (action: string) => [
      async (payload: string, target?: string | string[]) => { sent.push({ action, payload, target }); },
      (receive: (payload: string, id: string) => void) => receivers.set(action, receive),
    ],
    onPeerJoin: (callback: typeof joined) => { joined = callback; },
    onPeerLeave: (callback: typeof left) => { left = callback; },
    ping: async () => 12,
    leave: async () => {},
  } as unknown as Room;

  return {
    room, sent,
    join: (id: string) => joined(id),
    leave: (id: string) => left(id),
    receive: (action: string, payload: string, from: string) => receivers.get(action)?.(payload, from),
  };
}

const testIce = async () => ({ iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }] });

test('Co-op verifies versions before accepting staging or late joins and syncs each player once', async () => {
  const hostRoom = fakeRoom();
  const peerRoom = fakeRoom();
  const host = new TrysteroHostTransport((_config, code) => {
    expect(code).toBe('PCCR');
    return hostRoom.room;
  }, testIce);
  const peer = new TrysteroPeerTransport((_config, code) => {
    expect(code).toBe('PCCR');
    return peerRoom.room;
  }, testIce);
  const lobby: LobbyUpdate[] = [];
  const playerLists: string[][] = [];
  peer.onLobbyUpdate((update) => lobby.push(update));
  peer.onSnapshot((snap) => playerLists.push(snap.players.map(({ id }) => id)));
  try {
    expect(normalizeRoomCode('  pc-cr  ')).toBe('PCCR');
    await host.connect({ playerName: 'Lead', roomCode: ' pccr ' });
    await peer.connect({ playerName: 'Scout', roomCode: ' PcCr  ' });
    hostRoom.join('scout');
    expect(hostRoom.sent[0]).toEqual({ action: 'version', payload: COOP_PROTOCOL_VERSION, target: 'scout' });
    hostRoom.receive('hello', JSON.stringify({ name: 'Old tab' }), 'legacy');
    expect(JSON.parse(hostRoom.sent.at(-1)!.payload).error).toBe(VERSION_MISMATCH);
    peerRoom.join(host.localPlayerId);
    const hello = peerRoom.sent.find(({ action, target }) => action === 'hello' && target === host.localPlayerId)!.payload;
    peerRoom.receive('version', COOP_PROTOCOL_VERSION, host.localPlayerId);
    hostRoom.receive('hello', hello, 'scout');
    const staging = hostRoom.sent.at(-1)!;
    expect(JSON.parse(staging.payload).members.map(({ id }: { id: string }) => id)).toEqual([host.localPlayerId, 'scout']);
    peerRoom.receive('lobby', staging.payload, host.localPlayerId);
    expect(lobby.at(-1)).toMatchObject({ mode: 'peer', started: false, connecting: false });

    host.startMatch();
    const start = hostRoom.sent.findLast(({ action }) => action === 'lobby')!;
    peerRoom.receive('lobby', start.payload, host.localPlayerId);
    expect(lobby.at(-1)).toMatchObject({ statusText: 'Syncing world...', started: false });
    peerRoom.receive('snap', hostRoom.sent.at(-1)!.payload, host.localPlayerId);
    expect(lobby.at(-1)?.started).toBe(true);
    expect(playerLists.at(-1)).toEqual([host.localPlayerId, 'scout']);

    const missingDelta = JSON.parse(hostRoom.sent.at(-1)!.payload);
    missingDelta.fortTick++;
    delete missingDelta.windows;
    peerRoom.receive('snap', JSON.stringify(missingDelta), host.localPlayerId);
    expect(peerRoom.sent.at(-1)).toMatchObject({ action: 'resync', target: host.localPlayerId });
    hostRoom.receive('resync', '', 'scout');
    expect(hostRoom.sent.at(-1)).toMatchObject({ action: 'snap', target: 'scout' });

    hostRoom.join('late');
    hostRoom.receive('hello', hello, 'late');
    hostRoom.receive('hello', hello, 'late');
    const lateFrame = hostRoom.sent.at(-1)!;
    expect(lateFrame).toMatchObject({ action: 'snap', target: 'late' });
    expect(JSON.parse(lateFrame.payload).players.map(({ id }: { id: string }) => id)).toEqual([host.localPlayerId, 'scout', 'late']);
    expect(JSON.parse(lateFrame.payload).generator).toBeTruthy();
    hostRoom.leave('late');
    expect(JSON.parse(hostRoom.sent.at(-1)!.payload).members).toHaveLength(2);
  } finally {
    peer.disconnect();
    host.disconnect();
  }
});

test('Co-op displays an explicit mismatch for a version announcement or a legacy lobby', async () => {
  for (const action of ['version', 'lobby']) {
    const signal = fakeRoom();
    const peer = new TrysteroPeerTransport(() => signal.room, testIce);
    const updates: LobbyUpdate[] = [];
    peer.onLobbyUpdate((update) => updates.push(update));
    try {
      await peer.connect({ playerName: 'Scout', roomCode: 'pccr' });
      signal.join('host');
      const payload = action === 'version' ? 'other-version' : JSON.stringify({
        mode: 'host', roomCode: 'PCCR', started: false, members: [{ id: 'host', name: 'Lead', isHost: true }],
      });
      signal.receive(action, payload, 'host');
      expect(updates.at(-1)).toMatchObject({ error: VERSION_MISMATCH, started: false, connecting: false });
    } finally {
      peer.disconnect();
    }
  }
});

test('Worker TURN accepts legitimate production and preview requests and normalizes both provider shapes', async () => {
  const production = 'https://chokepoint.jevoncl.com';
  const originalFetch = globalThis.fetch;
  const iceServer = { urls: ['turns:turn.cloudflare.com:443?transport=tcp'], username: 'sample', credential: 'sample' };
  try {
    for (const iceServers of [iceServer, [iceServer]]) {
      globalThis.fetch = async (url, init) => {
        expect(String(url)).toContain('rtc.live.cloudflare.com');
        expect(init?.method).toBe('POST');
        expect(init?.signal).toBeTruthy();
        return Response.json({ iceServers });
      };
      const env = { TURN_KEY_ID: 'test', TURN_KEY_API_TOKEN: 'test' } as Parameters<typeof worker.fetch>[1];
      for (const [origin, headers] of [
        [production, { Referer: production + '/', 'Sec-Fetch-Site': 'same-origin' }],
        [production, { 'Sec-Fetch-Site': 'same-origin' }],
        ['http://localhost:8787', { Origin: 'http://localhost:8787' }],
        ['https://preview.example.workers.dev', { Origin: 'https://preview.example.workers.dev', 'Sec-Fetch-Site': 'same-origin' }],
      ] as const) {
        const response = await worker.fetch(new Request(origin + '/api/turn', { headers: { ...headers } }), env);
        expect(response.status).toBe(200);
        expect(response.headers.get('Cache-Control')).toBe('no-store');
        expect(response.headers.get('Access-Control-Allow-Origin')).toBe('Origin' in headers ? origin : null);
        expect(await response.json()).toEqual({ iceServers: [iceServer] });
      }
      for (const headers of [
        { Origin: 'https://other.example', 'Sec-Fetch-Site': 'cross-site' },
        { Referer: 'http://localhost:8787/' },
        { Origin: production, 'Sec-Fetch-Site': 'cross-site' },
        {},
      ] as HeadersInit[]) {
        const blocked = await worker.fetch(new Request(production + '/api/turn', { headers }), env);
        expect(blocked.status).toBe(403);
        expect(blocked.headers.get('Cache-Control')).toBe('no-store');
        expect(blocked.headers.get('Access-Control-Allow-Origin')).toBeNull();
        expect(await blocked.json()).toEqual({ error: 'forbidden' });
      }
      const badMethod = await worker.fetch(new Request(production + '/api/turn', {
        method: 'POST', headers: { Origin: production },
      }), env);
      expect(badMethod.status).toBe(405);
      expect(badMethod.headers.get('Allow')).toBe('GET');
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Unreachable co-op shows normalized room, TURN diagnostics, timeout, Retry and Cancel', async ({ page }) => {
  await page.clock.install();
  await page.routeWebSocket(/^wss:/, () => {});
  let attempts = 0;
  const warnings: string[] = [];
  page.on('console', (msg) => { if (msg.type() === 'warning') warnings.push(msg.text()); });
  await page.route('**/api/turn', (route) => {
    attempts++;
    return route.fulfill({ status: 403, json: { error: 'forbidden' } });
  });
  await page.goto('/?room=%20pc-cr%20');
  await expect(page.getByTestId('room-code-input')).toHaveValue('PCCR');
  await page.getByTestId('btn-join').click();
  const status = page.getByTestId('waiting-status');
  await expect(status).toHaveText('Finding room PCCR...');
  await expect(page.getByTestId('waiting-note')).toContainText('TURN could not be reached');
  expect(warnings.some((warning) => /HTTP 403.*forbidden/.test(warning))).toBe(true);
  await page.clock.fastForward(15_100);
  await expect(status).toContainText('Join timed out');
  await expect(page.getByTestId('waiting-note')).toBeVisible();
  await page.getByTestId('btn-retry-join').click();
  await expect(status).toHaveText('Finding room PCCR...');
  expect(attempts).toBe(2);
  await page.getByTestId('btn-cancel-lobby').click();
  await page.clock.fastForward(15_100);
  await expect(page.getByTestId('lobby-main')).toBeVisible();
  await expect(status).toBeHidden();
});

test('A stalled TURN fetch falls back without delaying the join deadline', async ({ page }) => {
  await page.routeWebSocket(/^wss:/, () => {});
  await page.route('**/api/turn', () => {});
  await page.goto('/?room=PCCR');
  await page.getByTestId('btn-join').click();
  const status = page.getByTestId('waiting-status');
  await expect(status).toHaveText('Preparing connection...');
  await expect(status).toHaveText('Finding room PCCR...', { timeout: 8000 });
  await expect(page.getByTestId('waiting-note')).toContainText('TURN could not be reached');
  await page.getByTestId('btn-cancel-lobby').click();
});

test('Hosting shows only the staging controls and fits desktop, landscape and portrait', async ({ page }) => {
  await page.routeWebSocket(/^wss:/, () => {});
  await page.route('**/api/turn', (route) => route.fulfill({ json: { iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }], fallback: true } }));
  await page.goto('/');
  await page.getByTestId('btn-host').click();
  await expect(page.getByTestId('waiting-status')).toContainText('ready');
  await expect(page.getByTestId('btn-start-match')).toBeEnabled();
  for (const viewport of [{ width: 1280, height: 720 }, { width: 844, height: 390 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    await expect(page.getByTestId('mission-selectors')).toBeHidden();
    const config = page.getByTestId('waiting-host-config');
    await expect(config).toBeVisible();
    await expect(config.locator('[data-host-map]:visible')).toHaveCount(3);
    await expect(config.locator('[data-host-mode]:visible')).toHaveCount(2);
    await expect(page.getByRole('combobox')).toHaveCount(1);
    const lobby = (await page.getByTestId('lobby-waiting').boundingBox())!;
    expect(lobby.x).toBeGreaterThanOrEqual(0);
    expect(lobby.y).toBeGreaterThanOrEqual(0);
    expect(lobby.x + lobby.width).toBeLessThanOrEqual(viewport.width);
    expect(lobby.y + lobby.height).toBeLessThanOrEqual(viewport.height);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(1);
  }
  await page.getByTestId('btn-cancel-lobby').click();
  await expect(page.getByTestId('mission-selectors')).toBeVisible();
});
