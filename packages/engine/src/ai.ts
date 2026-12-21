import { applyDamageToPlayer, killEnemyAtIndex } from './combat.js';
import { bashBarricade, bashGenerator, bashWindow } from './fortify.js';
import {
  circleIntersectsRect,
  closedDoorHitT,
  clamp,
  dist,
  distSq,
  isInsideCompound,
  isInteriorDoorClosed,
  rayRectT,
  raycastWalls,
  resolveEntityCollisions,
} from './map.js';
import { navigationWaypoint } from './navigation.js';
import { Rng } from './rng.js';
import {
  AMBUSH_MAX_PER_PLAYER,
  AMBUSH_MAX_TOTAL,
  BREACHER_CHARGE_SEC,
  BREACHER_TELEGRAPH_SEC,
  EnemyAnimState,
  EnemyKind,
  EnemyState,
  EnemyTempo,
  GameState,
  INTERIOR_DOOR_MAX_HP,
  MapDef,
  MARKSMAN_LOCK_SEC,
  MAX_ACTIVE_ENEMIES,
  PLAYER_RADIUS,
  PlayerState,
  Rect,
  SHAMBLER_SPEED_MUL,
  SimEvent,
  TrapSlotState,
  WINDOW_CRAWL_SEC,
  WindowState,
  YARD_NOISE_ALERT_RANGE,
  YARD_NOISE_RADIUS,
} from './types.js';

export interface EnemyArchetypeConfig {
  kind: EnemyKind;
  hp: number;
  speed: number;
  radius: number;
  meleeDamage: number;
  barricadeDamage: number;
  attackIntervalSec: number;
  range: number;
  isBoss?: boolean;
}

export const ENEMY_CONFIGS: Record<EnemyKind, EnemyArchetypeConfig> = {
  swarmer: {
    kind: 'swarmer',
    hp: 46,
    speed: 175,
    radius: 14,
    meleeDamage: 12,
    barricadeDamage: 14,
    attackIntervalSec: 0.75,
    range: 34,
  },
  brute: {
    kind: 'brute',
    hp: 175,
    speed: 102,
    radius: 22,
    meleeDamage: 24,
    barricadeDamage: 42,
    attackIntervalSec: 1.15,
    range: 42,
  },
  spitter: {
    kind: 'spitter',
    hp: 68,
    speed: 128,
    radius: 15,
    meleeDamage: 10,
    barricadeDamage: 12,
    attackIntervalSec: 2.0,
    range: 360,
  },
  shielder: {
    kind: 'shielder',
    hp: 135,
    speed: 112,
    radius: 18,
    meleeDamage: 16,
    barricadeDamage: 22,
    attackIntervalSec: 0.95,
    range: 38,
  },
  marksman: {
    kind: 'marksman',
    hp: 72,
    speed: 120,
    radius: 15,
    meleeDamage: 10,
    barricadeDamage: 12,
    attackIntervalSec: 2.3,
    range: 640,
  },
  bomber: {
    kind: 'bomber',
    hp: 58,
    speed: 206,
    radius: 15,
    meleeDamage: 30,
    barricadeDamage: 28,
    attackIntervalSec: 0.6,
    range: 34,
  },
  juggernaut: {
    kind: 'juggernaut',
    hp: 780,
    speed: 88,
    radius: 28,
    meleeDamage: 32,
    barricadeDamage: 72,
    attackIntervalSec: 2.3,
    range: 520,
    isBoss: true,
  },
  breacher: {
    kind: 'breacher',
    hp: 1020,
    speed: 104,
    radius: 30,
    meleeDamage: 36,
    barricadeDamage: 95,
    attackIntervalSec: 1.2,
    range: 560,
    isBoss: true,
  },
};

/**
 * Dynamic 1-6 player wave scaling.
 */
export function computeWaveEnemyTotal(wave: number, playerCount: number): number {
  const clampedPlayers = clamp(playerCount, 1, 6);
  const base = 8 + wave * 5;
  const playerScale = 1 + (clampedPlayers - 1) * 0.48;
  return Math.round(base * playerScale);
}

export function computeSpawnInterval(wave: number, playerCount: number): number {
  const clampedPlayers = clamp(playerCount, 1, 6);
  const raw = 1.15 / (1 + (wave - 1) * 0.14 + (clampedPlayers - 1) * 0.16);
  return clamp(raw, 0.22, 1.2);
}

export function getBossKindForWave(wave: number): EnemyKind | null {
  if (wave === 10) return 'juggernaut';
  if (wave === 15) return 'breacher';
  return null;
}

export interface NightPulsePlan {
  /** Distinct spawn pulses in the wave. */
  pulses: number;
  /** Quiet lull range between pulses, in seconds. */
  lullMin: number;
  lullMax: number;
  /** Fast Runners per pulse on Waves 1-2 (0 when tempo is rolled per spawn instead). */
  runnersPerPulse: number;
  /** Share of regular spawns rolled as Shamblers on Waves 3+. */
  shamblerShare: number;
}

/**
 * Slow-burn night tempo. Waves 1-2 arrive in 2-3 Shambler-heavy pulses with 6-9s eerie lulls and
 * 2-3 Runners per pulse; Waves 3-4 run a ~50/50 mix with 4-6s gaps; Waves 5+ keep near-continuous
 * heavy pressure. Totals are unchanged: pulses only split `computeWaveEnemyTotal`.
 */
export function computeNightPulsePlan(wave: number, total: number, playerCount: number): NightPulsePlan {
  const players = clamp(playerCount, 1, 6);
  if (wave <= 2) {
    return {
      pulses: total <= 20 ? 2 : 3,
      lullMin: 6,
      lullMax: 9,
      runnersPerPulse: Math.round(2 + (players - 1) * 0.2),
      shamblerShare: 0,
    };
  }
  if (wave <= 4) return { pulses: 3, lullMin: 4, lullMax: 6, runnersPerPulse: 0, shamblerShare: 0.5 };
  return { pulses: 2, lullMin: 1.5, lullMax: 2.5, runnersPerPulse: 0, shamblerShare: 0.1 };
}

/** Shambler speed for a wave: a fraction of that wave's baseline Swarmer speed. */
export function shamblerSpeed(wave: number): number {
  return ENEMY_CONFIGS.swarmer.speed * (1 + Math.min(0.24, (wave - 1) * 0.025)) * SHAMBLER_SPEED_MUL;
}

