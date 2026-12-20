import type { PlayerInput, SimEvent, Snapshot } from '@chokepoint/engine';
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
  type LobbyUpdate,
  type NetConnectOptions,
  type NetTransport,
  type WireSnapshot,
} from './transport';

/**
 * Remote peer client transport connecting to a Trystero Host-as-Server room.
 * Periodically measures RTT ping to the host for HUD telemetry.
 */
export class TrysteroPeerTransport implements NetTransport {
  readonly localPlayerId: string = selfId;
  readonly isHost = false;

  private room: Room | null = null;
  private hostPeerId: string | null = null;
  private lastSnapshot: Snapshot | null = null;
  private lootTick = -1;
  private fortTick = -1;
  private lastResync = -Infinity;
  private roomCode = '';
  private playerName = 'Operator';
  private lastLobby: LobbyUpdate | null = null;
  private lastPingMs: number | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private joinTimer: ReturnType<typeof setTimeout> | null = null;
  private attempt: AbortController | null = null;
  private hostLobby: LobbyUpdate | null = null;
  private connectionNote?: string;

  constructor(private readonly openRoom: (config: Parameters<typeof joinRoom>[0], code: string, onJoinError?: () => void) => Room = joinRoom, private readonly loadIce = fetchIceServers) {}

  private sendInputAction: ((payload: string, target?: string | string[] | null) => Promise<void[]>) | null = null;

  private snapListeners = new Set<(s: Snapshot) => void>();
  private eventListeners = new Set<(e: SimEvent[]) => void>();
  private lobbyListeners = new Set<(l: LobbyUpdate) => void>();

