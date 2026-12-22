import { DEFAULT_MAP, DT, getActiveWeaponSlot, getMapById, raycastWalls, type GameMode, type InteractPrompt, type MapId, type Snapshot } from '@chokepoint/engine';
import { TacticalAudio } from './audio/synth';
import { LocalSoloTransport } from './net/local-solo';
import { loadCheckpointLocal, type NetTransport } from './net/transport';
import { TrysteroHostTransport } from './net/trystero-host';
import { TrysteroPeerTransport } from './net/trystero-peer';
import { spriteBank } from './render/assets';
import { CutawayRenderer } from './render/canvas-renderer';
import { loadPropSprites, propSpriteStatus } from './render/prop-sprites';
import { SnapshotInterpolator } from './render/interp';
import './style.css';
import { HudView, type NetTelemetry } from './ui/hud';
import { InputManager } from './ui/input';
import { actionIcon } from './ui/icons';
import { interactTarget } from './ui/interact-target';
import { LobbyView } from './ui/lobby';
import { TouchControlsView } from './ui/touch';
import { TacticalPingMenu } from './ui/tactical-ping-menu';

declare global {
  interface Window {
    __chokepointDebug?: {
      getSnapshot: () => Snapshot | null;
      getLocalPlayerId: () => string;
      getSpriteStatus: () => { ready: boolean; failed: number; total: number };
      getPropSpriteStatus: () => ReturnType<typeof propSpriteStatus>;
      getLocalScreenPos: () => { x: number; y: number } | null;
      getAimAngle: () => number;
      projectWorld: (x: number, y: number) => { x: number; y: number };
      getChunkCacheStats: () => ReturnType<CutawayRenderer['getChunkCacheStats']>;
      getMinimapBounds: () => ReturnType<CutawayRenderer['getMinimapBounds']>;
    };
  }
}

class ChokepointApp {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private viewportW = 1;
  private viewportH = 1;
  private renderer: CutawayRenderer;
  private interpolator: SnapshotInterpolator;
  private audio: TacticalAudio;
  private input: InputManager;
  private lobby: LobbyView;
  private hud: HudView;
  private touch: TouchControlsView;
  private pingMenu: TacticalPingMenu;
  private pingSessionReady = false;
  private readonly coarsePointer = window.matchMedia('(pointer: coarse)');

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
  private lastRunConfig: {
    mode: 'solo' | 'host';
    playerName: string;
    password: string;
    mapId: MapId;
    gameMode: GameMode;
    botCount: number;
  } | null = null;
  private lastFrameMs = performance.now();
  private lastAimAngle = -Math.PI / 2;
  private lastDryFireFeedbackMs = -1000;