/**
 * Staggered tactical enemy unlocks across Waves 1-15:
 * - W1-3: swarmer, spitter, brute
 * - W4+: unlocks shielder
 * - W5+: unlocks marksman
 * - W6+: unlocks bomber
 */
export function chooseEnemyKind(wave: number, rng: Rng): EnemyKind {
  const roll = rng.next();
  if (wave === 1) {
    if (roll < 0.72) return 'swarmer';
    if (roll < 0.88) return 'spitter';
    return 'brute';
  }
  if (wave <= 3) {
    const bruteChance = 0.16 + wave * 0.02;
    const spitterChance = 0.2;
    if (roll < bruteChance) return 'brute';
    if (roll < bruteChance + spitterChance) return 'spitter';
    return 'swarmer';
  }
  if (wave === 4) {
    if (roll < 0.18) return 'shielder';
    if (roll < 0.36) return 'brute';
    if (roll < 0.56) return 'spitter';
    return 'swarmer';
  }
  if (wave === 5) {
    if (roll < 0.16) return 'marksman';
    if (roll < 0.32) return 'shielder';
    if (roll < 0.48) return 'brute';
    if (roll < 0.65) return 'spitter';
    return 'swarmer';
  }
  // Wave 6+: full tactical mix
  if (roll < 0.15) return 'bomber';
  if (roll < 0.3) return 'marksman';
  if (roll < 0.46) return 'shielder';
  if (roll < 0.62) return 'brute';
  if (roll < 0.76) return 'spitter';
  return 'swarmer';
}

// Conservative sight clearance for players away from the compound too.
export const ENEMY_SPAWN_PLAYER_CLEARANCE = 1000;

function findWaveSpawn(state: GameState, map: MapDef, rng: Rng, radius: number, preferStart = -1) {
  if (!map.enemySpawns.length) return null;
  const start = preferStart >= 0 && preferStart < map.enemySpawns.length
    ? preferStart : rng.int(0, map.enemySpawns.length - 1);
  const playerClearance = map.training ? 260 : ENEMY_SPAWN_PLAYER_CLEARANCE;
  for (let i = 0; i < map.enemySpawns.length; i++) {
    const spawn = map.enemySpawns[(start + i) % map.enemySpawns.length];
    if (isInsideCompound(spawn.x, spawn.y, map)) continue;
    if (state.playerOrder.some((id) => {
      const player = state.players[id];
      return player && player.status !== 'dead' &&
        distSq(spawn.x, spawn.y, player.x, player.y) < playerClearance ** 2;
    })) continue;
    if (state.enemies.some((e) => distSq(spawn.x, spawn.y, e.x, e.y) < (radius + e.radius + 8) ** 2)) continue;
    if (state.barricades.some((b) => b.doorOpen === false && circleIntersectsRect(spawn.x, spawn.y, radius, b))) continue;
    return spawn;
  }
  return null;
}

export function spawnSpecificEnemy(
  state: GameState,
  kind: EnemyKind,
  map: MapDef,
  rng: Rng,
  overridePos?: { x: number; y: number },
  preferSpawn = -1,
): EnemyState | null {
  if (state.enemies.length >= MAX_ACTIVE_ENEMIES) return null;

  const cfg = ENEMY_CONFIGS[kind];
  const spawn = overridePos ?? findWaveSpawn(state, map, rng, cfg.radius, preferSpawn);
  if (!spawn) return null;
  const waveHpScale = cfg.isBoss ? 1 : 1 + (state.wave - 1) * 0.12;
  const squadHpScale = map.training ? 1 : 1 + (clamp(state.playerOrder.length, 1, 6) - 1) * 0.15;

  const pos = { x: spawn.x, y: spawn.y };
  resolveEntityCollisions(pos, cfg.radius, map, state.barricades, true, state.interiorDoors, state.traps);

  const maxHp = Math.round(cfg.hp * waveHpScale * squadHpScale);
  const enemy: EnemyState = {
    id: `enemy_${state.nextEntitySeq++}`,
    kind,
    isBoss: cfg.isBoss ? true : undefined,
    x: pos.x,
    y: pos.y,
    vx: 0,
    vy: 0,
    angle: 0,
    hp: maxHp,
    maxHp,
    radius: cfg.radius,
    speed: cfg.speed * (cfg.isBoss ? 1 : 1 + Math.min(0.24, (state.wave - 1) * 0.025)),
    attackCooldown: 0.45,
    slowTimer: 0,
    animState: 'move',
    aimTimer: kind === 'marksman' ? 0 : undefined,
    chargeCooldown: kind === 'breacher' ? 2.4 : undefined,
    burstRemaining: kind === 'juggernaut' ? 0 : undefined,
    burstCooldown: kind === 'juggernaut' ? 0 : undefined,
  };

  state.enemies.push(enemy);
  return enemy;
}

export function spawnWaveEnemy(
  state: GameState,
  map: MapDef,
  rng: Rng,
  tempo?: EnemyTempo,
): EnemyState | null {
  if (state.enemiesRemainingToSpawn <= 0) return null;
  if (state.enemies.length >= MAX_ACTIVE_ENEMIES) return null;

  // Waves 1-2 Runners are always fast Swarmers sprinting in from a random perimeter angle.
  const kind = map.training ? 'swarmer'
    : tempo === 'runner' && state.wave <= 2 ? 'swarmer' : chooseEnemyKind(state.wave, rng);
  // Shamblers gather around the pulse anchor; Runners keep a random angle.
  const prefer = !map.training && tempo === 'shambler' ? state.pulseAnchor : -1;
  const spawned = spawnSpecificEnemy(state, kind, map, rng, undefined, prefer);
  if (spawned) {
    if (map.training) spawned.speed *= 0.82;
    else if (tempo) {
      spawned.tempo = tempo;
      spawned.baseSpeed = spawned.speed;
      if (tempo === 'shambler') spawned.speed = Math.min(spawned.speed, shamblerSpeed(state.wave));
    }
    state.enemiesRemainingToSpawn -= 1;
  }
  return spawned;
}

