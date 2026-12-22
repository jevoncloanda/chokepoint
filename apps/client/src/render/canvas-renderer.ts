import { PING_DURATION_MS, type TacticalPing } from '../tactical-ping';
import { edgeIndicator, type IndicatorInsets } from './edge-indicator';
import {
  CONTAINER_PROMPTS,
  DAWN_DURATION_SEC,
  DEFAULT_MAP,
  FRAG_BLAST_RADIUS,
  GENERATOR_WARNING_SEC,
  getActiveWeaponSlot,
  getMapById,
  getWeaponEffectiveReloadSec,
  getWorkbenchUpgradeCost,
  MARKSMAN_LOCK_SEC,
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
import { FloorPickupPainter } from './floor-pickups';
import {
  ambientLampFlicker,
  drawDamageVignette,
  drawExteriorNightParticles,
  drawFragTrajectory,
  drawHitMarker,
  drawLampDust,
  drawOrganicAcidGlobule,
  drawReloadArc,
  drawWindowUnit,
  drawWorldKillPop,
} from './effects';
import { drawConcertinaWire, drawDeployable, drawHingedDoor } from './fortification-art';
import type { SnapshotInterpolator } from './interp';
import { CHUNK_BLEED, CHUNK_SIZE, MapChunkCache } from './map-chunks';
import { drawNightWeather } from './night-weather';

/** 0 at the last kill of a survival wave, 1 when DAWN BREAKING hands over to Prep. */
function dawnProgress(snap: Snapshot): number {
  if (snap.phase !== 'wave' || !snap.dawnTimer) return 0;
  return Math.min(1, Math.max(0, 1 - snap.dawnTimer / DAWN_DURATION_SEC));
}

function mixRgb(a: readonly number[], b: readonly number[], t: number): string {
  return `${Math.round(a[0] + (b[0] - a[0]) * t)}, ${Math.round(a[1] + (b[1] - a[1]) * t)}, ${Math.round(a[2] + (b[2] - a[2]) * t)}`;
}

const NIGHT_TINT = [6, 9, 13] as const;
const PREDAWN_TINT = [30, 38, 52] as const;
const PREP_TINT = [14, 19, 18] as const;

/** Per-shot local screen shake (screen px) by weapon; total trauma is capped. */
const SHAKE_BY_WEAPON: Record<WeaponId, number> = {
  glock17: 1.2,
  mp5: 0.9,
  ak47: 1.8,
  m4a1: 1.4,
  vector: 0.75,
  aa12: 2.7,
  m870: 3.6,
  m24: 3.2,
  m249: 1.4,
  m82a1: 4.8,
  mk48: 1.8,
};
const CONTAINER_ART: Record<LootContainerKind, { w: number; h: number; corner: number; scale: number; body: string; dot: string }> = {
  weapon_case: { w: 60, h: 23, corner: 3, scale: 0.84, body: '#46533b', dot: '#d77852' },
  med_cabinet: { w: 31, h: 42, corner: 2, scale: 0.78, body: '#b5b4a2', dot: '#69b48b' },
  patrol_trunk: { w: 56, h: 29, corner: 8, scale: 0.9, body: '#394a50', dot: '#a3a58b' },
  tool_cache: { w: 42, h: 34, corner: 2, scale: 0.8, body: '#844c3e', dot: '#d3a358' },
  supply_crate: { w: 36, h: 36, corner: 1, scale: 0.83, body: '#71563a', dot: '#e5b968' },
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

type ParticleMaterial = SurfaceMaterial | 'acid' | 'glass';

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
  material: ParticleMaterial;
}

const MAX_PARTICLES = 160;
const MAX_KILL_POPS = 6;

interface KillPopFx {
  active: boolean;
  x: number;
  y: number;
  age: number;
  maxAge: number;
  heavy: boolean;
}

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
  private headerBottom = 0;
  private dockTop = Infinity;
  private shake = 0;
  private shakeEnabled = true;
  private shakeX = 0;
  private shakeY = 0;
  private dpr = 1;
  private localPlayerId = '';
  private actors = new ActorPainter();
  private decals = new DecalPool();
  private readonly floorPickups = new FloorPickupPainter();
  private acidLast = new Map<string, { x: number; y: number }>();
  private acidSeen = new Set<string>();
  private acidDropTimer = 0;
  private eventBatch = 0;
  private camFrameMs = -1;
  private offX = 0;
  private offY = 0;
  private lastShotKey = '';
  private readonly doorAngles = new Map<string, number>();
  private readonly impactShudder = new Map<string, number>();

  // Smooth Day-Prep <-> Night-Siege lighting transition & lamp damage flicker
  private currentDarkness = 0;
  private outageSince = -1;
  private exteriorMist = 0;
  private lampFlickerTimer = 0;
  private generatorWarningUntil = 0;
  private generatorDamageUntil = 0;
  private readonly breaches: Array<{ x: number; y: number; until: number }> = [];
  private readonly stirs: Array<{ x: number; y: number; until: number }> = [];
  private readonly tacticalPings: Array<TacticalPing & { since: number }> = [];
  private indicatorInsets: IndicatorInsets = { left: 10, right: 10, top: 50, bottom: 54 };
  private cursorScreenX = 0;
  private cursorScreenY = 0;
  private cursorActive = false;
  private fragPreview: { sx: number; sy: number; tx: number; ty: number; cancelled: boolean } | null = null;

  private tracers: TracerFx[] = [];
  private explosions: ExplosionFx[] = [];
  private texts: FloatingTextFx[] = [];
  private particles: ImpactParticle[] = [];
  private particleCursor = 0;
  private killPops: KillPopFx[] = [];
  private killPopCursor = 0;
  private damagePulse = 0;
  private hitMarkerTimer = 0;
  private hitMarkerMax = 0.14;
  private hitMarkerKind: 'hit' | 'kill' | 'heavy' = 'hit';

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
    for (let i = 0; i < MAX_KILL_POPS; i++) {
      this.killPops.push({ active: false, x: 0, y: 0, age: 0, maxAge: 0.22, heavy: false });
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
    this.camX = nextMap.playerSpawns[0].x;
    this.camY = nextMap.playerSpawns[0].y;
    this.doorAngles.clear();
    this.impactShudder.clear();
    this.clearTacticalMarkers();
    this.generatorWarningUntil = 0;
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
    material: ParticleMaterial,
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
          : material === 'glass'
            ? 85 + ((k * 53) % 105)
            : material === 'acid'
              ? 38 + ((k * 23) % 58)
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
      } else if (material === 'glass') {
        p.size = 3.2;
        p.maxAge = 0.36;
        p.color = k % 2 === 0 ? '#d8f1f5' : '#96c8d2';
      } else if (material === 'acid') {
        p.size = k % 3 === 0 ? 3.8 : 2.2;
        p.maxAge = k % 3 === 0 ? 0.52 : 0.34;
        p.color = k % 3 === 0 ? 'rgba(182, 232, 75, 0.55)' : k % 2 === 0 ? '#b6e84b' : '#4d8b28';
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

  setIndicatorInsets(insets: IndicatorInsets): void {
    this.indicatorInsets = insets;
  }

  pushTacticalPing(ping: TacticalPing, since: number): void {
    if (this.tacticalPings.length >= 24) this.tacticalPings.shift();
    this.tacticalPings.push({ ...ping, since });
  }

  clearTacticalMarkers(): void {
    this.generatorDamageUntil = 0;
    this.breaches.length = 0;
    this.tacticalPings.length = 0;
  }

  private drawTacticalPings(ctx: CanvasRenderingContext2D, nowMs: number): void {
    while (this.tacticalPings[0] && nowMs - this.tacticalPings[0].since >= PING_DURATION_MS) this.tacticalPings.shift();
    for (const ping of this.tacticalPings) {
      const elapsed = Math.max(0, nowMs - ping.since);
      const pos = this.projectInteractTarget(ping.x, ping.y);
      ctx.save();
      ctx.translate(pos.x, pos.y);
      ctx.globalAlpha = Math.min(1, (PING_DURATION_MS - elapsed) / 350);
      ctx.strokeStyle = '#101210';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(0, 0, 15 + 8 * (1 + Math.sin(elapsed * 0.008)) / 2, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = '#9eece1';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.font = 'bold 11px monospace';
      ctx.textAlign = 'center';
      const width = ctx.measureText(ping.kind).width + 14;
      ctx.fillStyle = '#101210';
      ctx.fillRect(-width / 2, -42, width, 16);
      ctx.fillStyle = '#9eece1';
      ctx.fillText(ping.kind, 0, -30);
      ctx.restore();
    }
  }

  pushEvents(events: readonly SimEvent[]): void {
    this.eventBatch += 1;
    for (const ev of events) {
      if (ev.type === 'zombie_breach') {
        if (this.breaches.length >= 16) this.breaches.shift();
        this.breaches.push({ x: ev.x, y: ev.y, until: performance.now() + 3000 });
      } else if (ev.type === 'night_stir') {
        // Faint directional hint toward the next pulse's treeline.
        if (this.stirs.length >= 4) this.stirs.shift();
        this.stirs.push({ x: ev.x, y: ev.y, until: performance.now() + 1800 });
      } else if (ev.type === 'generator_damaged') {
        this.generatorDamageUntil = performance.now() + 1100;
      }
      if (ev.type === 'generator_warning') {
        this.generatorWarningUntil = performance.now() + GENERATOR_WARNING_SEC * 1000;
      } else if (ev.type === 'generator_repaired') {
        this.generatorWarningUntil = 0;
        this.generatorDamageUntil = 0;
      } else if (ev.type === 'shot') {
        const dur = ev.weaponId === 'm82a1' ? 0.24 : ev.weaponId === 'm24' ? 0.17 : ev.weaponId === 'm870' || ev.weaponId === 'aa12' ? 0.11 : 0.095;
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
        if (ev.playerId === this.localPlayerId && ev.hitEnemy && (this.hitMarkerTimer <= 0 || this.hitMarkerKind === 'hit')) {
          this.hitMarkerTimer = 0.14;
          this.hitMarkerMax = 0.14;
          this.hitMarkerKind = 'hit';
        }
      } else if (ev.type === 'enemy_hit') {
        this.actors.onEnemyHit(ev.enemyId);
      } else if (ev.type === 'enemy_killed') {
        const heavy = ev.kind !== 'swarmer' && ev.kind !== 'spitter';
        this.decals.add('blood', ev.x, ev.y, (ev.x * 0.37 + ev.y * 0.11) % (Math.PI * 2), ev.kind === 'brute' || ev.kind === 'juggernaut' || ev.kind === 'breacher' ? 1.5 : 1);
        if (ev.killerId === this.localPlayerId) {
          this.hitMarkerTimer = heavy ? 0.24 : 0.18;
          this.hitMarkerMax = this.hitMarkerTimer;
          this.hitMarkerKind = heavy ? 'heavy' : 'kill';
          const kp = this.killPops[this.killPopCursor];
          this.killPopCursor = (this.killPopCursor + 1) % MAX_KILL_POPS;
          kp.active = true;
          kp.x = ev.x;
          kp.y = ev.y;
          kp.age = 0;
          kp.maxAge = heavy ? 0.28 : 0.2;
          kp.heavy = heavy;
        }
      } else if (ev.type === 'player_hit') {
        this.decals.add('blood', ev.x, ev.y, ev.x % 6.28, 0.55);
        if (ev.playerId === this.localPlayerId) {
          this.addShake(2.4);
          this.damagePulse = Math.min(1, this.damagePulse + 0.55 + Math.min(0.45, ev.damage / 45));
        }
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
        this.spawnParticles(ev.x, ev.y, ev.tier > 1 ? 'metal' : 'wood', 9, -Math.PI / 2);
        this.texts.push({
          x: ev.x,
          y: ev.y - 14,
          text: ev.tier === 3 ? 'SPIKED BULKHEAD' : ev.tier === 2 ? 'STEEL PLATING' : 'FORTIFIED',
          color: '#fbbf24',
          age: 0,
          maxAge: 0.75,
        });
      } else if (ev.type === 'barricade_damaged') {
        this.impactShudder.set(ev.barricadeId, 1);
        this.spawnParticles(ev.x, ev.y, ev.tier > 1 ? 'metal' : 'wood', 5, 0);
        this.lampFlickerTimer = Math.max(this.lampFlickerTimer, 0.75);
      } else if (ev.type === 'barricade_broken') {
        this.impactShudder.set(ev.barricadeId, 1);
        this.spawnParticles(ev.x, ev.y, ev.tier > 1 ? 'metal' : 'wood', 12, 0);
        this.lampFlickerTimer = Math.max(this.lampFlickerTimer, 1.4);
      } else if (ev.type === 'trap_sprung') {
        this.spawnParticles(ev.x, ev.y, 'metal', 9, -Math.PI / 2);
      } else if (ev.type === 'sandbag_hit') {
        this.spawnParticles(ev.x, ev.y, 'wall', ev.broken ? 10 : 4, 0);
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
        this.impactShudder.set(ev.doorId, 0.7);
        this.spawnParticles(ev.x, ev.y, 'wood', 4, 0);
      } else if (ev.type === 'door_damaged') {
        this.impactShudder.set(ev.doorId, 1);
        this.spawnParticles(ev.x, ev.y, 'wood', 6, 0);
      } else if (ev.type === 'door_broken') {
        this.impactShudder.set(ev.doorId, 1);
        this.spawnParticles(ev.x, ev.y, 'wood', 11, 0);
      } else if (ev.type === 'door_toggled') {
        this.impactShudder.set(ev.doorId, 0.35);
      } else if (ev.type === 'window_shattered') {
        this.impactShudder.set(ev.windowId, 0.9);
        this.spawnParticles(ev.x, ev.y, 'glass', 11, 0);
        this.decals.add('glass', ev.x - 10, ev.y + 4, (ev.x * 0.13) % 6.28, 0.9);
        this.decals.add('glass', ev.x + 12, ev.y - 5, (ev.y * 0.19) % 6.28, 0.8);
      } else if (ev.type === 'window_barricaded') {
        this.spawnParticles(ev.x, ev.y, ev.tier === 2 ? 'metal' : 'wood', 9, -Math.PI / 2);
        this.texts.push({
          x: ev.x,
          y: ev.y - 14,
          text: ev.tier === 2 ? 'STEEL BARS' : 'BOARDED',
          color: '#fbbf24',
          age: 0,
          maxAge: 0.75,
        });
      } else if (ev.type === 'window_damaged') {
        this.impactShudder.set(ev.windowId, 1);
        this.spawnParticles(ev.x, ev.y, ev.tier === 2 ? 'metal' : 'wood', 6, 0);
      } else if (ev.type === 'window_broken') {
        this.impactShudder.set(ev.windowId, 1);
        this.spawnParticles(ev.x, ev.y, ev.tier === 2 ? 'metal' : 'wood', 12, 0);
      } else if (ev.type === 'acid_splat') {
        this.decals.add('acid', ev.x, ev.y, (ev.x * 0.23 + ev.y * 0.17) % 6.28, 1.05);
        this.spawnParticles(ev.x, ev.y, 'acid', 7, 0);
        // Remove matching tracked projectile so trackAcidSplats does not double-decal
        for (const [id, pos] of this.acidLast) {
          if (Math.hypot(pos.x - ev.x, pos.y - ev.y) < 42) {
            this.acidLast.delete(id);
            break;
          }
        }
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

  setFragPreview(preview: { sx: number; sy: number; tx: number; ty: number; cancelled: boolean } | null): void {
    this.fragPreview = preview;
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

  setCameraBand(headerBottom: number, dockTop: number): void {
    this.headerBottom = headerBottom;
    this.dockTop = dockTop > 0 ? dockTop : Infinity;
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
    let playerX: number | undefined;
    let playerY: number | undefined;
    const worldViewW = viewportW / this.zoom;
    const worldViewH = viewportH / this.zoom;
    if (snap) {
      const local = snap.players.find((p) => p.id === localPlayerId) ?? snap.players[0];
      if (local) {
        const lp = interpolator.getInterpolatedPlayerPos(local, localPlayerId);
        playerX = lp.x;
        playerY = lp.y;
        const k = 1 - Math.exp(-8 * dtSec);
        const limitX = Math.min(205, worldViewW * 0.24);
        const verticalScale = Math.min(1, worldViewH * 0.20 / 205);
        const targetX = Math.max(-limitX, Math.min(limitX, this.targetLeadX));
        this.leadX += (targetX - this.leadX) * k;
        this.leadY += (this.targetLeadY * verticalScale - this.leadY) * k;
        this.camX = lp.x + this.leadX;
        this.camY = lp.y + this.leadY;
      }
    }
    const halfW = Math.min(this.map.width / 2, worldViewW / 2);
    const halfH = Math.min(this.map.height / 2, worldViewH / 2);
    this.camX = Math.max(halfW, Math.min(this.map.width - halfW, this.camX));
    this.camY = Math.max(halfH, Math.min(this.map.height - halfH, this.camY));
    if (playerX !== undefined && playerY !== undefined) {
      // Keep space for the Operator sprite, pixel snapping, and the later recoil offset.
      const pad = 24 + MAX_SHAKE_PX + 1;
      const minY = Math.max(this.headerBottom + pad, Math.min(104, viewportH * 0.265));
      const maxY = Math.min(this.dockTop - pad, viewportH - Math.min(122, viewportH * 0.315));
      const top = minY < maxY ? minY : viewportH / 2;
      const bottom = minY < maxY ? maxY : top;
      this.camY = Math.max(playerY + (viewportH / 2 - bottom) / this.zoom,
        Math.min(playerY + (viewportH / 2 - top) / this.zoom, this.camY));
      const horizontalPad = Math.min(pad, viewportW / 2);
      const maxOffsetX = (viewportW / 2 - horizontalPad) / this.zoom;
      this.camX = Math.max(playerX - maxOffsetX, Math.min(playerX + maxOffsetX, this.camX));
    }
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

    for (let i = 0; i < MAX_KILL_POPS; i++) {
      const kp = this.killPops[i];
      if (!kp.active) continue;
      kp.age += dtSec;
      if (kp.age >= kp.maxAge) kp.active = false;
    }
    if (this.damagePulse > 0) this.damagePulse = Math.max(0, this.damagePulse - dtSec * 2.6);
    if (this.hitMarkerTimer > 0) this.hitMarkerTimer = Math.max(0, this.hitMarkerTimer - dtSec);

    this.localPlayerId = localPlayerId;
    this.updateCamera(viewportW, viewportH, snap, interpolator, localPlayerId, nowMs, dtSec);
    const alpha = interpolator.getRenderAlpha(nowMs);
    this.actors.update(dtSec);
    this.decals.update(dtSec);
    if (this.lampFlickerTimer > 0) this.lampFlickerTimer = Math.max(0, this.lampFlickerTimer - dtSec);
    for (const [id, v] of this.impactShudder) {
      const next = v - dtSec * 3.8;
      if (next <= 0) this.impactShudder.delete(id);
      else this.impactShudder.set(id, next);
    }

    // Emit 2-3 tiny pooled trailing acid droplets off flying Spitter bile globules
    if (snap) {
      this.acidDropTimer += dtSec;
      if (this.acidDropTimer >= 0.055) {
        this.acidDropTimer = 0;
        for (const pr of snap.projectiles) {
          if (pr.kind !== 'acid') continue;
          const back = Math.atan2(-pr.vy, -pr.vx);
          this.spawnParticles(
            pr.x + Math.cos(back) * (pr.radius * 1.15),
            pr.y + Math.sin(back) * (pr.radius * 1.15),
            'acid',
            2,
            back,
          );
        }
      }
    }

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
      this.drawTraps(ctx, snap, halfW, halfH);
      this.drawWorklamps(ctx, snap);
      this.drawDoors(ctx, snap, dtSec);
      this.drawWorkbenchOverlay(ctx, snap);
      this.drawGenerator(ctx, snap, nowMs);
      this.drawContainers(ctx, snap, localPlayerId, halfW, halfH);
      this.drawDrops(ctx, snap, halfW, halfH, nowMs);
      this.actors.drawEnemies(ctx, snap, interpolator, dtSec, nowMs);
      this.actors.drawPlayers(ctx, snap, interpolator, localPlayerId, localAimAngle);
      this.drawProjectiles(ctx, snap, nowMs);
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

      // Night particles and weather lift halfway through the dawn fade.
      const nightFx = snap.phase === 'wave' && dawnProgress(snap) < 0.5;
      if (nightFx) {
        ctx.save();
        ctx.translate(screenX, screenY);
        ctx.scale(this.zoom, this.zoom);
        drawExteriorNightParticles(ctx, this.map, left, top, right, bottom, nowMs);
        ctx.restore();
      }

      if (nightFx && snap.nightTwist && snap.nightTwist !== 'power_outage') {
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
      this.drawTrainingMarkers(ctx, snap);
      this.drawEnemyTelegraphs(ctx, snap, interpolator, alpha, nowMs);
      this.drawBomberBeacons(ctx, snap, interpolator, alpha, nowMs);
      this.actors.drawSpitterGlows(ctx, snap, interpolator, nowMs);
      this.drawGeneratorBeacon(ctx, snap, nowMs);
      this.actors.drawEnemyHealthBars(ctx, snap, interpolator);
      this.actors.drawNameplates(ctx, snap);
      for (let i = 0; i < MAX_KILL_POPS; i++) {
        const kp = this.killPops[i];
        if (kp.active) drawWorldKillPop(ctx, kp.x, kp.y, kp.age / kp.maxAge, kp.heavy);
      }
      this.drawFloatingTexts(ctx);
      if (this.fragPreview) {
        drawFragTrajectory(
          ctx,
          this.fragPreview.sx,
          this.fragPreview.sy,
          this.fragPreview.tx,
          this.fragPreview.ty,
          FRAG_BLAST_RADIUS,
          this.fragPreview.cancelled,
        );
      }
      this.drawAimSightline(ctx, snap, interpolator, localPlayerId, localAimAngle);
      this.actors.prune(snap);
      ctx.restore();

      // 4. Screen-space damage vignette, reticle + reload arc, backed directional chevrons & minimap
      const localPl = snap.players.find((p) => p.id === localPlayerId);
      const lowHpHeartbeat = localPl && (localPl.status === 'downed' || (localPl.status === 'alive' && localPl.hp / localPl.maxHp <= 0.3))
        ? 0.24 + 0.16 * (0.5 + 0.5 * Math.sin(nowMs * 0.0075))
        : 0;
      const vignetteIntensity = Math.min(1, Math.max(this.damagePulse, lowHpHeartbeat));
      if (vignetteIntensity > 0.01) {
        drawDamageVignette(ctx, viewportW, viewportH, vignetteIntensity);
      }
      this.drawAimReticle(ctx, snap, interpolator, localPlayerId, localAimAngle);
      this.drawTacticalPings(ctx, nowMs);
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

  private drawTraps(ctx: CanvasRenderingContext2D, snap: Snapshot, halfW: number, halfH: number): void {
    for (const tr of snap.traps) {
      if (Math.abs(tr.x - this.camX) > halfW + 90 || Math.abs(tr.y - this.camY) > halfH + 90) continue;
      if (tr.kind !== 'wire' && tr.kind !== 'barrel') {
        if (tr.built || Math.hypot(tr.x - this.camX, tr.y - this.camY) < 185) drawDeployable(ctx, tr);
        continue;
      }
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
        drawConcertinaWire(ctx, tr.x, tr.y, tr.radius);
      } else {
        const radius = tr.radius * 0.76;
        ctx.fillStyle = 'rgba(8, 10, 14, 0.44)';
        ctx.beginPath();
        ctx.ellipse(tr.x + 4, tr.y + 5, radius, radius * 0.87, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#672820';
        ctx.beginPath();
        ctx.arc(tr.x, tr.y, radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#260d0a';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.strokeStyle = '#a15c38';
        ctx.beginPath();
        ctx.arc(tr.x, tr.y, radius - 2.8, Math.PI * 1.05, Math.PI * 1.78);
        ctx.stroke();
        ctx.fillStyle = '#ad914b';
        ctx.fillRect(tr.x - 5, tr.y - 1, 10, 3);
        ctx.fillStyle = '#232827';
        ctx.fillRect(tr.x + radius * 0.35, tr.y - radius * 0.4, 3, 3);
      }
    }
  }

  private drawDoors(ctx: CanvasRenderingContext2D, snap: Snapshot, dtSec: number): void {
    const bounds = this.map.compoundBounds;
    const outerMaterial = this.map.id === 'safehouse' ? 'wood' : 'steel';
    const swing = Math.PI * 0.48;
    const easing = 1 - Math.exp(-15 * dtSec);
    for (const door of snap.barricades) {
      if (door.interior && door.hp <= 0) continue;
      let direction = door.orientation === 'h'
        ? Math.sign(door.y - (bounds.y + bounds.h / 2))
        : Math.sign(bounds.x + bounds.w / 2 - door.x);
      if (door.interior && door.doorOpen) {
        for (const leaf of snap.interiorDoors) {
          if (leaf.id !== door.id) continue;
          direction = leaf.orientation === 'h' ? leaf.swingDir : -leaf.swingDir;
          break;
        }
      }
      const target = door.doorOpen === false ? 0 : (direction || 1) * swing;
      const angle = this.easeDoor(door.id, target, easing);
      const shudder = this.impactShudder.get(door.id) ?? 0;
      const jitter = shudder > 0 ? Math.sin(shudder * 76) * shudder * 2.8 : 0;
      if (jitter !== 0) {
        ctx.save();
        ctx.translate(door.orientation === 'h' ? 0 : jitter, door.orientation === 'h' ? jitter : 0);
      }
      drawHingedDoor(ctx, door, angle, door.interior ? 'wood' : outerMaterial,
        door.hp > 0 ? 1 - door.hp / door.maxHp : 0, door.hp > 0, false, door.tier);
      if (jitter !== 0) ctx.restore();
    }
    for (const door of snap.interiorDoors) {
      let reinforced = false;
      for (const barricade of snap.barricades) {
        if (barricade.interior && barricade.id === door.id && barricade.hp > 0) {
          reinforced = true;
          break;
        }
      }
      if (reinforced) continue;
      const direction = door.orientation === 'h' ? door.swingDir : -door.swingDir;
      const angle = this.easeDoor(door.id, door.status === 'open' ? direction * swing : 0, easing);
      const shudder = this.impactShudder.get(door.id) ?? 0;
      const jitter = shudder > 0 ? Math.sin(shudder * 76) * shudder * 2.6 : 0;
      if (jitter !== 0) {
        ctx.save();
        ctx.translate(door.orientation === 'h' ? 0 : jitter, door.orientation === 'h' ? jitter : 0);
      }
      drawHingedDoor(ctx, door, angle, 'wood', 1 - door.hp / door.maxHp, false, door.status === 'broken');
      if (jitter !== 0) ctx.restore();
    }
    for (const win of snap.windows ?? []) {
      drawWindowUnit(ctx, win, this.impactShudder.get(win.id) ?? 0, outerMaterial);
    }
  }

  private easeDoor(id: string, target: number, easing: number): number {
    const current = this.doorAngles.get(id) ?? target;
    const angle = Math.abs(target - current) < 0.002 ? target : current + (target - current) * easing;
    this.doorAngles.set(id, angle);
    return angle;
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

  /**
   * Compound Generator: olive steel housing, finned motor, soot-stained exhaust and control panel.
   * Online it idles with a faint vibration; stalled it sits dark with intermittent sparks.
   */
  private drawGenerator(ctx: CanvasRenderingContext2D, snap: Snapshot, nowMs: number): void {
    const g = snap.generator;
    if (!g) return;
    const online = g.online;
    const jitter = online ? Math.sin(nowMs * 0.09) * 0.45 : 0;
    const x = g.x + jitter;
    const y = g.y;
    const { w, h } = g;

    // Skid frame + body
    ctx.fillStyle = '#1b1d1a';
    ctx.fillRect(x - 2, y + h - 6, w + 4, 8);
    ctx.fillStyle = online ? '#4a5236' : '#3b3f30';
    ctx.fillRect(x, y, w, h - 2);
    ctx.fillStyle = 'rgba(214, 220, 190, 0.12)';
    ctx.fillRect(x + 2, y + 2, w - 4, 3);
    ctx.fillStyle = 'rgba(8, 10, 8, 0.32)';
    ctx.fillRect(x + 2, y + h - 9, w - 4, 4);

    // Motor housing with cooling fins (left two thirds)
    const mw = w * 0.58;
    ctx.fillStyle = '#2a2e26';
    ctx.fillRect(x + 5, y + 7, mw, h - 16);
    ctx.fillStyle = '#5b6347';
    for (let fx = x + 8; fx < x + 5 + mw - 2; fx += 5) ctx.fillRect(fx, y + 9, 2, h - 20);

    // Exhaust pipe with soot stain
    ctx.fillStyle = 'rgba(12, 12, 10, 0.5)';
    ctx.beginPath();
    ctx.ellipse(x + w - 8, y - 4, 9, 5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#232521';
    ctx.fillRect(x + w - 12, y - 6, 8, 14);
    ctx.fillStyle = '#0c0d0c';
    ctx.fillRect(x + w - 11, y - 6, 6, 3);

    // Control panel, fuel cap and the power LED
    const px = x + mw + 9;
    ctx.fillStyle = '#1d201c';
    ctx.fillRect(px, y + 9, w - mw - 15, h - 20);
    ctx.fillStyle = '#8a7b45';
    ctx.beginPath();
    ctx.arc(px + 5, y + h - 15, 3, 0, Math.PI * 2);
    ctx.fill();
    const pulse = 0.55 + 0.45 * Math.sin(nowMs * 0.006);
    ctx.fillStyle = online ? (pulse > 0.5 ? '#fbbf24' : '#b7791f') : (Math.floor(nowMs / 260) % 2 ? '#ef4444' : '#3f1212');
    ctx.fillRect(px + 3, y + 12, 5, 4);

    ctx.strokeStyle = '#0e100e';
    ctx.lineWidth = 2;
    ctx.strokeRect(x + 1, y + 1, w - 2, h - 4);

    // Stalled: occasional sparks off the motor
    if (!online && Math.floor(nowMs / 90) % 9 === 0) {
      ctx.strokeStyle = '#fde68a';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      const sx = x + 10 + ((nowMs * 0.37) % (mw - 8));
      ctx.moveTo(sx, y + 6);
      ctx.lineTo(sx + 5, y - 3);
      ctx.moveTo(sx + 2, y + 6);
      ctx.lineTo(sx - 4, y - 1);
      ctx.stroke();
    }

    // Damage bar when hurt
    if (g.hp < g.maxHp) {
      const pct = Math.max(0, g.hp / g.maxHp);
      ctx.fillStyle = 'rgba(10, 12, 14, 0.88)';
      ctx.fillRect(x - 1, y - 14, w + 2, 5);
      ctx.fillStyle = pct < 0.40 ? '#ef4444' : pct < 0.75 ? '#fbbf24' : '#a3b98c';
      ctx.fillRect(x, y - 13, w * pct, 3);
    }
  }

  /** The generator's LED drawn above the darkness so the house's power state reads at night. */
  private drawGeneratorBeacon(ctx: CanvasRenderingContext2D, snap: Snapshot, nowMs: number): void {
    const g = snap.generator;
    if (!g || snap.phase !== 'wave') return;
    if (nowMs < this.generatorWarningUntil) {
      ctx.save();
      ctx.globalAlpha = 0.55 + 0.4 * Math.sin(nowMs * 0.016);
      ctx.strokeStyle = g.hp / g.maxHp < 0.40 ? '#ff7060' : '#ffd070';
      ctx.lineWidth = 3;
      ctx.strokeRect(g.x - 4, g.y - 4, g.w + 8, g.h + 8);
      ctx.restore();
    }
    const lx = g.x + g.w * 0.58 + 14.5;
    const ly = g.y + 14;
    const pulse = 0.5 + 0.5 * Math.sin(nowMs * 0.006);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = g.online ? 0.22 + 0.2 * pulse : (Math.floor(nowMs / 260) % 2 ? 0.45 : 0.06);
    ctx.fillStyle = g.online ? '#f59e0b' : '#ef4444';
    ctx.beginPath();
    ctx.arc(lx, ly, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private drawTrainingMarkers(ctx: CanvasRenderingContext2D, snap: Snapshot): void {
    const training = this.map.training;
    if (!training || snap.phase !== 'prep') return;
    ctx.save();
    ctx.strokeStyle = '#e4b866';
    ctx.fillStyle = '#d1a45326';
    ctx.lineWidth = 2;
    ctx.setLineDash([7, 5]);
    if (snap.tutorialStep === 0) {
      const { x, y, radius } = training.moveZone;
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else if (snap.tutorialStep === 1) {
      for (const container of snap.containers) {
        if (container.opened) continue;
        ctx.strokeRect(container.x - 30, container.y - 22, 60, 44);
      }
      for (const drop of snap.drops) {
        if (drop.kind !== 'weapon' && drop.kind !== 'salvage') continue;
        ctx.strokeRect(drop.x - 17, drop.y - 13, 34, 26);
      }
    } else if (snap.tutorialStep === 2) {
      const door = snap.barricades.find((b) => b.id === training.barricadeId);
      if (door) ctx.strokeRect(door.x - 5, door.y - 5, door.w + 10, door.h + 10);
    }
    ctx.restore();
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
      const w = art.w;
      const h = art.h;
      const x = c.x - (w * art.scale) / 2;
      const y = c.y - (h * art.scale) / 2;
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(art.scale, art.scale);

      // Grounded drop shadow
      ctx.fillStyle = 'rgba(8, 10, 12, 0.52)';
      ctx.beginPath();
      ctx.roundRect(5, 6, w, h, art.corner);
      ctx.fill();

      // Main crate body shell with crisp dark ink outline
      ctx.fillStyle = art.body;
      ctx.strokeStyle = '#121412';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.roundRect(0, 0, w, h, art.corner);
      ctx.fill();
      ctx.stroke();

      if (c.opened) {
        // Recessed interior cavity with visible floor planks / foam tray & inner lip shading
        ctx.fillStyle = '#161512';
        ctx.fillRect(4, 4, w - 8, h - 8);
        // Inner wall depth shading (top-left darker shadow inside cavity)
        ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
        ctx.fillRect(4, 4, w - 8, 4);
        ctx.fillRect(4, 4, 4, h - 8);

        if (c.kind === 'supply_crate') {
          // Visible wooden interior floorboards + wood shavings
          ctx.fillStyle = '#382a1c';
          ctx.fillRect(6, 7, w - 12, h - 13);
          ctx.fillStyle = '#1b140d';
          for (let py = 12; py < h - 7; py += 6) ctx.fillRect(6, py, w - 12, 1.2);
          ctx.fillStyle = '#8b6f47';
          ctx.fillRect(10, 14, 7, 2);
          ctx.fillRect(w - 19, h - 12, 6, 2);
        } else if (c.kind === 'weapon_case') {
          // Charcoal cut-foam rifle silhouette insert inside opened hard case
          ctx.fillStyle = '#242724';
          ctx.fillRect(6, 6, w - 12, h - 12);
          ctx.fillStyle = '#121412';
          ctx.fillRect(10, 9, w - 22, 5);
          ctx.fillRect(18, 13, 8, 4);
        } else if (c.kind === 'med_cabinet') {
          // Divided steel interior tray with empty vial slots
          ctx.fillStyle = '#3a4240';
          ctx.fillRect(6, 7, w - 12, h - 13);
          ctx.fillStyle = '#1c2220';
          ctx.fillRect(6, h * 0.5, w - 12, 2);
          ctx.fillStyle = '#b4b2a4';
          ctx.fillRect(8, 10, 5, 4);
        } else if (c.kind === 'tool_cache') {
          // Empty steel tool tray dividers
          ctx.fillStyle = '#382621';
          ctx.fillRect(6, 7, w - 12, h - 13);
          ctx.fillStyle = '#181412';
          ctx.fillRect(6, 15, w - 12, 2);
          ctx.fillRect(w * 0.5, 7, 2, 8);
        } else {
          // Patrol trunk carpeted interior well + spare tire outline
          ctx.fillStyle = '#252b2e';
          ctx.fillRect(6, 7, w - 12, h - 13);
          ctx.strokeStyle = '#141718';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(w * 0.5, h * 0.52, Math.min(w, h) * 0.28, 0, Math.PI * 2);
          ctx.stroke();
        }

        // Inner rim bevel around open mouth
        ctx.strokeStyle = '#101210';
        ctx.lineWidth = 1.4;
        ctx.strokeRect(4, 4, w - 8, h - 8);

        // Hinged lid folded back cleanly along the top edge (anchored by 2 brass/iron hinges)
        const lidH = Math.max(8, Math.min(13, h * 0.36));
        ctx.fillStyle = 'rgba(8, 10, 12, 0.42)';
        ctx.fillRect(3, -lidH - 1, w - 2, lidH + 2);

        ctx.fillStyle = art.body;
        ctx.fillRect(1, -lidH - 2, w - 2, lidH);
        // Underside rim shadow of flipped lid
        ctx.fillStyle = 'rgba(12, 14, 12, 0.38)';
        ctx.fillRect(3, -lidH, w - 6, lidH - 4);
        // Top highlight edge of flipped lid
        ctx.fillStyle = 'rgba(220, 214, 195, 0.2)';
        ctx.fillRect(2, -lidH - 1, w - 4, 2);
        ctx.strokeStyle = '#121412';
        ctx.lineWidth = 1.8;
        ctx.strokeRect(1, -lidH - 2, w - 2, lidH);

        // Twin iron/brass hinge knuckles connecting lid to crate body
        ctx.fillStyle = '#8b8572';
        ctx.fillRect(7, -3.5, 6, 5);
        ctx.fillRect(w - 13, -3.5, 6, 5);
        ctx.strokeStyle = '#121412';
        ctx.lineWidth = 1.1;
        ctx.strokeRect(7, -3.5, 6, 5);
        ctx.strokeRect(w - 13, -3.5, 6, 5);

        ctx.restore();
        continue;
      }

      // Closed container: top-left bevel highlight + bottom-right shade
      ctx.fillStyle = 'rgba(228, 220, 196, 0.2)';
      ctx.fillRect(3, 2.5, w - 6, 2.5);
      ctx.fillRect(2.5, 3, 2.5, h - 6);
      ctx.fillStyle = 'rgba(10, 12, 12, 0.32)';
      ctx.fillRect(3, h - 4.5, w - 6, 2.5);
      ctx.fillRect(w - 4.5, 3, 2.5, h - 6);

      switch (c.kind) {
        case 'weapon_case':
          // Molded tactical Pelican-style ribs + recessed latch clasps + front carry handle
          ctx.fillStyle = 'rgba(16, 22, 14, 0.42)';
          for (let rx = 12; rx <= w - 14; rx += 9) ctx.fillRect(rx, 4, 3, h - 8);
          ctx.fillStyle = 'rgba(182, 194, 165, 0.16)';
          for (let rx = 15; rx <= w - 14; rx += 9) ctx.fillRect(rx, 4, 1.5, h - 8);
          // Corner bumper pads
          ctx.fillStyle = '#252b22';
          ctx.fillRect(1, 1, 6, 6);
          ctx.fillRect(w - 7, 1, 6, 6);
          ctx.fillRect(1, h - 7, 6, 6);
          ctx.fillRect(w - 7, h - 7, 6, 6);
          // Twin metal clamp latches + center handle
          ctx.fillStyle = '#9aa08e';
          ctx.fillRect(9, h - 5, 7, 6);
          ctx.fillRect(w - 16, h - 5, 7, 6);
          ctx.strokeStyle = '#121412';
          ctx.lineWidth = 1.1;
          ctx.strokeRect(9, h - 5, 7, 6);
          ctx.strokeRect(w - 16, h - 5, 7, 6);
          ctx.fillStyle = '#181c16';
          ctx.fillRect(w * 0.5 - 8, h - 1, 16, 4);
          break;
        case 'med_cabinet':
          // Enamel wall/field trauma box with beveled seam, distressed red cross, latch & top handle
          ctx.strokeStyle = 'rgba(42, 46, 44, 0.35)';
          ctx.lineWidth = 1.2;
          ctx.strokeRect(4, 4, w - 8, h - 8);
          // Subtle scuff grime
          ctx.fillStyle = 'rgba(45, 42, 36, 0.16)';
          ctx.fillRect(4, h - 14, w - 8, 10);
          ctx.fillStyle = '#9b2c24';
          ctx.fillRect(13, 10, 5, 19);
          ctx.fillRect(6, 17, 19, 5);
          ctx.strokeStyle = '#471512';
          ctx.lineWidth = 1;
          ctx.strokeRect(13, 10, 5, 19);
          // Steel latch clasp + hinges
          ctx.fillStyle = '#383d3a';
          ctx.fillRect(w - 4, 15, 4, 10);
          ctx.fillStyle = '#6c726e';
          ctx.fillRect(0, 8, 3, 5);
          ctx.fillRect(0, h - 13, 3, 5);
          break;
        case 'patrol_trunk':
          // Cruiser trunk lid seam, rear window edge, taillights, badge & chrome keyhole
          ctx.fillStyle = '#9ca298';
          ctx.fillRect(5, 5, w - 10, 6);
          ctx.fillStyle = '#252f34';
          ctx.fillRect(6, 13, w - 12, 2);
          // Taillight clusters
          ctx.fillStyle = '#992c24';
          ctx.fillRect(3, h - 8, 9, 5);
          ctx.fillRect(w - 12, h - 8, 9, 5);
          ctx.fillStyle = '#d49a3a';
          ctx.fillRect(10, h - 8, 3, 5);
          ctx.fillRect(w - 13, h - 8, 3, 5);
          // License plate + keyhole
          ctx.fillStyle = '#c4c0ae';
          ctx.fillRect(w * 0.5 - 7, h - 6, 14, 5);
          ctx.fillStyle = '#181a18';
          ctx.fillRect(w * 0.5 - 1.5, h - 11, 3, 3);
          break;
        case 'tool_cache':
          // Weathered red steel mechanic's toolbox with recessed lid seam, clasp & tubular handle
          ctx.fillStyle = '#5a2d24';
          ctx.fillRect(3, 5, w - 6, 2);
          ctx.fillRect(3, h - 7, w - 6, 2);
          // Drawer/lid seam + brushed steel bar handle
          ctx.fillStyle = '#2c1915';
          ctx.fillRect(2, h * 0.5 - 1, w - 4, 2.5);
          ctx.fillStyle = '#9ca098';
          ctx.fillRect(w * 0.5 - 9, h * 0.5 - 3, 18, 4.5);
          ctx.strokeStyle = '#141414';
          ctx.lineWidth = 1;
          ctx.strokeRect(w * 0.5 - 9, h * 0.5 - 3, 18, 4.5);
          // Corner rivets + brass latch
          ctx.fillStyle = '#c49d56';
          ctx.fillRect(w * 0.5 - 3, h - 4, 6, 5);
          ctx.fillStyle = '#8b8e88';
          ctx.fillRect(4, 4, 2, 2);
          ctx.fillRect(w - 6, 4, 2, 2);
          ctx.fillRect(4, h - 6, 2, 2);
          ctx.fillRect(w - 6, h - 6, 2, 2);
          break;
        case 'supply_crate':
          // Beveled iron-strapped timber supply crate with wood plank seams, corner brackets & clasp
          ctx.fillStyle = '#473321';
          for (let py = 8; py < h - 4; py += 7) ctx.fillRect(3, py, w - 6, 1.4);
          // Inner frame miter rails
          ctx.strokeStyle = '#3c2a1b';
          ctx.lineWidth = 3;
          ctx.strokeRect(4, 4, w - 8, h - 8);
          // Twin riveted dark iron straps
          ctx.fillStyle = '#292c2a';
          ctx.fillRect(6, 1, 4.5, h - 2);
          ctx.fillRect(w - 10.5, 1, 4.5, h - 2);
          // Corner L-brackets
          ctx.fillStyle = '#1e2220';
          ctx.fillRect(1, 1, 6, 6);
          ctx.fillRect(w - 7, 1, 6, 6);
          ctx.fillRect(1, h - 7, 6, 6);
          ctx.fillRect(w - 7, h - 7, 6, 6);
          // Rivets + front iron clasp
          ctx.fillStyle = '#9aa09a';
          ctx.fillRect(7.2, 4, 2, 2);
          ctx.fillRect(w - 9.2, 4, 2, 2);
          ctx.fillRect(7.2, h - 6, 2, 2);
          ctx.fillRect(w - 9.2, h - 6, 2, 2);
          ctx.fillStyle = '#c2a668';
          ctx.fillRect(w * 0.5 - 3.5, h - 4, 7, 4.5);
          ctx.strokeStyle = '#121412';
          ctx.lineWidth = 1;
          ctx.strokeRect(w * 0.5 - 3.5, h - 4, 7, 4.5);
          break;
      }
      ctx.restore();

      if (c.openProgress > 0) {
        ctx.strokeStyle = art.dot;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(c.x, c.y, Math.max(20, (w * art.scale) / 2 + 6), -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * c.openProgress);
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

  private drawDrops(ctx: CanvasRenderingContext2D, snap: Snapshot, halfW: number, halfH: number, nowMs: number): void {
    for (const drop of snap.drops) {
      if (Math.abs(drop.x - this.camX) > halfW + 40 || Math.abs(drop.y - this.camY) > halfH + 24) continue;
      this.floorPickups.draw(ctx, drop, nowMs);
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

  private drawProjectiles(ctx: CanvasRenderingContext2D, snap: Snapshot, nowMs: number): void {
    for (const pr of snap.projectiles) {
      if (pr.kind === 'acid') {
        drawOrganicAcidGlobule(ctx, pr, nowMs);
      } else if (pr.kind === 'jugg_round') {
        ctx.fillStyle = '#fb923c';
        ctx.beginPath();
        ctx.arc(pr.x, pr.y, pr.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#fef08a';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      } else {
        // Frag grenade: draw subtle landing ring + ground shadow + parabolic arc lift
        const maxTtl = pr.maxTtl ?? 1.05;
        const frac = Math.max(0, Math.min(1, 1 - pr.ttl / Math.max(0.05, maxTtl)));
        const lift = Math.sin(frac * Math.PI) * 28;
        if (pr.targetX !== undefined && pr.targetY !== undefined) {
          ctx.save();
          ctx.setLineDash([6, 5]);
          ctx.strokeStyle = 'rgba(197, 48, 48, 0.42)';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.arc(pr.targetX, pr.targetY, FRAG_BLAST_RADIUS * (0.28 + 0.72 * frac), 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }
        ctx.fillStyle = 'rgba(8, 10, 12, 0.44)';
        ctx.beginPath();
        ctx.ellipse(pr.x, pr.y + 3, pr.radius * 0.9, pr.radius * 0.55, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#2e3826';
        ctx.beginPath();
        ctx.arc(pr.x, pr.y - lift, pr.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#d0aa60';
        ctx.lineWidth = 1.8;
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
      } else if (tr.weaponId === 'm82a1') {
        headWidth = 5.4;
        coreColor = `rgba(255, 240, 196, ${a.toFixed(2)})`;
      } else if (tr.weaponId === 'm24') {
        headWidth = 4.2;
        coreColor = `rgba(255, 251, 235, ${a.toFixed(2)})`;
      } else if (tr.weaponId === 'm249' || tr.weaponId === 'mk48') {
        headWidth = 3.4;
        coreColor = `rgba(251, 191, 36, ${a.toFixed(2)})`;
      } else if (tr.weaponId === 'm870' || tr.weaponId === 'aa12') {
        headWidth = 2.8;
        coreColor = `rgba(253, 186, 116, ${a.toFixed(2)})`;
      } else if (tr.weaponId === 'mp5' || tr.weaponId === 'vector') {
        headWidth = 1.9;
        coreColor = `rgba(254, 240, 138, ${a.toFixed(2)})`;
      } else if (tr.hit) {
        coreColor = `rgba(251, 191, 36, ${a.toFixed(2)})`;
      }

      // Tapered wedge polygon (thick bright head, fine tail)
      const tailStart = tr.weaponId === 'm24' || tr.weaponId === 'm82a1' ? 0 : Math.min(len * 0.25, 36);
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
        if (tr.weaponId === 'm870' || tr.weaponId === 'aa12') {
          // Broad flaring shotgun blast
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.lineTo(22, -11);
          ctx.lineTo(16, 0);
          ctx.lineTo(22, 11);
          ctx.closePath();
          ctx.fill();
        } else if (tr.weaponId === 'm24' || tr.weaponId === 'm82a1') {
          // Long narrow DMR / anti-materiel lance
          const lance = tr.weaponId === 'm82a1' ? 36 : 28;
          ctx.beginPath();
          ctx.moveTo(0, -4);
          ctx.lineTo(lance, 0);
          ctx.lineTo(0, 4);
          ctx.closePath();
          ctx.fill();
        } else if (tr.weaponId === 'm249' || tr.weaponId === 'mk48' || tr.weaponId === 'ak47' || tr.weaponId === 'm4a1') {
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
      } else if (pt.material === 'glass') {
        // Sharp angular translucent glass splinter
        ctx.beginPath();
        ctx.moveTo(pt.x - pt.size, pt.y);
        ctx.lineTo(pt.x + pt.size * 0.3, pt.y - pt.size * 0.7);
        ctx.lineTo(pt.x + pt.size, pt.y + pt.size * 0.4);
        ctx.closePath();
        ctx.fill();
      } else if (pt.material === 'acid') {
        // Sizzling bile mist & dripping droplets
        const r = pt.size * (0.75 + 0.55 * (1 - a));
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
        ctx.fill();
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
    ctx.font = '800 12px monospace';
    ctx.textAlign = 'center';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(10, 12, 14, 0.88)';
    for (const ft of this.texts) {
      const a = Math.max(0, 1 - ft.age / ft.maxAge);
      const pop = ft.age < 0.14 ? 1 + 0.22 * (1 - ft.age / 0.14) : 1;
      ctx.save();
      ctx.globalAlpha = a;
      ctx.translate(ft.x, ft.y);
      if (pop > 1.005) ctx.scale(pop, pop);
      ctx.strokeText(ft.text, 0, 0);
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, 0, 0);
      ctx.restore();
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

    // Hit / kill marker ticks around reticle
    if (this.hitMarkerTimer > 0) {
      drawHitMarker(ctx, rx, ry, this.hitMarkerTimer / this.hitMarkerMax, this.hitMarkerKind);
    }

    // Minimal radial reload progress arc around reticle (PC) or operator (touch)
    if (local.reloadTimer > 0) {
      const activeSlot = getActiveWeaponSlot(local);
      const reloadSec = Math.max(0.1, getWeaponEffectiveReloadSec(activeSlot));
      const progress = 1 - local.reloadTimer / reloadSec;
      if (this.cursorActive) {
        drawReloadArc(ctx, rx, ry, 16, progress);
      } else {
        const pos = interpolator.getInterpolatedPlayerPos(local, localPlayerId);
        const sp = this.worldToScreen(pos.x, pos.y);
        drawReloadArc(ctx, sp.x + this.shakeX, sp.y + this.shakeY, 22, progress);
      }
    }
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

    const twistOutage = snap.phase === 'wave' && snap.nightTwist === 'power_outage';
    // A stalled Compound Generator cuts the ceiling lamps in any phase until someone repairs it.
    const generatorDown = !!snap.generator && !snap.generator.online;
    const outage = twistOutage || generatorDown;
    if (!outage) this.outageSince = -1;
    else if (this.outageSince < 0) this.outageSince = nowMs;
    const outageAge = nowMs - this.outageSince;
    const lampPower = outage
      ? (outageAge < 280 && Math.floor(outageAge / 45) % 2 === 0 ? 0.32 * (1 - outageAge / 280) : 0)
      : 1;

    // DAWN BREAKING eases full night into cool pre-dawn blue-grey, then warm morning Prep light.
    const dawn = dawnProgress(snap);
    const dawnEase = dawn * dawn * (3 - 2 * dawn);
    const nightDarkness = twistOutage ? 0.86 : generatorDown ? 0.84 : hasBoss || snap.wave >= 4 ? 0.8 : 0.68;
    const targetDarkness = snap.phase === 'prep' ? 0.3 : nightDarkness + (0.3 - nightDarkness) * dawnEase;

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
    const alphaText = this.currentDarkness.toFixed(3);
    lctx.fillStyle = dawn > 0
      ? `rgba(${dawn < 0.5 ? mixRgb(NIGHT_TINT, PREDAWN_TINT, dawn / 0.5) : mixRgb(PREDAWN_TINT, PREP_TINT, (dawn - 0.5) / 0.5)}, ${alphaText})`
      : isPrepTint
        ? `rgba(14, 19, 18, ${alphaText})`
        : `rgba(6, 9, 13, ${alphaText})`;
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
      cutoutCircle(lamp.x, lamp.y, lamp.r * f, 0.82 * f * lampPower * ambientLampFlicker(lamp.x, lamp.y, nowMs));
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

      // OUTSIDE IN THE DARK: the exterior night mist squeezes the personal halo during a siege.
      if (!twistOutage) cutoutCircle(pos.x, pos.y, p.exposure > 0 ? 82 : 112, p.exposure > 0 ? 0.82 : 0.92);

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

    // Warm first light washes over the yard late in the dawn fade.
    if (dawn > 0.4) {
      const warmth = Math.sin((Math.PI * (dawn - 0.4)) / 0.6) * 0.07;
      if (warmth > 0.004) {
        ctx.fillStyle = `rgba(255, 184, 112, ${warmth.toFixed(3)})`;
        ctx.fillRect(0, 0, viewportW, viewportH);
      }
    }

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
        if (x + sr >= 0 && x - sr <= viewportW && y + sr >= 0 && y - sr <= viewportH) {
          drawLampDust(ctx, x, y, sr * 0.44, this.zoom, lamp.tint === 'cold',
            flickerWave * lampPower * ambientLampFlicker(lamp.x, lamp.y, nowMs),
            nowMs, lamp.x * 0.007 + lamp.y * 0.013);
        }
      }
    }

    // Thick exterior night mist over the whole view while the local player is exposed outside.
    const local = snap.players.find((p) => p.id === localPlayerId);
    const mistTarget = local && local.status === 'alive' && local.exposure > 0 ? Math.min(1, local.exposure / 2.5) : 0;
    this.exteriorMist += (mistTarget - this.exteriorMist) * (1 - Math.exp(-3 * dtSec));
    if (this.exteriorMist > 0.01) {
      ctx.globalAlpha = 0.16 * this.exteriorMist;
      ctx.fillStyle = '#56615d';
      ctx.fillRect(0, 0, viewportW, viewportH);
      ctx.globalAlpha = 1;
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
    const minimap = this.getMinimapBounds(viewportW, viewportH);

    const drawChevron = (
      wx: number,
      wy: number,
      color: string,
      accent: string,
      isDownedCross: boolean,
      label?: string
    ) => {
      const sp = this.worldToScreen(wx, wy, viewportW, viewportH);
      const point = edgeIndicator(sp.x, sp.y, viewportW, viewportH, this.indicatorInsets, minimap);
      if (!point) return;
      const { x: ex, y: ey, angle } = point;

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

      if (label) {
        ctx.save();
        ctx.font = 'bold 10px monospace';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#101210';
        const width = ctx.measureText(label).width + 8;
        // Keep wide labels inside the indicator band rather than over adjacent HUD elements.
        const lx = ex - Math.cos(angle) * (width / 2 + 16);
        const ly = ey - Math.sin(angle) * 24;
        ctx.fillRect(lx - width / 2, ly - 7, width, 14);
        ctx.fillStyle = accent;
        ctx.fillText(label, lx, ly + 4);
        ctx.restore();
      }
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

    const gen = snap.generator;
    const crimson = Math.sin(nowMs * 0.012) > 0 ? '#ff6b6b' : '#be3145';
    if (gen && snap.phase === 'wave' && nowMs < this.generatorDamageUntil) {
      drawChevron(gen.x + gen.w / 2, gen.y + gen.h / 2, crimson, '#ff9f98', false, 'GEN');
    }
    while (this.breaches[0] && this.breaches[0].until <= nowMs) this.breaches.shift();
    if (snap.phase === 'wave') {
      for (const breach of this.breaches) drawChevron(breach.x, breach.y, '#ffc65b', '#613900', false);
    }
    while (this.stirs[0] && this.stirs[0].until <= nowMs) this.stirs.shift();
    if (snap.phase === 'wave' && !snap.dawnTimer) {
      for (const stir of this.stirs) {
        ctx.save();
        ctx.globalAlpha = 0.28 + 0.22 * Math.min(1, (stir.until - nowMs) / 900);
        drawChevron(stir.x, stir.y, '#8c96a3', '#1e2630', false);
        ctx.restore();
      }
    }

    // Treeline ambush tell: a dark-edge rustle pulse toward the Stalker before it charges.
    const me = snap.players.find((p) => p.id === localPlayerId);
    if (me && (me.ambushTell ?? 0) > 0 && me.ambushTellX !== undefined && me.ambushTellY !== undefined) {
      const pulse = 0.5 + 0.5 * Math.sin(nowMs * 0.028);
      const sp = this.worldToScreen(me.ambushTellX, me.ambushTellY, viewportW, viewportH);
      if (edgeIndicator(sp.x, sp.y, viewportW, viewportH, this.indicatorInsets, minimap)) {
        ctx.save();
        ctx.globalAlpha = 0.6 + 0.4 * pulse;
        drawChevron(me.ambushTellX, me.ambushTellY, pulse > 0.5 ? '#7f1d1d' : '#3f0d0d', '#f87171', false);
        ctx.restore();
      } else {
        // Already on screen: brush rustle ring at the treeline spot.
        ctx.save();
        ctx.strokeStyle = `rgba(248, 113, 113, ${(0.35 + 0.45 * pulse).toFixed(2)})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(sp.x + this.shakeX, sp.y + this.shakeY, (16 + 8 * pulse) * Math.max(0.6, this.zoom), 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }

    for (const p of snap.players) {
      if (p.status !== 'downed' || p.id === localPlayerId) continue;
      const pos = interpolator.getInterpolatedPlayerPos(p, localPlayerId, alpha);
      drawChevron(pos.x, pos.y, crimson, '#ff9f98', true);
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
