import { DEFAULT_MAP, DT, getMapById, type GameMode, type MapId, type Snapshot } from '@chokepoint/engine';
import { TacticalAudio } from './audio/synth';
import { LocalSoloTransport } from './net/local-solo';
import { loadCheckpointLocal, type NetTransport } from './net/transport';
import { TrysteroHostTransport } from './net/trystero-host';
import { TrysteroPeerTransport } from './net/trystero-peer';
import { CutawayRenderer } from './render/canvas-renderer';
import { SnapshotInterpolator } from './render/interp';
import './style.css';
import { HudView, type NetTelemetry } from './ui/hud';
import { InputManager } from './ui/input';
import { LobbyView } from './ui/lobby';
import { TouchControlsView } from './ui/touch';

declare global {
  interface Window {
    __chokepointDebug?: {
      getSnapshot: () => Snapshot | null;
      getLocalPlayerId: () => string;
    };
  }
}

class ChokepointApp {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private renderer: CutawayRenderer;
  private interpolator: SnapshotInterpolator;
  private audio: TacticalAudio;
  private input: InputManager;
  private lobby: LobbyView;
  private hud: HudView;
  private touch: TouchControlsView;

  private transport: NetTransport | null = null;
  private unsubs: Array<() => void> = [];
  private inputTimer: number | null = null;
  private inMatch = false;
  private telemetry: NetTelemetry = {
    mode: 'solo',
    roomCode: 'SOLO',
    peerCount: 1,
    pingMs: 0,
  };
  private lastFrameMs = performance.now();
  private lastAimAngle = -Math.PI / 2;

  constructor() {
    const appEl = document.getElementById('app')!;
    this.canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    this.ctx = ctx;

    this.renderer = new CutawayRenderer(DEFAULT_MAP);
    this.interpolator = new SnapshotInterpolator();
    this.audio = new TacticalAudio();

    const unlockAudio = () => this.audio.unlock();
    this.input = new InputManager(this.canvas, unlockAudio);

    this.hud = new HudView(appEl, {
      onToggleReady: () => this.input.triggerReadyToggle(),
      onToggleMute: () => {
        const next = !this.audio.isMuted();
        this.audio.setMuted(next);
        return next;
      },
      onExitToLobby: () => this.leaveSession(),
    });

    this.touch = new TouchControlsView(appEl, this.input.touch, unlockAudio);

    this.lobby = new LobbyView(appEl, {
      onPlaySolo: (name, mapId, gameMode, resume) =>
        void this.startSolo(name, mapId, gameMode, resume),
      onHostGame: (name, password, mapId, gameMode, resume) =>
        void this.startHost(name, password, mapId, gameMode, resume),
      onJoinGame: (name, roomCode, password) => void this.startPeer(name, roomCode, password),
      onRoomConfigChange: (mapId, gameMode) => {
        this.transport?.setRoomConfig?.(mapId, gameMode);
      },
      onStartHostedMatch: () => this.transport?.startMatch?.(),
      onCancelLobby: () => this.leaveSession(),
    });

    window.addEventListener('resize', () => this.resizeCanvas());
    this.resizeCanvas();

    window.__chokepointDebug = {
      getSnapshot: () => this.interpolator.getLatestSnapshot(),
      getLocalPlayerId: () => this.transport?.localPlayerId ?? '',
    };

    requestAnimationFrame((now) => this.frame(now));
  }

  private resizeCanvas(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.canvas.width = Math.max(1, Math.floor(w * dpr));
    this.canvas.height = Math.max(1, Math.floor(h * dpr));
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.touch.setVisible(this.inMatch);
  }

  private async attachTransport(transport: NetTransport): Promise<void> {
    this.leaveSession();
    this.transport = transport;
    this.interpolator.reset();

    this.unsubs.push(
      transport.onLobbyUpdate((update) => {
        this.telemetry = {
          mode: update.mode,
          roomCode: update.roomCode,
          peerCount: Math.max(1, update.members.length),
          pingMs: update.pingMs ?? null,
        };
        if (update.mapId) {
          this.renderer.setMap(update.mapId);
        }
        if (update.started) {
          this.enterMatchUI();
        } else {
          this.lobby.showWaiting(update);
        }
        if (this.inMatch) {
          this.hud.updateTelemetry(this.telemetry);
        }
      })
    );

    this.unsubs.push(
      transport.onSnapshot((snap) => {
        if (!this.inMatch) {
          this.enterMatchUI();
        }
        const map = getMapById(snap.mapId);
        this.renderer.setMap(snap.mapId);
        this.telemetry.peerCount = Math.max(1, snap.players.length);
        this.hud.updateTelemetry(this.telemetry);
        this.interpolator.pushSnapshot(snap, transport.localPlayerId, performance.now(), map);
      })
    );

    this.unsubs.push(
      transport.onEvent((events) => {
        this.renderer.pushEvents(events);
        this.audio.playEvents(events, transport.localPlayerId);
      })
    );

    this.inputTimer = window.setInterval(() => this.pumpInput(), DT * 1000);
  }

