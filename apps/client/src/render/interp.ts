import {
  applyPlayerLocomotion,
  clamp,
  DEFAULT_MAP,
  DT,
  getActiveWeaponSlot,
  playerMoveSpeed,
  type EnemyState,
  type LocomotionBody,
  type MapDef,
  type PlayerInput,
  type PlayerState,
  type PlayerStatus,
  type Snapshot,
  type WeaponId,
} from '@chokepoint/engine';

const EMPTY_BARRICADES: Snapshot['barricades'] = [];

interface PendingInput {
  seq: number;
  moveX: number;
  moveY: number;
  dash: boolean;
  dashTap: boolean;
  aimAngle: number;
}

interface BufferedSnap {
  snap: Snapshot;
  players: Map<string, PlayerState>;
  enemies: Map<string, EnemyState>;
}

interface PredBody extends LocomotionBody {
  prevDash: boolean;
  stimTimer: number;
}

const TICK_MS = DT * 1000;
/** Remote entities render this many ticks behind the newest snapshot (absorbs timer/network jitter). */
const INTERP_DELAY_TICKS = 1.6;
const SNAP_BUFFER = 10;
/** Prediction errors above this are snapped instead of smoothed (teleport / respawn). */
const SNAP_ERROR = 120;
/** Exponential decay rate (1/s) for visual reconciliation offset. */
const CORRECTION_DECAY = 14;

function unitMove(x: number, y: number): [number, number] {
  let mx = clamp(Number.isFinite(x) ? x : 0, -1, 1);
  let my = clamp(Number.isFinite(y) ? y : 0, -1, 1);
  const mag = Math.hypot(mx, my);
  if (mag > 1) {
    mx /= mag;
    my /= mag;
  }
  return [mx, my];
}