function findNearestTargetPlayer(
  state: GameState,
  x: number,
  y: number
): PlayerState | null {
  let best: PlayerState | null = null;
  let bestD2 = Infinity;
  for (const pid of state.playerOrder) {
    const p = state.players[pid];
    if (!p || p.status !== 'alive') continue;
    const d2 = distSq(x, y, p.x, p.y);
    if (d2 < bestD2) {
      bestD2 = d2;
      best = p;
    }
  }
  if (best) return best;

  for (const pid of state.playerOrder) {
    const p = state.players[pid];
    if (!p || p.status !== 'downed') continue;
    const d2 = distSq(x, y, p.x, p.y);
    if (d2 < bestD2) {
      bestD2 = d2;
      best = p;
    }
  }
  return best;
}

/** Roughly one in three ordinary melee zombies is a generator raider (fixed per enemy id). */
function isGeneratorRaider(e: EnemyState): boolean {
  if (e.isBoss || e.ambush || (e.kind !== 'swarmer' && e.kind !== 'brute' && e.kind !== 'shielder')) return false;
  let h = 0;
  for (let i = 0; i < e.id.length; i++) h = (Math.imul(h, 31) + e.id.charCodeAt(i)) | 0;
  return (h >>> 0) % 3 === 0;
}

/**
 * Where a raider should walk to bash the Compound Generator, or null when it should hunt players:
 * the generator must be online and the compound empty or its generator area breached.
 * Nearby reachable players take priority. Fixed side midpoints keep route fields cacheable.
 */
function generatorRaidGoal(
  state: GameState, map: MapDef, e: EnemyState, houseEmpty: boolean,
): { x: number; y: number } | null {
  const gen = state.generator;
  if (!gen || !gen.online || state.phase !== 'wave' || !isGeneratorRaider(e)) return null;
  if (!houseEmpty && !isInsideCompound(e.x, e.y, map)) return null;
  if (!houseEmpty && distToBarricade(e.x, e.y, gen) > 210) return null;
  for (const id of state.playerOrder) {
    const player = state.players[id];
    if (player.status !== 'dead' && distSq(e.x, e.y, player.x, player.y) <= 220 ** 2 &&
        !raycastWalls(e.x, e.y, player.x, player.y, map, state).hit) return null;
  }
  const pad = e.radius + 10;
  const cx = gen.x + gen.w / 2;
  const cy = gen.y + gen.h / 2;
  const sides = [
    { x: gen.x - pad, y: cy },
    { x: gen.x + gen.w + pad, y: cy },
    { x: cx, y: gen.y - pad },
    { x: cx, y: gen.y + gen.h + pad },
  ];
  let best: (typeof sides)[number] | null = null;
  let bestD = Infinity;
  for (const s of sides) {
    const d = distSq(e.x, e.y, s.x, s.y);
    if (d < bestD && (houseEmpty || !raycastWalls(e.x, e.y, s.x, s.y, map, state).hit)) {
      bestD = d;
      best = s;
    }
  }
  return best;
}

/**
 * Darkwood Stalker: a fast treeline runner that spawns off-screen on the far side of a player
 * lingering outside during a siege. Bounded per player and overall so it never floods the wave.
 */
export function spawnAmbusher(state: GameState, map: MapDef, rng: Rng, player: PlayerState): EnemyState | null {
  const spot = findAmbushSpawn(state, map, rng, player);
  return spot ? spawnAmbusherAt(state, map, rng, player, spot.x, spot.y) : null;
}

function ambushCapReached(state: GameState, player: PlayerState): boolean {
  if (state.enemies.length >= MAX_ACTIVE_ENEMIES) return true;
  let total = 0;
  let near = 0;
  for (const e of state.enemies) {
    if (!e.ambush) continue;
    total++;
    if (distSq(e.x, e.y, player.x, player.y) < 1000 * 1000) near++;
  }
  return total >= AMBUSH_MAX_TOTAL || near >= AMBUSH_MAX_PER_PLAYER;
}

/** Off-screen treeline spot on the far side of `player`, or null when the ambush caps are reached. */
export function findAmbushSpawn(
  state: GameState, map: MapDef, rng: Rng, player: PlayerState,
): { x: number; y: number } | null {
  if (ambushCapReached(state, player)) return null;
  const b = map.compoundBounds;
  const away = Math.atan2(player.y - (b.y + b.h / 2), player.x - (b.x + b.w / 2));
  const radius = ENEMY_CONFIGS.swarmer.radius;
  for (let attempt = 0; attempt < 8; attempt++) {
    const angle = away + (rng.next() - 0.5) * 2.2;
    const distance = 640 + rng.next() * 140;
    const x = player.x + Math.cos(angle) * distance;
    const y = player.y + Math.sin(angle) * distance;
    if (x < 60 || y < 60 || x > map.width - 60 || y > map.height - 60) continue;
    if (map.zones.some((z) => (z.kind === 'compound_floor' || z.kind === 'outbuilding_floor') &&
        circleIntersectsRect(x, y, radius + 24, z))) continue;
    if (map.walls.some((w) => circleIntersectsRect(x, y, radius + 6, w)) ||
        map.lowCover.some((c) => circleIntersectsRect(x, y, radius + 6, c)) ||
        map.windows.some((w) => circleIntersectsRect(x, y, radius + 6, w))) continue;
    if (state.playerOrder.some((id) => {
      const p = state.players[id];
      return p && p.status !== 'dead' && distSq(x, y, p.x, p.y) < 560 * 560;
    })) continue;
    return { x, y };
  }
  return null;
}

/**
 * Spawns the telegraphed Stalker. It always runs at full Runner speed, even on Shambler-heavy
 * Waves 1-2, and re-checks the caps because the 0.85s tell may have let others arrive.
 */
export function spawnAmbusherAt(
  state: GameState, map: MapDef, rng: Rng, player: PlayerState, x: number, y: number,
): EnemyState | null {
  if (ambushCapReached(state, player)) return null;
  const stalker = spawnSpecificEnemy(state, 'swarmer', map, rng, { x, y });
  if (!stalker) return null;
  stalker.ambush = true;
  stalker.tempo = 'runner';
  stalker.speed *= 1.3;
  stalker.baseSpeed = stalker.speed;
  stalker.maxHp = Math.round(stalker.maxHp * 0.8);
  stalker.hp = stalker.maxHp;
  return stalker;
}

function distToBarricade(px: number, py: number, b: Rect): number {
  const cx = clamp(px, b.x, b.x + b.w);
  const cy = clamp(py, b.y, b.y + b.h);
  return Math.hypot(px - cx, py - cy);
}

