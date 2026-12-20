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
import { joinRoom, selfId, type Room } from 'trystero/nostr';
import {
  COOP_APP_ID,
  COOP_PROTOCOL_VERSION,
  COOP_RELAY_URLS,
  VERSION_MISMATCH,
  normalizeRoomCode,
  closeRoom,
  waitForRoomExit,
  fetchIceServers,
  generateRoomCode,
  saveCheckpointLocal,
  snapshotForWire,
  type LobbyMember,
  type LobbyUpdate,
  type NetConnectOptions,
  type NetTransport,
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
  private attempt: AbortController | null = null;
  private connectionNote?: string;

  constructor(private readonly openRoom = joinRoom, private readonly loadIce = fetchIceServers) {}
  private resumeCheckpointJson: string | null = null;
  private inputsByPlayer: Record<string, PlayerInput | undefined> = {};
  private tickTimer: ReturnType<typeof setInterval> | null = null;

  private sendSnapAction: ((payload: string, target?: string | string[] | null) => Promise<void[]>) | null = null;
  private sendEventsAction: ((payload: string, target?: string | string[] | null) => Promise<void[]>) | null = null;
  private sendLobbyAction: ((payload: string, target?: string | string[] | null) => Promise<void[]>) | null = null;

  private snapListeners = new Set<(s: Snapshot) => void>();
  private eventListeners = new Set<(e: SimEvent[]) => void>();
  private lobbyListeners = new Set<(l: LobbyUpdate) => void>();

  async connect(options: NetConnectOptions): Promise<void> {
    this.disconnect();
    const attempt = new AbortController();
    this.attempt = attempt;
    const hostName = options.playerName.trim() || 'Host';
    this.roomCode = normalizeRoomCode(options.roomCode) || generateRoomCode();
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

    const { iceServers, connectionNote } = await this.loadIce(attempt.signal);
    await waitForRoomExit(this.roomCode);
    if (attempt.signal.aborted) return;
    this.connectionNote = connectionNote;
    let room: Room;
    try {
      room = this.openRoom(
        {
          appId: COOP_APP_ID,
          password: options.password?.trim() || undefined,
          relayUrls: COOP_RELAY_URLS,
          rtcConfig: { iceServers },
        },
        this.roomCode,
      );
    } catch {
      this.broadcastLobby('Could not start signaling.', 'Could not create the room. Check your connection and try hosting again.');
      return;
    }
    this.room = room;

    const [sendSnap] = room.makeAction<string>('snap');
    const [sendEv] = room.makeAction<string>('ev');
    const [sendLobby] = room.makeAction<string>('lobby');
    const [sendVersion] = room.makeAction<string>('version');
    const [, onHello] = room.makeAction<string>('hello');
    const [, onInput] = room.makeAction<string>('inp');
    const [, onResync] = room.makeAction<string>('resync');

    this.sendSnapAction = sendSnap;
    this.sendEventsAction = sendEv;
    this.sendLobbyAction = sendLobby;

    onHello((raw, peerId) => {
      if (attempt.signal.aborted) return;
      let hello: { name?: string; protocolVersion?: string } | null;
      try {
        hello = JSON.parse(raw);
      } catch {
        return;
      }
      if (hello?.protocolVersion !== COOP_PROTOCOL_VERSION) {
        void sendVersion(COOP_PROTOCOL_VERSION, peerId);
        void sendLobby(JSON.stringify(this.lobbyUpdate(VERSION_MISMATCH, VERSION_MISMATCH)), peerId);
        return;
      }

      if (!this.members.has(peerId) && this.members.size >= MAX_PLAYERS) {
        const error = 'Room is full. Ask the host to free a slot and retry.';
        void sendLobby(JSON.stringify(this.lobbyUpdate(error, error)), peerId);
        return;
      }

      const name = (typeof hello.name === 'string' && hello.name.trim().slice(0, 18)) || `Op ${this.members.size + 1}`;
      this.members.set(peerId, { id: peerId, name, isHost: false });
      if (this.state) addPlayerToState(this.state, peerId, name, getMapById(this.state.mapId));
      this.broadcastLobby(`Room ${this.roomCode} · ${this.members.size}/${MAX_PLAYERS} connected`);
      this.sendFullSnapshot(peerId);
    });

    onResync((_raw, peerId) => {
      if (!attempt.signal.aborted && this.members.has(peerId)) this.sendFullSnapshot(peerId);
    });

    onInput((raw, peerId) => {
      if (attempt.signal.aborted || !this.members.has(peerId) || !this.started) return;
      try {
        const input = JSON.parse(raw) as PlayerInput;
        this.inputsByPlayer[peerId] = input;
      } catch {
        // ignore invalid peer input
      }
    });

    room.onPeerJoin((peerId) => {
      if (!attempt.signal.aborted) void sendVersion(COOP_PROTOCOL_VERSION, peerId);
    });

    room.onPeerLeave((peerId) => {
      if (attempt.signal.aborted || !this.members.delete(peerId)) return;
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
    if (this.started || !this.room) return;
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
    this.sendToMembers(this.sendSnapAction, frame);

    this.tickTimer = setInterval(() => this.tick(), DT * 1000);
  }

  sendInput(input: PlayerInput): void {
    this.inputsByPlayer[this.localPlayerId] = input;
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
    this.attempt?.abort();
    this.attempt = null;
    this.connectionNote = undefined;
    this.sendSnapAction = null;
    this.sendEventsAction = null;
    this.sendLobbyAction = null;
    if (this.tickTimer !== null) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    if (this.room) closeRoom(this.roomCode, this.room);
    this.room = null;
    this.state = null;
    this.lastBroadcast = null;
    this.lootTick = 0;
    this.fortTick = 0;
    this.started = false;
    this.inputsByPlayer = {};
    this.members.clear();
  }

  private sendFullSnapshot(peerId: string): void {
    if (!this.state) return;
    const snap = createSnapshot(this.state);
    void this.sendSnapAction?.(JSON.stringify({ ...snap, lootTick: this.lootTick, fortTick: this.fortTick }), peerId);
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
      this.sendToMembers(this.sendEventsAction, events);
    }

    const snap = createSnapshot(this.state);
    this.emitSnapshot(snap);
    const frame = snapshotForWire(snap, this.lastBroadcast, this.lootTick, this.fortTick);
    this.lootTick = frame.lootTick;
    this.fortTick = frame.fortTick;
    this.lastBroadcast = snap;
    this.sendToMembers(this.sendSnapAction, frame);
  }

  private lobbyUpdate(statusText: string, error?: string): LobbyUpdate {
    return {
      mode: 'host',
      roomCode: this.roomCode,
      members: Array.from(this.members.values()),
      started: !error && this.started,
      mapId: this.mapId,
      gameMode: this.gameMode,
      botCount: this.botCount,
      pingMs: 0,
      statusText,
      error,
      protocolVersion: COOP_PROTOCOL_VERSION,
      connecting: !this.room && !error,
      connectionNote: this.connectionNote,
    };
  }

  private broadcastLobby(statusText: string, error?: string): void {
    const update = this.lobbyUpdate(statusText, error);
    for (const cb of this.lobbyListeners) cb(update);
    this.sendToMembers(this.sendLobbyAction, update);
  }

  private sendToMembers(send: typeof this.sendLobbyAction, payload: unknown): void {
    if (!send || this.members.size <= 1) return;
    const targets = Array.from(this.members.keys()).filter((id) => id !== this.localPlayerId);
    void send(JSON.stringify(payload), targets);
  }

  private emitSnapshot(s: Snapshot): void {
    for (const cb of this.snapListeners) cb(s);
  }

  private emitEvents(e: SimEvent[]): void {
    for (const cb of this.eventListeners) cb(e);
  }
}