  constructor() {
    const appEl = document.getElementById('app')!;
    this.canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    this.ctx = ctx;

    this.renderer = new CutawayRenderer(DEFAULT_MAP);
    this.interpolator = new SnapshotInterpolator();
    this.audio = new TacticalAudio();
    this.audio.installUnlockListeners();

    const unlockAudio = () => this.audio.unlock();
    this.input = new InputManager(this.canvas, unlockAudio);

    this.hud = new HudView(appEl, {
      onSwapWeapon: () => {
        this.audio.playUiClick('switch');
        this.input.triggerWeaponSwap();
      },
      onSelectUtility: (type) => {
        this.audio.playUiClick('switch');
        this.input.chooseUtility(type);
      },
      onToggleReady: () => {
        const snap = this.interpolator.getLatestSnapshot();
        const local = snap?.players.find((p) => p.id === this.transport?.localPlayerId);
        this.audio.playUiClick(local?.ready ? 'toggle' : 'confirm');
        this.input.triggerReadyToggle();
      },
      onToggleMute: () => {
        const next = !this.audio.isMuted();
        this.audio.setMuted(next);
        if (!next) this.audio.playUiClick('toggle');
        return next;
      },
      onToggleShake: () => {
        const next = !this.renderer.isShakeEnabled();
        this.renderer.setShakeEnabled(next);
        saveFxPref('chokepoint_shake', next);
        this.audio.playUiClick('toggle');
        return next;
      },
      onToggleTension: () => {
        const next = !this.audio.isTensionEnabled();
        this.audio.setTensionEnabled(next);
        saveFxPref('chokepoint_tension', next);
        this.audio.playUiClick('toggle');
        return next;
      },
      onUiTap: () => this.audio.playUiClick('tap'),
      onPlayAgain: () => {
        this.audio.playUiClick('confirm');
        void this.playAgain();
      },
      onDeploySafehouse: () => {
        this.audio.playUiClick('confirm');
        void this.startSolo(this.lastRunConfig?.playerName ?? this.lobby.getPlayerName(), 'safehouse', 'standard', false, 0);
      },
      onExitToLobby: () => {
        this.audio.playUiClick('toggle');
        this.leaveSession();
      },
    });

    this.touch = new TouchControlsView(appEl, this.input.touch, unlockAudio);
    this.hud.observeTouchPads(this.touch.pads);
    this.pingMenu = new TacticalPingMenu(this.hud.el, (useCursor) => {
      const player = this.interpolator.getLatestSnapshot()?.players.find((p) => p.id === this.transport?.localPlayerId);
      if (!player) return null;
      const cursor = this.input.getMouseScreenPos();
      return useCursor && cursor.active && !this.coarsePointer.matches
        ? this.renderer.screenToWorld(cursor.x, cursor.y) : { x: player.x, y: player.y };
    }, (kind, point) => {
      unlockAudio();
      this.transport?.sendTacticalPing?.({ kind, ...point });
    }, () => {
      unlockAudio();
      this.audio.playUiClick('tap');
    });
    this.canvas.addEventListener('pointerdown', (event) => {
      if (event.button !== 1 || !this.inMatch || !this.transport?.sendTacticalPing) return;
      event.preventDefault();
      const rect = this.canvas.getBoundingClientRect();
      this.pingMenu.open(this.renderer.screenToWorld(event.clientX - rect.left, event.clientY - rect.top));
    });
    this.touch.bindInteractControl(this.hud.interactButton, true);

    this.lobby = new LobbyView(appEl, {
      onPlaySolo: (name, mapId, gameMode, resume, bots) =>
        void this.startSolo(name, mapId, gameMode, resume, bots),
      onHostGame: (name, password, mapId, gameMode, resume, bots) =>
        void this.startHost(name, password, mapId, gameMode, resume, bots),
      onJoinGame: (name, roomCode, password) => void this.startPeer(name, roomCode, password),
      onRoomConfigChange: (mapId, gameMode, botCount) => {
        this.transport?.setRoomConfig?.(mapId, gameMode, botCount);
      },
      onStartHostedMatch: () => {
        this.audio.playUiClick('confirm');
        this.transport?.startMatch?.();
      },
      onCancelLobby: () => {
        this.audio.playUiClick('toggle');
        this.leaveSession();
      },
      onMapPreview: (mapId) => {
        if (!this.inMatch) this.renderer.setMap(mapId);
      },
      onUiTap: () => this.audio.playUiClick('tap'),
    });

    const shakeOn = loadFxPref('chokepoint_shake');
    const tensionOn = loadFxPref('chokepoint_tension');
    this.renderer.setShakeEnabled(shakeOn);
    this.audio.setTensionEnabled(tensionOn);
    this.hud.setFxState(shakeOn, tensionOn);

    // Preload Riley Gombart sprites in the background; lobby buttons show progress but stay usable.
    spriteBank.onProgress((done, total, ready) => this.lobby.setAssetProgress(done, total, ready));
    void spriteBank.load();
    // Painted furniture PNGs: graded once on load, then map chunks rebake with them.
    void loadPropSprites();

    // Android's browser chrome can change the CSS canvas size independently of the layout viewport.
    new ResizeObserver(() => this.resizeCanvas()).observe(this.canvas);
    window.addEventListener('resize', () => this.resizeCanvas());
    this.resizeCanvas();

    window.__chokepointDebug = {
      getSnapshot: () => this.interpolator.getLatestSnapshot(),
      getLocalPlayerId: () => this.transport?.localPlayerId ?? '',
      getSpriteStatus: () => ({
        ready: spriteBank.isReady(),
        failed: spriteBank.failedCount(),
        total: spriteBank.total,
      }),
      getPropSpriteStatus: () => propSpriteStatus(),
      getLocalScreenPos: () => {
        const snap = this.interpolator.getLatestSnapshot();
        const id = this.transport?.localPlayerId ?? '';
        const p = snap?.players.find((pl) => pl.id === id);
        if (!p) return null;
        const pos = this.interpolator.getInterpolatedPlayerPos(p, id);
        return this.renderer.worldToScreenPublic(pos.x, pos.y);
      },
      getAimAngle: () => this.lastAimAngle,
      projectWorld: (x, y) => this.renderer.projectInteractTarget(x, y),
      getChunkCacheStats: () => this.renderer.getChunkCacheStats(),
      getMinimapBounds: () => this.renderer.getMinimapBounds(this.viewportW, this.viewportH),
    };

    requestAnimationFrame((now) => this.frame(now));
  }

  private resizeCanvas(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    this.viewportW = Math.max(1, this.canvas.clientWidth);
    this.viewportH = Math.max(1, this.canvas.clientHeight);
    const width = Math.ceil(this.viewportW * dpr);
    const height = Math.ceil(this.viewportH * dpr);
    if (this.canvas.width !== width) this.canvas.width = width;
    if (this.canvas.height !== height) this.canvas.height = height;
    this.renderer.setDevicePixelRatio(dpr);
    this.touch.setVisible(this.inMatch);
  }