function bashSandbag(trap: TrapSlotState, damage: number, events: SimEvent[]): void {
  trap.hp = Math.max(0, trap.hp - damage);
  if (trap.hp === 0) trap.built = false;
  events.push({ type: 'sandbag_hit', x: trap.x, y: trap.y, broken: !trap.built });
}

function triggerEnemyAnim(e: EnemyState, animState: EnemyAnimState, durationSec: number): void {
  e.animState = animState;
  e.animTimer = durationSec;
  e.animPhase = 0;
  if (animState === 'bash' || animState === 'attack') {
    e.animSwing = e.animSwing === 1 ? -1 : 1;
  }
}

function canCrawlThroughWindow(e: EnemyState): boolean {
  return e.kind === 'swarmer' || e.kind === 'spitter' || e.kind === 'bomber';
}

function windowCrossPoints(
  win: WindowState,
  map: MapDef,
  radius: number,
): { outside: { x: number; y: number }; inside: { x: number; y: number } } {
  const pad = radius + 12;
  if (win.orientation === 'h') {
    const cx = win.x + win.w * 0.5;
    const top = { x: cx, y: win.y - pad };
    const bot = { x: cx, y: win.y + win.h + pad };
    return isInsideCompound(top.x, top.y, map)
      ? { inside: top, outside: bot }
      : { inside: bot, outside: top };
  }
  const cy = win.y + win.h * 0.5;
  const left = { x: win.x - pad, y: cy };
  const right = { x: win.x + win.w + pad, y: cy };
  return isInsideCompound(left.x, left.y, map)
    ? { inside: left, outside: right }
    : { inside: right, outside: left };
}

function pickBreachWindow(
  state: GameState,
  map: MapDef,
  e: EnemyState,
  target: PlayerState,
): { win: WindowState; outside: { x: number; y: number }; inside: { x: number; y: number } } | null {
  if (!canCrawlThroughWindow(e) || state.windows.length === 0) return null;
  if (isInsideCompound(e.x, e.y, map) || !isInsideCompound(target.x, target.y, map)) return null;

  // Estimate best exterior doorway route cost for comparison
  let bestDoorScore = Infinity;
  for (const b of state.barricades) {
    if (b.interior) continue;
    const bx = b.x + b.w * 0.5;
    const by = b.y + b.h * 0.5;
    const doorPenalty = b.doorOpen !== false ? 0 : b.hp > 0 ? 220 : 80;
    const score = dist(e.x, e.y, bx, by) + dist(bx, by, target.x, target.y) + doorPenalty;
    if (score < bestDoorScore) bestDoorScore = score;
  }

  let bestChoice: { win: WindowState; outside: { x: number; y: number }; inside: { x: number; y: number } } | null = null;
  let bestWinScore = bestDoorScore;
  for (const win of state.windows) {
    const pts = windowCrossPoints(win, map, e.radius);
    const dToWin = dist(e.x, e.y, pts.outside.x, pts.outside.y);
    // Windows carry a higher traversal cost than an open door unless the window is right nearby or doors are barred.
    const winPenalty = win.tier === 0 ? 140 : 320;
    const score = dToWin + dist(pts.inside.x, pts.inside.y, target.x, target.y) + winPenalty;
    if (score < bestWinScore || (win.tier === 0 && dToWin <= e.radius + 42)) {
      bestWinScore = score;
      bestChoice = { win, ...pts };
    }
  }
  return bestChoice;
}