  async connect(options: NetConnectOptions): Promise<void> {
    this.disconnect();
    const attempt = new AbortController();
    this.attempt = attempt;
    this.playerName = options.playerName.trim() || 'Operator';
    this.roomCode = normalizeRoomCode(options.roomCode);
    if (!this.roomCode) {
      this.fail('Enter a room code and try again.');
      return;
    }

    this.showStage('Preparing connection...');
    this.startJoinTimer();
    const { iceServers, connectionNote } = await this.loadIce(attempt.signal);
    await waitForRoomExit(this.roomCode);
    if (attempt.signal.aborted) return;
    this.connectionNote = connectionNote;
    this.showStage(`Finding room ${this.roomCode}...`);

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
        () => {
          if (!attempt.signal.aborted && !this.hostLobby) {
            this.fail('Could not connect. Check the room password and retry.');
          }
        },
      );
    } catch {
      this.fail('Could not start signaling. Check your connection and retry.');
      return;
    }
    this.room = room;

    const [, onSnap] = room.makeAction<string>('snap');
    const [, onEv] = room.makeAction<string>('ev');
    const [, onLobby] = room.makeAction<string>('lobby');
    const [, onVersion] = room.makeAction<string>('version');
    const [sendHello] = room.makeAction<string>('hello');
    const [sendInp] = room.makeAction<string>('inp');
    const [requestSync] = room.makeAction<string>('resync');
    const hello = JSON.stringify({ name: this.playerName, protocolVersion: COOP_PROTOCOL_VERSION });
    this.sendInputAction = sendInp;

    onVersion((version, peerId) => {
      if (attempt.signal.aborted || (this.hostPeerId && peerId !== this.hostPeerId)) return;
      if (version !== COOP_PROTOCOL_VERSION) {
        this.fail(VERSION_MISMATCH);
        return;
      }
      this.hostPeerId = peerId;
      if (!this.hostLobby) this.showStage('Connecting to host...');
    });

    onLobby((raw, peerId) => {
      if (attempt.signal.aborted || (this.hostPeerId && peerId !== this.hostPeerId)) return;
      try {
        const update = JSON.parse(raw) as LobbyUpdate;
        if (update.mode !== 'host' || normalizeRoomCode(update.roomCode) !== this.roomCode ||
            !update.members?.some((member) => member.isHost && member.id === peerId)) return;
        if (update.protocolVersion !== COOP_PROTOCOL_VERSION || update.error) {
          this.fail(update.protocolVersion !== COOP_PROTOCOL_VERSION ? VERSION_MISMATCH : update.error!);
          return;
        }
        const wasStarted = this.lastLobby?.started;
        const starting = update.started && this.hostLobby?.started === false;
        this.hostPeerId = peerId;
        this.hostLobby = update;
        if (update.started && !this.lastSnapshot) {
          if (starting) this.startJoinTimer();
          this.showStage('Syncing world...');
        } else {
          this.clearJoinTimer();
          this.emitLobby({ ...update, mode: 'peer', pingMs: this.lastPingMs, connectionNote: this.connectionNote });
          if (update.started && !wasStarted && this.lastSnapshot) this.emitSnapshot(this.lastSnapshot);
        }
      } catch {
        // Ignore malformed lobby updates.
      }
    });

    onSnap((raw, peerId) => {
      if (attempt.signal.aborted || peerId !== this.hostPeerId) return;
      try {
        const { lootTick, fortTick, ...frame } = JSON.parse(raw) as WireSnapshot;
        const previous = this.lastSnapshot;
        if (previous && frame.tick < previous.tick) return;
        const missingLoot = (!frame.containers || !frame.drops) && lootTick !== this.lootTick;
        const missingFort = (
          !frame.barricades || !frame.traps || !frame.worklamps || !frame.interiorDoors ||
          !frame.windows || frame.generator === undefined || frame.workbenchTier === undefined
        ) && fortTick !== this.fortTick;
        if (missingLoot || missingFort) {
          const now = performance.now();
          if (this.hostLobby?.started && now - this.lastResync >= 1500) {
            this.lastResync = now;
            void requestSync('', peerId);
          }
          return;
        }

        const containers = frame.containers ?? previous?.containers;
        const drops = frame.drops ?? previous?.drops;
        const barricades = frame.barricades ?? previous?.barricades;
        const traps = frame.traps ?? previous?.traps;
        const worklamps = frame.worklamps ?? previous?.worklamps;
        const interiorDoors = frame.interiorDoors ?? previous?.interiorDoors;
        const windows = frame.windows ?? previous?.windows;
        const workbenchTier = frame.workbenchTier ?? previous?.workbenchTier;
        const workbenchProgress = frame.workbenchProgress ?? previous?.workbenchProgress;
        const workbenchCraftIdx = frame.workbenchCraftIdx ?? previous?.workbenchCraftIdx;
        const generator = frame.generator !== undefined ? frame.generator : previous?.generator ?? null;
        if (
          !containers || !drops || !barricades || !traps || !worklamps || !interiorDoors || !windows ||
          workbenchTier === undefined || workbenchProgress === undefined || workbenchCraftIdx === undefined
        ) return;

        const snap: Snapshot = {
          ...frame,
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
        };
        const first = !this.lastSnapshot;
        this.lastSnapshot = snap;
        this.lootTick = lootTick;
        this.fortTick = fortTick;
        if (!this.hostLobby?.started) return;
        if (first) {
          this.clearJoinTimer();
          this.emitLobby({ ...this.hostLobby, mode: 'peer', pingMs: this.lastPingMs, connectionNote: this.connectionNote });
        }
        this.emitSnapshot(snap);
      } catch {
        // ignore malformed snapshot
      }
    });

    onEv((raw, peerId) => {
      if (attempt.signal.aborted || peerId !== this.hostPeerId || !this.lastLobby?.started) return;
      try {
        const events = JSON.parse(raw) as SimEvent[];
        if (Array.isArray(events) && events.length > 0) {
          for (const cb of this.eventListeners) cb(events);
        }
      } catch {
        // ignore malformed events
      }
    });

    room.onPeerJoin((peerId) => {
      if (attempt.signal.aborted) return;
      if (!this.hostLobby) this.showStage('Connecting to host...');
      void sendHello(hello, peerId);
    });

    room.onPeerLeave((peerId) => {
      if (!attempt.signal.aborted && peerId === this.hostPeerId) this.fail('Host disconnected. Ask them to reopen the room, then retry.');
    });

    this.pingTimer = setInterval(() => {
      if (!this.hostPeerId || !this.hostLobby) return;
      void room.ping(this.hostPeerId).then((ms) => {
        if (!attempt.signal.aborted && Number.isFinite(ms) && this.lastLobby) {
          this.lastPingMs = Math.max(1, Math.round(ms));
          this.emitLobby({ ...this.lastLobby, pingMs: this.lastPingMs });
        }
      }).catch(() => {});
    }, 2500);

    void sendHello(hello);
  }

  private showStage(statusText: string): void {
    this.emitLobby({
      ...this.hostLobby,
      mode: 'peer',
      roomCode: this.roomCode,
      members: this.hostLobby?.members ?? [{ id: this.localPlayerId, name: this.playerName, isHost: false }],
      started: false,
      connecting: true,
      statusText,
      connectionNote: this.connectionNote,
    });
  }

  private startJoinTimer(): void {
    this.clearJoinTimer();
    this.joinTimer = setTimeout(() => this.fail('Join timed out. Check the room code and password, and ask the host to keep the room open.'), 15000);
  }

  private clearJoinTimer(): void {
    if (this.joinTimer !== null) clearTimeout(this.joinTimer);
    this.joinTimer = null;
  }

  private fail(error: string): void {
    const update = this.lastLobby;
    this.disconnect();
    this.emitLobby({
      ...update,
      mode: 'peer',
      roomCode: this.roomCode,
      members: update?.members ?? [],
      started: false,
      connecting: false,
      statusText: error,
      error,
    });
  }

  private emitSnapshot(snap: Snapshot): void {
    for (const cb of this.snapListeners) cb(snap);
  }

  sendInput(input: PlayerInput): void {
    if (!this.sendInputAction || !this.hostPeerId || !this.lastLobby?.started) return;
    void this.sendInputAction(JSON.stringify(input), this.hostPeerId);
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
    this.clearJoinTimer();
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.room) closeRoom(this.roomCode, this.room);
    this.room = null;
    this.hostPeerId = null;
    this.lastSnapshot = null;
    this.lootTick = -1;
    this.fortTick = -1;
    this.lastResync = -Infinity;
    this.lastPingMs = null;
    this.lastLobby = null;
    this.sendInputAction = null;
    this.hostLobby = null;
    this.connectionNote = undefined;
  }

  private emitLobby(u: LobbyUpdate): void {
    this.lastLobby = u;
    for (const cb of this.lobbyListeners) cb(u);
  }
}
