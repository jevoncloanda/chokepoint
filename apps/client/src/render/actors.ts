import {
  getActiveWeaponSlot,
  WEAPONS,
  type EnemyKind,
  type EnemyState,
  type PlayerState,
  type Snapshot,
  type WeaponId,
} from '@chokepoint/engine';
import {
  drawStripFrame,
  feetKey,
  spriteBank,
  torsoKey,
  weaponFamily,
  zombieKey,
  type FeetAction,
  type SpriteStrip,
  type TorsoAction,
  type ZombieAction,
} from './assets';
import type { SnapshotInterpolator } from './interp';
import { drawClawSlash } from './effects';
import { SPRITE_ANIMS, type SpriteAnimMeta } from './sprite-manifest';

/** High-contrast squad colours (blue, amber, green, pink, violet, orange) readable on grass, asphalt & floors. */
export const SQUAD_COLORS = ['#38bdf8', '#fbbf24', '#4ade80', '#f472b6', '#a78bfa', '#fb923c'];

/** World units per survivor sprite pixel: shoulders span ~2.6x PLAYER_RADIUS. */
const SURVIVOR_SCALE = 0.6;
/** Zombie sprite shoulder span in strip pixels (idle/move/attack share scale). */
const ZOMBIE_SPAN_PX = 196 * 0.45;
/** Distance travelled per full walk cycle (world units). */
const PLAYER_STRIDE = 74;
const ZOMBIE_STRIDE = 64;
const SHOOT_ANIM_SEC = 0.12;

const RECOIL_KICK: Record<WeaponId, number> = {
  glock17: 2.6,
  mp5: 2.2,
  ak47: 3.8,
  m4a1: 3.1,
  vector: 1.9,
  aa12: 5.2,
  m870: 6.5,
  m24: 6,
  m249: 3.2,
  m82a1: 8.5,
  mk48: 3.8,
};

interface PlayerAnim {
  lastX: number;
  lastY: number;
  dist: number;
  shootT: number;
  recoil: number;
  idleT: number;
}

interface EnemyAnim {
  lastX: number;
  lastY: number;
  dist: number;
  angle: number;
  flash: number;
  t: number;
  seen: number;
}

export interface RenderedPlayer {
  x: number;
  y: number;
  aim: number;
}

function wrapAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/** Muzzle offset (forward, side) in world units from the player pivot for a weapon. */
export function muzzleOffset(weaponId: WeaponId): { fwd: number; side: number } {
  const meta: SpriteAnimMeta = SPRITE_ANIMS[torsoKey(weaponFamily(weaponId), 'idle')];
  return {
    fwd: ((meta.mx ?? meta.px + 40) - meta.px) * SURVIVOR_SCALE,
    side: ((meta.my ?? meta.py) - meta.py) * SURVIVOR_SCALE,
  };
}

export class ActorPainter {
  private players = new Map<string, PlayerAnim>();
  private enemies = new Map<string, EnemyAnim>();
  /** Last drawn transform per player (used to anchor tracers & brass to the barrel). */
  readonly rendered = new Map<string, RenderedPlayer>();
  private frameNo = 0;

  onShot(playerId: string, weaponId: WeaponId): void {
    const a = this.players.get(playerId);
    if (!a) return;
    a.shootT = 0;
    a.recoil = Math.min(9, a.recoil + RECOIL_KICK[weaponId]);
  }

  onEnemyHit(enemyId: string): void {
    const a = this.enemies.get(enemyId);
    if (a) a.flash = 1;
  }

  muzzleWorld(playerId: string, weaponId: WeaponId): { x: number; y: number } | null {
    const r = this.rendered.get(playerId);
    if (!r) return null;
    const m = muzzleOffset(weaponId);
    const c = Math.cos(r.aim);
    const s = Math.sin(r.aim);
    return { x: r.x + c * m.fwd - s * m.side, y: r.y + s * m.fwd + c * m.side };
  }