  private async attachTransport(transport: NetTransport): Promise<void> {
    this.leaveSession();
    this.transport = transport;
    this.interpolator.reset();
    this.renderer.setLocalPlayerId(transport.localPlayerId);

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
        this.pingSessionReady = update.started && Boolean(transport.sendTacticalPing);
        if (update.started) {
          if (!this.inMatch) this.enterMatchUI();
        } else {
          this.pingMenu.setVisible(false);
          this.renderer.clearTacticalMarkers();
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
        const listener = this.interpolator.getLatestSnapshot()?.players.find((p) => p.id === transport.localPlayerId);
        const localMag = listener ? getActiveWeaponSlot(listener).mag : undefined;
        this.audio.playEvents(events, transport.localPlayerId, listener, localMag);
      })
    );

    const offPing = transport.onTacticalPing?.((ping) => {
      if (!this.inMatch) return;
      this.renderer.pushTacticalPing(ping, performance.now());
      this.audio.playTacticalPing();
    });
    if (offPing) this.unsubs.push(offPing);
    this.inputTimer = window.setInterval(() => this.pumpInput(), DT * 1000);
  }

  private enterMatchUI(): void {
    this.inMatch = true;
    this.lobby.hide();
    this.hud.show(this.telemetry);
    this.touch.setVisible(true);
    this.pingMenu.setVisible(this.pingSessionReady);
  }

  private async startSolo(
    playerName: string,
    mapId: MapId,
    gameMode: GameMode,
    resumeCheckpoint: boolean,
    botCount: number,
  ): Promise<void> {
    this.lastRunConfig = { mode: 'solo', playerName, password: '', mapId, gameMode, botCount };
    this.audio.unlock();
    const transport = new LocalSoloTransport();
    await this.attachTransport(transport);
    await transport.connect({
      playerName,
      mapId,
      gameMode,
      botCount,
      resumeCheckpointJson: resumeCheckpoint ? loadCheckpointLocal() : null,
    });
  }

  private async startHost(
    playerName: string,
    password: string,
    mapId: MapId,
    gameMode: GameMode,
    resumeCheckpoint: boolean,
    botCount: number,
  ): Promise<void> {
    this.lastRunConfig = { mode: 'host', playerName, password, mapId, gameMode, botCount };
    this.audio.unlock();
    const transport = new TrysteroHostTransport();
    await this.attachTransport(transport);
    await transport.connect({
      playerName,
      password,
      mapId,
      gameMode,
      botCount,
      resumeCheckpointJson: resumeCheckpoint ? loadCheckpointLocal() : null,
    });
  }

  private async playAgain(): Promise<void> {
    const cfg = this.lastRunConfig;
    if (!cfg) {
      this.leaveSession();
      return;
    }
    if (cfg.mode === 'solo') {
      await this.startSolo(cfg.playerName, cfg.mapId, cfg.gameMode, false, cfg.botCount);
    } else {
      await this.startHost(cfg.playerName, cfg.password, cfg.mapId, cfg.gameMode, false, cfg.botCount);
    }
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
    this.audio.resetSession();
    if (this.inputTimer !== null) {
      window.clearInterval(this.inputTimer);
      this.inputTimer = null;
    }
    for (const unsub of this.unsubs) unsub();
    this.unsubs = [];
    this.transport?.disconnect();
    this.transport = null;
    this.inMatch = false;
    this.pingSessionReady = false;
    this.pingMenu.setVisible(false);
    this.renderer.clearTacticalMarkers();
    this.input.resetForMatch();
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

    // Aim is resolved every render frame against the drawn player & camera (1:1 with the cursor).
    const sampled = this.input.sampleInput(
      this.lastAimAngle,
      snap?.phase ?? 'prep',
      localPlayer ? { x: localPlayer.x, y: localPlayer.y } : undefined,
    );
    if (sampled.fire && localPlayer && localPlayer.status === 'alive' && localPlayer.reloadTimer <= 0) {
      const activeMag = getActiveWeaponSlot(localPlayer).mag;
      if (activeMag === 0) {
        const now = performance.now();
        if (now - this.lastDryFireFeedbackMs >= 220) {
          this.lastDryFireFeedbackMs = now;
          this.audio.playDryFire();
          this.hud.triggerDryFireFlash();
        }
      }
    }
    this.interpolator.recordLocalInput(sampled, localPlayer, map, performance.now());
    this.transport.sendInput(sampled);
  }

  private frame(nowMs: number): void {
    const dtSec = Math.min(0.05, Math.max(0.001, (nowMs - this.lastFrameMs) / 1000));
    this.lastFrameMs = nowMs;

    const w = this.viewportW;
    const h = this.viewportH;
    const snap = this.interpolator.getLatestSnapshot();
    const localId = this.transport?.localPlayerId ?? '';
    const localPlayer = snap?.players.find((p) => p.id === localId);

    let prompt: InteractPrompt | null = null;
    let target: { x: number; y: number } | undefined;
    let touchMode = false;
    let weaponDrop = false;
    if (snap && this.inMatch) {
      // Advance interpolation + camera first so mouse->world uses this frame's exact transform.
      this.interpolator.getRenderAlpha(nowMs);
      this.input.updateTouchAim(dtSec);
      const lead = this.input.cameraLead(w, h);
      this.renderer.setCameraLead(lead.x, lead.y);
      const band = this.hud.getCameraBand();
      this.renderer.setCameraBand(band.headerBottom, band.dockTop);
      this.renderer.setIndicatorInsets(this.hud.getIndicatorInsets());
      this.renderer.updateCamera(w, h, snap, this.interpolator, localId, nowMs, dtSec);
      if (localPlayer) {
        const pos = this.interpolator.getInterpolatedPlayerPos(localPlayer, localId);
        this.lastAimAngle = this.input.getCurrentAimAngle(pos.x, pos.y, (sx, sy) =>
          this.renderer.screenToWorld(sx, sy, w, h)
        );
      }
      const cursor = this.input.getMouseScreenPos();
      this.renderer.setCursorScreenPos(cursor.x, cursor.y, cursor.active);
      const map = getMapById(snap.mapId);
      const indoors = !!localPlayer && map.zones.some((zone) =>
        (zone.kind === 'compound_floor' || zone.kind === 'outbuilding_floor') &&
        localPlayer.x >= zone.x && localPlayer.x < zone.x + zone.w &&
        localPlayer.y >= zone.y && localPlayer.y < zone.y + zone.h,
      );
      if (localPlayer && this.input.touch.fragAim.active) {
        const { angle, distance, cancelled } = this.input.touch.fragAim;
        const pos = this.interpolator.getInterpolatedPlayerPos(localPlayer, localId);
        const rawTx = pos.x + Math.cos(angle) * distance;
        const rawTy = pos.y + Math.sin(angle) * distance;
        const hit = raycastWalls(pos.x, pos.y, rawTx, rawTy, map);
        this.renderer.setFragPreview({
          sx: pos.x + Math.cos(angle) * 18,
          sy: pos.y + Math.sin(angle) * 18,
          tx: hit.hit ? hit.x : rawTx,
          ty: hit.hit ? hit.y : rawTy,
          cancelled,
        });
      } else {
        this.renderer.setFragPreview(null);
      }
      this.audio.tick(snap, localId, dtSec, indoors);
      this.input.syncUtility(localPlayer);
      prompt = this.hud.update(snap, localId, this.input.displayedUtility(localPlayer));
      touchMode = this.input.isTouchMode() || (!this.touch.el.hidden &&
        (!cursor.active || this.coarsePointer.matches));
      if (prompt) {
        target = interactTarget(prompt, snap, map);
        if (prompt.kind === 'revive') {
          const teammate = snap.players.find((p) => p.id === prompt?.targetId);
          if (teammate) target = this.interpolator.getInterpolatedPlayerPos(teammate, localId);
        }
        weaponDrop = prompt.kind === 'drop' && snap.drops.some((drop) =>
          drop.id === prompt?.targetId && drop.kind === 'weapon');
      }
    } else {
      this.renderer.setCameraLead(0, 0);
    }

    if (snap) {
      const anchor = this.hud.getMinimapAnchor();
      this.renderer.setMinimapAnchor(anchor.top, anchor.right);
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

    if (snap && this.inMatch) {
      const action = actionIcon(prompt, weaponDrop);
      const minimap = this.renderer.getMinimapBounds(w, h);
      this.hud.positionBossBar(minimap);
      this.hud.updateTrainingObjective(snap.phase === 'gameover' ? undefined : snap.tutorialStep, touchMode, minimap);
      this.hud.positionInteractPrompt(prompt, target ? this.renderer.projectInteractTarget(target.x, target.y) : null,
        touchMode, action, minimap);
      this.touch.update(localPlayer, prompt, action, this.input.displayedUtility(localPlayer));
      this.pingMenu.setVisible(Boolean(this.pingSessionReady && localPlayer && localPlayer.status !== 'dead' &&
        (snap.phase === 'wave' || snap.phase === 'prep')));
    }

    requestAnimationFrame((t) => this.frame(t));
  }
}

function loadFxPref(key: string): boolean {
  try {
    return localStorage.getItem(key) !== 'off';
  } catch {
    return true;
  }
}

function saveFxPref(key: string, on: boolean): void {
  try {
    localStorage.setItem(key, on ? 'on' : 'off');
  } catch {
    // ignore (private mode)
  }
}

new ChokepointApp();
