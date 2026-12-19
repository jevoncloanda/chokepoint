import { applyDamageToPlayer } from './combat.js';
import {
  clamp,
  dist,
  distSq,
  isInsideCompound,
  raycastWalls,
  resolveEntityCollisions,
} from './map.js';
import { Rng } from './rng.js';
import {
  DoorwayBarricadeState,
  EnemyKind,
  EnemyState,
  GameState,
  MapDef,
  MAX_ACTIVE_ENEMIES,
  PlayerState,
  SimEvent,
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

export function chooseEnemyKind(wave: number, rng: Rng): EnemyKind {
  const roll = rng.next();
  if (wave === 1) {
    if (roll < 0.72) return 'swarmer';
    if (roll < 0.88) return 'spitter';
    return 'brute';
  }
  const bruteChance = Math.min(0.28, 0.14 + wave * 0.025);
  const spitterChance = Math.min(0.28, 0.18 + wave * 0.02);
  if (roll < bruteChance) return 'brute';
  if (roll < bruteChance + spitterChance) return 'spitter';
  return 'swarmer';
}

export function spawnWaveEnemy(
  state: GameState,
  map: MapDef,
  rng: Rng
): EnemyState | null {
  if (state.enemiesRemainingToSpawn <= 0) return null;
  if (state.enemies.length >= MAX_ACTIVE_ENEMIES) return null;

  const spawn = rng.pick(map.enemySpawns);
  const kind = chooseEnemyKind(state.wave, rng);
  const cfg = ENEMY_CONFIGS[kind];
  const waveHpScale = 1 + (state.wave - 1) * 0.14;

  const pos = {
    x: spawn.x + rng.range(-24, 24),
    y: spawn.y + rng.range(-24, 24),
  };
  resolveEntityCollisions(pos, cfg.radius, map, state.barricades, true);

  const maxHp = Math.round(cfg.hp * waveHpScale);
  const enemy: EnemyState = {
    id: `enemy_${state.nextEntitySeq++}`,
    kind,
    x: pos.x,
    y: pos.y,
    vx: 0,
    vy: 0,
    angle: 0,
    hp: maxHp,
    maxHp,
    radius: cfg.radius,
    speed: cfg.speed * (1 + Math.min(0.25, (state.wave - 1) * 0.03)),
    attackCooldown: 0.4,
    slowTimer: 0,
  };

  state.enemies.push(enemy);
  state.enemiesRemainingToSpawn -= 1;
  return enemy;
}

function findNearestTargetPlayer(
  state: GameState,
  x: number,
  y: number
): PlayerState | null {
  let best: PlayerState | null = null;
  let bestD2 = Infinity;
  // Prefer alive players over downed players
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

function distToBarricade(px: number, py: number, b: DoorwayBarricadeState): number {
  const cx = clamp(px, b.x, b.x + b.w);
  const cy = clamp(py, b.y, b.y + b.h);
  return Math.hypot(px - cx, py - cy);
}

function findNearestDoorway(
  x: number,
  y: number,
  barricades: readonly DoorwayBarricadeState[]
): DoorwayBarricadeState {
  let best = barricades[0];
  let bestScore = Infinity;
  for (const b of barricades) {
    const cx = b.x + b.w * 0.5;
    const cy = b.y + b.h * 0.5;
    // Slight preference for open doorways if close, so hordes exploit breaches
    const d = dist(x, y, cx, cy) + (b.hp > 0 ? 110 : 0);
    if (d < bestScore) {
      bestScore = d;
      best = b;
    }
  }
  return best;
}

export function updateEnemies(
  state: GameState,
  map: MapDef,
  dt: number,
  events: SimEvent[]
): void {
  const enemies = state.enemies;
  const count = enemies.length;

  for (let i = 0; i < count; i++) {
    const e = enemies[i];
    const cfg = ENEMY_CONFIGS[e.kind];

    if (e.attackCooldown > 0) e.attackCooldown = Math.max(0, e.attackCooldown - dt);
    if (e.slowTimer > 0) e.slowTimer = Math.max(0, e.slowTimer - dt);

    const target = findNearestTargetPlayer(state, e.x, e.y);
    if (!target) {
      e.vx = 0;
      e.vy = 0;
      continue;
    }

    const enemyInCompound = isInsideCompound(e.x, e.y, map);
    const targetInCompound = isInsideCompound(target.x, target.y, map);

    let goalX = target.x;
    let goalY = target.y;
    let blockingBarricade: DoorwayBarricadeState | null = null;

    // Route through nearest compound doorway when crossing perimeter
    if (enemyInCompound !== targetInCompound && state.barricades.length > 0) {
      const door = findNearestDoorway(e.x, e.y, state.barricades);
      const doorCx = door.x + door.w * 0.5;
      const doorCy = door.y + door.h * 0.5;
      const distToDoor = distToBarricade(e.x, e.y, door);

      if (door.hp > 0 && distToDoor <= e.radius + 26) {
        blockingBarricade = door;
      } else if (dist(e.x, e.y, doorCx, doorCy) > 36) {
        goalX = doorCx;
        goalY = doorCy;
      }
    } else if (!enemyInCompound) {
      // Also check if an intact barricade is directly in front of the enemy
      for (const b of state.barricades) {
        if (b.hp > 0 && distToBarricade(e.x, e.y, b) <= e.radius + 22) {
          blockingBarricade = b;
          break;
        }
      }
    }

    const distToPlayer = dist(e.x, e.y, target.x, target.y);

    // 1. Bash blocking barricade
    if (blockingBarricade) {
      const bx = blockingBarricade.x + blockingBarricade.w * 0.5;
      const by = blockingBarricade.y + blockingBarricade.h * 0.5;
      e.angle = Math.atan2(by - e.y, bx - e.x);
      e.vx = 0;
      e.vy = 0;
      if (e.attackCooldown <= 0) {
        e.attackCooldown = cfg.attackIntervalSec;
        blockingBarricade.hp = Math.max(0, blockingBarricade.hp - cfg.barricadeDamage);
        events.push({
          type: 'barricade_damaged',
          barricadeId: blockingBarricade.id,
          x: bx,
          y: by,
          hp: blockingBarricade.hp,
        });
        if (blockingBarricade.hp <= 0) {
          events.push({
            type: 'barricade_broken',
            barricadeId: blockingBarricade.id,
            x: bx,
            y: by,
          });
        }
      }
      continue;
    }

    // 2. Spitter ranged acid attack when in range and LOS is clear
    if (e.kind === 'spitter' && distToPlayer <= cfg.range && distToPlayer > 70) {
      const los = raycastWalls(e.x, e.y, target.x, target.y, map);
      if (!los.hit) {
        e.angle = Math.atan2(target.y - e.y, target.x - e.x);
        e.vx = 0;
        e.vy = 0;
        if (e.attackCooldown <= 0) {
          e.attackCooldown = cfg.attackIntervalSec;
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
        }
        continue;
      }
    }

    // 3. Melee attack on player
    if (distToPlayer <= e.radius + 16 + 10) {
      e.angle = Math.atan2(target.y - e.y, target.x - e.x);
      e.vx = 0;
      e.vy = 0;
      if (e.attackCooldown <= 0) {
        e.attackCooldown = cfg.attackIntervalSec;
        applyDamageToPlayer(target, cfg.meleeDamage, events);
      }
      continue;
    }

    // 4. Steer toward goal with simple obstacle whisker + separation
    const dx = goalX - e.x;
    const dy = goalY - e.y;
    const len = Math.hypot(dx, dy);
    let dirX = len > 1e-4 ? dx / len : 0;
    let dirY = len > 1e-4 ? dy / len : 0;

    // Lookahead obstacle avoidance against walls
    const lookDist = e.radius + 32;
    const aheadHit = raycastWalls(e.x, e.y, e.x + dirX * lookDist, e.y + dirY * lookDist, map);
    if (aheadHit.hit) {
      // Pick clearer side tangent
      const leftX = -dirY;
      const leftY = dirX;
      const rightX = dirY;
      const rightY = -dirX;
      const hitL = raycastWalls(e.x, e.y, e.x + leftX * 48, e.y + leftY * 48, map).t;
      const hitR = raycastWalls(e.x, e.y, e.x + rightX * 48, e.y + rightY * 48, map).t;
      if (hitL >= hitR) {
        dirX = leftX * 0.85 + dirX * 0.15;
        dirY = leftY * 0.85 + dirY * 0.15;
      } else {
        dirX = rightX * 0.85 + dirX * 0.15;
        dirY = rightY * 0.85 + dirY * 0.15;
      }
    }

    // Soft separation from nearby enemies
    let sepX = 0;
    let sepY = 0;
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
    e.angle = Math.atan2(dirY, dirX);

    const nextPos = { x: e.x + e.vx * dt, y: e.y + e.vy * dt };
    resolveEntityCollisions(nextPos, e.radius, map, state.barricades, true);
    e.x = nextPos.x;
    e.y = nextPos.y;
  }
}
