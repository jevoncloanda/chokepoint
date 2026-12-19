import {
  createGameState,
  createSnapshot,
  DT,
  getMapById,
  restoreCheckpoint,
  serializeCheckpoint,
  stepSimulation,
  type GameMode,
  type GameState,
  type MapId,
  type PlayerInput,
  type SimEvent,
  type Snapshot,
} from '@chokepoint/engine';
import {
  saveCheckpointLocal,
  type LobbyUpdate,
  type NetConnectOptions,
  type NetTransport,
} from './transport';

/**
 * Offline Solo loopback transport running @chokepoint/engine at 20 Hz
 * through the exact same NetTransport interface and inputsByPlayer queue.
 */
export class LocalSoloTransport implements NetTransport {
  readonly localPlayerId = 'solo_p1';
  readonly isHost = true;

  private state: GameState | null = null;
  private inputsByPlayer: Record<string, PlayerInput | undefined> = {};
  private tickTimer: number | null = null;

  private snapListeners = new Set<(s: Snapshot) => void>();
  private eventListeners = new Set<(e: SimEvent[]) => void>();
  private lobbyListeners = new Set<(l: LobbyUpdate) => void>();

  async connect(options: NetConnectOptions): Promise<void> {
    const name = options.playerName.trim() || 'Operator';
    const mapId: MapId = options.mapId ?? 'safehouse';
    const gameMode: GameMode = options.gameMode ?? 'standard';

    if (options.resumeCheckpointJson) {
      try {
        const restored = restoreCheckpoint(options.resumeCheckpointJson);
        const firstId = restored.playerOrder[0];
        if (firstId && firstId !== this.localPlayerId) {
          const p = restored.players[firstId];
          delete restored.players[firstId];
          p.id = this.localPlayerId;
          p.name = name;
          restored.players[this.localPlayerId] = p;
          restored.playerOrder[0] = this.localPlayerId;
        }
        this.state = restored;
      } catch {
        this.state = createGameState({
          seed: (Date.now() & 0xffffffff) >>> 0,
          mapId,
          mode: gameMode,
          players: [{ id: this.localPlayerId, name }],
        });
      }
    } else {
      this.state = createGameState({
        seed: (Date.now() & 0xffffffff) >>> 0,
        mapId,
        mode: gameMode,
        players: [{ id: this.localPlayerId, name }],
      });
    }

    this.emitLobby({
      mode: 'solo',
      roomCode: 'SOLO',
      members: [{ id: this.localPlayerId, name, isHost: true }],
      started: true,
      mapId: this.state.mapId,
      gameMode: this.state.mode,
      pingMs: 0,
      statusText: 'Solo Offline Simulation (20 Hz)',
    });

    const initialSnap = createSnapshot(this.state);
    this.emitSnapshot(initialSnap);

    this.tickTimer = window.setInterval(() => this.tick(), DT * 1000);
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
    if (this.tickTimer !== null) {
      window.clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    this.state = null;
    this.inputsByPlayer = {};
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
    }
    this.emitSnapshot(createSnapshot(this.state));
  }

  private emitSnapshot(s: Snapshot): void {
    for (const cb of this.snapListeners) cb(s);
  }

  private emitEvents(e: SimEvent[]): void {
    for (const cb of this.eventListeners) cb(e);
  }

  private emitLobby(u: LobbyUpdate): void {
    for (const cb of this.lobbyListeners) cb(u);
  }
}
