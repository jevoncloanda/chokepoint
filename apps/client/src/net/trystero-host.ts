import {
  addPlayerToState,
  createGameState,
  createSnapshot,
  DT,
  getMapById,
  MAX_PLAYERS,
  MAX_SQUAD_BOTS,
  parseMapId,
  removePlayerFromState,
  restoreCheckpoint,
  serializeCheckpoint,
  setSquadBots,
  stepSimulation,
  type GameMode,
  type GameState,
  type MapId,
  type PlayerInput,
  type SimEvent,
  type Snapshot,
} from '@chokepoint/engine';
import { PingGate, type PingRequest, type TacticalPing } from '../tactical-ping';
import { joinRoom, selfId, type Room } from 'trystero/nostr';
import {
  COOP_APP_ID,
  fetchIceServers,
  generateRoomCode,
  saveCheckpointLocal,
  snapshotForWire,
  type LobbyMember,
  type LobbyUpdate,
  type NetConnectOptions,
  type NetTransport,
  queuePlayerInput,
} from './transport';

/**
 * Host-as-Server NetTransport over Trystero (Nostr signaling + Cloudflare TURN).
 * Host's own inputs route through the exact same `inputsByPlayer` queue as remote peers.
 */
export class TrysteroHostTransport implements NetTransport {
  readonly localPlayerId: string = selfId;
  readonly isHost = true;

  private room: Room | null = null;
  private roomCode = '';
  private mapId: MapId = 'safehouse';
  private gameMode: GameMode = 'standard';
  private botCount = 0;
  private members = new Map<string, LobbyMember>();
  private state: GameState | null = null;
  private lastBroadcast: Snapshot | null = null;
  private lootTick = 0;
  private fortTick = 0;
  private started = false;
  private resumeCheckpointJson: string | null = null;
  private inputsByPlayer: Record<string, PlayerInput | undefined> = {};
  private tickTimer: number | null = null;

  private sendSnapAction: ((payload: string, target?: string | string[] | null) => Promise<void[]>) | null = null;
  private sendEventsAction: ((payload: string, target?: string | string[] | null) => Promise<void[]>) | null = null;
  private sendLobbyAction: ((payload: string, target?: string | string[] | null) => Promise<void[]>) | null = null;

  private pingGate = new PingGate();
  private sendPingEvent: ((payload: string, target?: string[]) => Promise<void[]>) | null = null;
  private pingListeners = new Set<(ping: TacticalPing) => void>();

  private snapListeners = new Set<(s: Snapshot) => void>();
  private eventListeners = new Set<(e: SimEvent[]) => void>();
  private lobbyListeners = new Set<(l: LobbyUpdate) => void>();