  update(dtSec: number): void {
    this.frameNo += 1;
    for (const a of this.players.values()) {
      a.shootT += dtSec;
      a.recoil *= Math.exp(-22 * dtSec);
      a.idleT += dtSec;
    }
    for (const a of this.enemies.values()) {
      a.flash = Math.max(0, a.flash - dtSec * 9);
      a.t += dtSec;
    }
  }

  /** Drop animation state for entities that no longer exist (call once per frame). */
  prune(snap: Snapshot): void {
    if (this.frameNo % 30 !== 0) return;
    const ids = new Set(snap.enemies.map((e) => e.id));
    for (const id of this.enemies.keys()) if (!ids.has(id)) this.enemies.delete(id);
    const pids = new Set(snap.players.map((p) => p.id));
    for (const id of this.players.keys()) {
      if (!pids.has(id)) {
        this.players.delete(id);
        this.rendered.delete(id);
      }
    }
  }

  // ---------------------------------------------------------------- Players

  drawPlayers(
    ctx: CanvasRenderingContext2D,
    snap: Snapshot,
    interp: SnapshotInterpolator,
    localPlayerId: string,
    localAimAngle: number
  ): void {
    for (const p of snap.players) {
      if (p.status === 'dead') {
        this.rendered.delete(p.id);
        continue;
      }
      const pos = interp.getInterpolatedPlayerPos(p, localPlayerId);
      const isLocal = p.id === localPlayerId;
      const aim = isLocal ? localAimAngle : interp.getInterpolatedPlayerAim(p);
      this.rendered.set(p.id, { x: pos.x, y: pos.y, aim });

      let a = this.players.get(p.id);
      if (!a) {
        a = { lastX: pos.x, lastY: pos.y, dist: 0, shootT: 99, recoil: 0, idleT: 0 };
        this.players.set(p.id, a);
      }
      const stepD = Math.hypot(pos.x - a.lastX, pos.y - a.lastY);
      if (stepD < 60) a.dist += stepD;
      a.lastX = pos.x;
      a.lastY = pos.y;

      const vel = isLocal ? interp.getLocalVelocity() : { vx: p.vx, vy: p.vy };
      const squad = SQUAD_COLORS[p.colorIndex % SQUAD_COLORS.length];

      // Soft elliptical ground shadow (top-left light → bottom-right)
      ctx.fillStyle = 'rgba(10, 14, 18, 0.32)';
      ctx.beginPath();
      ctx.ellipse(pos.x + 5, pos.y + 6, 21, 17, 0, 0, Math.PI * 2);
      ctx.fill();

      // Squad tactical ring + chevron
      ctx.save();
      ctx.strokeStyle = p.status === 'downed' ? '#ef4444' : squad;
      ctx.globalAlpha = 0.9;
      ctx.lineWidth = isLocal ? 2.6 : 2;
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, 23, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.translate(pos.x, pos.y);
      ctx.rotate(aim);
      ctx.fillStyle = squad;
      ctx.beginPath();
      ctx.moveTo(31, 0);
      ctx.lineTo(25, -5);
      ctx.lineTo(25, 5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      if (p.stimTimer > 0) {
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.75)';
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, 28, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      if (p.status === 'downed' && p.reviveProgress > 0) {
        ctx.strokeStyle = '#34d399';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, 30, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * p.reviveProgress);
        ctx.stroke();
      }

      const weaponId = getActiveWeaponSlot(p).weaponId;
      const drewSprite = this.drawSurvivorSprite(ctx, p, pos.x, pos.y, aim, vel, a, weaponId);
      if (!drewSprite) this.drawSurvivorProcedural(ctx, p, pos.x, pos.y, aim, squad, isLocal, weaponId);

      if (p.reloadTimer > 0) {
        const def = WEAPONS[weaponId];
        const frac = 1 - Math.min(1, p.reloadTimer / def.reloadSec);
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, 27, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac);
        ctx.stroke();
      }
    }
  }

  /** Nameplates drawn after all bodies so they are never covered by a neighbour's sprite. */
  drawNameplates(ctx: CanvasRenderingContext2D, snap: Snapshot): void {
    ctx.font = '700 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const p of snap.players) {
      if (p.status === 'dead') continue;
      const r = this.rendered.get(p.id);
      if (!r) continue;
      const label = p.status === 'downed' ? `${p.name} · DOWN` : p.ready ? `${p.name} ✓` : p.name;
      const tw = Math.max(40, ctx.measureText(label).width + 12);
      const x = r.x;
      const y = r.y - 44;
      ctx.fillStyle = 'rgba(12, 16, 22, 0.72)';
      ctx.beginPath();
      ctx.roundRect(x - tw / 2, y - 8, tw, 16, 4);
      ctx.fill();
      ctx.fillStyle = SQUAD_COLORS[p.colorIndex % SQUAD_COLORS.length];
      ctx.fillRect(x - tw / 2, y - 8, 3, 16);
      ctx.fillStyle = '#f1f5f9';
      ctx.fillText(label, x + 1, y + 0.5);
      // HP bar
      const bw = tw - 6;
      ctx.fillStyle = 'rgba(12, 16, 22, 0.8)';
      ctx.fillRect(x - bw / 2, y + 9, bw, 3);
      ctx.fillStyle = p.status === 'downed' ? '#ef4444' : p.hp > 40 ? '#22c55e' : '#f59e0b';
      ctx.fillRect(x - bw / 2, y + 9, bw * Math.max(0, p.hp / p.maxHp), 3);
    }
  }

  private drawSurvivorSprite(
    ctx: CanvasRenderingContext2D,
    p: PlayerState,
    x: number,
    y: number,
    aim: number,
    vel: { vx: number; vy: number },
    a: PlayerAnim,
    weaponId: WeaponId
  ): boolean {
    const speed = Math.hypot(vel.vx, vel.vy);
    const moving = speed > 14;

    // Feet: aligned to aim, animation chosen from movement relative to facing.
    let feetAction: FeetAction = 'idle';
    let reverse = false;
    if (moving) {
      const rel = wrapAngle(Math.atan2(vel.vy, vel.vx) - aim);
      const c = Math.cos(rel);
      if (c > 0.42) feetAction = 'walk';
      else if (c < -0.42) {
        feetAction = 'walk';
        reverse = true;
      } else feetAction = Math.sin(rel) > 0 ? 'strafe_right' : 'strafe_left';
    }
    const feet = spriteBank.get(feetKey(feetAction));
    const family = weaponFamily(weaponId);
    let action: TorsoAction = 'idle';
    let frame = 0;
    const def = WEAPONS[weaponId];
    if (p.reloadTimer > 0) {
      action = 'reload';
    } else if (a.shootT < SHOOT_ANIM_SEC) {
      action = 'shoot';
    } else if (moving) {
      action = 'move';
    }
    const torso = spriteBank.get(torsoKey(family, action)) ?? spriteBank.get(torsoKey(family, 'idle'));
    if (!torso) return false;
    const meta = torso.meta;
    if (action === 'reload') {
      frame = Math.floor((1 - Math.min(1, p.reloadTimer / def.reloadSec)) * meta.frames);
      frame = Math.min(meta.frames - 1, frame);
    } else if (action === 'shoot') {
      frame = Math.min(meta.frames - 1, Math.floor((a.shootT / SHOOT_ANIM_SEC) * meta.frames));
    } else if (action === 'move') {
      frame = Math.floor((a.dist / PLAYER_STRIDE) * meta.frames);
    } else {
      frame = Math.floor(a.idleT / 0.32);
    }

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(aim);
    if (p.status === 'downed') ctx.globalAlpha = 0.72;

    if (feet && p.status !== 'downed') {
      const fm = feet.meta;
      let ff = Math.floor((a.dist / PLAYER_STRIDE) * fm.frames);
      if (reverse) ff = fm.frames - 1 - (((ff % fm.frames) + fm.frames) % fm.frames);
      drawStripFrame(ctx, feet.base, fm, ff, SURVIVOR_SCALE);
    }

    ctx.translate(-a.recoil, 0);
    drawStripFrame(ctx, torso.base, meta, frame, SURVIVOR_SCALE);
    if (p.status === 'downed') {
      ctx.globalAlpha = 0.35;
      drawStripFrame(ctx, torso.flash, meta, frame, SURVIVOR_SCALE);
    }
    ctx.restore();
    return true;
  }

  private drawSurvivorProcedural(
    ctx: CanvasRenderingContext2D,
    p: PlayerState,
    x: number,
    y: number,
    aim: number,
    squad: string,
    isLocal: boolean,
    weaponId: WeaponId
  ): void {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(aim);
    ctx.fillStyle = p.status === 'downed' ? '#7f1d1d' : '#3f4a3c';
    ctx.fillRect(-10, -14, 18, 28);
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2;
    ctx.strokeRect(-10, -14, 18, 28);
    const m = muzzleOffset(weaponId);
    ctx.fillStyle = '#18181b';
    ctx.fillRect(6, m.side - 2, m.fwd - 6, 4);
    ctx.fillStyle = '#272c33';
    ctx.beginPath();
    ctx.arc(0, 0, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = isLocal ? squad : '#e2e8f0';
    ctx.lineWidth = isLocal ? 2 : 1.2;
    ctx.stroke();
    ctx.restore();
  }

  // ---------------------------------------------------------------- Enemies

  drawEnemies(
    ctx: CanvasRenderingContext2D,
    snap: Snapshot,
    interp: SnapshotInterpolator,
    dtSec: number,
    nowMs: number
  ): void {
    const move = spriteBank.get(zombieKey('move'));
    const idle = spriteBank.get(zombieKey('idle'));
    const attack = spriteBank.get(zombieKey('attack'));
    const turnK = 1 - Math.exp(-16 * dtSec);

    for (const e of snap.enemies) {
      const pos = interp.getInterpolatedEnemyPos(e.id, e.x, e.y);
      const targetAngle = interp.getInterpolatedEnemyAngle(e.id, e.angle);
      let a = this.enemies.get(e.id);
      if (!a) {
        a = { lastX: pos.x, lastY: pos.y, dist: 0, angle: targetAngle, flash: 0, t: (e.id.length * 0.37) % 1, seen: 0 };
        this.enemies.set(e.id, a);
      }
      const stepD = Math.hypot(pos.x - a.lastX, pos.y - a.lastY);
      if (stepD < 60) a.dist += stepD;
      a.lastX = pos.x;
      a.lastY = pos.y;
      a.angle += wrapAngle(targetAngle - a.angle) * turnK;

      const r = e.radius;
      // Grounded shadow
      ctx.fillStyle = 'rgba(10, 14, 18, 0.3)';
      ctx.beginPath();
      ctx.ellipse(pos.x + r * 0.3, pos.y + r * 0.38, r * 1.25, r * 1.02, 0, 0, Math.PI * 2);
      ctx.fill();

      if (e.isBoss) this.drawBossAura(ctx, pos.x, pos.y, r, e.kind, nowMs);

      const animState = e.animState ?? 'move';
      const speed = Math.hypot(e.vx, e.vy);
      // Spitters heave their acid with the Riley Gombart attack strip, like any other strike.
      const useAttackStrip = animState === 'attack' || animState === 'bash' || animState === 'spit' ||
        this.isAttacking(e, snap);
      let action: ZombieAction = speed > 6 || animState === 'crawl' ? 'move' : 'idle';
      if (useAttackStrip) action = 'attack';
      const strip = action === 'attack' ? attack : action === 'move' ? move : idle;

      // Procedural tactile animation offsets layered cleanly over Riley Gombart sprite strips
      let ox = 0;
      let oy = 0;
      let twist = 0;
      let sx = 1;
      let sy = 1;
      const phase = e.animPhase ?? 0;
      const swing: 1 | -1 = e.animSwing ?? 1;

      if (animState === 'bash') {
        // Wind-up pull-back (0..0.28) -> snappy forward slam lunge (0.28..0.55) with shoulder punch & impact squash
        if (phase < 0.28) {
          const u = phase / 0.28;
          ox = -4.5 * u;
          twist = -0.18 * swing * u;
          sx = 1 - 0.06 * u;
          sy = 1 + 0.05 * u;
        } else if (phase < 0.58) {
          const u = (phase - 0.28) / 0.3;
          const peak = Math.sin(u * Math.PI);
          ox = -4.5 + 13 * Math.min(1, u * 1.4);
          twist = (0.26 * peak - 0.06) * swing;
          sx = 1 + 0.1 * peak - (u > 0.65 ? 0.12 : 0);
          sy = 1 - 0.07 * peak + (u > 0.65 ? 0.14 : 0);
        } else {
          const u = Math.min(1, (phase - 0.58) / 0.42);
          ox = 4.5 * (1 - u);
          twist = 0.08 * swing * (1 - u);
        }
      } else if (animState === 'attack') {
        // Telegraphed shoulder wind-up -> forward swipe lunge
        if (phase < 0.22) {
          const u = phase / 0.22;
          ox = -3.2 * u;
          twist = -0.2 * swing * u;
        } else if (phase < 0.62) {
          const u = (phase - 0.22) / 0.4;
          const lunge = Math.sin(u * Math.PI);
          ox = 7.5 * lunge;
          twist = (-0.2 + 0.48 * u) * swing;
          sx = 1 + 0.09 * lunge;
          sy = 1 - 0.06 * lunge;
        } else {
          const u = Math.min(1, (phase - 0.62) / 0.38);
          twist = 0.22 * swing * (1 - u);
        }
      } else if (animState === 'crawl') {
        // Compressed, forward-leaning scramble with alternating shoulder pull across window sill
        const scramble = Math.sin(phase * Math.PI * 6);
        ox = Math.abs(scramble) * 2.2;
        oy = scramble * 2.5;
        twist = scramble * 0.24;
        sx = 1.15;
        sy = 0.84;
      } else if (animState === 'spit') {
        // Brief pull-back heave -> forward spit recoil
        if (phase < 0.35) {
          const u = phase / 0.35;
          ox = -5 * u;
          sx = 1 - 0.1 * u;
          sy = 1 + 0.12 * u;
        } else {
          const u = Math.min(1, (phase - 0.35) / 0.65);
          const heave = Math.sin(u * Math.PI);
          ox = 6.5 * heave;
          sx = 1 + 0.14 * heave;
          sy = 1 - 0.1 * heave;
        }
      }

      ctx.save();
      ctx.translate(pos.x, pos.y);
      ctx.rotate(a.angle + twist);
      if (ox !== 0 || oy !== 0) ctx.translate(ox, oy);
      if (sx !== 1 || sy !== 1) ctx.scale(sx, sy);
      if (strip) {
        this.drawZombieSprite(ctx, strip, e, a, action);
      } else {
        this.drawEnemyProcedural(ctx, e, nowMs);
      }
      this.drawEnemyGear(ctx, e, nowMs);
      if (animState === 'attack' && (e.animTimer ?? 0) > 0) {
        drawClawSlash(ctx, r, phase, swing);
      }
      ctx.restore();
    }
  }

  /** Enemy HP bars drawn above the night-siege darkness layer so combat stays 100% readable. */
  drawEnemyHealthBars(
    ctx: CanvasRenderingContext2D,
    snap: Snapshot,
    interp: SnapshotInterpolator
  ): void {
    for (const e of snap.enemies) {
      if (e.hp >= e.maxHp || e.isBoss) continue;
      const pos = interp.getInterpolatedEnemyPos(e.id, e.x, e.y);
      const r = e.radius;
      const bw = r * 2;
      const bx = pos.x - bw * 0.5;
      const by = pos.y - r - 14;
      ctx.fillStyle = 'rgba(10, 14, 18, 0.88)';
      ctx.fillRect(bx - 1, by - 1, bw + 2, 5);
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(bx, by, bw * Math.max(0, e.hp / e.maxHp), 3);
    }
  }

  /**
   * Bioluminescent Spitter jaw glow, drawn above the night darkness (like the HP bars) so infected
   * Spitters stay readable in a siege. Two tiny additive dots per Spitter, no blur filter.
   */
  drawSpitterGlows(ctx: CanvasRenderingContext2D, snap: Snapshot, interp: SnapshotInterpolator, nowMs: number): void {
    let any = false;
    for (const e of snap.enemies) {
      if (e.kind !== 'spitter') continue;
      const a = this.enemies.get(e.id);
      if (!a) continue;
      if (!any) {
        any = true;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
      }
      const pos = interp.getInterpolatedEnemyPos(e.id, e.x, e.y);
      const pulse = 0.5 + 0.5 * Math.sin(nowMs * 0.007 + e.radius + pos.x * 0.01);
      const spitting = e.animState === 'spit';
      const c = Math.cos(a.angle);
      const s = Math.sin(a.angle);
      const jx = pos.x + c * e.radius * 0.78;
      const jy = pos.y + s * e.radius * 0.78;
      ctx.globalAlpha = 0.18 + 0.16 * pulse + (spitting ? 0.2 : 0);
      ctx.fillStyle = '#84cc16';
      ctx.beginPath();
      ctx.arc(jx, jy, 5 + 2 * pulse, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 0.45 + 0.35 * pulse;
      ctx.fillStyle = '#bef264';
      ctx.beginPath();
      ctx.arc(jx, jy, 1.8 + 0.6 * pulse, 0, Math.PI * 2);
      ctx.fill();
    }
    if (any) ctx.restore();
  }

  private isAttacking(e: EnemyState, snap: Snapshot): boolean {
    if (e.animState === 'attack' || e.animState === 'bash') return true;
    if (e.kind === 'spitter' || e.kind === 'marksman') return (e.aimTimer ?? 0) > 0;
    const reach = e.radius + 34;
    for (const p of snap.players) {
      if (p.status === 'dead') continue;
      const dx = p.x - e.x;
      const dy = p.y - e.y;
      if (dx * dx + dy * dy < reach * reach) return true;
    }
    for (const b of snap.barricades) {
      if (b.hp <= 0) continue;
      const cx = Math.max(b.x, Math.min(e.x, b.x + b.w));
      const cy = Math.max(b.y, Math.min(e.y, b.y + b.h));
      const dx = e.x - cx;
      const dy = e.y - cy;
      if (dx * dx + dy * dy < (e.radius + 10) * (e.radius + 10)) return true;
    }
    return false;
  }

  private drawZombieSprite(
    ctx: CanvasRenderingContext2D,
    strip: SpriteStrip,
    e: EnemyState,
    a: EnemyAnim,
    action: ZombieAction
  ): void {
    const meta = strip.meta;
    const bulk = e.kind === 'brute' || e.kind === 'juggernaut' || e.kind === 'breacher' ? 1.08 : 1;
    const scale = (2.5 * e.radius) / ZOMBIE_SPAN_PX;
    let frame: number;
    if (e.animState === 'crawl') {
      frame = Math.floor((e.animPhase ?? 0) * meta.frames * 2.5);
    } else if (action === 'attack' && (e.animState === 'attack' || e.animState === 'bash' || e.animState === 'spit') &&
        e.animPhase !== undefined) {
      frame = Math.min(meta.frames - 1, Math.floor(e.animPhase * meta.frames));
    } else if (action === 'move') {
      frame = Math.floor((a.dist / (ZOMBIE_STRIDE * (e.radius / 14))) * meta.frames);
    } else if (action === 'attack') {
      frame = Math.floor(a.t / 0.09);
    } else {
      frame = Math.floor(a.t / 0.2);
    }

    const src = strip.tints[e.kind] ?? strip.base;
    if (bulk !== 1) ctx.scale(1, bulk);
    drawStripFrame(ctx, src, meta, frame, scale);
    if (e.slowTimer > 0) {
      ctx.globalAlpha = 0.28;
      drawStripFrame(ctx, strip.flash, meta, frame, scale);
    }
    if (a.flash > 0) {
      ctx.globalAlpha = Math.min(0.85, a.flash);
      drawStripFrame(ctx, strip.flash, meta, frame, scale);
    }
    ctx.globalAlpha = 1;
    if (bulk !== 1) ctx.scale(1, 1 / bulk);
  }

  private drawBossAura(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    r: number,
    kind: EnemyKind,
    nowMs: number
  ): void {
    const pulse = 0.5 + 0.5 * Math.sin(nowMs * 0.006);
    ctx.strokeStyle = kind === 'breacher' ? 'rgba(192, 132, 252, 0.75)' : 'rgba(248, 113, 113, 0.75)';
    ctx.lineWidth = 2.5;
    ctx.setLineDash([10, 7]);
    ctx.lineDashOffset = -nowMs * 0.02;
    ctx.beginPath();
    ctx.arc(x, y, r + 12 + pulse * 4, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineDashOffset = 0;
    ctx.fillStyle = kind === 'breacher' ? 'rgba(126, 34, 206, 0.12)' : 'rgba(220, 38, 38, 0.12)';
    ctx.beginPath();
    ctx.arc(x, y, r + 10, 0, Math.PI * 2);
    ctx.fill();
  }

  /** Crisp procedural gear overlays, drawn in the enemy's rotated frame (+x = facing). */
  private drawEnemyGear(ctx: CanvasRenderingContext2D, e: EnemyState, nowMs: number): void {
    const r = e.radius;
    switch (e.kind) {
      case 'shielder': {
        // Heavy frontal ballistic shield with viewport slit
        ctx.lineCap = 'round';
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 10;
        ctx.beginPath();
        ctx.arc(-2, 0, r + 9, -0.95, 0.95);
        ctx.stroke();
        ctx.strokeStyle = '#64748b';
        ctx.lineWidth = 7;
        ctx.beginPath();
        ctx.arc(-2, 0, r + 9, -0.92, 0.92);
        ctx.stroke();
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(-2, 0, r + 6, -0.85, 0.85);
        ctx.stroke();
        ctx.lineCap = 'butt';
        ctx.fillStyle = '#7dd3fc';
        ctx.fillRect(r + 5, -4, 3, 8);
        break;
      }
      case 'marksman': {
        // Dark tactical hood + forward optic
        ctx.fillStyle = 'rgba(8, 12, 20, 0.88)';
        ctx.beginPath();
        ctx.ellipse(-1, 0, r * 0.62, r * 0.56, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#111827';
        ctx.fillRect(r * 0.4, -r * 0.25, r * 0.9, 3.5);
        ctx.fillRect(r * 0.6, -r * 0.25 - 2, r * 0.45, 7.5);
        ctx.fillStyle = (e.aimTimer ?? 0) > 0 ? '#f87171' : '#7f1d1d';
        ctx.beginPath();
        ctx.arc(r * 1.32, -r * 0.25 + 1.75, 2, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
      case 'bomber': {
        // Chest explosive vest with blinking charge lights
        const blink = Math.sin(nowMs * 0.022) > 0;
        ctx.fillStyle = '#44403c';
        ctx.fillRect(-r * 0.55, -r * 0.7, r * 0.75, r * 1.4);
        ctx.fillStyle = '#a16207';
        for (let i = -1; i <= 1; i++) ctx.fillRect(-r * 0.48, i * r * 0.42 - 3, r * 0.6, 6);
        ctx.strokeStyle = '#dc2626';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(-r * 0.2, -r * 0.6);
        ctx.lineTo(r * 0.25, 0);
        ctx.lineTo(-r * 0.2, r * 0.6);
        ctx.stroke();
        ctx.fillStyle = blink ? '#fbbf24' : '#ef4444';
        ctx.beginPath();
        ctx.arc(r * 0.25, 0, blink ? 3.4 : 2.4, 0, Math.PI * 2);
        ctx.fill();
        if (blink) {
          ctx.fillStyle = 'rgba(251, 191, 36, 0.25)';
          ctx.beginPath();
          ctx.arc(r * 0.25, 0, 8, 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      }
      case 'spitter': {
        // Small swollen bile sac on the throat + glowing jaw seam. Nothing covers the sprite's head.
        const swell = (e.animState === 'spit' ? 1.35 : 1) * (0.85 + 0.15 * Math.sin(nowMs * 0.007 + r));
        ctx.fillStyle = 'rgba(132, 204, 22, 0.62)';
        ctx.beginPath();
        ctx.ellipse(r * 0.2, r * 0.5, r * 0.2 * swell, r * 0.14 * swell, 0.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(28, 46, 20, 0.85)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.strokeStyle = 'rgba(190, 242, 100, 0.78)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(r * 0.45, 0, r * 0.42, -0.42, 0.42);
        ctx.stroke();
        ctx.fillStyle = '#bef264';
        ctx.fillRect(r * 0.86, 2.5, 1.6, 2.4 * swell);
        break;
      }
      case 'brute': {
        // Bulky shoulder slabs
        ctx.fillStyle = 'rgba(40, 14, 28, 0.55)';
        ctx.beginPath();
        ctx.ellipse(-r * 0.15, -r * 0.75, r * 0.5, r * 0.32, 0, 0, Math.PI * 2);
        ctx.ellipse(-r * 0.15, r * 0.75, r * 0.5, r * 0.32, 0, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
      case 'juggernaut':
      case 'breacher': {
        // Oversized armoured shoulder plates
        ctx.fillStyle = '#334155';
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 2;
        for (const sy of [-1, 1]) {
          ctx.beginPath();
          ctx.roundRect(-r * 0.62, sy * r * 0.6 - r * 0.28, r * 0.95, r * 0.56, 5);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#fbbf24';
          ctx.fillRect(-r * 0.5, sy * r * 0.6 - 1.5, r * 0.7, 3);
          ctx.fillStyle = '#334155';
        }
        // Armoured helmet
        ctx.fillStyle = '#1f2937';
        ctx.beginPath();
        ctx.arc(-2, 0, r * 0.38, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = e.kind === 'breacher' ? '#c084fc' : '#f87171';
        ctx.fillRect(r * 0.12, -r * 0.16, 3, r * 0.32);
        if (e.kind === 'juggernaut') {
          // Heavy rotary cannon
          ctx.fillStyle = '#18181b';
          ctx.fillRect(r * 0.2, r * 0.28, r * 1.35, 9);
          ctx.fillStyle = '#52525b';
          ctx.fillRect(r * 1.2, r * 0.28 + 1, r * 0.4, 7);
          ctx.fillStyle = '#3f3f46';
          ctx.fillRect(r * 0.15, r * 0.18, r * 0.4, 15);
        } else {
          // Breach ram shield
          ctx.lineCap = 'round';
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 12;
          ctx.beginPath();
          ctx.arc(-4, 0, r + 8, -0.8, 0.8);
          ctx.stroke();
          ctx.strokeStyle = '#a1a1aa';
          ctx.lineWidth = 8;
          ctx.beginPath();
          ctx.arc(-4, 0, r + 8, -0.77, 0.77);
          ctx.stroke();
          ctx.strokeStyle = '#fbbf24';
          ctx.lineWidth = 2;
          ctx.setLineDash([6, 6]);
          ctx.beginPath();
          ctx.arc(-4, 0, r + 8, -0.7, 0.7);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.lineCap = 'butt';
        }
        break;
      }
      default:
        break;
    }
  }

  private drawEnemyProcedural(ctx: CanvasRenderingContext2D, e: EnemyState, nowMs: number): void {
    const r = e.radius;
    const fill: Record<EnemyKind, string> = {
      swarmer: '#7a2a24',
      brute: '#4c1d2b',
      spitter: '#4d7c0f',
      shielder: '#334155',
      marksman: '#1e293b',
      bomber: Math.sin(nowMs * 0.025) > 0 ? '#c2410c' : '#991b1b',
      juggernaut: '#7f1d1d',
      breacher: '#581c87',
    };
    ctx.fillStyle = e.slowTimer > 0 ? '#6366f1' : fill[e.kind];
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#18181b';
    ctx.lineWidth = 2;
    ctx.stroke();
    // Reaching arms
    ctx.fillStyle = '#a3a380';
    ctx.fillRect(r * 0.3, -r * 0.75, r * 0.9, r * 0.28);
    ctx.fillRect(r * 0.3, r * 0.47, r * 0.9, r * 0.28);
    const a = this.enemies.get(e.id);
    if (a && a.flash > 0) {
      ctx.globalAlpha = a.flash * 0.8;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  }
}
