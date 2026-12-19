import {
  DEFAULT_MAP,
  getActiveWeaponSlot,
  getMapById,
  MARKSMAN_LOCK_SEC,
  WEAPONS,
  type EnemyKind,
  type MapDef,
  type MapId,
  type PlayerState,
  type SimEvent,
  type Snapshot,
  type SurfaceMaterial,
  type WeaponId,
} from '@chokepoint/engine';
import type { SnapshotInterpolator } from './interp';
import { bakeMapChunks, type BakedMapChunks } from './map-chunks';

interface TracerFx {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  age: number;
  maxAge: number;
  hit: boolean;
  weaponId?: WeaponId;
  enemyKind?: EnemyKind;
}

interface ExplosionFx {
  x: number;
  y: number;
  radius: number;
  age: number;
  maxAge: number;
}

interface FloatingTextFx {
  x: number;
  y: number;
  text: string;
  color: string;
  age: number;
  maxAge: number;
}

interface ImpactParticle {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  age: number;
  maxAge: number;
  color: string;
  material: SurfaceMaterial;
}

const MAX_PARTICLES = 140;
const SQUAD_COLORS = ['#3b82f6', '#f59e0b', '#10b981', '#ec4899', '#8b5cf6', '#06b6d4'];

/**
 * Door Kickers-inspired muted daylight cutaway 2D Canvas renderer.
 * - Caches baked 512x512 static map chunks per MapId.
 * - Tapered caliber-distinct tracers, weapon-shaped muzzle flashes, pooled surface impact particles.
 * - Single-pass low-res offscreen dusk lighting on Wave 7+ & Boss waves.
 * - Safe-area edge-of-screen directional chevrons for Downed allies, Bosses, and Prep crates.
 */
export class CutawayRenderer {
  private map: MapDef;
  private bakedCache = new Map<MapId, BakedMapChunks>();
  private baked: BakedMapChunks;
  private camX = 1600;
  private camY = 1400;
  private zoom = 1;

  private tracers: TracerFx[] = [];
  private explosions: ExplosionFx[] = [];
  private texts: FloatingTextFx[] = [];
  private particles: ImpactParticle[] = [];
  private particleCursor = 0;

  // Reusable low-res offscreen canvas for single-pass dusk lighting
  private lightCanvas: HTMLCanvasElement;
  private lightCtx: CanvasRenderingContext2D | null;

  constructor(map: MapDef = DEFAULT_MAP) {
    this.map = map;
    this.baked = bakeMapChunks(map);
    this.bakedCache.set(map.id, this.baked);

    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles.push({
        active: false,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        size: 2,
        age: 0,
        maxAge: 0.25,
        color: '#fde047',
        material: 'wall',
      });
    }