  async connect(options: NetConnectOptions): Promise<void> {
    const hostName = options.playerName.trim() || 'Host';
    this.roomCode = (options.roomCode?.trim().toUpperCase() || generateRoomCode()).slice(0, 8);
    this.resumeCheckpointJson = options.resumeCheckpointJson ?? null;
    this.mapId = options.mapId ?? 'safehouse';
    this.gameMode = options.gameMode ?? 'standard';
    this.botCount = options.botCount ?? 0;

    if (this.resumeCheckpointJson) {
      try {
        const parsed = JSON.parse(this.resumeCheckpointJson) as { mapId?: MapId; mode?: GameMode; botCount?: number };
        if (parsed.mapId) this.mapId = parseMapId(parsed.mapId);
        if (parsed.mode === 'marathon' || parsed.mode === 'standard') this.gameMode = parsed.mode;
        this.botCount = Number.isInteger(parsed.botCount) ? Math.max(0, Math.min(MAX_SQUAD_BOTS, parsed.botCount!)) : 0;
      } catch {
        // ignore invalid checkpoint preview
      }
    }

    this.members.clear();
    this.members.set(this.localPlayerId, {
      id: this.localPlayerId,
      name: hostName,
      isHost: true,
    });

    this.broadcastLobby(`Connecting room ${this.roomCode}...`);

    const iceServers = await fetchIceServers();
    const room = joinRoom(
      {
        appId: COOP_APP_ID,
        password: options.password?.trim() || undefined,
        rtcConfig: { iceServers },
      },
      this.roomCode
    );
    this.room = room;

    const [sendSnap] = room.makeAction<string>('snap');
    const [sendEv] = room.makeAction<string>('ev');
    const [sendLobby] = room.makeAction<string>('lobby');
    const [, onHello] = room.makeAction<string>('hello');
    const [, onInput] = room.makeAction<string>('inp');
    const [, onPingRequest] = room.makeAction<string>('pingreq');
    const [sendPingEvent] = room.makeAction<string>('pingevent');
    this.sendPingEvent = sendPingEvent;
    onPingRequest((raw, peerId) => {
      if (typeof raw !== 'string' || raw.length > 128) return;
      try { this.acceptPing(peerId, JSON.parse(raw)); } catch { /* malformed request */ }
    });

    this.sendSnapAction = sendSnap;
    this.sendEventsAction = sendEv;
    this.sendLobbyAction = sendLobby;

    onHello((raw, peerId) => {
      let name = `Op ${this.members.size + 1}`;
      try {
        const msg = JSON.parse(raw) as { name?: string };
        if (msg.name && msg.name.trim()) name = msg.name.trim().slice(0, 18);
      } catch {
        // ignore malformed hello
      }

      if (!this.members.has(peerId) && this.members.size >= MAX_PLAYERS) {
        return;
      }

      this.members.set(peerId, { id: peerId, name, isHost: false });
      if (this.state) {
        addPlayerToState(this.state, peerId, name, getMapById(this.state.mapId));
        const snap = createSnapshot(this.state);
        void this.sendSnapAction?.(
          JSON.stringify({ ...snap, lootTick: this.lootTick, fortTick: this.fortTick }),
          peerId
        );
      }
      this.broadcastLobby(`Room ${this.roomCode} · ${this.members.size}/${MAX_PLAYERS} squad ready`);
    });

    onInput((raw, peerId) => {
      try {
        const input = JSON.parse(raw) as PlayerInput;
        this.inputsByPlayer[peerId] = queuePlayerInput(
          this.inputsByPlayer[peerId], input, this.state?.players[peerId]?.lastProcessedSeq ?? 0,
        );
      } catch {
        // ignore invalid peer input
      }
    });

    room.onPeerJoin((peerId) => {
      if (this.members.size < MAX_PLAYERS && !this.members.has(peerId)) {
        this.members.set(peerId, {
          id: peerId,
          name: `Op ${this.members.size + 1}`,
          isHost: false,
        });
      }
      this.broadcastLobby(`Room ${this.roomCode} · ${this.members.size}/${MAX_PLAYERS} connected`);
    });

    room.onPeerLeave((peerId) => {
      this.members.delete(peerId);
      this.pingGate.forget(peerId);
      delete this.inputsByPlayer[peerId];
      if (this.state) {
        removePlayerFromState(this.state, peerId);
        if (this.state.phase === 'prep') setSquadBots(this.state, this.botCount);
      }
      this.broadcastLobby(`Room ${this.roomCode} · ${this.members.size}/${MAX_PLAYERS} connected`);
    });

    this.broadcastLobby(`Room ${this.roomCode} ready — share link or Start Match`);
  }

  setRoomConfig(mapId: MapId, gameMode: GameMode, botCount = this.botCount): void {
    if (this.started) return;
    this.mapId = mapId;
    this.gameMode = gameMode;
    this.botCount = botCount;
    this.broadcastLobby(`Room ${this.roomCode} · ${this.members.size}/${MAX_PLAYERS} connected`);
  }

  startMatch(): void {
    if (this.started) return;
    this.started = true;

    const memberList = Array.from(this.members.values());
    if (this.resumeCheckpointJson) {
      try {
        const restored = restoreCheckpoint(this.resumeCheckpointJson, undefined, memberList);
        setSquadBots(restored, this.botCount);
        this.state = restored;
        this.mapId = restored.mapId;
        this.gameMode = restored.mode;
      } catch {
        this.state = createGameState({
          seed: (Date.now() & 0xffffffff) >>> 0,
          mapId: this.mapId,
          mode: this.gameMode,
          botCount: this.botCount,
          players: memberList.map((m) => ({ id: m.id, name: m.name })),
        });
      }
    } else {
      this.state = createGameState({
        seed: (Date.now() & 0xffffffff) >>> 0,
        mapId: this.mapId,
        mode: this.gameMode,
        botCount: this.botCount,
        players: memberList.map((m) => ({ id: m.id, name: m.name })),
      });
    }

    this.broadcastLobby(`Match live · Room ${this.roomCode}`);

    const snap = createSnapshot(this.state);
    this.emitSnapshot(snap);
    const frame = snapshotForWire(snap, this.lastBroadcast, this.lootTick, this.fortTick);
    this.lootTick = frame.lootTick;
    this.fortTick = frame.fortTick;
    this.lastBroadcast = snap;
    void this.sendSnapAction?.(JSON.stringify(frame));

    this.tickTimer = window.setInterval(() => this.tick(), DT * 1000);
  }

