import {
  DEFAULT_MAP,
  getMapById,
  MARKSMAN_LOCK_SEC,
  WEAPONS,
  type EnemyKind,
  type MapDef,
  type MapId,
  type SimEvent,
  type Snapshot,
  type SurfaceMaterial,
  type WeaponId,
} from '@chokepoint/engine';
import { ActorPainter, SQUAD_COLORS } from './actors';
import { DecalPool } from './decals';
import type { SnapshotInterpolator } from './interp';
import { bakeMapChunks, CHUNK_BLEED, type BakedMapChunks } from './map-chunks';

/** Per-shot local screen shake (screen px) by weapon; total trauma is capped. */
const SHAKE_BY_WEAPON: Record<WeaponId, number> = {
  glock17: 1.2,
  mp5: 0.9,
  ak47: 1.8,
  m870: 3.6,
  m24: 3.2,
  m249: 1.4,
};
const MAX_SHAKE_PX = 6;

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
  private leadX = 0;
  private leadY = 0;
  private shake = 0;
  private shakeEnabled = true;
  private shakeX = 0;
  private shakeY = 0;
  private dpr = 1;
  private localPlayerId = '';
  private actors = new ActorPainter();
  private decals = new DecalPool();
  private acidLast = new Map<string, { x: number; y: number }>();
  private acidSeen = new Set<string>();
  private eventBatch = 0;
  private camFrameMs = -1;
  private offX = 0;
  private offY = 0;
  private lastShotKey = '';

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

  setShakeEnabled(on: boolean): void {
    this.shakeEnabled = on;
    if (!on) this.shake = 0;
  }

  isShakeEnabled(): boolean {
    return this.shakeEnabled;
  }

  private addShake(px: number): void {
    if (!this.shakeEnabled) return;
    this.shake = Math.min(MAX_SHAKE_PX, this.shake + px);
  }

  setLocalPlayerId(id: string): void {
    this.localPlayerId = id;
  }

  pushEvents(events: readonly SimEvent[]): void {
    this.eventBatch += 1;
    for (const ev of events) {
      if (ev.type === 'shot') {
        const dur = ev.weaponId === 'm24' ? 0.17 : ev.weaponId === 'm870' ? 0.11 : 0.095;
        // Anchor the tracer & flash to the drawn barrel tip (visual only; hits stay engine-side).
        let x1 = ev.x1;
        let y1 = ev.y1;
        const muzzle = this.actors.muzzleWorld(ev.playerId, ev.weaponId);
        const shotAngle = Math.atan2(ev.y2 - ev.y1, ev.x2 - ev.x1);
        if (muzzle) {
          const along = (ev.x2 - muzzle.x) * Math.cos(shotAngle) + (ev.y2 - muzzle.y) * Math.sin(shotAngle);
          if (along > 6) {
            x1 = muzzle.x;
            y1 = muzzle.y;
          }
        }
        this.tracers.push({
          x1,
          y1,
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
          if (ev.hitSurface !== 'flesh') this.decals.add('scorch', ev.x2, ev.y2, 0, ev.weaponId === 'm870' ? 0.7 : 1);
        }
        // Pellet weapons fire several 'shot' events per trigger pull: recoil/brass/shake once.
        const pr = this.actors.rendered.get(ev.playerId);
        const firstOfVolley = this.lastShotKey !== `${ev.playerId}:${this.eventBatch}`;
        if (firstOfVolley) {
          this.lastShotKey = `${ev.playerId}:${this.eventBatch}`;
          this.actors.onShot(ev.playerId, ev.weaponId);
          if (pr) {
            const ejectAngle = pr.aim + Math.PI / 2 + 0.35;
            this.decals.add(
              'brass',
              pr.x + Math.cos(pr.aim) * 8 + Math.cos(ejectAngle) * 12,
              pr.y + Math.sin(pr.aim) * 8 + Math.sin(ejectAngle) * 12,
              ejectAngle,
              ev.weaponId === 'm870' ? 1.6 : ev.weaponId === 'glock17' || ev.weaponId === 'mp5' ? 0.85 : 1.15
            );
          }
          if (ev.playerId === this.localPlayerId) this.addShake(SHAKE_BY_WEAPON[ev.weaponId]);
        }
      } else if (ev.type === 'enemy_hit') {
        this.actors.onEnemyHit(ev.enemyId);
      } else if (ev.type === 'enemy_killed') {
        this.decals.add('blood', ev.x, ev.y, (ev.x * 0.37 + ev.y * 0.11) % (Math.PI * 2), ev.kind === 'brute' || ev.kind === 'juggernaut' || ev.kind === 'breacher' ? 1.5 : 1);
      } else if (ev.type === 'player_hit') {
        this.decals.add('blood', ev.x, ev.y, ev.x % 6.28, 0.55);
        if (ev.playerId === this.localPlayerId) this.addShake(2.4);
      } else if (ev.type === 'wave_clear' || ev.type === 'wave_start') {
        if (ev.type === 'wave_clear') this.decals.clear();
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
        this.decals.add('crater', ev.x, ev.y, ev.x % 6.28, Math.max(0.7, Math.min(1.8, ev.radius / 90)));
        const cam = Math.hypot(ev.x - this.camX, ev.y - this.camY);
        if (cam < 700) this.addShake(5 * (1 - cam / 700));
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

  setDevicePixelRatio(dpr: number): void {
    this.dpr = Math.max(1, dpr);
  }

  /** Tactical zoom: ~1.6x on 1280x720 desktop, ~1.2x on 844x390 mobile landscape. */
  static zoomForViewport(viewportW: number, viewportH: number): number {
    if (viewportH < 480 || viewportW < 700) return 1.2;
    return 1.6 * Math.max(0.9, Math.min(1.35, viewportH / 720));
  }

  /**
   * Camera follow: locked to the rendered (already 60 FPS-smooth) local player position, plus a
   * smoothed look-ahead toward the aim vector. Only the look-ahead is smoothed, so the player
   * never drifts on screen while moving. Call once per frame before converting mouse to world.
   */
  updateCamera(
    viewportW: number,
    viewportH: number,
    snap: Snapshot | null,
    interpolator: SnapshotInterpolator,
    localPlayerId: string,
    localAimAngle: number,
    nowMs: number,
    dtSec: number
  ): void {
    if (this.camFrameMs === nowMs) return;
    this.camFrameMs = nowMs;
    this.zoom = CutawayRenderer.zoomForViewport(viewportW, viewportH);
    interpolator.getRenderAlpha(nowMs);
    if (snap) {
      const local = snap.players.find((p) => p.id === localPlayerId) ?? snap.players[0];
      if (local) {
        const lp = interpolator.getInterpolatedPlayerPos(local, localPlayerId);
        const leadDist = viewportH < 480 ? 58 : 84;
        const tx = Math.cos(localAimAngle) * leadDist;
        const ty = Math.sin(localAimAngle) * leadDist;
        const k = 1 - Math.exp(-6 * dtSec);
        this.leadX += (tx - this.leadX) * k;
        this.leadY += (ty - this.leadY) * k;
        this.camX = lp.x + this.leadX;
        this.camY = lp.y + this.leadY;
      }
    }
    const halfW = (viewportW * 0.5) / this.zoom;
    const halfH = (viewportH * 0.5) / this.zoom;
    this.camX = Math.max(halfW * 0.4, Math.min(this.map.width - halfW * 0.4, this.camX));
    this.camY = Math.max(halfH * 0.4, Math.min(this.map.height - halfH * 0.4, this.camY));
    // Snap the world origin to whole device pixels to avoid sub-pixel shimmer on static tiles.
    const d = this.dpr;
    this.offX = Math.round((viewportW * 0.5 - this.camX * this.zoom) * d) / d;
    this.offY = Math.round((viewportH * 0.5 - this.camY * this.zoom) * d) / d;
  }

  screenToWorld(
    screenX: number,
    screenY: number,
    _viewportW?: number,
    _viewportH?: number
  ): { x: number; y: number } {
    return {
      x: (screenX - this.offX) / this.zoom,
      y: (screenY - this.offY) / this.zoom,
    };
  }

  /** Unshaken world→CSS-pixel transform of the current frame (debug / tests). */
  worldToScreenPublic(wx: number, wy: number): { x: number; y: number } {
    return this.worldToScreen(wx, wy);
  }

  private worldToScreen(
    wx: number,
    wy: number,
    _viewportW?: number,
    _viewportH?: number
  ): { x: number; y: number } {
    return {
      x: wx * this.zoom + this.offX,
      y: wy * this.zoom + this.offY,
    };
  }

  /** Acid globs that vanished since last frame leave a splat where they were last seen. */
  private trackAcidSplats(snap: Snapshot): void {
    this.acidSeen.clear();
    for (const pr of snap.projectiles) {
      if (pr.kind !== 'acid') continue;
      this.acidSeen.add(pr.id);
      const last = this.acidLast.get(pr.id);
      if (last) {
        last.x = pr.x;
        last.y = pr.y;
      } else {
        this.acidLast.set(pr.id, { x: pr.x, y: pr.y });
      }
    }
    for (const [id, pos] of this.acidLast) {
      if (!this.acidSeen.has(id)) {
        this.decals.add('acid', pos.x, pos.y, pos.x % 6.28, 0.8);
        this.acidLast.delete(id);
      }
    }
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

    ctx.fillStyle = '#2a2f2a';
    ctx.fillRect(0, 0, viewportW, viewportH);

    this.localPlayerId = localPlayerId;
    this.updateCamera(viewportW, viewportH, snap, interpolator, localPlayerId, localAimAngle, nowMs, dtSec);
    const alpha = interpolator.getRenderAlpha(nowMs);
    this.actors.update(dtSec);
    this.decals.update(dtSec);

    // Micro screen-shake (visual only; aim math uses the unshaken camera)
    this.shake = Math.max(0, this.shake - dtSec * 22);
    const t = nowMs * 0.001;
    this.shakeX = this.shake > 0.05 ? Math.sin(t * 91.7) * this.shake * 0.7 + Math.sin(t * 53.3) * this.shake * 0.3 : 0;
    this.shakeY = this.shake > 0.05 ? Math.cos(t * 83.1) * this.shake * 0.7 + Math.sin(t * 61.9) * this.shake * 0.3 : 0;

    const halfW = (viewportW * 0.5) / this.zoom;
    const halfH = (viewportH * 0.5) / this.zoom;

    ctx.save();
    ctx.translate(this.offX + this.shakeX, this.offY + this.shakeY);
    ctx.scale(this.zoom, this.zoom);

    // 1. Blit only visible baked 512x512 map chunks. Each chunk carries a CHUNK_BLEED border
    //    of real neighbouring pixels and is drawn overlapping its neighbours, so there are no
    //    anti-aliased seam lines at fractional zoom.
    const cs = this.baked.chunkSize;
    const minCol = Math.max(0, Math.floor((this.camX - halfW) / cs));
    const maxCol = Math.min(this.baked.cols - 1, Math.floor((this.camX + halfW) / cs));
    const minRow = Math.max(0, Math.floor((this.camY - halfH) / cs));
    const maxRow = Math.min(this.baked.rows - 1, Math.floor((this.camY + halfH) / cs));
    ctx.imageSmoothingEnabled = true;
    for (let r = minRow; r <= maxRow; r++) {
      for (let c = minCol; c <= maxCol; c++) {
        const chunk = this.baked.chunks[r * this.baked.cols + c];
        ctx.drawImage(chunk, c * cs - CHUNK_BLEED, r * cs - CHUNK_BLEED);
      }
    }

    if (snap) {
      this.trackAcidSplats(snap);
      this.decals.draw(ctx, this.camX - halfW, this.camY - halfH, this.camX + halfW, this.camY + halfH);
      this.drawSupplyStations(ctx);
      this.drawTraps(ctx, snap);
      this.drawBarricades(ctx, snap);
      this.drawContainers(ctx, snap);
      this.drawDrops(ctx, snap);
      this.drawEnemyTelegraphs(ctx, snap, interpolator, alpha, nowMs);
      this.actors.drawEnemies(ctx, snap, interpolator, dtSec, nowMs);
      this.actors.drawPlayers(ctx, snap, interpolator, localPlayerId, localAimAngle);
      this.drawProjectiles(ctx, snap);
      this.drawEffects(ctx);
      this.actors.drawNameplates(ctx, snap);
      this.actors.prune(snap);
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
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 9px monospace';
    for (const st of this.map.supplyStations) {
      const isAmmo = st.kind === 'ammo';
      // Cast shadow (light from top-left)
      ctx.fillStyle = 'rgba(12, 16, 20, 0.3)';
      ctx.fillRect(st.x - 22, st.y - 12, 52, 34);
      // Steel workbench with top bevel
      ctx.fillStyle = '#3b4148';
      ctx.fillRect(st.x - 26, st.y - 17, 52, 34);
      ctx.fillStyle = '#4f5760';
      ctx.fillRect(st.x - 24, st.y - 15, 48, 6);
      ctx.strokeStyle = '#15191e';
      ctx.lineWidth = 2;
      ctx.strokeRect(st.x - 26, st.y - 17, 52, 34);
      // Contents
      if (isAmmo) {
        ctx.fillStyle = '#556b2f';
        ctx.fillRect(st.x - 20, st.y - 5, 16, 12);
        ctx.fillRect(st.x + 2, st.y - 5, 16, 12);
        ctx.fillStyle = '#c99a3c';
        for (let i = 0; i < 4; i++) ctx.fillRect(st.x - 18 + i * 4, st.y - 8, 2, 4);
      } else {
        ctx.fillStyle = '#e5e7eb';
        ctx.fillRect(st.x - 12, st.y - 7, 24, 15);
        ctx.fillStyle = '#dc2626';
        ctx.fillRect(st.x - 2, st.y - 5, 4, 11);
        ctx.fillRect(st.x - 6, st.y - 1.5, 12, 4);
      }
      ctx.fillStyle = isAmmo ? '#fbbf24' : '#34d399';
      ctx.fillRect(st.x - 26, st.y + 17, 52, 2);
      ctx.fillStyle = 'rgba(241, 245, 249, 0.9)';
      ctx.fillText(isAmmo ? 'AMMO' : 'MED', st.x, st.y + 26);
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
        ctx.fillStyle = 'rgba(30, 34, 38, 0.18)';
        ctx.beginPath();
        ctx.arc(tr.x, tr.y, tr.radius, 0, Math.PI * 2);
        ctx.fill();
        // Coiled concertina loops
        ctx.strokeStyle = '#1f2937';
        ctx.lineWidth = 2.6;
        for (let pass = 0; pass < 2; pass++) {
          ctx.beginPath();
          for (let k = 0; k < 9; k++) {
            const a = (k / 9) * Math.PI * 2;
            const cx = tr.x + Math.cos(a) * tr.radius * 0.62;
            const cy = tr.y + Math.sin(a) * tr.radius * 0.62;
            ctx.moveTo(cx + tr.radius * 0.3, cy);
            ctx.arc(cx, cy, tr.radius * 0.3, 0, Math.PI * 2);
          }
          ctx.stroke();
          ctx.strokeStyle = '#a8b0b8';
          ctx.lineWidth = 1.1;
        }
      } else {
        // Explosive barrel: shadow, steel body, rim, hazard band
        ctx.fillStyle = 'rgba(12, 16, 20, 0.32)';
        ctx.beginPath();
        ctx.ellipse(tr.x + 6, tr.y + 7, tr.radius, tr.radius * 0.9, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#9f2a22';
        ctx.beginPath();
        ctx.arc(tr.x, tr.y, tr.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#3f0f0b';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.strokeStyle = '#c8473b';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(tr.x, tr.y, tr.radius - 4, Math.PI * 1.05, Math.PI * 1.75);
        ctx.stroke();
        ctx.strokeStyle = '#facc15';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(tr.x, tr.y, tr.radius * 0.55, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = '#2b2b2b';
        ctx.beginPath();
        ctx.arc(tr.x + tr.radius * 0.35, tr.y - tr.radius * 0.3, 3, 0, Math.PI * 2);
        ctx.fill();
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
      const horizontal = b.orientation === 'h';
      // Cast shadow
      ctx.fillStyle = 'rgba(12, 16, 20, 0.3)';
      ctx.fillRect(b.x + 6, b.y + 7, b.w, b.h);
      for (let p = 0; p < planks; p++) {
        // Slight alternating skew reads as hand-nailed boards
        const skew = (p % 2 === 0 ? 1 : -1) * 0.04;
        ctx.save();
        if (horizontal) {
          const ph = Math.max(5, (b.h + 8) / 4);
          const py = b.y - 4 + p * ph;
          ctx.translate(b.x + b.w / 2, py + ph / 2);
          ctx.rotate(skew);
          ctx.fillStyle = p % 2 === 0 ? '#a16c3c' : '#8a592e';
          ctx.fillRect(-b.w / 2 - 6, -ph / 2 + 0.5, b.w + 12, ph - 1);
          ctx.strokeStyle = '#3d2614';
          ctx.lineWidth = 1.4;
          ctx.strokeRect(-b.w / 2 - 6, -ph / 2 + 0.5, b.w + 12, ph - 1);
          ctx.fillStyle = 'rgba(255, 240, 210, 0.12)';
          ctx.fillRect(-b.w / 2 - 5, -ph / 2 + 1, b.w + 10, 1.5);
          ctx.fillStyle = '#d4d4d8';
          ctx.fillRect(-b.w / 2 + 2, -1, 2, 2);
          ctx.fillRect(b.w / 2 - 4, -1, 2, 2);
        } else {
          const pw = Math.max(5, (b.w + 8) / 4);
          const px = b.x - 4 + p * pw;
          ctx.translate(px + pw / 2, b.y + b.h / 2);
          ctx.rotate(skew);
          ctx.fillStyle = p % 2 === 0 ? '#a16c3c' : '#8a592e';
          ctx.fillRect(-pw / 2 + 0.5, -b.h / 2 - 6, pw - 1, b.h + 12);
          ctx.strokeStyle = '#3d2614';
          ctx.lineWidth = 1.4;
          ctx.strokeRect(-pw / 2 + 0.5, -b.h / 2 - 6, pw - 1, b.h + 12);
          ctx.fillStyle = 'rgba(255, 240, 210, 0.12)';
          ctx.fillRect(-pw / 2 + 1, -b.h / 2 - 5, 1.5, b.h + 10);
          ctx.fillStyle = '#d4d4d8';
          ctx.fillRect(-1, -b.h / 2 + 2, 2, 2);
          ctx.fillRect(-1, b.h / 2 - 4, 2, 2);
        }
        ctx.restore();
      }
    }
  }

  private drawContainers(ctx: CanvasRenderingContext2D, snap: Snapshot): void {
    for (const c of snap.containers) {
      const w = c.kind === 'weapon' ? 44 : 36;
      const h = c.kind === 'weapon' ? 26 : 28;
      const x = c.x - w / 2;
      const y = c.y - h / 2;
      ctx.fillStyle = 'rgba(12, 16, 20, 0.32)';
      ctx.fillRect(x + 6, y + 7, w, h);

      if (c.opened) {
        // Pried-open empty crate: dark interior, lid shoved aside
        ctx.fillStyle = '#5b4630';
        ctx.fillRect(x, y, w, h);
        ctx.fillStyle = '#2a2018';
        ctx.fillRect(x + 4, y + 4, w - 8, h - 8);
        ctx.save();
        ctx.translate(x + w + 2, y + h * 0.5);
        ctx.rotate(0.5);
        ctx.fillStyle = '#7a5c3a';
        ctx.fillRect(-4, -h / 2, 8, h);
        ctx.restore();
        continue;
      }

      if (c.kind === 'weapon') {
        // Olive military hard case with latches
        ctx.fillStyle = '#4b5a37';
        ctx.fillRect(x, y, w, h);
        ctx.fillStyle = '#5e7046';
        ctx.fillRect(x + 2, y + 2, w - 4, 5);
        ctx.strokeStyle = '#1c2414';
        ctx.lineWidth = 2;
        ctx.strokeRect(x, y, w, h);
        ctx.fillStyle = '#d4d4d8';
        ctx.fillRect(x + 8, y + h / 2 - 2, 5, 4);
        ctx.fillRect(x + w - 13, y + h / 2 - 2, 5, 4);
        ctx.fillStyle = '#f59e0b';
        ctx.fillRect(x + w / 2 - 7, y + h - 6, 14, 3);
      } else if (c.kind === 'med') {
        ctx.fillStyle = '#e5e7eb';
        ctx.fillRect(x, y, w, h);
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(x + 2, y + 2, w - 4, 4);
        ctx.fillStyle = '#dc2626';
        ctx.fillRect(c.x - 3, c.y - 8, 6, 16);
        ctx.fillRect(c.x - 8, c.y - 3, 16, 6);
        ctx.strokeStyle = '#374151';
        ctx.lineWidth = 2;
        ctx.strokeRect(x, y, w, h);
      } else {
        // Weathered wooden supply crate: planks + cross brace
        ctx.fillStyle = '#9c7c4e';
        ctx.fillRect(x, y, w, h);
        ctx.strokeStyle = 'rgba(63, 46, 24, 0.55)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let i = 1; i < 4; i++) {
          ctx.moveTo(x, y + (h * i) / 4);
          ctx.lineTo(x + w, y + (h * i) / 4);
        }
        ctx.stroke();
        ctx.strokeStyle = '#5d4426';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(x + 3, y + 3);
        ctx.lineTo(x + w - 3, y + h - 3);
        ctx.stroke();
        ctx.strokeStyle = '#3f2e18';
        ctx.lineWidth = 2;
        ctx.strokeRect(x, y, w, h);
        ctx.fillStyle = 'rgba(255, 236, 200, 0.14)';
        ctx.fillRect(x + 2, y + 2, w - 4, 2);
      }

      if (c.openProgress > 0) {
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(c.x, c.y, 28, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * c.openProgress);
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
        // Wide faint glow pass + crisp 1px core (no canvas blur filters)
        ctx.globalAlpha = 0.28;
        ctx.lineWidth = 3 + lockFrac * 3;
        ctx.beginPath();
        ctx.moveTo(pos.x, pos.y);
        ctx.lineTo(e.aimTargetX, e.aimTargetY);
        ctx.stroke();
        ctx.globalAlpha = 1;
        ctx.lineWidth = 1 + lockFrac * 0.8;
        ctx.stroke();
        ctx.fillStyle = lockFrac > 0.72 ? '#fecaca' : '#ef4444';
        ctx.beginPath();
        ctx.arc(e.aimTargetX, e.aimTargetY, 2.5 + lockFrac * 2.5, 0, Math.PI * 2);
        ctx.fill();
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