    this.lightCanvas = document.createElement('canvas');
    this.lightCanvas.width = 320;
    this.lightCanvas.height = 180;
    this.lightCtx = this.lightCanvas.getContext('2d');
  }

  setMap(mapId: MapId): void {
    if (this.map.id === mapId) return;
    const nextMap = getMapById(mapId);
    this.map = nextMap;
    let cached = this.bakedCache.get(mapId);
    if (!cached) {
      cached = bakeMapChunks(nextMap);
      this.bakedCache.set(mapId, cached);
    }
    this.baked = cached;
  }

  private spawnParticles(
    x: number,
    y: number,
    material: SurfaceMaterial,
    count: number,
    baseAngle: number
  ): void {
    for (let k = 0; k < count; k++) {
      const p = this.particles[this.particleCursor];
      this.particleCursor = (this.particleCursor + 1) % MAX_PARTICLES;

      const spread = ((k * 73 + this.particleCursor * 31) % 100) / 100 - 0.5;
      const angle = baseAngle + spread * 2.4;
      const speed =
        material === 'metal'
          ? 120 + ((k * 47) % 110)
          : material === 'wood'
            ? 75 + ((k * 37) % 90)
            : 55 + ((k * 29) % 75);

      p.active = true;
      p.x = x;
      p.y = y;
      p.vx = Math.cos(angle) * speed;
      p.vy = Math.sin(angle) * speed;
      p.age = 0;
      p.material = material;

      if (material === 'metal') {
        p.size = 2.6;
        p.maxAge = 0.24;
        p.color = k % 2 === 0 ? '#fef08a' : '#f59e0b';
      } else if (material === 'wood') {
        p.size = 3.5;
        p.maxAge = 0.34;
        p.color = k % 2 === 0 ? '#c2854c' : '#854d0e';
      } else if (material === 'flesh') {
        p.size = 2.8;
        p.maxAge = 0.22;
        p.color = '#dc2626';
      } else {
        p.size = 3.2;
        p.maxAge = 0.3;
        p.color = k % 2 === 0 ? '#cbd5e1' : '#94a3b8';
      }
    }
  }

  pushEvents(events: readonly SimEvent[]): void {
    for (const ev of events) {
      if (ev.type === 'shot') {
        const dur = ev.weaponId === 'm24' ? 0.17 : ev.weaponId === 'm870' ? 0.11 : 0.095;
        this.tracers.push({
          x1: ev.x1,
          y1: ev.y1,
          x2: ev.x2,
          y2: ev.y2,
          age: 0,
          maxAge: dur,
          hit: Boolean(ev.hitEnemy),
          weaponId: ev.weaponId,
        });
        if (ev.hitSurface) {
          const backAngle = Math.atan2(ev.y1 - ev.y2, ev.x1 - ev.x2);
          const count = ev.hitSurface === 'metal' ? 6 : ev.hitSurface === 'wall' ? 4 : 3;
          this.spawnParticles(ev.x2, ev.y2, ev.hitSurface, count, backAngle);
        }
      } else if (ev.type === 'enemy_shot') {
        this.tracers.push({
          x1: ev.x1,
          y1: ev.y1,
          x2: ev.x2,
          y2: ev.y2,
          age: 0,
          maxAge: ev.kind === 'marksman' ? 0.2 : 0.1,
          hit: false,
          enemyKind: ev.kind,
        });
      } else if (ev.type === 'shield_block') {
        this.spawnParticles(ev.x, ev.y, 'metal', 7, 0);
      } else if (ev.type === 'explosion') {
        this.explosions.push({
          x: ev.x,
          y: ev.y,
          radius: ev.radius,
          age: 0,
          maxAge: 0.44,
        });
        this.spawnParticles(ev.x, ev.y, 'metal', 14, 0);
      } else if (ev.type === 'pickup') {
        this.texts.push({
          x: ev.x,
          y: ev.y - 16,
          text: ev.label,
          color: ev.kind === 'salvage' ? '#fbbf24' : '#e2e8f0',
          age: 0,
          maxAge: 0.9,
        });
      } else if (ev.type === 'stim_used') {
        this.texts.push({
          x: ev.x,
          y: ev.y - 20,
          text: 'STIM BOOST',
          color: '#38bdf8',
          age: 0,
          maxAge: 1.0,
        });
      } else if (ev.type === 'barricade_built') {
        this.spawnParticles(ev.x, ev.y, 'wood', 6, -Math.PI / 2);
        this.texts.push({
          x: ev.x,
          y: ev.y - 14,
          text: 'FORTIFIED',
          color: '#fbbf24',
          age: 0,
          maxAge: 0.75,
        });
      } else if (ev.type === 'barricade_damaged') {
        this.spawnParticles(ev.x, ev.y, 'wood', 5, 0);
      } else if (ev.type === 'barricade_broken') {
        this.spawnParticles(ev.x, ev.y, 'wood', 12, 0);
      } else if (ev.type === 'player_revived') {
        this.texts.push({
          x: ev.x,
          y: ev.y - 24,
          text: 'REVIVED',
          color: '#34d399',
          age: 0,
          maxAge: 1.0,
        });
      }
    }
  }

  screenToWorld(
    screenX: number,
    screenY: number,
    viewportW: number,
    viewportH: number
  ): { x: number; y: number } {
    return {
      x: (screenX - viewportW * 0.5) / this.zoom + this.camX,
      y: (screenY - viewportH * 0.5) / this.zoom + this.camY,
    };
  }

  private worldToScreen(
    wx: number,
    wy: number,
    viewportW: number,
    viewportH: number
  ): { x: number; y: number } {
    return {
      x: (wx - this.camX) * this.zoom + viewportW * 0.5,
      y: (wy - this.camY) * this.zoom + viewportH * 0.5,
    };
  }

  render(
    ctx: CanvasRenderingContext2D,
    viewportW: number,
    viewportH: number,
    snap: Snapshot | null,
    interpolator: SnapshotInterpolator,
    localPlayerId: string,
    localAimAngle: number,
    nowMs: number,
    dtSec: number
  ): void {
    if (snap && snap.mapId !== this.map.id) {
      this.setMap(snap.mapId);
    }

    // Update transient FX & pooled particles
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      this.tracers[i].age += dtSec;
      if (this.tracers[i].age >= this.tracers[i].maxAge) this.tracers.splice(i, 1);
    }
    for (let i = this.explosions.length - 1; i >= 0; i--) {
      this.explosions[i].age += dtSec;
      if (this.explosions[i].age >= this.explosions[i].maxAge) this.explosions.splice(i, 1);
    }
    for (let i = this.texts.length - 1; i >= 0; i--) {
      this.texts[i].age += dtSec;
      this.texts[i].y -= 28 * dtSec;
      if (this.texts[i].age >= this.texts[i].maxAge) this.texts.splice(i, 1);
    }
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const pt = this.particles[i];
      if (!pt.active) continue;
      pt.age += dtSec;
      if (pt.age >= pt.maxAge) {
        pt.active = false;
        continue;
      }
      pt.x += pt.vx * dtSec;
      pt.y += pt.vy * dtSec;
      pt.vx *= 0.9;
      pt.vy *= 0.9;
    }

    ctx.fillStyle = '#24292e';
    ctx.fillRect(0, 0, viewportW, viewportH);

    this.zoom = viewportH < 480 ? 0.68 : 0.92;

    const alpha = interpolator.getRenderAlpha(nowMs);
    if (snap) {
      const local = snap.players.find((p) => p.id === localPlayerId) ?? snap.players[0];
      if (local) {
        const lp = interpolator.getInterpolatedPlayerPos(local, localPlayerId, alpha);
        const leadX = Math.cos(localAimAngle) * 55;
        const leadY = Math.sin(localAimAngle) * 55;
        const targetX = lp.x + leadX;
        const targetY = lp.y + leadY;
        const lerpRate = Math.min(1, dtSec * 8.5);
        this.camX += (targetX - this.camX) * lerpRate;
        this.camY += (targetY - this.camY) * lerpRate;
      }
    }

    const halfW = (viewportW * 0.5) / this.zoom;
    const halfH = (viewportH * 0.5) / this.zoom;
    this.camX = Math.max(halfW * 0.4, Math.min(this.map.width - halfW * 0.4, this.camX));
    this.camY = Math.max(halfH * 0.4, Math.min(this.map.height - halfH * 0.4, this.camY));

    ctx.save();
    ctx.translate(viewportW * 0.5, viewportH * 0.5);
    ctx.scale(this.zoom, this.zoom);
    ctx.translate(-this.camX, -this.camY);

    // 1. Blit only visible baked 512x512 map chunks
    const minCol = Math.max(0, Math.floor((this.camX - halfW) / this.baked.chunkSize));
    const maxCol = Math.min(
      this.baked.cols - 1,
      Math.floor((this.camX + halfW) / this.baked.chunkSize)
    );
    const minRow = Math.max(0, Math.floor((this.camY - halfH) / this.baked.chunkSize));
    const maxRow = Math.min(
      this.baked.rows - 1,
      Math.floor((this.camY + halfH) / this.baked.chunkSize)
    );

    for (let r = minRow; r <= maxRow; r++) {
      for (let c = minCol; c <= maxCol; c++) {
        const chunk = this.baked.chunks[r * this.baked.cols + c];
        ctx.drawImage(chunk, c * this.baked.chunkSize, r * this.baked.chunkSize);
      }
    }

    if (snap) {
      this.drawSupplyStations(ctx);
      this.drawTraps(ctx, snap);
      this.drawBarricades(ctx, snap);
      this.drawContainers(ctx, snap);
      this.drawDrops(ctx, snap);
      this.drawEnemyTelegraphs(ctx, snap, interpolator, alpha, nowMs);
      this.drawEnemies(ctx, snap, interpolator, alpha, nowMs);
      this.drawPlayers(ctx, snap, interpolator, localPlayerId, localAimAngle, alpha);
      this.drawProjectiles(ctx, snap);
      this.drawEffects(ctx);
    }

    ctx.restore();

    if (snap) {
      // Single-pass dusk lighting on Wave 7+ or Boss waves
      const hasBoss = snap.enemies.some((e) => e.isBoss);
      if (snap.wave >= 7 || hasBoss) {
        this.drawDuskLighting(
          ctx,
          viewportW,
          viewportH,
          snap,
          interpolator,
          localPlayerId,
          localAimAngle,
          alpha,
          hasBoss
        );
      }

      this.drawEdgeChevrons(ctx, viewportW, viewportH, snap, interpolator, localPlayerId, alpha, nowMs);
      this.drawMinimap(ctx, viewportW, viewportH, snap, localPlayerId);
    }
  }

  private drawSupplyStations(ctx: CanvasRenderingContext2D): void {
    for (const st of this.map.supplyStations) {
      ctx.fillStyle = st.kind === 'ammo' ? '#3f4b56' : '#3d544c';
      ctx.fillRect(st.x - 24, st.y - 16, 48, 32);
      ctx.strokeStyle = st.kind === 'ammo' ? '#fbbf24' : '#34d399';
      ctx.lineWidth = 2;
      ctx.strokeRect(st.x - 24, st.y - 16, 48, 32);

      ctx.fillStyle = '#f8fafc';
      ctx.font = '700 10px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(st.kind === 'ammo' ? 'AMMO' : 'MED', st.x, st.y);
    }
  }

  private drawTraps(ctx: CanvasRenderingContext2D, snap: Snapshot): void {
    for (const tr of snap.traps) {
      if (!tr.built) {
        ctx.save();
        ctx.strokeStyle = 'rgba(251, 191, 36, 0.35)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([5, 5]);
        ctx.beginPath();
        ctx.arc(tr.x, tr.y, tr.kind === 'wire' ? tr.radius * 0.65 : tr.radius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
        continue;
      }

      if (tr.kind === 'wire') {
        ctx.fillStyle = 'rgba(71, 85, 105, 0.22)';
        ctx.beginPath();
        ctx.arc(tr.x, tr.y, tr.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (let k = 0; k < 6; k++) {
          const a = (k * Math.PI) / 3;
          ctx.moveTo(tr.x + Math.cos(a) * (tr.radius * 0.35), tr.y + Math.sin(a) * (tr.radius * 0.35));
          ctx.lineTo(tr.x + Math.cos(a + 0.9) * tr.radius, tr.y + Math.sin(a + 0.9) * tr.radius);
        }
        ctx.stroke();
      } else {
        ctx.fillStyle = 'rgba(15, 20, 25, 0.28)';
        ctx.beginPath();
        ctx.arc(tr.x + 4, tr.y + 5, tr.radius, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#c8322b';
        ctx.beginPath();
        ctx.arc(tr.x, tr.y, tr.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(tr.x, tr.y, tr.radius - 5, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  }

  private drawBarricades(ctx: CanvasRenderingContext2D, snap: Snapshot): void {
    for (const b of snap.barricades) {
      if (b.hp <= 0) {
        ctx.save();
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.35)';
        ctx.lineWidth = 2;
        ctx.setLineDash([8, 6]);
        ctx.strokeRect(b.x + 3, b.y + 3, b.w - 6, b.h - 6);
        ctx.restore();
        continue;
      }

      const ratio = b.hp / b.maxHp;
      const planks = Math.max(1, Math.ceil(ratio * 4));
      for (let p = 0; p < planks; p++) {
        ctx.fillStyle = p % 2 === 0 ? '#a16c3c' : '#8a592e';
        ctx.strokeStyle = '#3d2614';
        ctx.lineWidth = 1.5;
        if (b.orientation === 'h') {
          const py = b.y + 2 + (p * (b.h - 4)) / 4;
          const ph = Math.max(4, (b.h - 6) / 4);
          ctx.fillRect(b.x + 2, py, b.w - 4, ph);
          ctx.strokeRect(b.x + 2, py, b.w - 4, ph);
        } else {
          const px = b.x + 2 + (p * (b.w - 4)) / 4;
          const pw = Math.max(4, (b.w - 6) / 4);
          ctx.fillRect(px, b.y + 2, pw, b.h - 4);
          ctx.strokeRect(px, b.y + 2, pw, b.h - 4);
        }
      }
    }
  }

  private drawContainers(ctx: CanvasRenderingContext2D, snap: Snapshot): void {
    for (const c of snap.containers) {
      ctx.fillStyle = 'rgba(15, 20, 24, 0.25)';
      ctx.fillRect(c.x - 16, c.y - 10, 38, 28);

      if (c.opened) {
        ctx.fillStyle = '#575c61';
        ctx.fillRect(c.x - 18, c.y - 14, 36, 28);
        ctx.strokeStyle = '#2d3238';
        ctx.lineWidth = 2;
        ctx.strokeRect(c.x - 18, c.y - 14, 36, 28);
        continue;
      }

      if (c.kind === 'weapon') {
        ctx.fillStyle = '#4c5b3e';
        ctx.fillRect(c.x - 20, c.y - 13, 40, 26);
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 2;
        ctx.strokeRect(c.x - 20, c.y - 13, 40, 26);
      } else if (c.kind === 'med') {
        ctx.fillStyle = '#e5e7eb';
        ctx.fillRect(c.x - 16, c.y - 14, 32, 28);
        ctx.fillStyle = '#dc2626';
        ctx.fillRect(c.x - 3, c.y - 9, 6, 18);
        ctx.fillRect(c.x - 9, c.y - 3, 18, 6);
        ctx.strokeStyle = '#374151';
        ctx.lineWidth = 2;
        ctx.strokeRect(c.x - 16, c.y - 14, 32, 28);
      } else {
        ctx.fillStyle = '#9c7c4e';
        ctx.fillRect(c.x - 18, c.y - 14, 36, 28);
        ctx.strokeStyle = '#3f2e18';
        ctx.lineWidth = 2;
        ctx.strokeRect(c.x - 18, c.y - 14, 36, 28);
      }

      if (c.openProgress > 0) {
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(c.x, c.y, 26, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * c.openProgress);
        ctx.stroke();
      }
    }
  }

  private drawDrops(ctx: CanvasRenderingContext2D, snap: Snapshot): void {
    for (const d of snap.drops) {
      ctx.save();
      if (d.kind === 'salvage') {
        ctx.fillStyle = '#f59e0b';
        ctx.beginPath();
        ctx.arc(d.x, d.y, 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#451a03';
        ctx.lineWidth = 2;
        ctx.stroke();
      } else if (d.kind === 'ammo') {
        ctx.fillStyle = '#cbd5e1';
        ctx.fillRect(d.x - 8, d.y - 6, 16, 12);
        ctx.strokeStyle = '#1e293b';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(d.x - 8, d.y - 6, 16, 12);
      } else if (d.kind === 'weapon' && d.weaponId) {
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(d.x - 26, d.y - 10, 52, 20);
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 2;
        ctx.strokeRect(d.x - 26, d.y - 10, 52, 20);
        ctx.fillStyle = '#f8fafc';
        ctx.font = '700 9px monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(WEAPONS[d.weaponId].name, d.x, d.y);
      } else if (d.kind === 'utility') {
        ctx.fillStyle =
          d.utilityType === 'medkit'
            ? '#ef4444'
            : d.utilityType === 'stim'
              ? '#0284c7'
              : '#4d7c0f';
        ctx.beginPath();
        ctx.arc(d.x, d.y, 11, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#f8fafc';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  private drawEnemyTelegraphs(
    ctx: CanvasRenderingContext2D,
    snap: Snapshot,
    interpolator: SnapshotInterpolator,
    alpha: number,
    nowMs: number
  ): void {
    for (const e of snap.enemies) {
      const pos = interpolator.getInterpolatedEnemyPos(e.id, e.x, e.y, alpha);

      // Marksman visible red laser lock respecting solid wall LOS
      if (e.kind === 'marksman' && e.aimTargetX !== undefined && e.aimTargetY !== undefined) {
        const lockFrac = Math.min(1, (e.aimTimer ?? 0) / MARKSMAN_LOCK_SEC);
        ctx.save();
        ctx.strokeStyle =
          lockFrac > 0.72
            ? `rgba(254, 202, 202, ${(0.55 + lockFrac * 0.45).toFixed(2)})`
            : `rgba(239, 68, 68, ${(0.3 + lockFrac * 0.65).toFixed(2)})`;
        ctx.lineWidth = 1.4 + lockFrac * 2.2;
        ctx.beginPath();
        ctx.moveTo(pos.x, pos.y);
        ctx.lineTo(e.aimTargetX, e.aimTargetY);
        ctx.stroke();
        ctx.restore();
      }

      // Breacher wide red charge lane telegraph
      if (e.kind === 'breacher' && (e.telegraphTimer ?? 0) > 0) {
        const cx = e.chargeDirX ?? Math.cos(e.angle);
        const cy = e.chargeDirY ?? Math.sin(e.angle);
        const angle = Math.atan2(cy, cx);
        const pulse = 0.55 + 0.35 * Math.sin(nowMs * 0.025);
        ctx.save();
        ctx.translate(pos.x, pos.y);
        ctx.rotate(angle);
        ctx.fillStyle = `rgba(239, 68, 68, ${(0.24 * pulse).toFixed(2)})`;
        ctx.fillRect(0, -38, 340, 76);
        ctx.strokeStyle = `rgba(248, 113, 113, ${(0.85 * pulse).toFixed(2)})`;
        ctx.lineWidth = 3;
        ctx.strokeRect(0, -38, 340, 76);
        ctx.restore();
      }
    }
  }

  private drawEnemies(
    ctx: CanvasRenderingContext2D,
    snap: Snapshot,
    interpolator: SnapshotInterpolator,
    alpha: number,
    nowMs: number
  ): void {
    for (const e of snap.enemies) {
      const pos = interpolator.getInterpolatedEnemyPos(e.id, e.x, e.y, alpha);

      ctx.fillStyle = 'rgba(15, 20, 24, 0.28)';
      ctx.beginPath();
      ctx.arc(pos.x + 4, pos.y + 5, e.radius, 0, Math.PI * 2);
      ctx.fill();

      ctx.save();
      ctx.translate(pos.x, pos.y);
      ctx.rotate(e.angle);

      if (e.kind === 'juggernaut' || e.kind === 'breacher') {
        // Boss silhouette
        ctx.fillStyle = e.kind === 'breacher' ? '#581c87' : '#7f1d1d';
        ctx.fillRect(-e.radius * 0.9, -e.radius * 0.92, e.radius * 1.8, e.radius * 1.84);
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 3;
        ctx.strokeRect(-e.radius * 0.9, -e.radius * 0.92, e.radius * 1.8, e.radius * 1.84);

        if (e.kind === 'breacher') {
          // Heavy curved front ram plate
          ctx.strokeStyle = '#e2e8f0';
          ctx.lineWidth = 6;
          ctx.beginPath();
          ctx.arc(4, 0, e.radius + 3, -0.85, 0.85);
          ctx.stroke();
        } else {
          // Juggernaut heavy rotary cannon
          ctx.fillStyle = '#18181b';
          ctx.fillRect(10, 4, 24, 8);
        }

        ctx.fillStyle = '#18181b';
        ctx.beginPath();
        ctx.arc(0, 0, e.radius * 0.45, 0, Math.PI * 2);
        ctx.fill();
      } else if (e.kind === 'shielder') {
        ctx.fillStyle = e.slowTimer > 0 ? '#6366f1' : '#334155';
        ctx.beginPath();
        ctx.arc(0, 0, e.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 2;
        ctx.stroke();
        // Frontal curved ballistic shield
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.arc(3, 0, e.radius + 3, -1.0, 1.0);
        ctx.stroke();
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(5, 0, e.radius + 3, -0.75, 0.75);
        ctx.stroke();
      } else if (e.kind === 'marksman') {
        ctx.fillStyle = '#1e293b';
        ctx.beginPath();
        ctx.arc(0, 0, e.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ef4444';
        ctx.fillRect(4, -2, 20, 4);
        ctx.strokeStyle = '#f87171';
        ctx.lineWidth = 2;
        ctx.stroke();
      } else if (e.kind === 'bomber') {
        const blink = Math.sin(nowMs * 0.025) > 0;
        ctx.fillStyle = blink ? '#f97316' : '#dc2626';
        ctx.beginPath();
        ctx.arc(0, 0, e.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#fef08a';
        ctx.beginPath();
        ctx.arc(0, 0, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#450a0a';
        ctx.lineWidth = 2;
        ctx.stroke();
      } else if (e.kind === 'brute') {
        ctx.fillStyle = e.slowTimer > 0 ? '#7c3aed' : '#7f1d1d';
        ctx.fillRect(-e.radius * 0.85, -e.radius * 0.9, e.radius * 1.7, e.radius * 1.8);
        ctx.fillStyle = '#450a0a';
        ctx.beginPath();
        ctx.arc(2, 0, e.radius * 0.55, 0, Math.PI * 2);
        ctx.fill();
      } else if (e.kind === 'spitter') {
        ctx.fillStyle = e.slowTimer > 0 ? '#0ea5e9' : '#65a30d';
        ctx.beginPath();
        ctx.arc(0, 0, e.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#bef264';
        ctx.beginPath();
        ctx.arc(e.radius * 0.45, 0, 5, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = e.slowTimer > 0 ? '#6366f1' : '#b91c1c';
        ctx.beginPath();
        ctx.arc(0, 0, e.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#fca5a5';
        ctx.fillRect(4, -4, 8, 8);
      }

      if (e.kind !== 'juggernaut' && e.kind !== 'breacher' && e.kind !== 'shielder') {
        ctx.strokeStyle = '#18181b';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, 0, e.radius, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();

      if (e.hp < e.maxHp && !e.isBoss) {
        const bw = e.radius * 2;
        const bx = pos.x - bw * 0.5;
        const by = pos.y - e.radius - 10;
        ctx.fillStyle = '#18181b';
        ctx.fillRect(bx, by, bw, 4);
        ctx.fillStyle = '#ef4444';
        ctx.fillRect(bx, by, bw * Math.max(0, e.hp / e.maxHp), 4);
      }
    }
  }

  private drawPlayers(
    ctx: CanvasRenderingContext2D,
    snap: Snapshot,
    interpolator: SnapshotInterpolator,
    localPlayerId: string,
    localAimAngle: number,
    alpha: number
  ): void {
    for (const p of snap.players) {
      if (p.status === 'dead') continue;
      const pos = interpolator.getInterpolatedPlayerPos(p, localPlayerId, alpha);
      const isLocal = p.id === localPlayerId;
      const aim = isLocal ? localAimAngle : p.aimAngle;
      const vestColor = SQUAD_COLORS[p.colorIndex % SQUAD_COLORS.length];

      if (isLocal) {
        ctx.save();
        ctx.strokeStyle = 'rgba(251, 191, 36, 0.28)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(pos.x + Math.cos(aim) * 20, pos.y + Math.sin(aim) * 20);
        ctx.lineTo(pos.x + Math.cos(aim) * 260, pos.y + Math.sin(aim) * 260);
        ctx.stroke();
        ctx.restore();
      }

      // Stim haste cyan aura ring
      if (p.stimTimer > 0) {
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.72)';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, 21, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.fillStyle = 'rgba(12, 16, 20, 0.3)';
      ctx.beginPath();
      ctx.arc(pos.x + 4, pos.y + 5, 16, 0, Math.PI * 2);
      ctx.fill();

      if (p.status === 'downed') {
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, 24, 0, Math.PI * 2);
        ctx.stroke();

        if (p.reviveProgress > 0) {
          ctx.strokeStyle = '#34d399';
          ctx.lineWidth = 5;
          ctx.beginPath();
          ctx.arc(pos.x, pos.y, 29, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * p.reviveProgress);
          ctx.stroke();
        }
      }

      ctx.save();
      ctx.translate(pos.x, pos.y);
      ctx.rotate(aim);

      ctx.fillStyle = p.status === 'downed' ? '#7f1d1d' : vestColor;
      ctx.fillRect(-10, -14, 18, 28);
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 2;
      ctx.strokeRect(-10, -14, 18, 28);

      const weaponId = getActiveWeaponSlot(p).weaponId;
      ctx.fillStyle = '#18181b';
      if (weaponId === 'glock17') {
        ctx.fillRect(8, 2, 13, 4);
      } else if (weaponId === 'm870') {
        ctx.fillRect(6, 1, 22, 5);
        ctx.fillStyle = '#78350f';
        ctx.fillRect(10, 1, 8, 5);
      } else if (weaponId === 'mp5') {
        ctx.fillRect(6, 1, 18, 5);
      } else if (weaponId === 'm24') {
        ctx.fillRect(4, 1, 31, 4);
        ctx.fillStyle = '#475569';
        ctx.fillRect(11, -1, 10, 3);
      } else if (weaponId === 'm249') {
        ctx.fillRect(4, 0, 27, 7);
        ctx.fillStyle = '#3f6212';
        ctx.fillRect(10, 6, 8, 6);
      } else {
        ctx.fillRect(5, 1, 25, 5);
        ctx.fillStyle = '#92400e';
        ctx.fillRect(9, 1, 8, 5);
      }

      ctx.fillStyle = '#272c33';
      ctx.beginPath();
      ctx.arc(0, 0, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = isLocal ? 2 : 1.2;
      ctx.stroke();
      ctx.restore();

      if (p.reloadTimer > 0) {
        const def = WEAPONS[getActiveWeaponSlot(p).weaponId];
        const frac = 1 - Math.min(1, p.reloadTimer / def.reloadSec);
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, 22, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac);
        ctx.stroke();
      }

      this.drawPlayerTag(ctx, p, pos.x, pos.y);
    }
  }

  private drawPlayerTag(ctx: CanvasRenderingContext2D, p: PlayerState, x: number, y: number): void {
    const bw = 36;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
    ctx.fillRect(x - bw * 0.5, y - 30, bw, 5);
    ctx.fillStyle = p.status === 'downed' ? '#ef4444' : p.hp > 40 ? '#22c55e' : '#f59e0b';
    ctx.fillRect(x - bw * 0.5, y - 30, bw * (p.hp / p.maxHp), 5);

    ctx.fillStyle = '#f8fafc';
    ctx.font = '700 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    const label = p.status === 'downed' ? `${p.name} [DOWN]` : p.ready ? `${p.name} ✓` : p.name;
    ctx.fillText(label, x, y - 33);
  }

  private drawProjectiles(ctx: CanvasRenderingContext2D, snap: Snapshot): void {
    for (const pr of snap.projectiles) {
      if (pr.kind === 'acid') {
        ctx.fillStyle = '#a3e635';
        ctx.beginPath();
        ctx.arc(pr.x, pr.y, pr.radius, 0, Math.PI * 2);
        ctx.fill();
      } else if (pr.kind === 'jugg_round') {
        ctx.fillStyle = '#fb923c';
        ctx.beginPath();
        ctx.arc(pr.x, pr.y, pr.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#fef08a';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      } else {
        ctx.fillStyle = '#1f2937';
        ctx.beginPath();
        ctx.arc(pr.x, pr.y, pr.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }
  }

  private drawEffects(ctx: CanvasRenderingContext2D): void {
    // Tapered caliber-distinct tracers + weapon-shaped muzzle flashes
    for (const tr of this.tracers) {
      const a = Math.max(0, 1 - tr.age / tr.maxAge);
      const dx = tr.x2 - tr.x1;
      const dy = tr.y2 - tr.y1;
      const angle = Math.atan2(dy, dx);
      const len = Math.hypot(dx, dy);

      let headWidth = 2.4;
      let coreColor = `rgba(254, 243, 199, ${(a * 0.9).toFixed(2)})`;
      if (tr.enemyKind === 'marksman') {
        headWidth = 4.2;
        coreColor = `rgba(248, 113, 113, ${a.toFixed(2)})`;
      } else if (tr.enemyKind === 'juggernaut') {
        headWidth = 3.6;
        coreColor = `rgba(251, 146, 60, ${a.toFixed(2)})`;
      } else if (tr.weaponId === 'm24') {
        headWidth = 4.2;
        coreColor = `rgba(255, 251, 235, ${a.toFixed(2)})`;
      } else if (tr.weaponId === 'm249') {
        headWidth = 3.2;
        coreColor = `rgba(251, 191, 36, ${a.toFixed(2)})`;
      } else if (tr.weaponId === 'm870') {
        headWidth = 2.8;
        coreColor = `rgba(253, 186, 116, ${a.toFixed(2)})`;
      } else if (tr.weaponId === 'mp5') {
        headWidth = 1.9;
        coreColor = `rgba(254, 240, 138, ${a.toFixed(2)})`;
      } else if (tr.hit) {
        coreColor = `rgba(251, 191, 36, ${a.toFixed(2)})`;
      }

      // Tapered wedge polygon (thick bright head, fine tail)
      const tailStart = tr.weaponId === 'm24' ? 0 : Math.min(len * 0.25, 36);
      const nx = -Math.sin(angle);
      const ny = Math.cos(angle);
      const tx1 = tr.x1 + Math.cos(angle) * tailStart;
      const ty1 = tr.y1 + Math.sin(angle) * tailStart;
      const hw = headWidth * 0.5 * a;

      ctx.fillStyle = coreColor;
      ctx.beginPath();
      ctx.moveTo(tx1, ty1);
      ctx.lineTo(tr.x2 + nx * hw, tr.y2 + ny * hw);
      ctx.lineTo(tr.x2 - nx * hw, tr.y2 - ny * hw);
      ctx.closePath();
      ctx.fill();

      // Weapon-shaped muzzle flash on fresh shot
      if (tr.age < 0.045 && !tr.enemyKind) {
        ctx.save();
        ctx.translate(tr.x1, tr.y1);
        ctx.rotate(angle);
        ctx.fillStyle = 'rgba(253, 224, 71, 0.92)';
        if (tr.weaponId === 'm870') {
          // Broad flaring shotgun blast
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.lineTo(22, -11);
          ctx.lineTo(16, 0);
          ctx.lineTo(22, 11);
          ctx.closePath();
          ctx.fill();
        } else if (tr.weaponId === 'm24') {
          // Long narrow DMR lance
          ctx.beginPath();
          ctx.moveTo(0, -3);
          ctx.lineTo(28, 0);
          ctx.lineTo(0, 3);
          ctx.closePath();
          ctx.fill();
        } else if (tr.weaponId === 'm249' || tr.weaponId === 'ak47') {
          // Heavy multi-prong rifle/LMG flash
          ctx.beginPath();
          ctx.moveTo(0, -5);
          ctx.lineTo(18, 0);
          ctx.lineTo(0, 5);
          ctx.lineTo(8, 0);
          ctx.closePath();
          ctx.fill();
        } else {
          // Compact pistol/SMG pop
          ctx.beginPath();
          ctx.arc(4, 0, 6, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
    }

    // Pooled surface-aware impact particles
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const pt = this.particles[i];
      if (!pt.active) continue;
      const a = Math.max(0, 1 - pt.age / pt.maxAge);
      ctx.globalAlpha = a;
      ctx.fillStyle = pt.color;
      if (pt.material === 'wood') {
        ctx.fillRect(pt.x - pt.size * 0.7, pt.y - 1.2, pt.size * 1.4, 2.4);
      } else if (pt.material === 'metal') {
        ctx.fillRect(pt.x - pt.size * 0.5, pt.y - pt.size * 0.5, pt.size, pt.size);
      } else {
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.size * (0.6 + 0.5 * (1 - a)), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;

    for (const ex of this.explosions) {
      const t = ex.age / ex.maxAge;
      const r = ex.radius * (0.35 + 0.65 * t);
      ctx.fillStyle = `rgba(249, 115, 22, ${((1 - t) * 0.45).toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(ex.x, ex.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = `rgba(254, 215, 170, ${(1 - t).toFixed(2)})`;
      ctx.lineWidth = 4 * (1 - t);
      ctx.stroke();
    }

    ctx.font = '700 12px monospace';
    ctx.textAlign = 'center';
    for (const ft of this.texts) {
      const a = Math.max(0, 1 - ft.age / ft.maxAge);
      ctx.globalAlpha = a;
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, ft.x, ft.y);
    }
    ctx.globalAlpha = 1;
  }

  /**
   * Single-pass low-res offscreen dusk lighting (Wave 7+ & Boss waves).
   * Moderate twilight opacity (~35% max) with soft destination-out cutouts
   * for player flashlight cones, personal halos, muzzle flashes, and explosions.
   */
  private drawDuskLighting(
    ctx: CanvasRenderingContext2D,
    viewportW: number,
    viewportH: number,
    snap: Snapshot,
    interpolator: SnapshotInterpolator,
    localPlayerId: string,
    localAimAngle: number,
    alpha: number,
    hasBoss: boolean
  ): void {
    const lctx = this.lightCtx;
    if (!lctx) return;

    const scale = 0.32;
    const lw = Math.max(64, Math.round(viewportW * scale));
    const lh = Math.max(64, Math.round(viewportH * scale));
    if (this.lightCanvas.width !== lw || this.lightCanvas.height !== lh) {
      this.lightCanvas.width = lw;
      this.lightCanvas.height = lh;
    }

    const darkness = hasBoss ? 0.36 : Math.min(0.35, 0.24 + (snap.wave - 7) * 0.03);

    lctx.globalCompositeOperation = 'source-over';
    lctx.clearRect(0, 0, lw, lh);
    lctx.fillStyle = `rgba(10, 17, 30, ${darkness.toFixed(2)})`;
    lctx.fillRect(0, 0, lw, lh);

    lctx.globalCompositeOperation = 'destination-out';

    const cutoutCircle = (wx: number, wy: number, worldRadius: number) => {
      const sp = this.worldToScreen(wx, wy, viewportW, viewportH);
      const sx = sp.x * scale;
      const sy = sp.y * scale;
      const sr = worldRadius * this.zoom * scale;
      if (sr <= 1) return;
      const g = lctx.createRadialGradient(sx, sy, sr * 0.15, sx, sy, sr);
      g.addColorStop(0, 'rgba(0,0,0,1)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      lctx.fillStyle = g;
      lctx.beginPath();
      lctx.arc(sx, sy, sr, 0, Math.PI * 2);
      lctx.fill();
    };

    for (const p of snap.players) {
      if (p.status === 'dead') continue;
      const pos = interpolator.getInterpolatedPlayerPos(p, localPlayerId, alpha);
      const aim = p.id === localPlayerId ? localAimAngle : p.aimAngle;

      // Personal halo
      cutoutCircle(pos.x, pos.y, 145);

      // Forward flashlight cone
      const sp = this.worldToScreen(pos.x, pos.y, viewportW, viewportH);
      const sx = sp.x * scale;
      const sy = sp.y * scale;
      const coneLen = 360 * this.zoom * scale;
      const coneGrad = lctx.createRadialGradient(sx, sy, 4, sx, sy, coneLen);
      coneGrad.addColorStop(0, 'rgba(0,0,0,0.95)');
      coneGrad.addColorStop(0.7, 'rgba(0,0,0,0.65)');
      coneGrad.addColorStop(1, 'rgba(0,0,0,0)');
      lctx.fillStyle = coneGrad;
      lctx.beginPath();
      lctx.moveTo(sx, sy);
      lctx.arc(sx, sy, coneLen, aim - 0.38, aim + 0.38);
      lctx.closePath();
      lctx.fill();
    }

    // Muzzle flash cutouts
    for (const tr of this.tracers) {
      if (tr.age < 0.06) {
        cutoutCircle(tr.x1, tr.y1, 130);
      }
    }

    // Explosion cutouts
    for (const ex of this.explosions) {
      cutoutCircle(ex.x, ex.y, ex.radius * 1.45);
    }

    lctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(this.lightCanvas, 0, 0, viewportW, viewportH);
  }

  /**
   * Slim, safe-area-inset edge-of-screen directional chevrons for:
   * - Downed Teammates (pulsing red/white cross)
   * - Active Bosses (red)
   * - Nearest Unopened Supply/Weapon Crates during Prep (amber)
   */
  private drawEdgeChevrons(
    ctx: CanvasRenderingContext2D,
    viewportW: number,
    viewportH: number,
    snap: Snapshot,
    interpolator: SnapshotInterpolator,
    localPlayerId: string,
    alpha: number,
    nowMs: number
  ): void {
    const padX = 28;
    const padTop = viewportH < 480 ? 52 : 64;
    const padBottom = viewportH < 480 ? 64 : 76;
    const cx = viewportW * 0.5;
    const cy = viewportH * 0.5;
    const rx = Math.max(40, viewportW * 0.5 - padX);
    const ry = Math.max(40, viewportH * 0.5 - Math.max(padTop, padBottom));

    const drawChevron = (
      wx: number,
      wy: number,
      color: string,
      accent: string,
      isDownedCross: boolean
    ) => {
      const sp = this.worldToScreen(wx, wy, viewportW, viewportH);
      if (
        sp.x >= padX &&
        sp.x <= viewportW - padX &&
        sp.y >= padTop &&
        sp.y <= viewportH - padBottom
      ) {
        return; // Already visible on screen
      }

      const dx = sp.x - cx;
      const dy = sp.y - cy;
      const angle = Math.atan2(dy, dx);
      const tx = Math.abs(dx) > 1e-4 ? rx / Math.abs(dx) : Infinity;
      const ty = Math.abs(dy) > 1e-4 ? ry / Math.abs(dy) : Infinity;
      const t = Math.min(tx, ty);
      const ex = Math.max(padX, Math.min(viewportW - padX, cx + dx * t));
      const ey = Math.max(padTop, Math.min(viewportH - padBottom, cy + dy * t));

      ctx.save();
      ctx.translate(ex, ey);
      ctx.rotate(angle);
      ctx.fillStyle = color;
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(10, 0);
      ctx.lineTo(-7, -7);
      ctx.lineTo(-3, 0);
      ctx.lineTo(-7, 7);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      if (isDownedCross) {
        ctx.save();
        ctx.translate(ex - Math.cos(angle) * 14, ey - Math.sin(angle) * 14);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(-5, -1.8, 10, 3.6);
        ctx.fillRect(-1.8, -5, 3.6, 10);
        ctx.restore();
      }
    };

    // 1. Downed teammates
    const pulse = Math.sin(nowMs * 0.012) > 0;
    for (const p of snap.players) {
      if (p.status !== 'downed' || p.id === localPlayerId) continue;
      const pos = interpolator.getInterpolatedPlayerPos(p, localPlayerId, alpha);
      drawChevron(pos.x, pos.y, pulse ? '#ef4444' : '#ffffff', '#7f1d1d', true);
    }

    // 2. Active Bosses
    for (const e of snap.enemies) {
      if (!e.isBoss) continue;
      const pos = interpolator.getInterpolatedEnemyPos(e.id, e.x, e.y, alpha);
      drawChevron(pos.x, pos.y, '#dc2626', '#fbbf24', false);
    }

    // 3. Nearest unopened crates during Prep (up to 3)
    if (snap.phase === 'prep') {
      const local = snap.players.find((p) => p.id === localPlayerId);
      const refX = local ? local.x : this.camX;
      const refY = local ? local.y : this.camY;
      const unopened = snap.containers
        .filter((c) => !c.opened)
        .map((c) => ({ c, d2: (c.x - refX) * (c.x - refX) + (c.y - refY) * (c.y - refY) }))
        .sort((a, b) => a.d2 - b.d2)
        .slice(0, 3);
      for (const item of unopened) {
        drawChevron(item.c.x, item.c.y, '#f59e0b', '#1e293b', false);
      }
    }
  }

  private drawMinimap(
    ctx: CanvasRenderingContext2D,
    viewportW: number,
    viewportH: number,
    snap: Snapshot,
    localPlayerId: string
  ): void {
    const compact = viewportH < 480;
    const mapW = compact ? 112 : 152;
    const mapH = Math.round((mapW * this.map.height) / this.map.width);
    const x0 = viewportW - mapW - 12;
    const y0 = compact ? 48 : 56;
    const sx = mapW / this.map.width;
    const sy = mapH / this.map.height;

    ctx.save();
    ctx.fillStyle = 'rgba(18, 22, 27, 0.82)';
    ctx.fillRect(x0, y0, mapW, mapH);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x0, y0, mapW, mapH);

    for (const z of this.map.zones) {
      if (z.kind === 'compound_floor') {
        ctx.fillStyle = 'rgba(245, 158, 11, 0.25)';
        ctx.fillRect(x0 + z.x * sx, y0 + z.y * sy, z.w * sx, z.h * sy);
      } else if (z.kind === 'outbuilding_floor') {
        ctx.fillStyle = 'rgba(148, 163, 184, 0.28)';
        ctx.fillRect(x0 + z.x * sx, y0 + z.y * sy, z.w * sx, z.h * sy);
      }
    }

    ctx.fillStyle = '#fbbf24';
    for (const c of snap.containers) {
      if (c.opened) continue;
      ctx.fillRect(x0 + c.x * sx - 1.5, y0 + c.y * sy - 1.5, 3, 3);
    }

    for (const e of snap.enemies) {
      ctx.fillStyle = e.isBoss ? '#facc15' : '#ef4444';
      const sz = e.isBoss ? 5 : 3;
      ctx.fillRect(x0 + e.x * sx - sz * 0.5, y0 + e.y * sy - sz * 0.5, sz, sz);
    }

    for (const p of snap.players) {
      if (p.status === 'dead') continue;
      ctx.fillStyle =
        p.status === 'downed'
          ? '#f87171'
          : p.id === localPlayerId
            ? '#ffffff'
            : SQUAD_COLORS[p.colorIndex % SQUAD_COLORS.length];
      ctx.beginPath();
      ctx.arc(x0 + p.x * sx, y0 + p.y * sy, p.id === localPlayerId ? 3.5 : 2.6, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }
}
