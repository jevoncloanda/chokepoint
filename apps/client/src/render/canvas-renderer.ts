import {
  CONTAINER_PROMPTS,
  DEFAULT_MAP,
  getMapById,
  getWorkbenchUpgradeCost,
  MARKSMAN_LOCK_SEC,
  WEAPONS,
  WORKLAMP_LIGHT_RADIUS,
  type EnemyKind,
  type LootContainerKind,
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
import { CHUNK_BLEED, CHUNK_SIZE, MapChunkCache } from './map-chunks';
import { drawNightWeather } from './night-weather';

/** Per-shot local screen shake (screen px) by weapon; total trauma is capped. */
const SHAKE_BY_WEAPON: Record<WeaponId, number> = {
  glock17: 1.2,
  mp5: 0.9,
  ak47: 1.8,
  m870: 3.6,
  m24: 3.2,
  m249: 1.4,
};
const CONTAINER_ART: Record<LootContainerKind, { w: number; h: number; corner: number; body: string; dot: string }> = {
  weapon_case: { w: 60, h: 23, corner: 3, body: '#46533b', dot: '#d77852' },
  med_cabinet: { w: 31, h: 42, corner: 2, body: '#b5b4a2', dot: '#69b48b' },
  patrol_trunk: { w: 56, h: 29, corner: 8, body: '#394a50', dot: '#a3a58b' },
  tool_cache: { w: 42, h: 34, corner: 2, body: '#844c3e', dot: '#d3a358' },
  supply_crate: { w: 36, h: 36, corner: 1, body: '#71563a', dot: '#e5b968' },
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
 * Darkwood-inspired gritty cutaway 2D Canvas renderer.
 * - Bakes visible 512x512 chunks into a shared, bounded cache.
 * - Tapered caliber-distinct tracers, weapon-shaped muzzle flashes, pooled surface impact particles.
 * - Single-pass low-res offscreen Day-Prep vignette / Night-Siege darkness with player flashlights,
 *   warm compound ceiling lamps, and combat bursts (zero canvas blur filters).
 * - Above-darkness telegraphs, nameplates, high-contrast aim reticle, and backed edge chevrons.
 */
export class CutawayRenderer {
  private map: MapDef;
  private chunks: MapChunkCache;
  private camX: number;
  private camY: number;
  private minimapTop = 0;
  private minimapRight = 0;
  private chunkCamX = 0;
  private chunkCamY = 0;
  private zoom = 1;
  private leadX = 0;
  private leadY = 0;
  private targetLeadX = 0;
  private targetLeadY = 0;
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

  // Smooth Day-Prep <-> Night-Siege lighting transition & lamp damage flicker
  private currentDarkness = 0;
  private outageSince = -1;
  private lampFlickerTimer = 0;
  private cursorScreenX = 0;
  private cursorScreenY = 0;
  private cursorActive = false;

  private tracers: TracerFx[] = [];
  private explosions: ExplosionFx[] = [];
  private texts: FloatingTextFx[] = [];
  private particles: ImpactParticle[] = [];
  private particleCursor = 0;

  // Reusable low-res offscreen canvas for single-pass Darkwood lighting
  private lightCanvas: HTMLCanvasElement;
  private lightCtx: CanvasRenderingContext2D | null;

  constructor(map: MapDef = DEFAULT_MAP) {
    this.map = map;
    this.chunks = new MapChunkCache(map);
    this.camX = map.playerSpawns[0].x;
    this.camY = map.playerSpawns[0].y;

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
    this.chunks.setMap(nextMap);
  }

  setMinimapAnchor(top: number, right: number): void {
    this.minimapTop = top;
    this.minimapRight = right;
  }

  getChunkCacheStats() {
    return this.chunks.getStats();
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
        this.lampFlickerTimer = Math.max(this.lampFlickerTimer, 0.75);
      } else if (ev.type === 'barricade_broken') {
        this.spawnParticles(ev.x, ev.y, 'wood', 12, 0);
        this.lampFlickerTimer = Math.max(this.lampFlickerTimer, 1.4);
      } else if (ev.type === 'worklamp_placed') {
        this.spawnParticles(ev.x, ev.y, 'metal', 6, -Math.PI / 2);
        this.texts.push({
          x: ev.x,
          y: ev.y - 16,
          text: 'WORKLAMP ON',
          color: '#fde047',
          age: 0,
          maxAge: 0.85,
        });
      } else if (ev.type === 'worklamp_damaged') {
        this.spawnParticles(ev.x, ev.y, 'metal', 5, 0);
      } else if (ev.type === 'worklamp_broken') {
        this.spawnParticles(ev.x, ev.y, 'metal', 12, 0);
        this.texts.push({
          x: ev.x,
          y: ev.y - 16,
          text: 'LAMP OUT',
          color: '#f87171',
          age: 0,
          maxAge: 0.9,
        });
      } else if (ev.type === 'door_kicked') {
        this.spawnParticles(ev.x, ev.y, 'wood', 4, 0);
      } else if (ev.type === 'door_damaged') {
        this.spawnParticles(ev.x, ev.y, 'wood', 6, 0);
      } else if (ev.type === 'door_broken') {
        this.spawnParticles(ev.x, ev.y, 'wood', 11, 0);
      } else if (ev.type === 'workbench_upgraded') {
        this.spawnParticles(ev.x, ev.y, 'metal', 10, -Math.PI / 2);
        this.texts.push({
          x: ev.x,
          y: ev.y - 20,
          text: `BENCH TIER ${ev.tier}`,
          color: '#fbbf24',
          age: 0,
          maxAge: 1.2,
        });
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

  setCursorScreenPos(x: number, y: number, active: boolean): void {
    this.cursorScreenX = x;
    this.cursorScreenY = y;
    this.cursorActive = active;
  }

  setDevicePixelRatio(dpr: number): void {
    this.dpr = Math.max(1, dpr);
  }

  /** Pull the framing back 17% across desktop, landscape and portrait. */
  static zoomForViewport(viewportW: number, viewportH: number): number {
    if (viewportH < 480 || viewportW < 700) return 1.2 * 0.83;
    return 1.6 * 0.83 * Math.max(0.9, Math.min(1.35, viewportH / 720));
  }

  setCameraLead(x: number, y: number): void {
    this.targetLeadX = x;
    this.targetLeadY = y;
  }

  /**
   * Camera follow: locked to the rendered (already 60 FPS-smooth) local player position, plus a
   * smoothed look-ahead toward the current input. Only the look-ahead is smoothed, so the player
   * never drifts on screen while moving. Call once per frame before converting mouse to world.
   */
  updateCamera(
    viewportW: number,
    viewportH: number,
    snap: Snapshot | null,
    interpolator: SnapshotInterpolator,
    localPlayerId: string,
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
        const k = 1 - Math.exp(-8 * dtSec);
        this.leadX += (this.targetLeadX - this.leadX) * k;
        this.leadY += (this.targetLeadY - this.leadY) * k;
        this.camX = lp.x + this.leadX;
        this.camY = lp.y + this.leadY;
      }
    }
    const halfW = Math.min(this.map.width / 2, viewportW / (2 * this.zoom));
    const halfH = Math.min(this.map.height / 2, viewportH / (2 * this.zoom));
    this.camX = Math.max(halfW, Math.min(this.map.width - halfW, this.camX));
    this.camY = Math.max(halfH, Math.min(this.map.height - halfH, this.camY));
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

  /** Match the world paint transform, including the current combat shake. */
  projectInteractTarget(wx: number, wy: number): { x: number; y: number } {
    const pos = this.worldToScreen(wx, wy);
    return { x: pos.x + this.shakeX, y: pos.y + this.shakeY };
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
    // Backing-store pixels for the clear, CSS pixels for every drawing pass after it.
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#0c0e0c';
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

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

    this.localPlayerId = localPlayerId;
    this.updateCamera(viewportW, viewportH, snap, interpolator, localPlayerId, nowMs, dtSec);
    const alpha = interpolator.getRenderAlpha(nowMs);
    this.actors.update(dtSec);
    this.decals.update(dtSec);
    if (this.lampFlickerTimer > 0) this.lampFlickerTimer = Math.max(0, this.lampFlickerTimer - dtSec);

    // Micro screen-shake (visual only; aim math uses the unshaken camera)
    this.shake = Math.max(0, this.shake - dtSec * 22);
    const t = nowMs * 0.001;
    this.shakeX = this.shake > 0.05 ? Math.sin(t * 91.7) * this.shake * 0.7 + Math.sin(t * 53.3) * this.shake * 0.3 : 0;
    this.shakeY = this.shake > 0.05 ? Math.cos(t * 83.1) * this.shake * 0.7 + Math.sin(t * 61.9) * this.shake * 0.3 : 0;

    const halfW = (viewportW * 0.5) / this.zoom;
    const halfH = (viewportH * 0.5) / this.zoom;

    const screenX = this.offX + this.shakeX;
    const screenY = this.offY + this.shakeY;
    // Invert the actual world-to-CSS transform, including pixel snapping and shake.
    const left = -screenX / this.zoom;
    const top = -screenY / this.zoom;
    const right = left + viewportW / this.zoom;
    const bottom = top + viewportH / this.zoom;
    ctx.save();
    ctx.translate(screenX, screenY);
    ctx.scale(this.zoom, this.zoom);

    // Blit visible 512×512 chunks. Their bleed avoids seams at fractional zoom.
    const cs = CHUNK_SIZE;
    const minCol = Math.max(0, Math.floor(left / cs));
    const maxCol = Math.min(this.chunks.cols - 1, Math.floor(right / cs));
    const minRow = Math.max(0, Math.floor(top / cs));
    const maxRow = Math.min(this.chunks.rows - 1, Math.floor(bottom / cs));
    ctx.imageSmoothingEnabled = true;
    for (let r = minRow; r <= maxRow; r++) {
      for (let c = minCol; c <= maxCol; c++) {
        const chunk = this.chunks.get(c, r);
        ctx.drawImage(chunk, c * cs - CHUNK_BLEED, r * cs - CHUNK_BLEED);
      }
    }

    if (snap) {
      this.trackAcidSplats(snap);
      this.decals.draw(ctx, left, top, right, bottom);
      this.drawTraps(ctx, snap);
      this.drawWorklamps(ctx, snap);
      this.drawBarricades(ctx, snap);
      this.drawInteriorDoors(ctx, snap);
      this.drawWorkbenchOverlay(ctx, snap);
      this.drawContainers(ctx, snap, localPlayerId, halfW, halfH);
      this.drawDrops(ctx, snap);
      this.actors.drawEnemies(ctx, snap, interpolator, dtSec, nowMs);
      this.actors.drawPlayers(ctx, snap, interpolator, localPlayerId, localAimAngle);
      this.drawProjectiles(ctx, snap);
      this.drawEffects(ctx);
    }

    ctx.restore();

    if (snap) {
      // 2. Darkwood Day-Prep overcast vignette / Night-Siege flashlight & warm compound lamp pass
      const hasBoss = snap.enemies.some((e) => e.isBoss);
      this.drawDarkwoodLighting(
        ctx,
        viewportW,
        viewportH,
        snap,
        interpolator,
        localPlayerId,
        localAimAngle,
        alpha,
        hasBoss,
        nowMs,
        dtSec
      );

      if (snap.phase === 'wave' && snap.nightTwist && snap.nightTwist !== 'power_outage') {
        const local = snap.players.find((p) => p.id === localPlayerId);
        const pos = local && interpolator.getInterpolatedPlayerPos(local, localPlayerId, alpha);
        const screen = pos ? this.worldToScreen(pos.x, pos.y) : null;
        drawNightWeather(ctx, snap.nightTwist, this.map, viewportW, viewportH, screenX, screenY, this.zoom,
          screen?.x ?? viewportW / 2, screen?.y ?? viewportH / 2, nowMs);
      }

      // 3. Above-darkness world overlays (always 100% readable in Night Siege)
      ctx.save();
      ctx.translate(this.offX + this.shakeX, this.offY + this.shakeY);
      ctx.scale(this.zoom, this.zoom);
      this.drawEnemyTelegraphs(ctx, snap, interpolator, alpha, nowMs);
      this.drawBomberBeacons(ctx, snap, interpolator, alpha, nowMs);
      this.actors.drawEnemyHealthBars(ctx, snap, interpolator);
      this.actors.drawNameplates(ctx, snap);
      this.drawFloatingTexts(ctx);
      this.drawAimSightline(ctx, snap, interpolator, localPlayerId, localAimAngle);
      this.actors.prune(snap);
      ctx.restore();

      // 4. Screen-space reticle, backed directional chevrons & minimap
      this.drawAimReticle(ctx, snap, interpolator, localPlayerId, localAimAngle);
      this.drawEdgeChevrons(ctx, viewportW, viewportH, snap, interpolator, localPlayerId, alpha, nowMs);
      this.drawMinimap(ctx, viewportW, viewportH, snap, localPlayerId);
    }

    const dx = this.camX - this.chunkCamX;
    const dy = this.camY - this.chunkCamY;
    this.chunkCamX = this.camX;
    this.chunkCamY = this.camY;
    // Spend spare JS time on one tile ahead of the dominant pan axis. Visible misses still
    // bake synchronously when the camera jumps, so there is no blank strip on a teleport.
    if (snap && performance.now() - nowMs < 5 && Math.max(Math.abs(dx), Math.abs(dy)) > 1) {
      this.warmAhead(minCol, maxCol, minRow, maxRow, halfW, halfH, dx, dy);
    }
  }

  private warmAhead(
    minCol: number, maxCol: number, minRow: number, maxRow: number,
    halfW: number, halfH: number, dx: number, dy: number
  ): void {
    const leadDistance = 128;
    if (Math.abs(dx) >= Math.abs(dy)) {
      const col = dx > 0 ? maxCol + 1 : minCol - 1;
      const edge = dx > 0 ? col * CHUNK_SIZE : (col + 1) * CHUNK_SIZE;
      if (col < 0 || col >= this.chunks.cols || Math.abs(edge - (this.camX + Math.sign(dx) * halfW)) > leadDistance) return;
      for (let row = minRow; row <= maxRow; row++) {
        if (this.chunks.has(col, row)) continue;
        this.chunks.get(col, row);
        break;
      }
    } else {
      const row = dy > 0 ? maxRow + 1 : minRow - 1;
      const edge = dy > 0 ? row * CHUNK_SIZE : (row + 1) * CHUNK_SIZE;
      if (row < 0 || row >= this.chunks.rows || Math.abs(edge - (this.camY + Math.sign(dy) * halfH)) > leadDistance) return;
      for (let col = minCol; col <= maxCol; col++) {
        if (this.chunks.has(col, row)) continue;
        this.chunks.get(col, row);
        break;
      }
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
        ctx.fillStyle = 'rgba(20, 24, 28, 0.24)';
        ctx.beginPath();
        ctx.arc(tr.x, tr.y, tr.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#161b22';
        ctx.lineWidth = 2.8;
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
          ctx.strokeStyle = '#8b949e';
          ctx.lineWidth = 1.1;
        }
      } else {
        // Weathered explosive fuel drum: deep shadow, dark rusted crimson body, hazard band
        ctx.fillStyle = 'rgba(8, 10, 14, 0.44)';
        ctx.beginPath();
        ctx.ellipse(tr.x + 6, tr.y + 7, tr.radius, tr.radius * 0.9, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#8a221b';
        ctx.beginPath();
        ctx.arc(tr.x, tr.y, tr.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#2d0a08';
        ctx.lineWidth = 2.2;
        ctx.stroke();
        ctx.strokeStyle = '#b9382e';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(tr.x, tr.y, tr.radius - 4, Math.PI * 1.05, Math.PI * 1.75);
        ctx.stroke();
        ctx.strokeStyle = '#eab308';
        ctx.lineWidth = 2.8;
        ctx.beginPath();
        ctx.arc(tr.x, tr.y, tr.radius * 0.55, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = '#1f2328';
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
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.34)';
        ctx.lineWidth = 2;
        ctx.setLineDash([8, 6]);
        ctx.strokeRect(b.x + 4, b.y + 4, b.w - 8, b.h - 8);
        ctx.restore();
        continue;
      }

      const ratio = b.hp / b.maxHp;
      const planks = Math.max(1, Math.ceil(ratio * 4));
      const horizontal = b.orientation === 'h';
      const damaged = ratio < 0.72;

      // Grounded cast shadow
      ctx.fillStyle = 'rgba(8, 10, 14, 0.45)';
      ctx.fillRect(b.x + 6, b.y + 7, b.w, b.h);

      const boardTones = ['#6e4b2a', '#5a3b1f', '#785330', '#51351c'];
      for (let p = 0; p < planks; p++) {
        const skew = (p % 2 === 0 ? 1 : -1) * (0.035 + (p === 2 ? 0.02 : 0));
        ctx.save();
        if (horizontal) {
          const ph = Math.max(5.5, (b.h + 8) / 4);
          const py = b.y - 4 + p * ph;
          ctx.translate(b.x + b.w / 2, py + ph / 2);
          ctx.rotate(skew);
          ctx.fillStyle = boardTones[p % boardTones.length];
          ctx.fillRect(-b.w / 2 - 7, -ph / 2 + 0.5, b.w + 14, ph - 1);
          // Wood grain line
          ctx.fillStyle = 'rgba(22, 12, 6, 0.45)';
          ctx.fillRect(-b.w / 2 - 4, 0, b.w + 8, 1);
          if (damaged && p % 2 === 1) {
            // Splintered damage crack
            ctx.strokeStyle = '#1a0e06';
            ctx.lineWidth = 1.4;
            ctx.beginPath();
            ctx.moveTo(-12 + p * 8, -ph / 2);
            ctx.lineTo(-4 + p * 8, 0);
            ctx.lineTo(-10 + p * 8, ph / 2);
            ctx.stroke();
          }
          ctx.strokeStyle = '#1c1108';
          ctx.lineWidth = 1.6;
          ctx.strokeRect(-b.w / 2 - 7, -ph / 2 + 0.5, b.w + 14, ph - 1);
          // Iron nail heads
          ctx.fillStyle = '#9ca3af';
          ctx.fillRect(-b.w / 2 + 2, -1.5, 2.5, 2.5);
          ctx.fillRect(b.w / 2 - 5, -1.5, 2.5, 2.5);
        } else {
          const pw = Math.max(5.5, (b.w + 8) / 4);
          const px = b.x - 4 + p * pw;
          ctx.translate(px + pw / 2, b.y + b.h / 2);
          ctx.rotate(skew);
          ctx.fillStyle = boardTones[p % boardTones.length];
          ctx.fillRect(-pw / 2 + 0.5, -b.h / 2 - 7, pw - 1, b.h + 14);
          ctx.fillStyle = 'rgba(22, 12, 6, 0.45)';
          ctx.fillRect(0, -b.h / 2 - 4, 1, b.h + 8);
          if (damaged && p % 2 === 1) {
            ctx.strokeStyle = '#1a0e06';
            ctx.lineWidth = 1.4;
            ctx.beginPath();
            ctx.moveTo(-pw / 2, -12 + p * 8);
            ctx.lineTo(0, -4 + p * 8);
            ctx.lineTo(pw / 2, -10 + p * 8);
            ctx.stroke();
          }
          ctx.strokeStyle = '#1c1108';
          ctx.lineWidth = 1.6;
          ctx.strokeRect(-pw / 2 + 0.5, -b.h / 2 - 7, pw - 1, b.h + 14);
          ctx.fillStyle = '#9ca3af';
          ctx.fillRect(-1.5, -b.h / 2 + 2, 2.5, 2.5);
          ctx.fillRect(-1.5, b.h / 2 - 5, 2.5, 2.5);
        }
        ctx.restore();
      }
    }
  }

  private drawWorklamps(ctx: CanvasRenderingContext2D, snap: Snapshot): void {
    for (const wl of snap.worklamps) {
      if (!wl.built) {
        ctx.save();
        ctx.strokeStyle =
          snap.workbenchTier >= 2 ? 'rgba(250, 204, 21, 0.36)' : 'rgba(148, 163, 184, 0.22)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.arc(wl.x, wl.y, 14, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
        continue;
      }

      ctx.save();
      ctx.translate(wl.x, wl.y);
      // Ground shadow
      ctx.fillStyle = 'rgba(6, 8, 12, 0.45)';
      ctx.beginPath();
      ctx.ellipse(4, 5, 13, 11, 0, 0, Math.PI * 2);
      ctx.fill();

      // Three tripod steel legs
      ctx.strokeStyle = '#1f2428';
      ctx.lineWidth = 3;
      ctx.beginPath();
      for (let k = 0; k < 3; k++) {
        const a = wl.angle + Math.PI + (k - 1) * 1.1;
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(a) * 14, Math.sin(a) * 14);
      }
      ctx.stroke();

      // Industrial floodlight housing rotated toward aim lane
      ctx.rotate(wl.angle);
      ctx.fillStyle = '#ca8a04';
      ctx.fillRect(-7, -9, 12, 18);
      ctx.strokeStyle = '#14171a';
      ctx.lineWidth = 1.8;
      ctx.strokeRect(-7, -9, 12, 18);
      // Bright halogen emitter lens face
      ctx.fillStyle = '#fef9c3';
      ctx.fillRect(3, -7, 4, 14);
      ctx.restore();

      if (wl.hp < wl.maxHp) {
        const ratio = Math.max(0, wl.hp / wl.maxHp);
        ctx.fillStyle = 'rgba(12, 14, 16, 0.8)';
        ctx.fillRect(wl.x - 14, wl.y - 21, 28, 4);
        ctx.fillStyle = ratio > 0.4 ? '#facc15' : '#ef4444';
        ctx.fillRect(wl.x - 13, wl.y - 20, Math.round(26 * ratio), 2);
      }
    }
  }

  private drawInteriorDoors(ctx: CanvasRenderingContext2D, snap: Snapshot): void {
    for (const door of snap.interiorDoors) {
      const horiz = door.orientation === 'h';
      const span = horiz ? door.w : door.h;
      const thick = 10;

      ctx.save();
      if (door.status === 'closed') {
        const damaged = door.hp < door.maxHp;
        ctx.fillStyle = 'rgba(8, 10, 12, 0.36)';
        if (horiz) ctx.fillRect(door.x + 3, door.y + 8, door.w - 4, thick + 2);
        else ctx.fillRect(door.x + 8, door.y + 3, thick + 2, door.h - 4);

        ctx.fillStyle = '#6f5032';
        ctx.strokeStyle = '#1b120a';
        ctx.lineWidth = 1.6;
        if (horiz) {
          const ly = door.y + (door.h - thick) * 0.5;
          ctx.fillRect(door.x + 4, ly, door.w - 8, thick);
          ctx.strokeRect(door.x + 4, ly, door.w - 8, thick);
          // Wood trim & brass handle
          ctx.fillStyle = 'rgba(22, 12, 6, 0.38)';
          ctx.fillRect(door.x + 12, ly + 3, door.w - 24, 2);
          ctx.fillStyle = '#d4a64a';
          ctx.fillRect(door.x + door.w - 22, ly + thick * 0.5 - 2, 6, 4);
          if (damaged) {
            ctx.strokeStyle = '#1a0f08';
            ctx.lineWidth = 1.4;
            ctx.beginPath();
            ctx.moveTo(door.x + door.w * 0.45, ly);
            ctx.lineTo(door.x + door.w * 0.52, ly + thick);
            ctx.stroke();
          }
        } else {
          const lx = door.x + (door.w - thick) * 0.5;
          ctx.fillRect(lx, door.y + 4, thick, door.h - 8);
          ctx.strokeRect(lx, door.y + 4, thick, door.h - 8);
          ctx.fillStyle = 'rgba(22, 12, 6, 0.38)';
          ctx.fillRect(lx + 3, door.y + 12, 2, door.h - 24);
          ctx.fillStyle = '#d4a64a';
          ctx.fillRect(lx + thick * 0.5 - 2, door.y + door.h - 22, 4, 6);
          if (damaged) {
            ctx.strokeStyle = '#1a0f08';
            ctx.lineWidth = 1.4;
            ctx.beginPath();
            ctx.moveTo(lx, door.y + door.h * 0.45);
            ctx.lineTo(lx + thick, door.y + door.h * 0.52);
            ctx.stroke();
          }
        }
      } else if (door.status === 'open') {
        // Swung open ~82 degrees from the first jamb so passage is clearly open
        const leafLen = Math.min(span * 0.52, 92);
        const hingeX = horiz ? door.x + 6 : door.x + door.w * 0.5;
        const hingeY = horiz ? door.y + door.h * 0.5 : door.y + 6;
        ctx.translate(hingeX, hingeY);
        const baseAngle = horiz ? 0 : Math.PI / 2;
        ctx.rotate(baseAngle + door.swingDir * 1.42);
        ctx.fillStyle = 'rgba(8, 10, 12, 0.3)';
        ctx.fillRect(2, -thick * 0.5 + 3, leafLen, thick);
        ctx.fillStyle = '#65472b';
        ctx.fillRect(0, -thick * 0.5, leafLen, thick);
        ctx.strokeStyle = '#1b120a';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(0, -thick * 0.5, leafLen, thick);
      } else {
        // Broken: jagged wooden hinge stubs on both jambs
        ctx.fillStyle = '#5a3d23';
        ctx.strokeStyle = '#1b120a';
        ctx.lineWidth = 1.4;
        if (horiz) {
          const ly = door.y + (door.h - thick) * 0.5;
          ctx.fillRect(door.x + 4, ly, 16, thick);
          ctx.strokeRect(door.x + 4, ly, 16, thick);
          ctx.fillRect(door.x + door.w - 20, ly, 16, thick);
          ctx.strokeRect(door.x + door.w - 20, ly, 16, thick);
        } else {
          const lx = door.x + (door.w - thick) * 0.5;
          ctx.fillRect(lx, door.y + 4, thick, 16);
          ctx.strokeRect(lx, door.y + 4, thick, 16);
          ctx.fillRect(lx, door.y + door.h - 20, thick, 16);
          ctx.strokeRect(lx, door.y + door.h - 20, thick, 16);
        }
      }
      ctx.restore();
    }
  }

  private drawWorkbenchOverlay(ctx: CanvasRenderingContext2D, snap: Snapshot): void {
    const bench = this.map.supplyStations.find((s) => s.kind === 'workbench');
    if (!bench) return;
    ctx.save();
    ctx.font = '800 9px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const tag = `T${snap.workbenchTier}`;
    ctx.fillStyle = 'rgba(16, 18, 16, 0.9)';
    ctx.fillRect(bench.x - 14, bench.y - 31, 28, 12);
    ctx.strokeStyle = snap.workbenchTier === 3 ? '#facc15' : snap.workbenchTier === 2 ? '#b8893a' : '#545044';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(bench.x - 14, bench.y - 31, 28, 12);
    ctx.fillStyle = snap.workbenchTier === 3 ? '#fde047' : '#d8d2c5';
    ctx.fillText(tag, bench.x, bench.y - 25);

    const nextCost = getWorkbenchUpgradeCost(snap.workbenchTier);
    if (nextCost && snap.workbenchProgress > 0) {
      const frac = Math.min(1, snap.workbenchProgress / nextCost);
      ctx.fillStyle = 'rgba(12, 14, 16, 0.85)';
      ctx.fillRect(bench.x - 24, bench.y - 17, 48, 4);
      ctx.fillStyle = '#eab308';
      ctx.fillRect(bench.x - 23, bench.y - 16, Math.round(46 * frac), 2);
    }
    ctx.restore();
  }

  private drawContainers(
    ctx: CanvasRenderingContext2D, snap: Snapshot, localPlayerId: string, halfW: number, halfH: number
  ): void {
    const player = snap.players.find((p) => p.id === localPlayerId);
    for (const c of snap.containers) {
      if (Math.abs(c.x - this.camX) > halfW + 90 || Math.abs(c.y - this.camY) > halfH + 90) continue;
      const art = CONTAINER_ART[c.kind];
      const x = c.x - art.w / 2;
      const y = c.y - art.h / 2;
      ctx.save();
      ctx.translate(x, y);
      ctx.fillStyle = '#11141299';
      ctx.beginPath();
      ctx.roundRect(5, 6, art.w, art.h, art.corner);
      ctx.fill();
      ctx.fillStyle = art.body;
      ctx.strokeStyle = '#151412';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(0, 0, art.w, art.h, art.corner);
      ctx.fill();
      ctx.stroke();

      if (c.opened) {
        ctx.fillStyle = '#151512';
        ctx.fillRect(4, 4, art.w - 8, art.h - 8);
        ctx.translate(art.w / 2, -2);
        ctx.rotate(-0.19);
        ctx.fillStyle = art.body;
        ctx.fillRect(-art.w / 2, -art.h * 0.5, art.w, art.h * 0.46);
        ctx.strokeRect(-art.w / 2, -art.h * 0.5, art.w, art.h * 0.46);
        ctx.restore();
        continue;
      }

      ctx.fillStyle = '#d9cba628';
      ctx.fillRect(5, 4, art.w - 10, 3);
      ctx.fillStyle = '#1f201b70';
      ctx.fillRect(8, art.h - 6, art.w - 15, 2);
      ctx.fillRect(14, 8, 8, 1);

      switch (c.kind) {
        case 'weapon_case':
          ctx.fillStyle = '#8d9581';
          ctx.fillRect(8, art.h - 6, 7, 7);
          ctx.fillRect(art.w - 15, art.h - 6, 7, 7);
          ctx.fillStyle = '#171d15';
          ctx.fillRect(23, art.h - 1, 14, 4);
          break;
        case 'med_cabinet':
          ctx.fillStyle = '#8f3931';
          ctx.fillRect(13, 9, 5, 19);
          ctx.fillRect(6, 16, 19, 5);
          ctx.fillStyle = '#383b36';
          ctx.fillRect(23, 28, 6, 3);
          break;
        case 'patrol_trunk':
          ctx.fillStyle = '#adaca0';
          ctx.fillRect(6, 8, art.w - 12, 6);
          ctx.fillStyle = '#933e35';
          ctx.fillRect(3, art.h - 8, 7, 5);
          ctx.fillRect(art.w - 10, art.h - 8, 7, 5);
          ctx.fillStyle = '#b6a064';
          ctx.fillRect(22, art.h - 5, 12, 4);
          break;
        case 'tool_cache':
          for (let i = 8; i < art.h - 2; i += 8) {
            ctx.fillStyle = '#4a2d26';
            ctx.fillRect(2, i, art.w - 4, 2);
            ctx.fillStyle = '#93918a';
            ctx.fillRect(art.w / 2 - 7, i + 2, 14, 2);
          }
          break;
        case 'supply_crate':
          ctx.fillStyle = '#4e3927';
          for (let i = 8; i < art.h - 2; i += 8) ctx.fillRect(1, i, art.w - 2, 1);
          ctx.fillStyle = '#333530';
          ctx.fillRect(6, 1, 4, art.h - 2);
          ctx.fillRect(art.w - 10, 1, 4, art.h - 2);
          break;
      }
      ctx.restore();

      if (c.openProgress > 0) {
        ctx.strokeStyle = art.dot;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(c.x, c.y, 34, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * c.openProgress);
        ctx.stroke();
      }
      if (player?.status === 'alive' && Math.hypot(c.x - player.x, c.y - player.y) < 110) {
        ctx.font = '800 10px monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const label = CONTAINER_PROMPTS[c.kind].toUpperCase();
        const labelWidth = ctx.measureText(label).width + 14;
        const labelY = y - 13;
        ctx.fillStyle = '#141713ed';
        ctx.fillRect(c.x - labelWidth / 2, labelY - 7, labelWidth, 14);
        ctx.fillStyle = art.dot;
        ctx.fillText(label, c.x, labelY);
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
  }

  private drawFloatingTexts(ctx: CanvasRenderingContext2D): void {
    ctx.font = '700 12px monospace';
    ctx.textAlign = 'center';
    for (const ft of this.texts) {
      const a = Math.max(0, 1 - ft.age / ft.maxAge);
      ctx.globalAlpha = a;
      ctx.fillStyle = 'rgba(10, 12, 16, 0.78)';
      ctx.fillText(ft.text, ft.x + 1, ft.y + 1);
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, ft.x, ft.y);
    }
    ctx.globalAlpha = 1;
  }

  /** Pulsing Bomber beacons drawn above darkness so volatile rushers are always fair to spot. */
  private drawBomberBeacons(
    ctx: CanvasRenderingContext2D,
    snap: Snapshot,
    interpolator: SnapshotInterpolator,
    alpha: number,
    nowMs: number
  ): void {
    const pulse = 0.5 + 0.5 * Math.sin(nowMs * 0.022);
    for (const e of snap.enemies) {
      if (e.kind !== 'bomber') continue;
      const pos = interpolator.getInterpolatedEnemyPos(e.id, e.x, e.y, alpha);
      ctx.fillStyle = `rgba(249, 115, 22, ${(0.22 + pulse * 0.25).toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, 12 + pulse * 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = pulse > 0.45 ? '#fef08a' : '#ef4444';
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, 3.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /** Subtle high-contrast broken laser sightline drawn above darkness. */
  private drawAimSightline(
    ctx: CanvasRenderingContext2D,
    snap: Snapshot,
    interpolator: SnapshotInterpolator,
    localPlayerId: string,
    localAimAngle: number
  ): void {
    const local = snap.players.find((p) => p.id === localPlayerId);
    if (!local || local.status === 'dead') return;
    const pos = interpolator.getInterpolatedPlayerPos(local, localPlayerId);
    const cos = Math.cos(localAimAngle);
    const sin = Math.sin(localAimAngle);

    let maxLen = 290;
    if (this.cursorActive) {
      const cw = this.screenToWorld(this.cursorScreenX, this.cursorScreenY);
      maxLen = Math.max(48, Math.min(380, Math.hypot(cw.x - pos.x, cw.y - pos.y) - 14));
    }

    ctx.save();
    ctx.setLineDash([7, 7]);
    ctx.strokeStyle = 'rgba(255, 244, 232, 0.28)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(pos.x + cos * 36, pos.y + sin * 36);
    ctx.lineTo(pos.x + cos * maxLen, pos.y + sin * maxLen);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(239, 68, 68, 0.34)';
    ctx.lineWidth = 0.9;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  /** Crisp high-contrast tactical crosshair reticle at the cursor (or projected aim point). */
  private drawAimReticle(
    ctx: CanvasRenderingContext2D,
    snap: Snapshot,
    interpolator: SnapshotInterpolator,
    localPlayerId: string,
    localAimAngle: number
  ): void {
    const local = snap.players.find((p) => p.id === localPlayerId);
    if (!local || local.status === 'dead') return;
    let rx = this.cursorScreenX;
    let ry = this.cursorScreenY;
    if (!this.cursorActive) {
      const pos = interpolator.getInterpolatedPlayerPos(local, localPlayerId);
      const sp = this.worldToScreen(
        pos.x + Math.cos(localAimAngle) * 140,
        pos.y + Math.sin(localAimAngle) * 140
      );
      rx = sp.x;
      ry = sp.y;
    }

    const gap = 5;
    const arm = 7;
    ctx.save();
    ctx.translate(Math.round(rx) + 0.5, Math.round(ry) + 0.5);
    // Dark outline pass for contrast on bright wood/concrete & night lighting
    ctx.strokeStyle = 'rgba(8, 10, 14, 0.88)';
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(-gap - arm, 0);
    ctx.lineTo(-gap, 0);
    ctx.moveTo(gap, 0);
    ctx.lineTo(gap + arm, 0);
    ctx.moveTo(0, -gap - arm);
    ctx.lineTo(0, -gap);
    ctx.moveTo(0, gap);
    ctx.lineTo(0, gap + arm);
    ctx.stroke();

    // Crisp off-white tactical brackets
    ctx.strokeStyle = 'rgba(248, 250, 252, 0.94)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // High-contrast micro center dot
    ctx.fillStyle = '#0d1014';
    ctx.beginPath();
    ctx.arc(0, 0, 2.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#f87171';
    ctx.beginPath();
    ctx.arc(0, 0, 1.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /**
   * Darkwood Day-Prep vs. Night-Siege Lighting (single-pass low-res offscreen buffer, zero blur):
   * - Prep: moody overcast gloom (~0.30 cool desaturated fog with soft player halo & warm indoor lamps).
   * - Wave Siege: smoothly transitions into deep night (~0.68 W1-3, ~0.80 W4+ / Boss).
   * - Punches player manual-aim flashlight cones (~390 reach, 55 deg) + personal halos (~112),
   *   warm tungsten compound ceiling lamps (with damage/boss flicker), muzzle flashes & blasts.
   */
  private drawDarkwoodLighting(
    ctx: CanvasRenderingContext2D,
    viewportW: number,
    viewportH: number,
    snap: Snapshot,
    interpolator: SnapshotInterpolator,
    localPlayerId: string,
    localAimAngle: number,
    alpha: number,
    hasBoss: boolean,
    nowMs: number,
    dtSec: number
  ): void {
    const lctx = this.lightCtx;
    if (!lctx) return;

    const outage = snap.phase === 'wave' && snap.nightTwist === 'power_outage';
    if (!outage) this.outageSince = -1;
    else if (this.outageSince < 0) this.outageSince = nowMs;
    const outageAge = nowMs - this.outageSince;
    const lampPower = outage
      ? (outageAge < 280 && Math.floor(outageAge / 45) % 2 === 0 ? 0.32 * (1 - outageAge / 280) : 0)
      : 1;

    const targetDarkness =
      outage ? 0.86 : snap.phase === 'prep'
        ? 0.3
        : hasBoss || snap.wave >= 4
          ? 0.8
          : 0.68;

    if (this.currentDarkness === 0) {
      this.currentDarkness = targetDarkness;
    } else {
      const blend = 1 - Math.exp(-2.2 * dtSec);
      this.currentDarkness += (targetDarkness - this.currentDarkness) * blend;
    }

    const scale = 0.32;
    const lw = Math.max(64, Math.round(viewportW * scale));
    const lh = Math.max(64, Math.round(viewportH * scale));
    if (this.lightCanvas.width !== lw || this.lightCanvas.height !== lh) {
      this.lightCanvas.width = lw;
      this.lightCanvas.height = lh;
    }

    lctx.setTransform(1, 0, 0, 1, 0, 0);
    lctx.globalCompositeOperation = 'source-over';
    lctx.globalAlpha = 1;
    lctx.clearRect(0, 0, lw, lh);
    // Cool desaturated forest-fog gloom in Prep, deepening into cold survival night in Waves
    const isPrepTint = this.currentDarkness < 0.42;
    lctx.fillStyle = isPrepTint
      ? `rgba(14, 19, 18, ${this.currentDarkness.toFixed(3)})`
      : `rgba(6, 9, 13, ${this.currentDarkness.toFixed(3)})`;
    lctx.fillRect(0, 0, lw, lh);

    lctx.save();
    // Use CSS coordinates for the mask. The axes can round to different buffer scales.
    lctx.scale(lw / viewportW, lh / viewportH);
    lctx.globalCompositeOperation = 'destination-out';

    const cutoutCircle = (wx: number, wy: number, worldRadius: number, strength = 1.0) => {
      const sp = this.worldToScreen(wx, wy, viewportW, viewportH);
      const sx = sp.x + this.shakeX;
      const sy = sp.y + this.shakeY;
      const sr = worldRadius * this.zoom;
      if (sr <= 1) return;
      const g = lctx.createRadialGradient(sx, sy, sr * 0.14, sx, sy, sr);
      g.addColorStop(0, `rgba(0,0,0,${strength.toFixed(2)})`);
      g.addColorStop(0.65, `rgba(0,0,0,${(strength * 0.52).toFixed(2)})`);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      lctx.fillStyle = g;
      lctx.beginPath();
      lctx.arc(sx, sy, sr, 0, Math.PI * 2);
      lctx.fill();
    };

    // Warm compound ceiling lamps (fragile lit refuge with subtle flicker on barricade hit or Boss wave)
    const lamps = this.chunks.lamps;
    const flickerActive = this.lampFlickerTimer > 0 || hasBoss;
    const flickerWave = flickerActive
      ? 0.84 + 0.16 * Math.sin(nowMs * 0.043) * Math.cos(nowMs * 0.019)
      : 0.97 + 0.03 * Math.sin(nowMs * 0.004);

    for (let i = 0; lampPower > 0 && i < lamps.length; i++) {
      const lamp = lamps[i];
      const f = i === 1 ? flickerWave : 0.92 + 0.08 * flickerWave;
      cutoutCircle(lamp.x, lamp.y, lamp.r * f, 0.82 * f * lampPower);
    }

    // Deployed Tactical Worklamps: steady directional floodlights that stay ON even during POWER OUTAGE!
    const worklampHalfCone = 0.62; // ~71 deg wide floodlight beam
    for (const wl of snap.worklamps) {
      if (!wl.built || wl.hp <= 0) continue;
      cutoutCircle(wl.x, wl.y, 96, 0.9);
      const sp = this.worldToScreen(wl.x, wl.y, viewportW, viewportH);
      const sx = sp.x + this.shakeX;
      const sy = sp.y + this.shakeY;
      const coneLen = WORKLAMP_LIGHT_RADIUS * this.zoom;
      const coneGrad = lctx.createRadialGradient(sx, sy, 4, sx, sy, coneLen);
      coneGrad.addColorStop(0, 'rgba(0,0,0,0.96)');
      coneGrad.addColorStop(0.6, 'rgba(0,0,0,0.82)');
      coneGrad.addColorStop(0.88, 'rgba(0,0,0,0.34)');
      coneGrad.addColorStop(1, 'rgba(0,0,0,0)');
      lctx.fillStyle = coneGrad;
      lctx.beginPath();
      lctx.moveTo(sx, sy);
      lctx.arc(sx, sy, coneLen, wl.angle - worklampHalfCone, wl.angle + worklampHalfCone);
      lctx.closePath();
      lctx.fill();
    }

    // Living players: tight personal ambient halo (~112) + manual-aim flashlight cone (~390 reach, 55 deg)
    const halfConeRad = 0.48; // ~55 deg total spread
    for (const p of snap.players) {
      if (p.status === 'dead') continue;
      const pos = interpolator.getInterpolatedPlayerPos(p, localPlayerId, alpha);
      const aim = p.id === localPlayerId ? localAimAngle : interpolator.getInterpolatedPlayerAim(p);

      if (!outage) cutoutCircle(pos.x, pos.y, 112, 0.92);

      const sp = this.worldToScreen(pos.x, pos.y, viewportW, viewportH);
      const sx = sp.x + this.shakeX;
      const sy = sp.y + this.shakeY;
      const coneLen = 390 * this.zoom;
      const coneGrad = lctx.createRadialGradient(sx, sy, 3, sx, sy, coneLen);
      coneGrad.addColorStop(0, 'rgba(0,0,0,0.98)');
      coneGrad.addColorStop(0.55, 'rgba(0,0,0,0.84)');
      coneGrad.addColorStop(0.85, 'rgba(0,0,0,0.36)');
      coneGrad.addColorStop(1, 'rgba(0,0,0,0)');
      lctx.fillStyle = coneGrad;
      lctx.beginPath();
      lctx.moveTo(sx, sy);
      lctx.arc(sx, sy, coneLen, aim - halfConeRad, aim + halfConeRad);
      lctx.closePath();
      lctx.fill();
    }

    // Dynamic combat illumination bursts (muzzle flashes & explosions)
    for (const tr of this.tracers) {
      if (tr.age < 0.07) {
        cutoutCircle(tr.x1, tr.y1, 155, 0.95);
      }
    }
    for (const ex of this.explosions) {
      const fade = 1 - ex.age / ex.maxAge;
      cutoutCircle(ex.x, ex.y, ex.radius * 1.6, Math.min(1, fade * 1.2));
    }

    lctx.restore();

    // The world pass restored the main context to DPR-scaled CSS coordinates.
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.drawImage(this.lightCanvas, 0, 0, viewportW, viewportH);

    // Subtle warm tungsten / cold fluorescent tint over compound lamp pools
    const tintStrength = Math.min(0.11, this.currentDarkness * 0.14) * flickerWave * lampPower;
    if (tintStrength > 0.01) {
      for (const lamp of lamps) {
        const sp = this.worldToScreen(lamp.x, lamp.y, viewportW, viewportH);
        const sr = lamp.r * 0.85 * this.zoom;
        const x = sp.x + this.shakeX;
        const y = sp.y + this.shakeY;
        const warm = ctx.createRadialGradient(x, y, sr * 0.08, x, y, sr);
        const rgb = lamp.tint === 'cold' ? '196, 232, 224' : '255, 192, 102';
        warm.addColorStop(0, `rgba(${rgb}, ${tintStrength.toFixed(3)})`);
        warm.addColorStop(1, `rgba(${rgb}, 0)`);
        ctx.fillStyle = warm;
        ctx.beginPath();
        ctx.arc(x, y, sr, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Warm steady halogen tint for deployed Worklamps (persists through POWER OUTAGE)
    const wlTint = Math.min(0.14, Math.max(0.05, this.currentDarkness * 0.16));
    for (const wl of snap.worklamps) {
      if (!wl.built || wl.hp <= 0) continue;
      const sp = this.worldToScreen(wl.x, wl.y, viewportW, viewportH);
      const sx = sp.x + this.shakeX;
      const sy = sp.y + this.shakeY;
      const sr = WORKLAMP_LIGHT_RADIUS * 0.9 * this.zoom;
      const g = ctx.createRadialGradient(sx, sy, sr * 0.06, sx, sy, sr);
      g.addColorStop(0, `rgba(255, 214, 128, ${wlTint.toFixed(3)})`);
      g.addColorStop(1, 'rgba(255, 214, 128, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.arc(sx, sy, sr, wl.angle - worklampHalfCone, wl.angle + worklampHalfCone);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  /**
   * Slim, safe-area-inset edge-of-screen directional chevrons with crisp dark backing rings:
   * - Downed Teammates (pulsing red/white cross)
   * - Active Bosses (red/amber)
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
    const isDesktop = viewportW >= 960 && viewportH >= 600;
    const padX = isDesktop ? 25 : 22;
    const padTop = isDesktop ? 66 : viewportH < 480 ? 47 : 56;
    const padBottom = isDesktop ? 82 : viewportH < 480 ? 58 : 66;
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
        return;
      }

      const dx = sp.x - cx;
      const dy = sp.y - cy;
      const angle = Math.atan2(dy, dx);
      const tx = Math.abs(dx) > 1e-4 ? rx / Math.abs(dx) : Infinity;
      const ty = Math.abs(dy) > 1e-4 ? ry / Math.abs(dy) : Infinity;
      const t = Math.min(tx, ty);
      const ex = Math.max(padX, Math.min(viewportW - padX, cx + dx * t));
      const ey = Math.max(padTop, Math.min(viewportH - padBottom, cy + dy * t));

      // Crisp dark backing disc so chevrons never blend into dark world edges
      ctx.save();
      ctx.translate(ex, ey);
      ctx.fillStyle = 'rgba(10, 14, 19, 0.86)';
      ctx.beginPath();
      ctx.arc(0, 0, isDesktop ? 15 : 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.rotate(angle);
      ctx.fillStyle = color;
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(9, 0);
      ctx.lineTo(-6, -6.5);
      ctx.lineTo(-2.5, 0);
      ctx.lineTo(-6, 6.5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      if (isDownedCross) {
        ctx.save();
        ctx.translate(ex - Math.cos(angle) * 20, ey - Math.sin(angle) * 20);
        ctx.fillStyle = 'rgba(10, 14, 19, 0.88)';
        ctx.beginPath();
        ctx.arc(0, 0, 8.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(-5, -1.8, 10, 3.6);
        ctx.fillRect(-1.8, -5, 3.6, 10);
        ctx.restore();
      }
    };

    const pulse = Math.sin(nowMs * 0.012) > 0;
    for (const p of snap.players) {
      if (p.status !== 'downed' || p.id === localPlayerId) continue;
      const pos = interpolator.getInterpolatedPlayerPos(p, localPlayerId, alpha);
      drawChevron(pos.x, pos.y, pulse ? '#ef4444' : '#ffffff', '#7f1d1d', true);
    }

    for (const e of snap.enemies) {
      if (!e.isBoss) continue;
      const pos = interpolator.getInterpolatedEnemyPos(e.id, e.x, e.y, alpha);
      drawChevron(pos.x, pos.y, '#dc2626', '#fbbf24', false);
    }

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

  getMinimapBounds(viewportW: number, viewportH: number) {
    const desktop = viewportW >= 960 && viewportH >= 600;
    const width = desktop ? (viewportW >= 1600 ? 176 : 162) : viewportH < 480 ? 112 : 148;
    return {
      x: viewportW - width - Math.max(this.minimapRight, desktop ? 16 : 12),
      y: Math.max(this.minimapTop, desktop ? 66 : 48),
      width,
      height: Math.round(width * this.map.height / this.map.width),
    };
  }

  private drawMinimap(
    ctx: CanvasRenderingContext2D,
    viewportW: number,
    viewportH: number,
    snap: Snapshot,
    localPlayerId: string
  ): void {
    const { x: x0, y: y0, width: mapW, height: mapH } = this.getMinimapBounds(viewportW, viewportH);
    const sx = mapW / this.map.width;
    const sy = mapH / this.map.height;

    ctx.save();
    ctx.fillStyle = 'rgba(14, 18, 23, 0.86)';
    ctx.fillRect(x0, y0, mapW, mapH);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.5)';
    ctx.lineWidth = 1.6;
    ctx.strokeRect(x0, y0, mapW, mapH);

    for (const z of this.map.zones) {
      switch (z.kind) {
        case 'road': ctx.fillStyle = z.surface === 'dirt' ? '#4a4436' : '#293138'; break;
        case 'sidewalk':
        case 'parking_lot': ctx.fillStyle = '#384142'; break;
        case 'compound_floor': ctx.fillStyle = '#63513a'; break;
        case 'outbuilding_floor': ctx.fillStyle = '#4b5358'; break;
        default: continue;
      }
      ctx.fillRect(x0 + z.x * sx, y0 + z.y * sy, z.w * sx, z.h * sy);
    }

    ctx.fillStyle = '#667073';
    for (const cover of this.map.lowCover) {
      ctx.fillRect(x0 + cover.x * sx, y0 + cover.y * sy, cover.w * sx, cover.h * sy);
    }
    for (const wall of this.map.walls) {
      ctx.fillStyle = wall.kind === 'fence' ? '#819091' : '#c0b298';
      ctx.fillRect(x0 + wall.x * sx, y0 + wall.y * sy, wall.w * sx, wall.h * sy);
    }

    for (const c of snap.containers) {
      if (c.opened) continue;
      ctx.fillStyle = CONTAINER_ART[c.kind].dot;
      ctx.fillRect(x0 + c.x * sx - 1.5, y0 + c.y * sy - 1.5, 3, 3);
    }

    for (const e of snap.enemies) {
      ctx.fillStyle = e.isBoss ? '#facc15' : '#ef4444';
      const sz = e.isBoss ? 5.5 : 3;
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
      ctx.arc(x0 + p.x * sx, y0 + p.y * sy, p.id === localPlayerId ? 3.8 : 2.8, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }
}
