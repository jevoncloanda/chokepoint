import { parseMapId, type GameMode, type MapId, type PlayerInput, type SimEvent, type Snapshot } from '@chokepoint/engine';

import type { PingRequest, TacticalPing } from '../tactical-ping';

export const COOP_APP_ID = 'chokepoint-coop-v07';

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
  sendTacticalPing?(request: PingRequest): void;
  onTacticalPing?(cb: (ping: TacticalPing) => void): () => void;
  onSnapshot(cb: (snapshot: Snapshot) => void): () => void;
  onEvent(cb: (events: SimEvent[]) => void): () => void;
  onLobbyUpdate(cb: (update: LobbyUpdate) => void): () => void;
  disconnect(): void;
}

/** Keep one-shot edges when a newer movement frame arrives before the simulation tick. */
export function queuePlayerInput(
  previous: PlayerInput | undefined,
  input: PlayerInput,
  consumedSeq: number,
): PlayerInput | undefined {
  if (!Number.isFinite(input.seq) || input.seq <= (previous?.seq ?? consumedSeq)) return previous;
  if (!previous || previous.seq <= consumedSeq) return input;
  return {
    ...input,
    interactTap: input.interactTap || previous.interactTap,
    interactCancel: input.interactCancel || previous.interactCancel,
    pressed: { ...previous.pressed, ...input.pressed },
  };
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
      (gen && oldGen && (gen.hp !== oldGen.hp || gen.maxHp !== oldGen.maxHp || gen.online !== oldGen.online || gen.intact !== oldGen.intact))) {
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
