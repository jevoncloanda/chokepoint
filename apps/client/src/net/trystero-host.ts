import {
  addPlayerToState,
  createGameState,
  createSnapshot,
  DEFAULT_MAP,
  DT,
  MAX_PLAYERS,
  removePlayerFromState,
  restoreCheckpoint,
  serializeCheckpoint,
  stepSimulation,
  type GameState,
  type PlayerInput,
  type SimEvent,
  type Snapshot,
} from '@chokepoint/engine';
import { joinRoom, selfId, type Room } from 'trystero/nostr';
import {
  fetchIceServers,
  generateRoomCode,
  saveCheckpointLocal,
  type LobbyMember,
  type LobbyUpdate,
  type NetConnectOptions,
  type NetTransport,
} from './transport';

const APP_ID = 'chokepoint-coop-v01';

/**
 * Host-as-Server NetTransport over Trystero (Nostr signaling + Cloudflare TURN).
 * Host's own inputs route through the exact same `inputsByPlayer` queue as remote peers.
 */
export class TrysteroHostTransport implements NetTransport {
  readonly localPlayerId: string = selfId;
  readonly isHost = true;

  private room: Room | null = null;
  private roomCode = '';
  private members = new Map<string, LobbyMember>();
  private state: GameState | null = null;
  private started = false;
  private resumeCheckpointJson: string | null = null;
  private inputsByPlayer: Record<string, PlayerInput | undefined> = {};
  private tickTimer: number | null = null;

  private sendSnapAction: ((payload: string, target?: string | string[] | null) => Promise<void[]>) | null = null;
  private sendEventsAction: ((payload: string, target?: string | string[] | null) => Promise<void[]>) | null = null;
  private sendLobbyAction: ((payload: string, target?: string | string[] | null) => Promise<void[]>) | null = null;

  private snapListeners = new Set<(s: Snapshot) => void>();
  private eventListeners = new Set<(e: SimEvent[]) => void>();
  private lobbyListeners = new Set<(l: LobbyUpdate) => void>();

  async connect(options: NetConnectOptions): Promise<void> {
    const hostName = options.playerName.trim() || 'Host';
    this.roomCode = (options.roomCode?.trim().toUpperCase() || generateRoomCode()).slice(0, 8);
    this.resumeCheckpointJson = options.resumeCheckpointJson ?? null;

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
        appId: APP_ID,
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
        addPlayerToState(this.state, peerId, name, DEFAULT_MAP);
        const snap = createSnapshot(this.state);
        void this.sendSnapAction?.(JSON.stringify(snap), peerId);
      }
      this.broadcastLobby(`Room ${this.roomCode} · ${this.members.size}/${MAX_PLAYERS} squad ready`);
    });

    onInput((raw, peerId) => {
      try {
        const input = JSON.parse(raw) as PlayerInput;
        this.inputsByPlayer[peerId] = input;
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
      delete this.inputsByPlayer[peerId];
      if (this.state) {
        removePlayerFromState(this.state, peerId);
      }
      this.broadcastLobby(`Room ${this.roomCode} · ${this.members.size}/${MAX_PLAYERS} connected`);
    });

    this.broadcastLobby(`Room ${this.roomCode} ready — share link or Start Match`);
  }

  startMatch(): void {
    if (this.started) return;
    this.started = true;

    const memberList = Array.from(this.members.values());
    if (this.resumeCheckpointJson) {
      try {
        const restored = restoreCheckpoint(this.resumeCheckpointJson, DEFAULT_MAP);
        // Ensure host & currently connected lobby members exist in state
        for (let i = 0; i < memberList.length; i++) {
          const m = memberList[i];
          if (!restored.players[m.id]) {
            const existingKey = restored.playerOrder[i];
            if (existingKey && !this.members.has(existingKey)) {
              const p = restored.players[existingKey];
              delete restored.players[existingKey];
              p.id = m.id;
              p.name = m.name;
              restored.players[m.id] = p;
              restored.playerOrder[i] = m.id;
            } else {
              addPlayerToState(restored, m.id, m.name, DEFAULT_MAP);
            }
          }
        }
        this.state = restored;
      } catch {
        this.state = createGameState({
          seed: (Date.now() & 0xffffffff) >>> 0,
          players: memberList.map((m) => ({ id: m.id, name: m.name })),
        });
      }
    } else {
      this.state = createGameState({
        seed: (Date.now() & 0xffffffff) >>> 0,
        players: memberList.map((m) => ({ id: m.id, name: m.name })),
      });
    }

    this.broadcastLobby(`Match live · Room ${this.roomCode}`);

    const snap = createSnapshot(this.state);
    this.emitSnapshot(snap);
    void this.sendSnapAction?.(JSON.stringify(snap));

    this.tickTimer = window.setInterval(() => this.tick(), DT * 1000);
  }

  sendInput(input: PlayerInput): void {
    // Route host's own inputs through the exact same queue as remote peers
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
    if (this.tickTimer !== null) {
      window.clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    void this.room?.leave();
    this.room = null;
    this.state = null;
    this.started = false;
    this.inputsByPlayer = {};
    this.members.clear();
  }

  private tick(): void {
    if (!this.state) return;
    const events = stepSimulation(this.state, this.inputsByPlayer, DEFAULT_MAP);

    if (events.some((e) => e.type === 'wave_clear')) {
      saveCheckpointLocal(serializeCheckpoint(this.state));
    }

    if (events.length > 0) {
      this.emitEvents(events);
      void this.sendEventsAction?.(JSON.stringify(events));
    }

    const snap = createSnapshot(this.state);
    this.emitSnapshot(snap);
    void this.sendSnapAction?.(JSON.stringify(snap));
  }

  private broadcastLobby(statusText: string): void {
    const update: LobbyUpdate = {
      mode: 'host',
      roomCode: this.roomCode,
      members: Array.from(this.members.values()),
      started: this.started,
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
