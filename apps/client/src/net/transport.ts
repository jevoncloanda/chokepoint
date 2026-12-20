import { parseMapId, type GameMode, type MapId, type PlayerInput, type SimEvent, type Snapshot } from '@chokepoint/engine';

// Keep the signaling namespace stable so older tabs can receive a version error.
export const COOP_APP_ID = 'chokepoint-coop-v07';
export const COOP_PROTOCOL_VERSION = 'v08';
export const VERSION_MISMATCH = 'Version mismatch — refresh both devices';
export const TURN_FALLBACK_NOTE = 'TURN could not be reached. Direct connections may fail on mobile data.';
export const COOP_RELAY_URLS = [
  'wss://relay.damus.io',
  'wss://nos.lol',
  'wss://relay.primal.net',
  'wss://relay.mostro.network',
  'wss://nostr.vulpem.com',
  'wss://black.nostrcity.club',
  'wss://relay.oldenburg.cool',
];

export function normalizeRoomCode(code = ''): string {
  return code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}

// Trystero keeps a room registered until its asynchronous leave finishes.
const closingRooms = new Map<string, Promise<void>>();

export async function waitForRoomExit(code: string): Promise<void> {
  await closingRooms.get(code);
}

export function closeRoom(code: string, room: { leave(): Promise<void> }): void {
  const closing = room.leave().catch(() => {});
  closingRooms.set(code, closing);
  void closing.then(() => {
    if (closingRooms.get(code) === closing) closingRooms.delete(code);
  });
}

export interface LobbyMember {
  id: string;
  name: string;
  isHost: boolean;
}

export interface LobbyUpdate {
  mode: 'solo' | 'host' | 'peer';
  roomCode: string;
  members: LobbyMember[];
  started: boolean;
  statusText: string;
  error?: string;
  protocolVersion?: string;
  connectionNote?: string;
  connecting?: boolean;
  mapId?: MapId;
  gameMode?: GameMode;
  botCount?: number;
  pingMs?: number | null;
}

export interface NetConnectOptions {
  playerName: string;
  roomCode?: string;
  password?: string;
  resumeCheckpointJson?: string | null;
  mapId?: MapId;
  gameMode?: GameMode;
  botCount?: number;
}

/**
 * Thin Network Boundary.
 * All WebRTC / Trystero / loopback details stay strictly behind this interface.
 */
export interface NetTransport {
  readonly localPlayerId: string;
  readonly isHost: boolean;
  connect(options: NetConnectOptions): Promise<void>;
  startMatch?(): void;
  setRoomConfig?(mapId: MapId, gameMode: GameMode, botCount?: number): void;
  sendInput(input: PlayerInput): void;
  onSnapshot(cb: (snapshot: Snapshot) => void): () => void;
  onEvent(cb: (events: SimEvent[]) => void): () => void;
  onLobbyUpdate(cb: (update: LobbyUpdate) => void): () => void;
  disconnect(): void;
}

export const CHECKPOINT_STORAGE_KEY = 'chokepoint_wave_checkpoint_v1';

export function saveCheckpointLocal(json: string): void {
  try {
    localStorage.setItem(CHECKPOINT_STORAGE_KEY, json);
  } catch {
    // Ignore storage quota / privacy errors
  }
}

export function loadCheckpointLocal(): string | null {
  try {
    const raw = localStorage.getItem(CHECKPOINT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { version?: number; wave?: number };
    if (parsed && parsed.version === 1 && typeof parsed.wave === 'number') {
      return raw;
    }
    return null;
  } catch {
    return null;
  }
}

export interface CheckpointSummary {
  wave: number;
  players: number;
  mapId: MapId;
  gameMode: GameMode;
}

export function getSavedCheckpointSummary(): CheckpointSummary | null {
  const raw = loadCheckpointLocal();
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as {
      wave?: number;
      players?: unknown[];
      mapId?: MapId;
      mode?: GameMode;
    };
    if (typeof parsed.wave === 'number' && Array.isArray(parsed.players)) {
      return {
        wave: parsed.wave,
        players: parsed.players.length,
        mapId: parseMapId(parsed.mapId),
        gameMode: parsed.mode === 'marathon' ? 'marathon' : 'standard',
      };
    }
  } catch {
    // ignore
  }
  return null;
}

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

export function generateRoomCode(): string {
  const arr = new Uint8Array(4);
  crypto.getRandomValues(arr);
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += ROOM_ALPHABET[arr[i] % ROOM_ALPHABET.length];
  }
  return code;
}

const STUN: RTCIceServer[] = [
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.l.google.com:19302' },
];

