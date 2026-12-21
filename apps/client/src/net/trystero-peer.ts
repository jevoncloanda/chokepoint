import { parsePingRequest, type PingRequest, type TacticalPing } from '../tactical-ping';
import { getMapById, type PlayerInput, type SimEvent, type Snapshot } from '@chokepoint/engine';
import { joinRoom, selfId, type Room } from 'trystero/nostr';
import {
  COOP_APP_ID,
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
  private roomCode = '';
  private playerName = 'Operator';
  private lastLobby: LobbyUpdate | null = null;
  private lastPingMs: number | null = null;
  private pingTimer: number | null = null;

  private sendInputAction: ((payload: string, target?: string | string[] | null) => Promise<void[]>) | null = null;
  private sendHelloAction: ((payload: string, target?: string | string[] | null) => Promise<void[]>) | null = null;

  private sendPingRequest: ((payload: string, target: string) => Promise<void[]>) | null = null;
  private pingListeners = new Set<(ping: TacticalPing) => void>();

  private snapListeners = new Set<(s: Snapshot) => void>();
  private eventListeners = new Set<(e: SimEvent[]) => void>();
  private lobbyListeners = new Set<(l: LobbyUpdate) => void>();

  async connect(options: NetConnectOptions): Promise<void> {
    this.playerName = options.playerName.trim() || 'Operator';
    this.roomCode = (options.roomCode ?? '').trim().toUpperCase();
    if (!this.roomCode) {
      throw new Error('Room code is required to join');
    }

    this.emitLobby({
      mode: 'peer',
      roomCode: this.roomCode,
      members: [{ id: this.localPlayerId, name: this.playerName, isHost: false }],
      started: false,
      pingMs: null,
      statusText: `Joining room ${this.roomCode}...`,
    });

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

    const [, onSnap] = room.makeAction<string>('snap');
    const [, onEv] = room.makeAction<string>('ev');
    const [, onLobby] = room.makeAction<string>('lobby');
    const [sendHello] = room.makeAction<string>('hello');
    const [sendInp] = room.makeAction<string>('inp');
    const [sendPingRequest] = room.makeAction<string>('pingreq');
    const [, onPingEvent] = room.makeAction<string>('pingevent');
    this.sendPingRequest = sendPingRequest;
    onPingEvent((raw, peerId) => {
      if (peerId !== this.hostPeerId || !this.lastSnapshot || typeof raw !== 'string' || raw.length > 256) return;
      try {
        const value = JSON.parse(raw);
        const map = getMapById(this.lastSnapshot.mapId);
        const ping = parsePingRequest(value, map.width, map.height);
        if (!ping || typeof value.playerId !== 'string') return;
        for (const cb of this.pingListeners) cb({ ...ping, playerId: value.playerId });
      } catch { /* malformed event */ }
    });

    this.sendHelloAction = sendHello;
    this.sendInputAction = sendInp;

    onLobby((raw, peerId) => {
      if (this.hostPeerId && peerId !== this.hostPeerId) return;
      try {
        const update = JSON.parse(raw) as LobbyUpdate;
        if (!Array.isArray(update.members) || !update.members.some((member) => member?.isHost === true && member.id === peerId)) return;
        this.hostPeerId = peerId;
        this.emitLobby({
          ...update,
          mode: 'peer',
          pingMs: this.lastPingMs,
        });
      } catch {
        // ignore malformed lobby update
      }
    });

    onSnap((raw, peerId) => {
      if (!this.hostPeerId || peerId !== this.hostPeerId) return;
      try {
        const { lootTick, fortTick, ...frame } = JSON.parse(raw) as WireSnapshot;
        const previous = this.lastSnapshot;
        if (previous && frame.tick < previous.tick) return;
        if ((!frame.containers || !frame.drops) && lootTick !== this.lootTick) return;
        if (
          (!frame.barricades || !frame.traps || !frame.worklamps || !frame.interiorDoors || !frame.windows || frame.workbenchTier === undefined) &&
          fortTick !== this.fortTick
        ) return;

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
        this.lastSnapshot = snap;
        this.lootTick = lootTick;
        this.fortTick = fortTick;
        for (const cb of this.snapListeners) cb(snap);
      } catch {
        // ignore malformed snapshot
      }
    });

    onEv((raw, peerId) => {
      if (peerId !== this.hostPeerId) return;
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
      void this.sendHelloAction?.(JSON.stringify({ name: this.playerName }), peerId);
    });

    room.onPeerLeave((peerId) => {
      if (peerId === this.hostPeerId) {
        this.hostPeerId = null;
        this.lastSnapshot = null;
        this.lootTick = -1;
        this.fortTick = -1;
        this.lastPingMs = null;
        this.emitLobby({
          mode: 'peer',
          roomCode: this.roomCode,
          members: [],
          started: false,
          pingMs: null,
          statusText: 'Host disconnected.',
          error: 'Host disconnected from room.',
        });
      }
    });

    // Measure RTT ping to host every 2.5s
    this.pingTimer = window.setInterval(() => {
      if (!this.room || !this.hostPeerId) return;
      void this.room
        .ping(this.hostPeerId)
        .then((ms) => {
          if (Number.isFinite(ms)) {
            this.lastPingMs = Math.max(1, Math.round(ms));
            if (this.lastLobby) {
              this.emitLobby({ ...this.lastLobby, pingMs: this.lastPingMs });
            }
          }
        })
        .catch(() => {
          // ignore transient ping timeout
        });
    }, 2500);

    void this.sendHelloAction(JSON.stringify({ name: this.playerName }));
  }

  sendInput(input: PlayerInput): void {
    if (!this.sendInputAction || !this.hostPeerId) return;
    void this.sendInputAction(JSON.stringify(input), this.hostPeerId);
  }

  sendTacticalPing(request: PingRequest): void {
    if (this.hostPeerId) void this.sendPingRequest?.(JSON.stringify(request), this.hostPeerId);
  }

  onTacticalPing(cb: (ping: TacticalPing) => void): () => void {
    this.pingListeners.add(cb);
    return () => this.pingListeners.delete(cb);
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
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    void this.room?.leave();
    this.room = null;
    this.hostPeerId = null;
    this.lastSnapshot = null;
    this.lootTick = -1;
    this.fortTick = -1;
    this.lastPingMs = null;
    this.lastLobby = null;
    this.sendInputAction = null;
    this.sendHelloAction = null;
    this.sendPingRequest = null;
  }

  private emitLobby(u: LobbyUpdate): void {
    this.lastLobby = u;
    for (const cb of this.lobbyListeners) cb(u);
  }
}
