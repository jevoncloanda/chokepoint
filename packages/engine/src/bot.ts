import { getActiveWeaponSlot, WEAPONS } from './combat.js';
import { dist, getMapById, isInsideCompound, raycastWalls } from './map.js';
import {
  BARRICADE_COST,
  createNeutralInput,
  GameState,
  MapDef,
  PlayerInput,
  PlayerState,
} from './types.js';

function steerToward(
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  map: MapDef
): { x: number; y: number } {
  const dx = toX - fromX;
  const dy = toY - fromY;
  const d = Math.hypot(dx, dy);
  if (d < 8) return { x: 0, y: 0 };
  let nx = dx / d;
  let ny = dy / d;

  const hit = raycastWalls(fromX, fromY, fromX + nx * 46, fromY + ny * 46, map);
  if (hit.hit) {
    const lx = -ny;
    const ly = nx;
    const rx = ny;
    const ry = -nx;
    const tl = raycastWalls(fromX, fromY, fromX + lx * 54, fromY + ly * 54, map).t;
    const tr = raycastWalls(fromX, fromY, fromX + rx * 54, fromY + ry * 54, map).t;
    if (tl >= tr) {
      nx = lx;
      ny = ly;
    } else {
      nx = rx;
      ny = ry;
    }
  }
  return { x: nx, y: ny };
}

function moveToCompoundPoint(
  player: PlayerState,
  goalX: number,
  goalY: number,
  map: MapDef
): { x: number; y: number } {
  const inCompound = isInsideCompound(player.x, player.y, map);
  const goalInCompound = isInsideCompound(goalX, goalY, map);

  if (inCompound !== goalInCompound) {
    let bestDoor = map.doorways[0];
    let bestD = Infinity;
    for (const d of map.doorways) {
      const cx = d.x + d.w * 0.5;
      const cy = d.y + d.h * 0.5;
      const distSum = dist(player.x, player.y, cx, cy) + dist(cx, cy, goalX, goalY);
      if (distSum < bestD) {
        bestD = distSum;
        bestDoor = d;
      }
    }
    const doorCx = bestDoor.x + bestDoor.w * 0.5;
    const doorCy = bestDoor.y + bestDoor.h * 0.5;
    if (dist(player.x, player.y, doorCx, doorCy) > 36) {
      return steerToward(player.x, player.y, doorCx, doorCy, map);
    }
  }

  return steerToward(player.x, player.y, goalX, goalY, map);
}