function lerpAngle(a: number, b: number, t: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

/**
 * 60 FPS presentation layer over the 20 Hz sim:
 * - Remote players & enemies: tick-timeline interpolation from a small snapshot buffer,
 *   rendered INTERP_DELAY_TICKS behind, so uneven snapshot arrival never shows as stepping.
 * - Local player: client prediction that runs the engine's own `applyPlayerLocomotion`
 *   (same accel/decel, weapon weight, stim, dash and wall sliding) once per sampled input,
 *   rendered by lerping between the last two predicted ticks. Server reconciliation is
 *   folded into a decaying visual offset, so corrections never rubber-band.
 */
export class SnapshotInterpolator {
  private buffer: BufferedSnap[] = [];
  private tickOffsetMs = 0;
  private hasClock = false;

  // Per-frame bracket
  private bracketA: BufferedSnap | null = null;
  private bracketB: BufferedSnap | null = null;
  private bracketT = 1;

  private pendingInputs: PendingInput[] = [];
  private pred: PredBody = {
    x: 1600,
    y: 1400,
    vx: 0,
    vy: 0,
    dashTimer: 0,
    dashCooldown: 0,
    dashDirX: 0,
    dashDirY: 0,
    prevDash: false,
    stimTimer: 0,
  };
  private prevPredX = 1600;
  private prevPredY = 1400;
  private corrX = 0;
  private corrY = 0;
  private lastStepMs = 0;
  private lastFrameMs = 0;
  private initializedPred = false;
  private predStatus: PlayerStatus = 'alive';
  private predWeapon: WeaponId = 'glock17';

  pushSnapshot(snap: Snapshot, localPlayerId: string, nowMs: number, map: MapDef = DEFAULT_MAP): void {
    const entry: BufferedSnap = {
      snap,
      players: new Map(snap.players.map((p) => [p.id, p])),
      enemies: new Map(snap.enemies.map((e) => [e.id, e])),
    };
    const last = this.buffer[this.buffer.length - 1];
    if (last && snap.tick <= last.snap.tick) {
      // Restart / checkpoint resume: drop the stale timeline.
      this.buffer = [];
      this.hasClock = false;
    }
    this.buffer.push(entry);
    if (this.buffer.length > SNAP_BUFFER) this.buffer.shift();

    const offset = nowMs - snap.tick * TICK_MS;
    if (!this.hasClock) {
      this.tickOffsetMs = offset;
      this.hasClock = true;
    } else if (Math.abs(offset - this.tickOffsetMs) > 400) {
      this.tickOffsetMs = offset;
    } else {
      this.tickOffsetMs += (offset - this.tickOffsetMs) * 0.08;
    }

    const local = entry.players.get(localPlayerId);
    if (!local) return;
    this.reconcile(local, snap, map);
  }

  private reconcile(local: PlayerState, snap: Snapshot, map: MapDef): void {
    while (this.pendingInputs.length > 0 && this.pendingInputs[0].seq <= local.lastProcessedSeq) {
      this.pendingInputs.shift();
    }
    this.predStatus = local.status;
    this.predWeapon = getActiveWeaponSlot(local).weaponId;

    const r: PredBody = {
      x: local.x,
      y: local.y,
      vx: local.vx,
      vy: local.vy,
      dashTimer: local.dashTimer,
      dashCooldown: local.dashCooldown,
      dashDirX: local.dashDirX,
      dashDirY: local.dashDirY,
      prevDash: local.prevDash,
      stimTimer: local.stimTimer,
    };
    if (local.status !== 'dead') {
      for (const inp of this.pendingInputs) this.stepBody(r, inp, map, snap);
    }

    if (!this.initializedPred || local.status === 'dead') {
      this.pred = r;
      this.prevPredX = r.x;
      this.prevPredY = r.y;
      this.corrX = 0;
      this.corrY = 0;
      this.initializedPred = true;
      return;
    }

    const dx = r.x - this.pred.x;
    const dy = r.y - this.pred.y;
    if (Math.hypot(dx, dy) > SNAP_ERROR) {
      this.pred = r;
      this.prevPredX = r.x;
      this.prevPredY = r.y;
      this.corrX = 0;
      this.corrY = 0;
      return;
    }
    // Shift the whole predicted segment by the error and absorb it into the visual offset,
    // so the rendered position stays continuous and the error melts away over ~100 ms.
    this.pred = r;
    this.prevPredX += dx;
    this.prevPredY += dy;
    this.corrX -= dx;
    this.corrY -= dy;
  }

  private stepBody(b: PredBody, inp: PendingInput, map: MapDef, snap: Snapshot | null): void {
    if (b.dashCooldown > 0) b.dashCooldown = Math.max(0, b.dashCooldown - DT);
    if (b.dashTimer > 0) b.dashTimer = Math.max(0, b.dashTimer - DT);
    if (b.stimTimer > 0) b.stimTimer = Math.max(0, b.stimTimer - DT);
    const justDash = inp.dashTap || (inp.dash && !b.prevDash);
    b.prevDash = inp.dash;
    const [mx, my] = unitMove(inp.moveX, inp.moveY);
    const speed = playerMoveSpeed(this.predStatus, this.predWeapon, b.stimTimer);
    applyPlayerLocomotion(b, mx, my, justDash, inp.aimAngle, this.predStatus, speed, map,
      snap?.barricades ?? EMPTY_BARRICADES, snap?.interiorDoors);
  }

  recordLocalInput(
    input: PlayerInput,
    localPlayer: PlayerState | undefined,
    map: MapDef = DEFAULT_MAP,
    nowMs = 0
  ): void {
    const pending: PendingInput = {
      seq: input.seq,
      moveX: input.moveX,
      moveY: input.moveY,
      dash: input.dash,
      dashTap: Boolean(input.pressed?.dash),
      aimAngle: input.aimAngle,
    };
    this.pendingInputs.push(pending);
    if (this.pendingInputs.length > 40) this.pendingInputs.shift();

    if (!localPlayer || localPlayer.status === 'dead' || !this.initializedPred) return;
    // Bake the current visual correction progress into prevPred so the new segment starts
    // exactly where the player is drawn now.
    const a = this.localAlpha(nowMs);
    this.prevPredX = this.prevPredX + (this.pred.x - this.prevPredX) * a;
    this.prevPredY = this.prevPredY + (this.pred.y - this.prevPredY) * a;
    this.stepBody(this.pred, pending, map, this.getLatestSnapshot());
    this.lastStepMs = nowMs;
  }

  getLatestSnapshot(): Snapshot | null {
    const last = this.buffer[this.buffer.length - 1];
    return last ? last.snap : null;
  }

  private localAlpha(nowMs: number): number {
    if (this.lastStepMs <= 0) return 1;
    return clamp((nowMs - this.lastStepMs) / TICK_MS, 0, 1);
  }

  /**
   * Advance the presentation clock for this frame. Returns the blend factor between the two
   * buffered snapshots that bracket the render time (kept for API compatibility).
   */
  getRenderAlpha(nowMs: number): number {
    if (nowMs !== this.lastFrameMs) {
      const dt = this.lastFrameMs > 0 ? Math.min(0.1, Math.max(0, (nowMs - this.lastFrameMs) / 1000)) : 0;
      this.lastFrameMs = nowMs;
      const k = Math.exp(-CORRECTION_DECAY * dt);
      this.corrX *= k;
      this.corrY *= k;
      this.computeBracket(nowMs);
    }
    return this.bracketT;
  }

  private computeBracket(nowMs: number): void {
    const n = this.buffer.length;
    if (n === 0) {
      this.bracketA = this.bracketB = null;
      this.bracketT = 1;
      return;
    }
    const renderTick = (nowMs - this.tickOffsetMs) / TICK_MS - INTERP_DELAY_TICKS;
    const newest = this.buffer[n - 1];
    if (n === 1 || renderTick >= newest.snap.tick) {
      this.bracketA = n > 1 ? this.buffer[n - 2] : newest;
      this.bracketB = newest;
      this.bracketT = 1;
      return;
    }
    if (renderTick <= this.buffer[0].snap.tick) {
      this.bracketA = this.buffer[0];
      this.bracketB = this.buffer[Math.min(1, n - 1)];
      this.bracketT = 0;
      return;
    }
    for (let i = n - 1; i > 0; i--) {
      const a = this.buffer[i - 1];
      if (a.snap.tick <= renderTick) {
        const b = this.buffer[i];
        this.bracketA = a;
        this.bracketB = b;
        this.bracketT = clamp((renderTick - a.snap.tick) / Math.max(1, b.snap.tick - a.snap.tick), 0, 1);
        return;
      }
    }
  }

  /** Predicted local velocity (world units/s) for feet animation & recoil. */
  getLocalVelocity(): { vx: number; vy: number } {
    return { vx: this.pred.vx, vy: this.pred.vy };
  }

  getInterpolatedPlayerPos(
    player: PlayerState,
    localPlayerId: string,
    _alpha?: number
  ): { x: number; y: number } {
    if (player.id === localPlayerId && this.initializedPred && player.status !== 'dead') {
      const a = this.localAlpha(this.lastFrameMs);
      return {
        x: this.prevPredX + (this.pred.x - this.prevPredX) * a + this.corrX,
        y: this.prevPredY + (this.pred.y - this.prevPredY) * a + this.corrY,
      };
    }
    const pa = this.bracketA?.players.get(player.id);
    const pb = this.bracketB?.players.get(player.id);
    if (!pa || !pb) return { x: player.x, y: player.y };
    const t = this.bracketT;
    return { x: pa.x + (pb.x - pa.x) * t, y: pa.y + (pb.y - pa.y) * t };
  }

  getInterpolatedPlayerAim(player: PlayerState): number {
    const pa = this.bracketA?.players.get(player.id);
    const pb = this.bracketB?.players.get(player.id);
    if (!pa || !pb) return player.aimAngle;
    return lerpAngle(pa.aimAngle, pb.aimAngle, this.bracketT);
  }

  getInterpolatedEnemyPos(
    enemyId: string,
    currX: number,
    currY: number,
    _alpha?: number
  ): { x: number; y: number } {
    const ea = this.bracketA?.enemies.get(enemyId);
    const eb = this.bracketB?.enemies.get(enemyId);
    if (!ea || !eb) return { x: currX, y: currY };
    const t = this.bracketT;
    return { x: ea.x + (eb.x - ea.x) * t, y: ea.y + (eb.y - ea.y) * t };
  }

  getInterpolatedEnemyAngle(enemyId: string, currAngle: number): number {
    const ea = this.bracketA?.enemies.get(enemyId);
    const eb = this.bracketB?.enemies.get(enemyId);
    if (!ea || !eb) return currAngle;
    return lerpAngle(ea.angle, eb.angle, this.bracketT);
  }

  reset(): void {
    this.buffer = [];
    this.hasClock = false;
    this.bracketA = this.bracketB = null;
    this.pendingInputs = [];
    this.initializedPred = false;
    this.corrX = this.corrY = 0;
    this.lastStepMs = 0;
  }
}
