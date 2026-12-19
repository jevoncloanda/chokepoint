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

/** Fixed warm tungsten ceiling lamps inside each compound (fragile lit refuge in night siege). */
const COMPOUND_LAMPS: Record<MapId, Array<{ x: number; y: number; r: number }>> = {
  safehouse: [
    { x: 1245, y: 1400, r: 225 },
    { x: 1600, y: 1400, r: 255 },
    { x: 1955, y: 1400, r: 225 },
  ],
  precinct: [
    { x: 1215, y: 1400, r: 230 },
    { x: 1600, y: 1400, r: 265 },
    { x: 1975, y: 1400, r: 230 },
  ],
};

/**
 * Darkwood-inspired gritty cutaway 2D Canvas renderer.
 * - Caches baked 512x512 static map chunks per MapId.
 * - Tapered caliber-distinct tracers, weapon-shaped muzzle flashes, pooled surface impact particles.
 * - Single-pass low-res offscreen Day-Prep vignette / Night-Siege darkness with player flashlights,
 *   warm compound ceiling lamps, and combat bursts (zero canvas blur filters).
 * - Above-darkness telegraphs, nameplates, high-contrast aim reticle, and backed edge chevrons.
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

  // Smooth Day-Prep <-> Night-Siege lighting transition & lamp damage flicker
  private currentDarkness = 0;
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
        this.lampFlickerTimer = Math.max(this.lampFlickerTimer, 0.75);
      } else if (ev.type === 'barricade_broken') {
        this.spawnParticles(ev.x, ev.y, 'wood', 12, 0);
        this.lampFlickerTimer = Math.max(this.lampFlickerTimer, 1.4);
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

    ctx.fillStyle = '#181b1a';
    ctx.fillRect(0, 0, viewportW, viewportH);

    this.localPlayerId = localPlayerId;
    this.updateCamera(viewportW, viewportH, snap, interpolator, localPlayerId, localAimAngle, nowMs, dtSec);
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
      this.drawSupplyStations(ctx, nowMs);
      this.drawTraps(ctx, snap);
      this.drawBarricades(ctx, snap);
      this.drawContainers(ctx, snap);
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
  }

  private drawSupplyStations(ctx: CanvasRenderingContext2D, nowMs: number): void {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 8.5px monospace';
    for (const st of this.map.supplyStations) {
      const isAmmo = st.kind === 'ammo';
      // Grounded cast shadow
      ctx.fillStyle = 'rgba(6, 8, 12, 0.48)';
      ctx.fillRect(st.x - 24, st.y - 14, 58, 38);

      if (isAmmo) {
        // Heavy dark timber & steel ammo workbench
        ctx.fillStyle = '#2d241b';
        ctx.fillRect(st.x - 28, st.y - 18, 56, 36);
        // Dark timber tabletop planks + steel rim
        ctx.fillStyle = '#473728';
        ctx.fillRect(st.x - 25, st.y - 15, 50, 30);
        ctx.fillStyle = 'rgba(18, 12, 8, 0.45)';
        ctx.fillRect(st.x - 25, st.y - 5, 50, 1.4);
        ctx.fillRect(st.x - 25, st.y + 5, 50, 1.4);
        // Olive-drab metal ammo tins with lid clasps
        ctx.fillStyle = '#3b4a2b';
        ctx.fillRect(st.x - 22, st.y - 12, 18, 13);
        ctx.strokeStyle = '#141a0e';
        ctx.lineWidth = 1.4;
        ctx.strokeRect(st.x - 22, st.y - 12, 18, 13);
        ctx.fillStyle = '#9ca3af';
        ctx.fillRect(st.x - 15, st.y - 1, 4, 2);

        ctx.fillStyle = '#354326';
        ctx.fillRect(st.x - 1, st.y - 12, 17, 13);
        ctx.strokeRect(st.x - 1, st.y - 12, 17, 13);
        ctx.fillStyle = '#9ca3af';
        ctx.fillRect(st.x + 6, st.y - 1, 4, 2);

        // Brass shell box & clipped rifle magazines
        ctx.fillStyle = '#8b6928';
        ctx.fillRect(st.x - 21, st.y + 4, 15, 8);
        ctx.fillStyle = '#eab308';
        for (let i = 0; i < 4; i++) ctx.fillRect(st.x - 19 + i * 3.4, st.y + 6, 2, 4);
        ctx.fillStyle = '#1f242a';
        ctx.fillRect(st.x + 1, st.y + 4, 14, 4);
        ctx.fillRect(st.x + 3, st.y + 9, 14, 4);

        // Iron corner bolts & outer frame
        ctx.strokeStyle = '#101317';
        ctx.lineWidth = 2.2;
        ctx.strokeRect(st.x - 28, st.y - 18, 56, 36);
        ctx.fillStyle = '#6b7280';
        for (const [bx, by] of [
          [-26, -16],
          [24, -16],
          [-26, 14],
          [24, 14],
        ]) {
          ctx.fillRect(st.x + bx, st.y + by, 2, 2);
        }
        // Subtle warm stenciled tag on dark metal plate
        ctx.fillStyle = 'rgba(18, 22, 26, 0.85)';
        ctx.fillRect(st.x - 18, st.y + 20, 36, 11);
        ctx.fillStyle = '#d99a2b';
        ctx.fillText('AMMO', st.x, st.y + 25.5);
      } else {
        // Battered white/steel field medical trunk
        ctx.fillStyle = '#2d333a';
        ctx.fillRect(st.x - 27, st.y - 17, 54, 34);
        ctx.fillStyle = '#b9beb8';
        ctx.fillRect(st.x - 24, st.y - 14, 48, 28);
        // Subtle wear grime wash over painted trunk lid
        ctx.fillStyle = 'rgba(42, 46, 44, 0.16)';
        ctx.fillRect(st.x - 24, st.y + 2, 48, 12);
        // Dark latch straps across trunk
        ctx.fillStyle = '#272c32';
        ctx.fillRect(st.x - 18, st.y - 15, 5, 30);
        ctx.fillRect(st.x + 13, st.y - 15, 5, 30);
        // Worn red-cross emblem in center
        ctx.fillStyle = '#a82222';
        ctx.fillRect(st.x - 3, st.y - 8, 6, 16);
        ctx.fillRect(st.x - 8, st.y - 3, 16, 6);
        // Rolled white gauze bandages tucked beside trunk
        ctx.fillStyle = '#d6d3c8';
        ctx.beginPath();
        ctx.arc(st.x - 21, st.y + 7, 3.2, 0, Math.PI * 2);
        ctx.fill();
        // Faint pulsing soft green status LED
        const ledAlpha = 0.55 + 0.35 * Math.sin(nowMs * 0.005);
        ctx.fillStyle = `rgba(52, 211, 153, ${ledAlpha.toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(st.x + 21, st.y - 10, 2.3, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = '#11151a';
        ctx.lineWidth = 2.2;
        ctx.strokeRect(st.x - 27, st.y - 17, 54, 34);

        ctx.fillStyle = 'rgba(18, 22, 26, 0.85)';
        ctx.fillRect(st.x - 16, st.y + 19, 32, 11);
        ctx.fillStyle = '#4ade80';
        ctx.fillText('MED', st.x, st.y + 24.5);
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

  private drawContainers(ctx: CanvasRenderingContext2D, snap: Snapshot): void {
    for (const c of snap.containers) {
      const w = c.kind === 'weapon' ? 46 : 38;
      const h = c.kind === 'weapon' ? 28 : 30;
      const x = c.x - w / 2;
      const y = c.y - h / 2;
      ctx.fillStyle = 'rgba(8, 10, 14, 0.45)';
      ctx.fillRect(x + 6, y + 7, w, h);

      if (c.opened) {
        // Pried-open empty crate: dark interior, splintered lid shoved aside
        ctx.fillStyle = '#3d2e20';
        ctx.fillRect(x, y, w, h);
        ctx.fillStyle = '#17120d';
        ctx.fillRect(x + 4, y + 4, w - 8, h - 8);
        ctx.strokeStyle = '#120d09';
        ctx.lineWidth = 1.8;
        ctx.strokeRect(x, y, w, h);
        ctx.save();
        ctx.translate(x + w + 2, y + h * 0.5);
        ctx.rotate(0.5);
        ctx.fillStyle = '#57412b';
        ctx.fillRect(-4, -h / 2, 8, h);
        ctx.strokeStyle = '#17110b';
        ctx.lineWidth = 1.4;
        ctx.strokeRect(-4, -h / 2, 8, h);
        ctx.restore();
        continue;
      }

      if (c.kind === 'weapon') {
        // Weathered olive military steel case with reinforcing ribs & metal latches
        ctx.fillStyle = '#374429';
        ctx.fillRect(x, y, w, h);
        ctx.fillStyle = '#475736';
        ctx.fillRect(x + 2, y + 2, w - 4, 5);
        ctx.fillStyle = 'rgba(12, 16, 10, 0.35)';
        ctx.fillRect(x + 6, y + 8, w - 12, 2);
        ctx.fillRect(x + 6, y + h - 10, w - 12, 2);
        ctx.strokeStyle = '#11160d';
        ctx.lineWidth = 2.2;
        ctx.strokeRect(x, y, w, h);
        ctx.fillStyle = '#9ca3af';
        ctx.fillRect(x + 7, y + h / 2 - 2.5, 5, 5);
        ctx.fillRect(x + w - 12, y + h / 2 - 2.5, 5, 5);
        ctx.fillStyle = '#d99a2b';
        ctx.fillRect(x + w / 2 - 8, y + h - 6, 16, 3);
      } else if (c.kind === 'med') {
        // Battered field med case
        ctx.fillStyle = '#b4b8b2';
        ctx.fillRect(x, y, w, h);
        ctx.fillStyle = '#cdd1cb';
        ctx.fillRect(x + 2, y + 2, w - 4, 4);
        ctx.fillStyle = '#272c32';
        ctx.fillRect(x + 5, y, 4, h);
        ctx.fillRect(x + w - 9, y, 4, h);
        ctx.fillStyle = '#b42323';
        ctx.fillRect(c.x - 3, c.y - 8, 6, 16);
        ctx.fillRect(c.x - 8, c.y - 3, 16, 6);
        ctx.strokeStyle = '#1a1f25';
        ctx.lineWidth = 2.2;
        ctx.strokeRect(x, y, w, h);
      } else {
        // Banded dark-wood survival supply crate
        ctx.fillStyle = '#6b5031';
        ctx.fillRect(x, y, w, h);
        ctx.strokeStyle = 'rgba(26, 18, 10, 0.65)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        for (let i = 1; i < 4; i++) {
          ctx.moveTo(x, y + (h * i) / 4);
          ctx.lineTo(x + w, y + (h * i) / 4);
        }
        ctx.stroke();
        // Iron strapping bands
        ctx.fillStyle = '#262b30';
        ctx.fillRect(x + 6, y, 4, h);
        ctx.fillRect(x + w - 10, y, 4, h);
        ctx.strokeStyle = '#1c130a';
        ctx.lineWidth = 2.2;
        ctx.strokeRect(x, y, w, h);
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
   * - Prep: overcast dusk edge vignette (~0.14-0.18) so outer scouting stays clear.
   * - Wave Siege: smoothly transitions into deep night (~0.58 W1-3, ~0.76 W4+ / Boss).
   * - Punches player manual-aim flashlight cones (~390 reach, 55 deg) + personal halos (~112),
   *   3 warm tungsten compound ceiling lamps (with damage/boss flicker), muzzle flashes & blasts.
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

    const targetDarkness =
      snap.phase === 'prep'
        ? 0.0
        : hasBoss || snap.wave >= 4
          ? 0.76
          : 0.58;

    const blend = 1 - Math.exp(-2.4 * dtSec);
    this.currentDarkness += (targetDarkness - this.currentDarkness) * blend;

    // 1. Overcast dusk / late-afternoon atmospheric edge vignette (always active in Prep, subtle in Wave)
    if (this.currentDarkness < 0.28) {
      const vigStrength = 0.16 * (1 - this.currentDarkness / 0.28);
      const cx = viewportW * 0.5;
      const cy = viewportH * 0.5;
      const outerR = Math.hypot(cx, cy);
      const vig = ctx.createRadialGradient(cx, cy, outerR * 0.42, cx, cy, outerR);
      vig.addColorStop(0, 'rgba(12, 16, 22, 0)');
      vig.addColorStop(1, `rgba(10, 14, 18, ${vigStrength.toFixed(3)})`);
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, viewportW, viewportH);
    }

    if (this.currentDarkness < 0.02) return;

    const scale = 0.32;
    const lw = Math.max(64, Math.round(viewportW * scale));
    const lh = Math.max(64, Math.round(viewportH * scale));
    if (this.lightCanvas.width !== lw || this.lightCanvas.height !== lh) {
      this.lightCanvas.width = lw;
      this.lightCanvas.height = lh;
    }

    lctx.globalCompositeOperation = 'source-over';
    lctx.clearRect(0, 0, lw, lh);
    lctx.fillStyle = `rgba(7, 10, 16, ${this.currentDarkness.toFixed(3)})`;
    lctx.fillRect(0, 0, lw, lh);

    lctx.globalCompositeOperation = 'destination-out';

    const cutoutCircle = (wx: number, wy: number, worldRadius: number, strength = 1.0) => {
      const sp = this.worldToScreen(wx, wy, viewportW, viewportH);
      const sx = sp.x * scale;
      const sy = sp.y * scale;
      const sr = worldRadius * this.zoom * scale;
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
    const lamps = COMPOUND_LAMPS[snap.mapId] ?? COMPOUND_LAMPS.safehouse;
    const flickerActive = this.lampFlickerTimer > 0 || hasBoss;
    const flickerWave = flickerActive
      ? 0.84 + 0.16 * Math.sin(nowMs * 0.043) * Math.cos(nowMs * 0.019)
      : 0.97 + 0.03 * Math.sin(nowMs * 0.004);

    for (let i = 0; i < lamps.length; i++) {
      const lamp = lamps[i];
      const f = i === 1 ? flickerWave : 0.92 + 0.08 * flickerWave;
      cutoutCircle(lamp.x, lamp.y, lamp.r * f, 0.82 * f);
    }

    // Living players: tight personal ambient halo (~112) + manual-aim flashlight cone (~390 reach, 55 deg)
    const halfConeRad = 0.48; // ~55 deg total spread
    for (const p of snap.players) {
      if (p.status === 'dead') continue;
      const pos = interpolator.getInterpolatedPlayerPos(p, localPlayerId, alpha);
      const aim = p.id === localPlayerId ? localAimAngle : interpolator.getInterpolatedPlayerAim(p);

      cutoutCircle(pos.x, pos.y, 112, 0.92);

      const sp = this.worldToScreen(pos.x, pos.y, viewportW, viewportH);
      const sx = sp.x * scale;
      const sy = sp.y * scale;
      const coneLen = 390 * this.zoom * scale;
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

    lctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(this.lightCanvas, 0, 0, viewportW, viewportH);

    // Subtle warm tungsten amber tint over compound lamp pools
    const tintStrength = Math.min(0.11, this.currentDarkness * 0.14) * flickerWave;
    if (tintStrength > 0.01) {
      for (const lamp of lamps) {
        const sp = this.worldToScreen(lamp.x, lamp.y, viewportW, viewportH);
        const sr = lamp.r * 0.85 * this.zoom;
        const warm = ctx.createRadialGradient(sp.x, sp.y, sr * 0.08, sp.x, sp.y, sr);
        warm.addColorStop(0, `rgba(255, 192, 102, ${tintStrength.toFixed(3)})`);
        warm.addColorStop(1, 'rgba(255, 192, 102, 0)');
        ctx.fillStyle = warm;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, sr, 0, Math.PI * 2);
        ctx.fill();
      }
    }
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
    const padX = isDesktop ? 34 : 28;
    const padTop = isDesktop ? 76 : viewportH < 480 ? 52 : 64;
    const padBottom = isDesktop ? 92 : viewportH < 480 ? 64 : 76;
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

  private drawMinimap(
    ctx: CanvasRenderingContext2D,
    viewportW: number,
    viewportH: number,
    snap: Snapshot,
    localPlayerId: string
  ): void {
    const compact = viewportH < 480;
    const isDesktop = viewportW >= 960 && viewportH >= 600;
    const mapW = isDesktop ? (viewportW >= 1600 ? 176 : 162) : compact ? 112 : 148;
    const mapH = Math.round((mapW * this.map.height) / this.map.width);
    const x0 = viewportW - mapW - (isDesktop ? 16 : 12);
    const y0 = isDesktop ? 66 : compact ? 48 : 56;
    const sx = mapW / this.map.width;
    const sy = mapH / this.map.height;

    ctx.save();
    ctx.fillStyle = 'rgba(14, 18, 23, 0.86)';
    ctx.fillRect(x0, y0, mapW, mapH);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.5)';
    ctx.lineWidth = 1.6;
    ctx.strokeRect(x0, y0, mapW, mapH);

    for (const z of this.map.zones) {
      if (z.kind === 'compound_floor') {
        ctx.fillStyle = 'rgba(245, 158, 11, 0.26)';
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