export function computeBotInputs(
  state: GameState,
  mapArg?: MapDef
): Record<string, PlayerInput> {
  const map = mapArg ?? getMapById(state.mapId);
  const result: Record<string, PlayerInput> = {};

  for (let idx = 0; idx < state.playerOrder.length; idx++) {
    const pid = state.playerOrder[idx];
    const p = state.players[pid];
    if (!p) continue;

    const input = createNeutralInput(state.tick);

    if (p.status === 'dead') {
      result[pid] = input;
      continue;
    }

    // Use medkit if injured, or stim when in combat during a wave
    if (p.status === 'alive' && p.utilityCount > 0) {
      if (p.utility === 'medkit' && p.hp < 55) {
        input.useUtility = state.tick % 2 === 0;
      } else if (p.utility === 'stim' && state.phase === 'wave' && p.stimTimer <= 0 && state.enemies.length >= 4) {
        input.useUtility = state.tick % 2 === 0;
      }
    }

    // Switch to primary when it has ammo, or fall back to unlimited sidearm when primary is dry
    if (p.status === 'alive' && p.primary) {
      const primaryHasAmmo = p.primary.mag > 0 || p.ammo > 0;
      if (p.activeSlot === 'sidearm' && primaryHasAmmo) {
        input.swap = state.tick % 2 === 0;
      } else if (p.activeSlot === 'primary' && !primaryHasAmmo) {
        input.swap = state.tick % 2 === 0;
      }
    }

    // Reload if empty
    const activeSlot = getActiveWeaponSlot(p);
    const activeDef = WEAPONS[activeSlot.weaponId];
    if (activeSlot.mag === 0 && (activeDef.unlimitedReserve || p.ammo > 0)) {
      input.reload = true;
    }

    if (state.phase === 'prep') {
      // 1. Pick up weapon drop if we have no primary
      if (!p.primary) {
        const drop = state.drops.find(
          (d) => d.kind === 'weapon' && dist(p.x, p.y, d.x, d.y) < 420
        );
        if (drop) {
          const d = dist(p.x, p.y, drop.x, drop.y);
          if (d < 56) {
            input.interact = state.tick % 2 === 0;
          } else {
            const mv = moveToCompoundPoint(p, drop.x, drop.y, map);
            input.moveX = mv.x;
            input.moveY = mv.y;
          }
          result[pid] = input;
          continue;
        }
      }

      // 2. Scavenge a nearby unopened crate early in Prep if we need a primary or salvage
      if (state.phaseTimer > 16 && (!p.primary || p.salvage < 30)) {
        let bestContainer = null;
        let bestDist = 750;
        for (const c of state.containers) {
          if (c.opened) continue;
          const d = dist(p.x, p.y, c.x, c.y);
          if (d < bestDist) {
            bestDist = d;
            bestContainer = c;
          }
        }
        if (bestContainer) {
          if (bestDist < 54) {
            input.interact = true;
          } else {
            const mv = moveToCompoundPoint(p, bestContainer.x, bestContainer.y, map);
            input.moveX = mv.x;
            input.moveY = mv.y;
          }
          result[pid] = input;
          continue;
        }
      }

      // 3. Build an open barricade if we have enough salvage
      if (p.salvage >= BARRICADE_COST) {
        const targetDoor = state.barricades[idx % state.barricades.length];
        const openDoor =
          targetDoor && targetDoor.hp < targetDoor.maxHp
            ? targetDoor
            : state.barricades.find((b) => b.hp < b.maxHp);
        if (openDoor) {
          const cx = openDoor.x + openDoor.w * 0.5;
          const cy = openDoor.y + openDoor.h * 0.5;
          const d = dist(p.x, p.y, cx, cy);
          if (d < 78) {
            input.interact = state.tick % 2 === 0;
          } else {
            const mv = moveToCompoundPoint(p, cx, cy, map);
            input.moveX = mv.x;
            input.moveY = mv.y;
          }
          result[pid] = input;
          continue;
        }
      }

      // 4. Return to compound and ready up
      const home = map.playerSpawns[idx % map.playerSpawns.length];
      if (!isInsideCompound(p.x, p.y, map) || dist(p.x, p.y, home.x, home.y) > 90) {
        const mv = moveToCompoundPoint(p, home.x, home.y, map);
        input.moveX = mv.x;
        input.moveY = mv.y;
      } else if (!p.ready) {
        input.ready = state.tick % 2 === 0;
      }
      result[pid] = input;
      continue;
    }

    // ===== WAVE PHASE =====
    // 1. Revive downed teammate if alive and no enemy is immediately on top of us
    if (p.status === 'alive') {
      let downedAlly: PlayerState | null = null;
      let bestAllyDist = Infinity;
      for (const otherId of state.playerOrder) {
        if (otherId === pid) continue;
        const ally = state.players[otherId];
        if (ally && ally.status === 'downed') {
          const d = dist(p.x, p.y, ally.x, ally.y);
          if (d < bestAllyDist) {
            bestAllyDist = d;
            downedAlly = ally;
          }
        }
      }
      if (downedAlly) {
        const closestEnemyDist = state.enemies.reduce(
          (min, e) => Math.min(min, dist(p.x, p.y, e.x, e.y)),
          Infinity
        );
        if (closestEnemyDist > 85) {
          if (bestAllyDist < 62) {
            input.interact = true;
            result[pid] = input;
            continue;
          }
          const mv = moveToCompoundPoint(p, downedAlly.x, downedAlly.y, map);
          input.moveX = mv.x;
          input.moveY = mv.y;
          result[pid] = input;
          continue;
        }
      }
    }

    // 2. Find nearest enemy (preferring clear LOS)
    let bestEnemy = null;
    let bestScore = Infinity;
    for (const e of state.enemies) {
      const d = dist(p.x, p.y, e.x, e.y);
      const los = !raycastWalls(p.x, p.y, e.x, e.y, map).hit;
      const score = d + (los ? 0 : 450);
      if (score < bestScore) {
        bestScore = score;
        bestEnemy = e;
      }
    }

    if (bestEnemy) {
      const d = dist(p.x, p.y, bestEnemy.x, bestEnemy.y);
      input.aimAngle = Math.atan2(bestEnemy.y - p.y, bestEnemy.x - p.x);
      const hasLos = !raycastWalls(p.x, p.y, bestEnemy.x, bestEnemy.y, map).hit;

      if (hasLos && d <= activeDef.range * 0.96) {
        input.fire = true;
      }

      if (p.status === 'alive') {
        if (d < 130) {
          // Backpedal / kite away
          const awayX = p.x - bestEnemy.x;
          const awayY = p.y - bestEnemy.y;
          const len = Math.hypot(awayX, awayY) || 1;
          input.moveX = awayX / len;
          input.moveY = awayY / len;
          if (d < 68 && p.dashCooldown <= 0) {
            input.dash = state.tick % 2 === 0;
          }
        } else if (!hasLos || d > activeDef.range * 0.78) {
          // Advance toward doorway/line of sight inside compound
          const mv = moveToCompoundPoint(p, bestEnemy.x, bestEnemy.y, map);
          input.moveX = mv.x;
          input.moveY = mv.y;
        }
      }
    } else if (p.status === 'alive' && !isInsideCompound(p.x, p.y, map)) {
      const home = map.playerSpawns[idx % map.playerSpawns.length];
      const mv = moveToCompoundPoint(p, home.x, home.y, map);
      input.moveX = mv.x;
      input.moveY = mv.y;
    }

    result[pid] = input;
  }

  return result;
}