export function updateEnemies(
  state: GameState,
  map: MapDef,
  dt: number,
  events: SimEvent[]
): void {
  const enemies = state.enemies;
  let houseEmpty = true;
  for (const pid of state.playerOrder) {
    const p = state.players[pid];
    if (p && p.status === 'alive' && isInsideCompound(p.x, p.y, map)) {
      houseEmpty = false;
      break;
    }
  }

  for (let i = enemies.length - 1; i >= 0; i--) {
    if (i >= enemies.length) continue;
    const e = enemies[i];
    const cfg = ENEMY_CONFIGS[e.kind];

    if (e.attackCooldown > 0) e.attackCooldown = Math.max(0, e.attackCooldown - dt);
    if (e.slowTimer > 0) e.slowTimer = Math.max(0, e.slowTimer - dt);
    if (e.chargeCooldown && e.chargeCooldown > 0) {
      e.chargeCooldown = Math.max(0, e.chargeCooldown - dt);
    }

    // Advance transient action animation timer (when not actively crawling a window)
    if (!e.crawlWindowId && (e.animTimer ?? 0) > 0) {
      e.animTimer = Math.max(0, e.animTimer! - dt);
      e.animPhase = Math.min(1, (e.animPhase ?? 0) + dt / 0.38);
      if (e.animTimer <= 0) {
        e.animState = 'move';
        e.animTimer = undefined;
        e.animPhase = undefined;
      }
    }

    if ((e.rootTimer ?? 0) > 0) {
      e.rootTimer = Math.max(0, e.rootTimer! - dt);
      if (e.rootTimer < 1e-8) e.rootTimer = undefined;
      e.vx = 0;
      e.vy = 0;
      continue;
    }

    // ===== ACTIVE WINDOW CRAWL (~1.5s vulnerable scramble across sill) =====
    if (e.crawlWindowId) {
      const win = state.windows.find((w) => w.id === e.crawlWindowId);
      const remaining = Math.max(0, (e.crawlTimer ?? 0) - dt);
      e.crawlTimer = remaining;
      const t = clamp(1 - remaining / WINDOW_CRAWL_SEC, 0, 1);
      const sx = e.crawlStartX ?? e.x;
      const sy = e.crawlStartY ?? e.y;
      const ex = e.crawlEndX ?? e.x;
      const ey = e.crawlEndY ?? e.y;
      e.x = sx + (ex - sx) * t;
      e.y = sy + (ey - sy) * t;
      e.vx = 0;
      e.vy = 0;
      e.angle = Math.atan2(ey - sy, ex - sx);
      e.animState = 'crawl';
      e.animTimer = remaining;
      e.animPhase = t;
      // If a player boards the window while the zombie is still outside the half-way mark, push back outside.
      if (win && win.tier > 0 && win.hp > 0 && t < 0.45) {
        e.x = sx;
        e.y = sy;
        e.crawlWindowId = undefined;
        e.crawlTimer = undefined;
        e.crawlStartX = undefined;
        e.crawlStartY = undefined;
        e.crawlEndX = undefined;
        e.crawlEndY = undefined;
        e.animState = 'move';
        e.animTimer = undefined;
        e.animPhase = undefined;
        continue;
      }
      if (remaining <= 0) {
        e.x = ex;
        e.y = ey;
        e.crawlWindowId = undefined;
        e.crawlTimer = undefined;
        e.crawlStartX = undefined;
        e.crawlStartY = undefined;
        e.crawlEndX = undefined;
        e.crawlEndY = undefined;
        e.animState = 'move';
        e.animTimer = undefined;
        e.animPhase = undefined;
        resolveEntityCollisions(e, e.radius, map, state.barricades, true, state.interiorDoors, state.traps);
      }
      continue;
    }

    const target = findNearestTargetPlayer(state, e.x, e.y);
    if (!target) {
      e.vx = 0;
      e.vy = 0;
      if (e.kind === 'marksman') {
        e.aimTimer = 0;
        e.aimTargetX = undefined;
        e.aimTargetY = undefined;
      }
      continue;
    }

    // ===== BREACHER BOSS TELEGRAPH & ARMORED CHARGE =====
    if (e.kind === 'breacher') {
      if ((e.telegraphTimer ?? 0) > 0) {
        e.telegraphTimer = Math.max(0, (e.telegraphTimer ?? 0) - dt);
        e.vx = 0;
        e.vy = 0;
        if (e.telegraphTimer <= 0) {
          e.chargeTimer = BREACHER_CHARGE_SEC;
        }
        continue;
      }

      if ((e.chargeTimer ?? 0) > 0) {
        e.chargeTimer = Math.max(0, (e.chargeTimer ?? 0) - dt);
        const cx = e.chargeDirX ?? Math.cos(e.angle);
        const cy = e.chargeDirY ?? Math.sin(e.angle);
        const chargeSpeed = 460;
        e.vx = cx * chargeSpeed;
        e.vy = cy * chargeSpeed;
        e.angle = Math.atan2(cy, cx);

        const nextPos = { x: e.x + e.vx * dt, y: e.y + e.vy * dt };

        // A charge can break wood but stops at fortifications that survive the hit.
        for (const b of state.barricades) {
          if (b.hp > 0 && b.doorOpen === false && circleIntersectsRect(nextPos.x, nextPos.y, e.radius + 14, b)) {
            triggerEnemyAnim(e, 'bash', 0.42);
            bashBarricade(state, b, e, cfg.barricadeDamage, events);
            if (b.hp > 0) e.chargeTimer = 0;
            break;
          }
          if (b.hp === 0 && !b.interior && b.doorOpen === false && circleIntersectsRect(nextPos.x, nextPos.y, e.radius + 14, b)) {
            triggerEnemyAnim(e, 'bash', 0.42);
            b.leafHp = 0;
            b.doorOpen = true;
            events.push({ type: 'door_broken', doorId: b.id, x: b.x + b.w * 0.5, y: b.y + b.h * 0.5 });
            events.push({ type: 'zombie_breach', x: b.x + b.w * 0.5, y: b.y + b.h * 0.5 });
          }
        }
        if (e.hp <= 0) continue;
        for (const trap of state.traps) {
          if (trap.kind !== 'sandbag' || !trap.built || !trap.bounds ||
              !circleIntersectsRect(nextPos.x, nextPos.y, e.radius, trap.bounds)) continue;
          triggerEnemyAnim(e, 'bash', 0.42);
          bashSandbag(trap, cfg.barricadeDamage, events);
          if (trap.built) e.chargeTimer = 0;
          break;
        }
        for (const d of state.interiorDoors) {
          const bar = state.barricades.find((b) => b.interior && b.id === d.id);
          if (!bar?.hp && isInteriorDoorClosed(d, state.barricades) &&
              circleIntersectsRect(nextPos.x, nextPos.y, e.radius + 14, d)) {
            triggerEnemyAnim(e, 'bash', 0.42);
            d.hp = 0;
            d.status = 'broken';
            if (bar) bar.doorOpen = true;
            events.push({
              type: 'door_broken',
              doorId: d.id,
              x: d.x + d.w * 0.5,
              y: d.y + d.h * 0.5,
            });
            events.push({ type: 'zombie_breach', x: d.x + d.w * 0.5, y: d.y + d.h * 0.5 });
          }
        }
        for (const wl of state.worklamps) {
          if (wl.built && wl.hp > 0 && dist(nextPos.x, nextPos.y, wl.x, wl.y) <= e.radius + 26) {
            triggerEnemyAnim(e, 'bash', 0.42);
            wl.hp = 0;
            wl.built = false;
            events.push({ type: 'worklamp_broken', worklampId: wl.id, x: wl.x, y: wl.y });
          }
        }

        // Resolve walls & cover (barricades & interior doors already smashed)
        const wallCheck = raycastWalls(e.x, e.y, nextPos.x, nextPos.y, map);
        resolveEntityCollisions(nextPos, e.radius, map, state.barricades, true, state.interiorDoors, state.traps);
        e.x = nextPos.x;
        e.y = nextPos.y;
        if (wallCheck.hit) {
          e.chargeTimer = 0;
        }

        // Damage players struck during charge
        if (e.attackCooldown <= 0) {
          for (const pid of state.playerOrder) {
            const p = state.players[pid];
            if (!p || p.status === 'dead') continue;
            if (dist(e.x, e.y, p.x, p.y) <= e.radius + PLAYER_RADIUS + 10 &&
                closedDoorHitT(state, e.x, e.y, p.x, p.y) === 1) {
              triggerEnemyAnim(e, 'attack', 0.36);
              applyDamageToPlayer(p, 34, events);
              e.attackCooldown = 0.45;
              break;
            }
          }
        }

        if ((e.chargeTimer ?? 0) <= 0) {
          e.chargeCooldown = 4.0;
        }
        continue;
      }

      // Initiate Breacher telegraph when within range
      const dTarget = dist(e.x, e.y, target.x, target.y);
      if (dTarget <= cfg.range && dTarget > 90 && (e.chargeCooldown ?? 0) <= 0) {
        const dx = target.x - e.x;
        const dy = target.y - e.y;
        const len = Math.hypot(dx, dy) || 1;
        e.chargeDirX = dx / len;
        e.chargeDirY = dy / len;
        e.angle = Math.atan2(e.chargeDirY, e.chargeDirX);
        e.telegraphTimer = BREACHER_TELEGRAPH_SEC;
        e.vx = 0;
        e.vy = 0;
        continue;
      }
    }

    // ===== GENERATOR RAIDERS: a share of melee zombies goes for the power once the house is empty or breached =====
    const raidGoal = generatorRaidGoal(state, map, e, houseEmpty);
    // ===== LOUD YARD: outdoor gunfire pulls nearby unalerted enemies toward the last shot =====
    const noise = state.yardNoise;
    const lure = !raidGoal && noise && noise.ttl > 0 && !e.ambush && !e.isBoss &&
      distSq(e.x, e.y, target.x, target.y) > YARD_NOISE_ALERT_RANGE ** 2 &&
      distSq(e.x, e.y, noise.x, noise.y) < YARD_NOISE_RADIUS ** 2 &&
      !isInsideCompound(e.x, e.y, map) ? noise : null;
    const gen = state.generator;
    if (raidGoal && gen && distToBarricade(e.x, e.y, gen) <= e.radius + 14 &&
        !raycastWalls(e.x, e.y, gen.x + gen.w / 2, gen.y + gen.h / 2, map, state).hit) {
      e.angle = Math.atan2(gen.y + gen.h / 2 - e.y, gen.x + gen.w / 2 - e.x);
      e.vx = 0;
      e.vy = 0;
      if (e.attackCooldown <= 0) {
        e.attackCooldown = cfg.attackIntervalSec;
        triggerEnemyAnim(e, 'bash', 0.42);
        bashGenerator(state, cfg.barricadeDamage, events);
      } else if (e.animState === 'move') {
        e.animState = 'bash';
      }
      continue;
    }

    // ===== WINDOW BREACH / CRAWL ROUTE FOR STANDARD ZOMBIES =====
    const breachWin = raidGoal || lure ? null : pickBreachWindow(state, map, e, target);
    if (breachWin) {
      const { win, outside, inside } = breachWin;
      const dToWin = distToBarricade(e.x, e.y, win);
      if (dToWin <= e.radius + 22) {
        const wcx = win.x + win.w * 0.5;
        const wcy = win.y + win.h * 0.5;
        e.angle = Math.atan2(wcy - e.y, wcx - e.x);
        e.vx = 0;
        e.vy = 0;
        if (win.tier > 0 && win.hp > 0) {
          if (e.attackCooldown <= 0) {
            e.attackCooldown = cfg.attackIntervalSec;
            triggerEnemyAnim(e, 'bash', 0.42);
            bashWindow(win, e, cfg.barricadeDamage, events);
          } else if (e.animState === 'move') {
            e.animState = 'bash';
          }
          continue;
        }
        // Unboarded window: smash intact glass and begin ~1.5s vulnerable crawl!
        if (win.glassIntact) {
          win.glassIntact = false;
          events.push({ type: 'window_shattered', windowId: win.id, x: wcx, y: wcy });
          events.push({ type: 'zombie_breach', x: wcx, y: wcy });
        }
        e.crawlWindowId = win.id;
        e.crawlTimer = WINDOW_CRAWL_SEC;
        e.crawlStartX = outside.x;
        e.crawlStartY = outside.y;
        e.crawlEndX = inside.x;
        e.crawlEndY = inside.y;
        e.animState = 'crawl';
        e.animTimer = WINDOW_CRAWL_SEC;
        e.animPhase = 0;
        continue;
      }
    }

    const navTarget = raidGoal ?? lure ?? (breachWin ? breachWin.outside : target);
    const goal = navigationWaypoint(map, e, navTarget, e.radius);
    const blockingBarricade = state.barricades.find((b) =>
      b.hp > 0 && b.doorOpen === false && distToBarricade(e.x, e.y, b) <= e.radius + 26 &&
      rayRectT(e.x, e.y, goal.x, goal.y, b) !== null
    );
    const blockingClosedExterior = !blockingBarricade && state.barricades.find((b) =>
      b.hp === 0 && !b.interior && b.doorOpen === false && (b.leafHp ?? INTERIOR_DOOR_MAX_HP) > 0 &&
      distToBarricade(e.x, e.y, b) <= e.radius + 26 &&
      rayRectT(e.x, e.y, goal.x, goal.y, b) !== null
    );
    const blockingSandbag = !blockingBarricade && !blockingClosedExterior && state.traps.find((trap) =>
      trap.kind === 'sandbag' && trap.built && trap.bounds &&
      distToBarricade(e.x, e.y, trap.bounds) <= e.radius + 22 &&
      rayRectT(e.x, e.y, goal.x, goal.y, trap.bounds) !== null);
    const blockingDoor = !blockingBarricade && !blockingClosedExterior
      ? state.interiorDoors.find((d) =>
          isInteriorDoorClosed(d, state.barricades) && !state.barricades.some((b) => b.id === d.id && b.hp > 0) &&
          distToBarricade(e.x, e.y, d) <= e.radius + 26 &&
          rayRectT(e.x, e.y, goal.x, goal.y, d) !== null
        )
      : undefined;

    const distToPlayer = dist(e.x, e.y, target.x, target.y);

    // ===== BOMBER CONTACT DETONATION =====
    if (e.kind === 'bomber' && distToPlayer <= e.radius + PLAYER_RADIUS + 12 &&
        closedDoorHitT(state, e.x, e.y, target.x, target.y) === 1) {
      killEnemyAtIndex(state, i, e.id, events);
      continue;
    }

    // 1. Bash blocking barricade
    if (blockingBarricade) {
      if (e.kind === 'marksman') {
        e.aimTimer = 0;
        e.aimTargetX = undefined;
        e.aimTargetY = undefined;
      }
      const bx = blockingBarricade.x + blockingBarricade.w * 0.5;
      const by = blockingBarricade.y + blockingBarricade.h * 0.5;
      e.angle = Math.atan2(by - e.y, bx - e.x);
      e.vx = 0;
      e.vy = 0;
      if (e.attackCooldown <= 0) {
        e.attackCooldown = cfg.attackIntervalSec;
        triggerEnemyAnim(e, 'bash', 0.42);
        bashBarricade(state, blockingBarricade, e, cfg.barricadeDamage, events);
      } else if (e.animState === 'move') {
        e.animState = 'bash';
      }
      continue;
    }

    // 1a. Bash closed unbarricaded exterior door
    if (blockingClosedExterior) {
      if (e.kind === 'marksman') {
        e.aimTimer = 0;
        e.aimTargetX = undefined;
        e.aimTargetY = undefined;
      }
      const dx = blockingClosedExterior.x + blockingClosedExterior.w * 0.5;
      const dy = blockingClosedExterior.y + blockingClosedExterior.h * 0.5;
      e.angle = Math.atan2(dy - e.y, dx - e.x);
      e.vx = 0;
      e.vy = 0;
      if (e.attackCooldown <= 0) {
        e.attackCooldown = cfg.attackIntervalSec;
        triggerEnemyAnim(e, 'bash', 0.42);
        const nextHp = Math.max(0, (blockingClosedExterior.leafHp ?? INTERIOR_DOOR_MAX_HP) - cfg.barricadeDamage);
        blockingClosedExterior.leafHp = nextHp;
        events.push({ type: 'door_damaged', doorId: blockingClosedExterior.id, x: dx, y: dy, hp: nextHp });
        if (nextHp <= 0) {
          blockingClosedExterior.doorOpen = true;
          events.push({ type: 'door_broken', doorId: blockingClosedExterior.id, x: dx, y: dy });
          events.push({ type: 'zombie_breach', x: dx, y: dy });
        }
      } else if (e.animState === 'move') {
        e.animState = 'bash';
      }
      continue;
    }

    if (blockingSandbag) {
      e.angle = Math.atan2(blockingSandbag.y - e.y, blockingSandbag.x - e.x);
      e.vx = 0;
      e.vy = 0;
      if (e.attackCooldown <= 0) {
        e.attackCooldown = cfg.attackIntervalSec;
        triggerEnemyAnim(e, 'bash', 0.42);
        bashSandbag(blockingSandbag, cfg.barricadeDamage, events);
      } else if (e.animState === 'move') {
        e.animState = 'bash';
      }
      continue;
    }

    // 1b. Bash closed interior wooden door blocking path
    if (blockingDoor) {
      if (e.kind === 'marksman') {
        e.aimTimer = 0;
        e.aimTargetX = undefined;
        e.aimTargetY = undefined;
      }
      const dx = blockingDoor.x + blockingDoor.w * 0.5;
      const dy = blockingDoor.y + blockingDoor.h * 0.5;
      e.angle = Math.atan2(dy - e.y, dx - e.x);
      e.vx = 0;
      e.vy = 0;
      if (e.attackCooldown <= 0) {
        e.attackCooldown = cfg.attackIntervalSec;
        triggerEnemyAnim(e, 'bash', 0.42);
        blockingDoor.hp = Math.max(0, blockingDoor.hp - cfg.barricadeDamage);
        events.push({
          type: 'door_damaged',
          doorId: blockingDoor.id,
          x: dx,
          y: dy,
          hp: blockingDoor.hp,
        });
        if (blockingDoor.hp <= 0) {
          blockingDoor.status = 'broken';
          const bar = state.barricades.find((b) => b.interior && b.id === blockingDoor.id);
          if (bar && bar.hp <= 0) bar.doorOpen = true;
          events.push({
            type: 'door_broken',
            doorId: blockingDoor.id,
            x: dx,
            y: dy,
          });
          events.push({ type: 'zombie_breach', x: dx, y: dy });
        }
      } else if (e.animState === 'move') {
        e.animState = 'bash';
      }
      continue;
    }

    // 1c. Bash undefended active worklamp when passing right beside it
    if (distToPlayer > e.radius + PLAYER_RADIUS + 26) {
      const nearbyLamp = state.worklamps.find(
        (wl) => wl.built && wl.hp > 0 && dist(e.x, e.y, wl.x, wl.y) <= e.radius + 32
      );
      if (nearbyLamp) {
        e.angle = Math.atan2(nearbyLamp.y - e.y, nearbyLamp.x - e.x);
        e.vx = 0;
        e.vy = 0;
        if (e.attackCooldown <= 0) {
          e.attackCooldown = cfg.attackIntervalSec;
          triggerEnemyAnim(e, 'bash', 0.42);
          nearbyLamp.hp = Math.max(0, nearbyLamp.hp - cfg.barricadeDamage);
          events.push({
            type: 'worklamp_damaged',
            worklampId: nearbyLamp.id,
            x: nearbyLamp.x,
            y: nearbyLamp.y,
            hp: nearbyLamp.hp,
          });
          if (nearbyLamp.hp <= 0) {
            nearbyLamp.built = false;
            events.push({
              type: 'worklamp_broken',
              worklampId: nearbyLamp.id,
              x: nearbyLamp.x,
              y: nearbyLamp.y,
            });
          }
        } else if (e.animState === 'move') {
          e.animState = 'bash';
        }
        continue;
      }
    }

    // 2. Marksman sightline laser lock (~1.1s, strictly respects solid wall LOS)
    if (e.kind === 'marksman') {
      const los = raycastWalls(e.x, e.y, target.x, target.y, map, state);
      if (!los.hit && distToPlayer <= cfg.range && distToPlayer > 95) {
        e.angle = Math.atan2(target.y - e.y, target.x - e.x);
        e.vx = 0;
        e.vy = 0;
        const maxRayX = e.x + Math.cos(e.angle) * cfg.range;
        const maxRayY = e.y + Math.sin(e.angle) * cfg.range;
        const rayClip = raycastWalls(e.x, e.y, maxRayX, maxRayY, map, state);
        e.aimTargetX = rayClip.x;
        e.aimTargetY = rayClip.y;

        if (e.attackCooldown <= 0) {
          e.aimTimer = (e.aimTimer ?? 0) + dt;
          if (e.aimTimer >= MARKSMAN_LOCK_SEC) {
            e.aimTimer = 0;
            e.attackCooldown = cfg.attackIntervalSec;
            const shotLos = raycastWalls(e.x, e.y, target.x, target.y, map, state);
            const sx = e.x + Math.cos(e.angle) * (e.radius + 4);
            const sy = e.y + Math.sin(e.angle) * (e.radius + 4);
            events.push({
              type: 'enemy_shot',
              enemyId: e.id,
              kind: 'marksman',
              x1: sx,
              y1: sy,
              x2: shotLos.hit ? shotLos.x : target.x,
              y2: shotLos.hit ? shotLos.y : target.y,
            });
            if (!shotLos.hit) {
              applyDamageToPlayer(target, 36, events);
            }
          }
        }
        continue;
      } else {
        e.aimTimer = 0;
        e.aimTargetX = undefined;
        e.aimTargetY = undefined;
      }
    }

    // 3. Juggernaut Boss sustained burst fire while advancing
    if (e.kind === 'juggernaut') {
      const los = raycastWalls(e.x, e.y, target.x, target.y, map, state);
      if (!los.hit && distToPlayer <= cfg.range && distToPlayer > 85) {
        e.angle = Math.atan2(target.y - e.y, target.x - e.x);
        if ((e.burstRemaining ?? 0) <= 0 && e.attackCooldown <= 0) {
          e.burstRemaining = 5;
          e.burstCooldown = 0;
        }
        if ((e.burstRemaining ?? 0) > 0) {
          e.burstCooldown = Math.max(0, (e.burstCooldown ?? 0) - dt);
          if (e.burstCooldown <= 0) {
            e.burstRemaining = (e.burstRemaining ?? 1) - 1;
            e.burstCooldown = 0.14;
            const spread = ((state.tick + e.burstRemaining) % 3 - 1) * 0.055;
            const shotAngle = e.angle + spread;
            const speed = 460;
            const sx = e.x + Math.cos(shotAngle) * (e.radius + 6);
            const sy = e.y + Math.sin(shotAngle) * (e.radius + 6);
            state.projectiles.push({
              id: `proj_${state.nextEntitySeq++}`,
              kind: 'jugg_round',
              ownerId: e.id,
              x: sx,
              y: sy,
              vx: Math.cos(shotAngle) * speed,
              vy: Math.sin(shotAngle) * speed,
              radius: 5,
              damage: 13,
              ttl: 1.35,
            });
            events.push({
              type: 'enemy_shot',
              enemyId: e.id,
              kind: 'juggernaut',
              x1: sx,
              y1: sy,
              x2: sx + Math.cos(shotAngle) * 70,
              y2: sy + Math.sin(shotAngle) * 70,
            });
            if (e.burstRemaining <= 0) {
              e.attackCooldown = cfg.attackIntervalSec;
            }
          }
          // Hold ground while firing burst
          e.vx = 0;
          e.vy = 0;
          continue;
        }
      }
    }

    // 4. Spitter ranged acid attack (with telegraph wind-up & spit heave anim)
    if (e.kind === 'spitter' && distToPlayer <= cfg.range && distToPlayer > 70) {
      const los = raycastWalls(e.x, e.y, target.x, target.y, map, state);
      if (!los.hit) {
        e.angle = Math.atan2(target.y - e.y, target.x - e.x);
        e.vx = 0;
        e.vy = 0;
        if (e.attackCooldown <= 0) {
          e.attackCooldown = cfg.attackIntervalSec;
          triggerEnemyAnim(e, 'spit', 0.38);
          const speed = 340;
          state.projectiles.push({
            id: `proj_${state.nextEntitySeq++}`,
            kind: 'acid',
            ownerId: e.id,
            x: e.x + Math.cos(e.angle) * (e.radius + 4),
            y: e.y + Math.sin(e.angle) * (e.radius + 4),
            vx: Math.cos(e.angle) * speed,
            vy: Math.sin(e.angle) * speed,
            radius: 6,
            damage: 14,
            ttl: 1.5,
          });
        } else if (e.attackCooldown <= 0.25 && e.animState === 'move') {
          e.animState = 'spit';
          e.animPhase = 0;
        }
        continue;
      }
    }

    // 5. Melee attack on player
    if (distToPlayer <= e.radius + PLAYER_RADIUS + 10 &&
        closedDoorHitT(state, e.x, e.y, target.x, target.y) === 1) {
      e.angle = Math.atan2(target.y - e.y, target.x - e.x);
      e.vx = 0;
      e.vy = 0;
      if (e.attackCooldown <= 0) {
        e.attackCooldown = cfg.attackIntervalSec;
        triggerEnemyAnim(e, 'attack', 0.36);
        applyDamageToPlayer(target, cfg.meleeDamage, events);
      } else if (e.animState === 'move') {
        e.animState = 'attack';
      }
      continue;
    }

    // 6. Follow the route with soft separation from nearby enemies.
    const dx = goal.x - e.x;
    const dy = goal.y - e.y;
    const len = Math.hypot(dx, dy);
    let dirX = len > 1e-4 ? dx / len : 0;
    let dirY = len > 1e-4 ? dy / len : 0;

    let sepX = 0;
    let sepY = 0;
    const count = enemies.length;
    for (let j = 0; j < count; j++) {
      if (i === j) continue;
      const other = enemies[j];
      const ox = e.x - other.x;
      const oy = e.y - other.y;
      const minSep = e.radius + other.radius + 4;
      const d2 = ox * ox + oy * oy;
      if (d2 > 1e-5 && d2 < minSep * minSep) {
        const d = Math.sqrt(d2);
        const weight = (minSep - d) / minSep;
        sepX += (ox / d) * weight;
        sepY += (oy / d) * weight;
      }
    }

    dirX += sepX * 0.7;
    dirY += sepY * 0.7;
    const finalLen = Math.hypot(dirX, dirY);
    if (finalLen > 1e-4) {
      dirX /= finalLen;
      dirY /= finalLen;
    }

    const effSpeed = e.slowTimer > 0 ? e.speed * 0.6 : e.speed;
    e.vx = dirX * effSpeed;
    e.vy = dirY * effSpeed;
    // Shielder keeps frontal shield facing target player while advancing
    if (e.kind === 'shielder') {
      e.angle = Math.atan2(target.y - e.y, target.x - e.x);
    } else {
      e.angle = Math.atan2(dirY, dirX);
    }

    const nextPos = { x: e.x + e.vx * dt, y: e.y + e.vy * dt };
    resolveEntityCollisions(nextPos, e.radius, map, state.barricades, true, state.interiorDoors, state.traps);
    e.x = nextPos.x;
    e.y = nextPos.y;
  }
}