  sendInput(input: PlayerInput): void {
    this.inputsByPlayer[this.localPlayerId] = queuePlayerInput(
      this.inputsByPlayer[this.localPlayerId], input, this.state?.players[this.localPlayerId]?.lastProcessedSeq ?? 0,
    );
  }

  sendTacticalPing(request: PingRequest): void {
    this.acceptPing(this.localPlayerId, request);
  }

  onTacticalPing(cb: (ping: TacticalPing) => void): () => void {
    this.pingListeners.add(cb);
    return () => this.pingListeners.delete(cb);
  }

  private acceptPing(playerId: string, value: unknown): void {
    const state = this.state;
    if (!state || (state.phase !== 'prep' && state.phase !== 'wave') || !this.members.has(playerId)) return;
    const player = state.players[playerId];
    if (!player || player.status === 'dead') return;
    const map = getMapById(state.mapId);
    const ping = this.pingGate.accept(playerId, value, performance.now(), map.width, map.height);
    if (!ping) return;
    for (const cb of this.pingListeners) cb(ping);
    const peers = Array.from(this.members.keys()).filter((id) => id !== this.localPlayerId);
    if (peers.length) void this.sendPingEvent?.(JSON.stringify(ping), peers);
  }

  onSnapshot(cb: (snapshot: Snapshot) => void): () => void {
    this.snapListeners.add(cb);
    return () => this.snapListeners.delete(cb);
  }

  onEvent(cb: (events: SimEvent[]) => void): () => void {
    this.eventListeners.add(cb);
    return () => this.eventListeners.delete(cb);
  }

  onLobbyUpdate(cb: (update: LobbyUpdate) => void): () => void {
    this.lobbyListeners.add(cb);
    return () => this.lobbyListeners.delete(cb);
  }

  disconnect(): void {
    if (this.tickTimer !== null) {
      window.clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    void this.room?.leave();
    this.room = null;
    this.state = null;
    this.lastBroadcast = null;
    this.lootTick = 0;
    this.fortTick = 0;
    this.started = false;
    this.inputsByPlayer = {};
    this.pingGate.clear();
    this.sendPingEvent = null;
    this.members.clear();
  }

  private tick(): void {
    if (!this.state) return;
    const map = getMapById(this.state.mapId);
    const events = stepSimulation(this.state, this.inputsByPlayer, map);

    if (events.some((e) => e.type === 'wave_clear')) {
      saveCheckpointLocal(serializeCheckpoint(this.state));
    }

    if (events.length > 0) {
      this.emitEvents(events);
      void this.sendEventsAction?.(JSON.stringify(events));
    }

    const snap = createSnapshot(this.state);
    this.emitSnapshot(snap);
    const frame = snapshotForWire(snap, this.lastBroadcast, this.lootTick, this.fortTick);
    this.lootTick = frame.lootTick;
    this.fortTick = frame.fortTick;
    this.lastBroadcast = snap;
    void this.sendSnapAction?.(JSON.stringify(frame));
  }

  private broadcastLobby(statusText: string): void {
    const update: LobbyUpdate = {
      mode: 'host',
      roomCode: this.roomCode,
      members: Array.from(this.members.values()),
      started: this.started,
      mapId: this.mapId,
      gameMode: this.gameMode,
      botCount: this.botCount,
      pingMs: 0,
      statusText,
    };
    for (const cb of this.lobbyListeners) cb(update);
    void this.sendLobbyAction?.(JSON.stringify(update));
  }

  private emitSnapshot(s: Snapshot): void {
    for (const cb of this.snapListeners) cb(s);
  }

  private emitEvents(e: SimEvent[]): void {
    for (const cb of this.eventListeners) cb(e);
  }
}
