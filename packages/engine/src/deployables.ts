import { applyDamageToEnemy, killEnemyAtIndex, triggerExplosion } from './combat.js';
import { circleIntersectsRect, distSq, isInsideCompound, raycastWalls, resolveEntityCollisions } from './map.js';
import {
  BEAR_TRAP_DAMAGE, BEAR_TRAP_ROOT_SEC, type DeployableKind, type GameState, type MapDef, type Rect,
  type SimEvent, type TrapSlotState,
} from './types.js';

export const DEPLOYABLES = {
  bear_trap: { name: 'Bear Trap', cost: 15, tier: 1, cap: 6, hp: 1 },
  sandbag: { name: 'Sandbag Cover', cost: 20, tier: 1, cap: 4, hp: 180 },
  tripwire: { name: 'Tripwire Mine', cost: 30, tier: 2, cap: 3, hp: 1 },
} as const;

export function isDeployable(kind: TrapSlotState['kind']): kind is DeployableKind {
  return kind !== 'wire' && kind !== 'barrel';
}

function rectDistance(a: Rect, b: Rect): number {
  return Math.hypot(
    Math.max(0, a.x - b.x - b.w, b.x - a.x - a.w),
    Math.max(0, a.y - b.y - b.h, b.y - a.y - a.h),
  );
}

/** Fixed, safe build positions derived from the existing compound geometry. */
export function createDeployableSlots(map: MapDef): TrapSlotState[] {
  if (map.training) return [];
  const slots: TrapSlotState[] = [];
  const protectedSites = [...map.supplyStations, ...map.worklampSlots, ...map.containerSpawns, ...map.trapSlots];
  function reserve(kind: DeployableKind, x: number, y: number, bounds: Rect, radius: number): boolean {
    const point = { x, y, w: 0, h: 0 };
    const cover = kind === 'sandbag';
    if (!isInsideCompound(x, y, map) ||
        map.walls.some((r) => rectDistance(r, bounds) < (cover ? 90 : 24)) ||
        map.lowCover.some((r) => rectDistance(r, bounds) < (cover ? 76 : 24)) ||
        (cover && map.playerSpawns.some((p) => circleIntersectsRect(p.x, p.y, 52, bounds))) ||
        map.doorways.some((door) => rectDistance(door, point) < 94) ||
        map.windows.some((win) => rectDistance(win, point) < 94) ||
        protectedSites.some((s) => distSq(x, y, s.x, s.y) < 80 ** 2) ||
        slots.some((s) => distSq(x, y, s.x, s.y) < (cover && s.kind === 'sandbag' ? 150 : 92) ** 2)) {
      return false;
    }
    const spec = DEPLOYABLES[kind];
    slots.push({ id: `${kind}_${slots.length}`, kind, x, y, bounds, radius,
      hp: 0, maxHp: spec.hp, built: false, cost: spec.cost });
    return true;
  }

  let tripwires = 0;
  for (const door of map.doorways) {
    if (tripwires >= DEPLOYABLES.tripwire.cap) break;
    const h = door.orientation === 'h';
    const w = h ? 144 : 10;
    const length = h ? 10 : 144;
    for (const offset of [126, -126, 160, -160]) {
      const x = door.x + door.w / 2 + (h ? 0 : offset);
      const y = door.y + door.h / 2 + (h ? offset : 0);
      if (reserve('tripwire', x, y, { x: x - w / 2, y: y - length / 2, w, h: length }, 72)) {
        tripwires++;
        break;
      }
    }
  }

  for (const kind of ['sandbag', 'bear_trap'] as const) {
    const poses = kind === 'sandbag' ? [[72, 26], [26, 72]] : [[36, 36]];
    let count = 0;
    for (const [w, h] of poses) {
      for (const room of map.zones) {
        if (room.kind !== 'compound_floor') continue;
        for (let y = room.y + 48; y < room.y + room.h - 45 && count < DEPLOYABLES[kind].cap; y += 20) {
          for (let x = room.x + 48; x < room.x + room.w - 45 && count < DEPLOYABLES[kind].cap; x += 20) {
            if (reserve(kind, x, y, { x: x - w / 2, y: y - h / 2, w, h }, Math.max(w, h) / 2)) count++;
          }
        }
      }
    }
  }
  return slots;
}

const MINE_BLAST_RADIUS = 148;
const MINE_BLAST_DAMAGE = 108;

export function updateDeployableTriggers(state: GameState, map: MapDef, events: SimEvent[]): void {
  for (const trap of state.traps) {
    if (!trap.built || trap.sprung || trap.hp <= 0 || (trap.kind !== 'bear_trap' && trap.kind !== 'tripwire')) continue;
    for (let i = 0; i < state.enemies.length; i++) {
      const enemy = state.enemies[i];
      if (trap.kind === 'bear_trap') {
        if (distSq(enemy.x, enemy.y, trap.x, trap.y) > (enemy.radius + trap.radius) ** 2) continue;
        trap.sprung = true;
        state.runStats.trapsTriggered += 1;
        applyDamageToEnemy(state, enemy, BEAR_TRAP_DAMAGE);
        enemy.rootTimer = BEAR_TRAP_ROOT_SEC;
        enemy.vx = 0;
        enemy.vy = 0;
        enemy.telegraphTimer = 0;
        enemy.chargeTimer = 0;
        events.push({ type: 'trap_sprung', trapId: trap.id, x: trap.x, y: trap.y });
        events.push({ type: 'enemy_hit', enemyId: enemy.id, x: enemy.x, y: enemy.y, damage: BEAR_TRAP_DAMAGE });
        if (enemy.hp <= 0) killEnemyAtIndex(state, i, trap.ownerId ?? '', events);
      } else {
        if (!trap.bounds || !circleIntersectsRect(enemy.x, enemy.y, enemy.radius, trap.bounds)) continue;
        trap.built = false;
        trap.hp = 0;
        state.runStats.trapsTriggered += 1;
        triggerExplosion(state, trap.x, trap.y, MINE_BLAST_RADIUS, MINE_BLAST_DAMAGE, trap.ownerId ?? '', events);
        pushMineSurvivors(state, map, trap.x, trap.y);
      }
      break;
    }
  }
}

function pushMineSurvivors(state: GameState, map: MapDef, x: number, y: number): void {
  for (const enemy of state.enemies) {
    const dx = enemy.x - x;
    const dy = enemy.y - y;
    const distance = Math.hypot(dx, dy);
    if (distance > MINE_BLAST_RADIUS + enemy.radius || distance < 0.001 || (enemy.rootTimer ?? 0) > 0) continue;
    const push = 48 * (1 - 0.5 * distance / (MINE_BLAST_RADIUS + enemy.radius)) / distance;
    const hit = raycastWalls(enemy.x, enemy.y, enemy.x + dx * push, enemy.y + dy * push, map);
    const pos = { x: hit.x, y: hit.y };
    resolveEntityCollisions(pos, enemy.radius, map, state.barricades, true, state.interiorDoors, state.traps);
    enemy.x = pos.x;
    enemy.y = pos.y;
  }
}
