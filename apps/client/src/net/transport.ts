import type { GameMode, MapId, PlayerInput, SimEvent, Snapshot } from '@chokepoint/engine';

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
        mapId: parsed.mapId === 'precinct' ? 'precinct' : 'safehouse',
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

export async function fetchIceServers(): Promise<RTCIceServer[]> {
  const fallback: RTCIceServer[] = [{ urls: 'stun:stun.cloudflare.com:3478' }];
  try {
    const res = await fetch('./api/turn', { cache: 'no-store' });
    if (!res.ok) return fallback;
    const data = (await res.json()) as { iceServers?: RTCIceServer[] };
    if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
      return data.iceServers;
    }
    return fallback;
  } catch {
    return fallback;
  }
}

/** Full loot frames carry their revision so a peer can reject deltas that arrive before their loot. */
export type WireSnapshot = Omit<Snapshot, 'containers' | 'drops'> & {
  lootTick: number;
  containers?: Snapshot['containers'];
  drops?: Snapshot['drops'];
};

export function snapshotForWire(snap: Snapshot, previous: Snapshot | null, lootTick: number): WireSnapshot {
  const { containers, drops, ...frame } = snap;
  if (!previous || snap.wave !== previous.wave || containers.length !== previous.containers.length ||
      drops.length !== previous.drops.length ||
      containers.some((item, i) => {
        const old = previous.containers[i];
        return item.id !== old.id || item.opened !== old.opened ||
          item.openProgress !== old.openProgress || item.openerId !== old.openerId;
      }) || drops.some((item, i) => item.id !== previous.drops[i].id)) {
    return { ...snap, lootTick: snap.tick };
  }
  return { ...frame, lootTick };
}