export async function fetchIceServers(signal?: AbortSignal): Promise<{
  iceServers: RTCIceServer[];
  connectionNote?: string;
}> {
  const fallback = { iceServers: STUN, connectionNote: TURN_FALLBACK_NOTE };
  let status: number | undefined;
  let preview = '';
  try {
    const timeout = AbortSignal.timeout(5000);
    const response = await fetch('./api/turn', {
      cache: 'no-store',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    status = response.status;
    const body = await response.text();
    const data = response.ok ? JSON.parse(body) as { iceServers?: RTCIceServer | RTCIceServer[]; fallback?: boolean } : null;
    const entries = Array.isArray(data?.iceServers) ? data.iceServers : [data?.iceServers];
    const turn = entries.flatMap((entry) => {
      if (!entry?.username || !entry.credential) return [];
      const urls = (Array.isArray(entry.urls) ? entry.urls : [entry.urls]).filter(
        (url) => typeof url === 'string' && /^turns?:[^\s]+$/i.test(url),
      );
      return urls.length ? [{ ...entry, urls }] : [];
    });
    if (!data?.fallback && turn.length) return { iceServers: [...STUN, ...turn] };
    // Successful responses can contain short-lived relay credentials.
    preview = response.ok ? 'No usable TURN credentials returned' : body
      .replace(/("(?:credential|username)"\s*:\s*)"[^"]*"/gi, '$1"[redacted]"')
      .replace(/\s+/g, ' ').slice(0, 160);
  } catch (error) {
    preview = error instanceof Error ? error.name : 'Request failed';
  }
  if (!signal?.aborted) console.warn(`[co-op] /api/turn ${status === undefined ? 'request failed' : `HTTP ${status}`} · ${preview}. Using STUN.`);
  return fallback;
}

/**
 * Full loot and fortification frames carry their revision ticks so peers reject deltas that
 * arrive out of order and avoid per-tick serialization bloat for static world defenses.
 */
export type WireSnapshot = Omit<
  Snapshot,
  | 'containers'
  | 'drops'
  | 'barricades'
  | 'traps'
  | 'worklamps'
  | 'interiorDoors'
  | 'windows'
  | 'generator'
  | 'workbenchTier'
  | 'workbenchProgress'
  | 'workbenchCraftIdx'
> & {
  lootTick: number;
  fortTick: number;
  containers?: Snapshot['containers'];
  drops?: Snapshot['drops'];
  barricades?: Snapshot['barricades'];
  traps?: Snapshot['traps'];
  worklamps?: Snapshot['worklamps'];
  interiorDoors?: Snapshot['interiorDoors'];
  windows?: Snapshot['windows'];
  /** Sent with every fortification frame; `null` on maps without a generator. */
  generator?: Snapshot['generator'];
  workbenchTier?: Snapshot['workbenchTier'];
  workbenchProgress?: Snapshot['workbenchProgress'];
  workbenchCraftIdx?: Snapshot['workbenchCraftIdx'];
};

function lootChanged(snap: Snapshot, prev: Snapshot | null): boolean {
  if (!prev || snap.wave !== prev.wave) return true;
  if (snap.containers.length !== prev.containers.length || snap.drops.length !== prev.drops.length) return true;
  if (snap.containers.some((item, i) => {
    const old = prev.containers[i];
    return item.id !== old.id || item.opened !== old.opened ||
      item.openProgress !== old.openProgress || item.openerId !== old.openerId;
  })) return true;
  return snap.drops.some((item, i) => item.id !== prev.drops[i].id);
}

function fortChanged(snap: Snapshot, prev: Snapshot | null): boolean {
  if (!prev) return true;
  const gen = snap.generator;
  const oldGen = prev.generator;
  if ((gen === null) !== (oldGen === null) ||
      (gen && oldGen && (gen.hp !== oldGen.hp || gen.online !== oldGen.online || gen.intact !== oldGen.intact))) {
    return true;
  }
  if (
    snap.workbenchTier !== prev.workbenchTier ||
    snap.workbenchProgress !== prev.workbenchProgress ||
    snap.workbenchCraftIdx !== prev.workbenchCraftIdx
  ) return true;
  if (
    snap.barricades.length !== prev.barricades.length ||
    snap.traps.length !== prev.traps.length ||
    snap.worklamps.length !== prev.worklamps.length ||
    snap.interiorDoors.length !== prev.interiorDoors.length ||
    snap.windows.length !== prev.windows.length
  ) return true;
  if (snap.barricades.some((b, i) => {
    const old = prev.barricades[i];
    return b.id !== old.id || b.hp !== old.hp || b.maxHp !== old.maxHp || b.tier !== old.tier ||
      b.interior !== old.interior || b.wasDamaged !== old.wasDamaged || b.doorOpen !== old.doorOpen || b.leafHp !== old.leafHp;
  })) return true;
  if (snap.traps.some((t, i) => {
    const old = prev.traps[i];
    return t.id !== old.id || t.built !== old.built || t.hp !== old.hp || t.sprung !== old.sprung || t.ownerId !== old.ownerId;
  })) return true;
  if (snap.worklamps.some((w, i) => w.built !== prev.worklamps[i].built || w.hp !== prev.worklamps[i].hp)) return true;
  if (snap.windows.some((w, i) => {
    const old = prev.windows[i];
    return w.id !== old.id || w.glassIntact !== old.glassIntact || w.tier !== old.tier || w.hp !== old.hp;
  })) return true;
  return snap.interiorDoors.some((d, i) => {
    const old = prev.interiorDoors[i];
    return d.status !== old.status || d.hp !== old.hp || d.swingDir !== old.swingDir;
  });
}

export function snapshotForWire(
  snap: Snapshot,
  previous: Snapshot | null,
  lootTick: number,
  fortTick: number,
): WireSnapshot {
  const {
    containers,
    drops,
    barricades,
    traps,
    worklamps,
    interiorDoors,
    windows,
    generator,
    workbenchTier,
    workbenchProgress,
    workbenchCraftIdx,
    ...base
  } = snap;
  const sendLoot = lootChanged(snap, previous);
  const sendFort = fortChanged(snap, previous);
  return {
    ...base,
    lootTick: sendLoot ? snap.tick : lootTick,
    fortTick: sendFort ? snap.tick : fortTick,
    ...(sendLoot ? { containers, drops } : {}),
    ...(sendFort
      ? { barricades, traps, worklamps, interiorDoors, windows, generator, workbenchTier, workbenchProgress, workbenchCraftIdx }
      : {}),
  };
}