  private enterMatchUI(): void {
    this.inMatch = true;
    this.lobby.hide();
    this.hud.show(this.telemetry);
    this.touch.setVisible(true);
  }

  private async startSolo(
    playerName: string,
    mapId: MapId,
    gameMode: GameMode,
    resumeCheckpoint: boolean
  ): Promise<void> {
    this.audio.unlock();
    const transport = new LocalSoloTransport();
    await this.attachTransport(transport);
    await transport.connect({
      playerName,
      mapId,
      gameMode,
      resumeCheckpointJson: resumeCheckpoint ? loadCheckpointLocal() : null,
    });
  }

  private async startHost(
    playerName: string,
    password: string,
    mapId: MapId,
    gameMode: GameMode,
    resumeCheckpoint: boolean
  ): Promise<void> {
    this.audio.unlock();
    const transport = new TrysteroHostTransport();
    await this.attachTransport(transport);
    await transport.connect({
      playerName,
      password,
      mapId,
      gameMode,
      resumeCheckpointJson: resumeCheckpoint ? loadCheckpointLocal() : null,
    });
  }

  private async startPeer(
    playerName: string,
    roomCode: string,
    password: string
  ): Promise<void> {
    this.audio.unlock();
    const transport = new TrysteroPeerTransport();
    await this.attachTransport(transport);
    await transport.connect({
      playerName,
      roomCode,
      password,
    });
  }

  private leaveSession(): void {
    if (this.inputTimer !== null) {
      window.clearInterval(this.inputTimer);
      this.inputTimer = null;
    }
    for (const unsub of this.unsubs) unsub();
    this.unsubs = [];
    this.transport?.disconnect();
    this.transport = null;
    this.inMatch = false;
    this.interpolator.reset();
    this.hud.hide();
    this.touch.setVisible(false);
    this.lobby.showMain();
  }

  private pumpInput(): void {
    if (!this.transport || !this.inMatch) return;
    const snap = this.interpolator.getLatestSnapshot();
    const localPlayer = snap?.players.find((p) => p.id === this.transport?.localPlayerId);
    const map = getMapById(snap?.mapId);

    const w = window.innerWidth;
    const h = window.innerHeight;
    if (localPlayer) {
      this.lastAimAngle = this.input.getCurrentAimAngle(localPlayer.x, localPlayer.y, (sx, sy) =>
        this.renderer.screenToWorld(sx, sy, w, h)
      );
    }

    const sampled = this.input.sampleInput(this.lastAimAngle, snap?.phase ?? 'prep');
    this.interpolator.recordLocalInput(sampled, localPlayer, map);
    this.transport.sendInput(sampled);
  }

  private frame(nowMs: number): void {
    const dtSec = Math.min(0.05, Math.max(0.001, (nowMs - this.lastFrameMs) / 1000));
    this.lastFrameMs = nowMs;

    const w = window.innerWidth;
    const h = window.innerHeight;
    const snap = this.interpolator.getLatestSnapshot();
    const localId = this.transport?.localPlayerId ?? '';

    if (snap && this.inMatch) {
      const localPlayer = snap.players.find((p) => p.id === localId);
      if (localPlayer) {
        const pos = this.interpolator.getInterpolatedPlayerPos(
          localPlayer,
          localId,
          this.interpolator.getRenderAlpha(nowMs)
        );
        this.lastAimAngle = this.input.getCurrentAimAngle(pos.x, pos.y, (sx, sy) =>
          this.renderer.screenToWorld(sx, sy, w, h)
        );
      }
      const prompt = this.hud.update(snap, localId);
      this.touch.update(localPlayer, prompt);
    }

    this.renderer.render(
      this.ctx,
      w,
      h,
      snap,
      this.interpolator,
      localId,
      this.lastAimAngle,
      nowMs,
      dtSec
    );

    requestAnimationFrame((t) => this.frame(t));
  }
}

new ChokepointApp();
