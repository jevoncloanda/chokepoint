import { getActiveWeaponSlot, squadObstructionHitT, WEAPONS } from './combat.js';
import { doorwayOccupied, findBestInteractPrompt } from './fortify.js';
import { circleIntersectsRect, dist, getMapById, isInsideCompound, isInteriorDoorClosed, raycastWalls, rayRectT } from './map.js';
import { navigationWaypoint } from './navigation.js';
import {
  BARRICADE_COST,
  BEAR_TRAP_REARM_COST,
  STEEL_BARRICADE_COST,
  PLAYER_RADIUS,
  PREP_DURATION_SEC,
  createNeutralInput,
  DT,
  GENERATOR_DEFENSE_TARGET,
  type EnemyState,
  GameState,
  MapDef,
  PlayerInput,
  PlayerState,
  Rect,
} from './types.js';

function moveToward(player: PlayerState, goalX: number, goalY: number, map: MapDef): { x: number; y: number } {
  const waypoint = navigationWaypoint(map, player, { x: goalX, y: goalY }, PLAYER_RADIUS);
  const dx = waypoint.x - player.x;
  const dy = waypoint.y - player.y;
  const distance = Math.hypot(dx, dy);
  return distance < 1e-4 ? { x: 0, y: 0 } : { x: dx / distance, y: dy / distance };
}

type BotInput = PlayerInput & { targetId?: string };

function approach(input: BotInput, player: PlayerState, point: { x: number; y: number }, map: MapDef): void {
  const movement = moveToward(player, point.x, point.y, map);
  input.moveX = movement.x;
  input.moveY = movement.y;
}

function actOnTarget(
  input: BotInput, player: PlayerState, state: GameState, map: MapDef,
  target: { id: string; x: number; y: number },
): void {
  input.targetId = target.id;
  const prompt = findBestInteractPrompt(state, player, map, target.id);
  if (prompt) {
    input.interact = prompt.affordable !== false && (prompt.kind === 'container' || prompt.kind === 'revive' ||
      player.interactTargetId === target.id || !player.prevInteract);
  } else {
    approach(input, player, target, map);
  }
}

/** Insert a tap and release into the route before crossing the leaf. */
function manageRouteDoor(input: BotInput, p: PlayerState, state: GameState, map: MapDef, claimed: Set<string>): void {
  if (p.status !== 'alive' || input.interact || Math.hypot(input.moveX, input.moveY) < 0.1) return;
  const tx = p.x + input.moveX * 75;
  const ty = p.y + input.moveY * 75;
  let door: (Rect & { id: string }) | undefined;
  let first = 1;
  for (const exterior of state.barricades) {
    if (exterior.interior || exterior.doorOpen !== false) continue;
    const t = rayRectT(p.x, p.y, tx, ty, exterior);
    if (t !== null && t < first) {
      first = t;
      door = exterior;
    }
  }
  for (const interior of state.interiorDoors) {
    if (!isInteriorDoorClosed(interior, state.barricades)) continue;
    const t = rayRectT(p.x, p.y, tx, ty, interior);
    if (t !== null && t < first) {
      first = t;
      door = interior;
    }
  }
  if (door && !claimed.has(door.id)) {
    claimed.add(door.id);
    input.targetId = door.id;
    input.interact = !p.prevInteract;
    input.moveX = 0;
    input.moveY = 0;
    input.dash = false;
    return;
  }
  if (!p.isBot || state.phase !== 'wave' || !isInsideCompound(p.x, p.y, map)) return;

  for (const exit of state.barricades) {
    if (exit.interior || exit.doorOpen === false || claimed.has(exit.id)) continue;
    const horizontal = exit.orientation === 'h';
    const cross = horizontal ? p.x : p.y;
    const start = horizontal ? exit.x : exit.y;
    const span = horizontal ? exit.w : exit.h;
    if (cross < start || cross > start + span) continue;
    const depth = horizontal ? p.y - exit.y - exit.h / 2 : p.x - exit.x - exit.w / 2;
    const velocity = horizontal ? p.vy : p.vx;
    const intent = horizontal ? input.moveY : input.moveX;
    const threshold = (horizontal ? exit.h : exit.w) / 2 + PLAYER_RADIUS + 4;
    // Close as the bot clears the threshold heading into the compound.
    if (Math.abs(depth) < threshold || Math.abs(depth - velocity * DT) >= threshold ||
        depth * intent < 0 || doorwayOccupied(state, exit)) continue;
    claimed.add(exit.id);
    input.targetId = exit.id;
    input.interact = !p.prevInteract;
    return;
  }
}

const DEFENSE_IDS = ['door_n', 'door_w', 'door_e', 'door_s'];

type DefenseOpening = Rect & { id: string; orientation: 'h' | 'v' };

const POST_OFFSETS = [0, -52, 52, -92, 92];
const POST_DEPTH_OFFSETS = [0, 36, 72];

function defensePost(opening: DefenseOpening, p: PlayerState, state: GameState, map: MapDef) {
  const cx = opening.x + opening.w / 2;
  const cy = opening.y + opening.h / 2;
  const horizontal = opening.orientation === 'h';
  const negativeInside = isInsideCompound(cx - (horizontal ? 0 : 55), cy - (horizontal ? 55 : 0), map);
  const positiveInside = isInsideCompound(cx + (horizontal ? 0 : 55), cy + (horizontal ? 55 : 0), map);
  const bounds = map.compoundBounds;
  const centerSide = horizontal ? cy - (bounds.y + bounds.h / 2) : cx - (bounds.x + bounds.w / 2);
  // Probe the floor on each side first. The Precinct sally port faces its courtyard
  // even though the opening is north of the center of the U-shaped compound.
  const normal = negativeInside !== positiveInside ? (negativeInside ? 1 : -1) : (centerSide >= 0 ? 1 : -1);
  const aim = horizontal ? normal * Math.PI / 2 : normal > 0 ? 0 : Math.PI;
  const span = horizontal ? opening.w : opening.h;
  const leafLength = span > 140 ? span / 2 : span;
  for (const offsetFromArc of POST_DEPTH_OFFSETS) {
    const depth = Math.max(124, leafLength + PLAYER_RADIUS + 12) + offsetFromArc;
    for (const offset of POST_OFFSETS) {
      const x = cx + (horizontal ? offset : -normal * depth);
      const y = cy + (horizontal ? -normal * depth : offset);
      if (!isInsideCompound(x, y, map) || raycastWalls(x, y, cx, cy, map).hit ||
          map.walls.some((r) => circleIntersectsRect(x, y, PLAYER_RADIUS + 8, r)) ||
          map.lowCover.some((r) => circleIntersectsRect(x, y, PLAYER_RADIUS + 8, r))) continue;
      if (state.playerOrder.some((id) => {
        const other = state.players[id];
        return id !== p.id && other.status !== 'dead' && dist(other.x, other.y, x, y) < 64;
      })) continue;
      return { x, y, aim };
    }
  }
  return { ...map.playerSpawns[p.colorIndex % map.playerSpawns.length], aim };
}

function defendCompound(
  input: BotInput, p: PlayerState, state: GameState, map: MapDef, role: number, range: number, claimed: Set<string>,
): void {
  const entrances = DEFENSE_IDS.flatMap((id) => {
    const door = map.doorways.find((entry) => entry.id === id);
    return door ? [door] : [];
  });
  const home = entrances[(role + state.wave - 1) % entrances.length];
  let enemy: EnemyState | undefined;
  let shootingLane = false;
  let bestScore = Infinity;

  for (const threat of state.enemies) {
    const distance = dist(p.x, p.y, threat.x, threat.y);
    const target = threat.crawlWindowId ?? threat.defenseTargetId;
    if (distance > Math.max(target ? 950 : 700, range)) continue;
    const human = target ? state.players[target] : undefined;
    const humanInDanger = human && !human.isBot && human.status !== 'dead';
    const urgent = (target === GENERATOR_DEFENSE_TARGET || humanInDanger || !!threat.crawlWindowId);
    const inside = isInsideCompound(threat.x, threat.y, map);
    const hasLos = !raycastWalls(p.x, p.y, threat.x, threat.y, map).hit &&
      squadObstructionHitT(state, p.x, p.y, threat.x, threat.y) === 1;
    if (!hasLos && !target && (!inside || distance > 360)) continue;

    const score = distance + (hasLos ? 0 : 110) - (urgent ? 220 : 0) - (inside ? 135 : 0) -
      (target && target === home?.id ? 125 : 0) + (claimed.has(threat.id) ? 145 : 0);
    if (score >= bestScore) continue;
    enemy = threat;
    shootingLane = hasLos;
    bestScore = score;
  }

  if (!enemy) {
    if (!home) return;
    const post = defensePost(home, p, state, map);
    if (dist(p.x, p.y, post.x, post.y) > 12) approach(input, p, post, map);
    input.aimAngle = post.aim + 0.67 * Math.sin(state.tick / 19 + role);
    return;
  }

  claimed.add(enemy.id);
  const distance = dist(p.x, p.y, enemy.x, enemy.y);
  input.aimAngle = Math.atan2(enemy.y - p.y, enemy.x - p.x);
  input.fire = shootingLane && distance <= range * 0.96;
  if (shootingLane && distance < 115 && distance > 0) {
    input.moveX = (p.x - enemy.x) / distance;
    input.moveY = (p.y - enemy.y) / distance;
    input.dash = distance < 68 && p.dashCooldown <= 0 && !p.prevDash;
    return;
  }

  if (shootingLane && distance <= range * 0.85) {
    const threshold = entrances.find((door) => circleIntersectsRect(p.x, p.y, PLAYER_RADIUS + 32, door));
    if (threshold) approach(input, p, defensePost(threshold, p, state, map), map);
    return;
  }
  const target = enemy.crawlWindowId ?? enemy.defenseTargetId;
  const opening = target && (map.windows.find((entry) => entry.id === target) ??
    entrances.find((entry) => entry.id === target));
  if (opening && !isInsideCompound(enemy.x, enemy.y, map)) {
    const post = defensePost(opening, p, state, map);
    if (dist(p.x, p.y, post.x, post.y) > 12) approach(input, p, post, map);
  } else {
    approach(input, p, enemy, map);
  }
}

function prepareSquadmate(
  input: BotInput, player: PlayerState, state: GameState, map: MapDef, claimed: Set<string>, recall: boolean
): void {
  const home = map.playerSpawns[player.colorIndex % map.playerSpawns.length];
  if (recall) {
    if (dist(player.x, player.y, home.x, home.y) > 45 || !isInsideCompound(player.x, player.y, map)) {
      approach(input, player, home, map);
      input.dash = !isInsideCompound(player.x, player.y, map) && player.dashCooldown === 0 && !player.prevDash;
    }
    return;
  }

  const weapon = !player.primary && state.drops.find((drop) => drop.kind === 'weapon' &&
    drop.weaponId !== 'glock17' && !claimed.has(drop.id) && dist(player.x, player.y, drop.x, drop.y) < 200);
  if (weapon) {
    claimed.add(weapon.id);
    actOnTarget(input, player, state, map, weapon);
    return;
  }

  const supplies = state.drops.find((drop) => !claimed.has(drop.id) &&
    ((drop.kind === 'salvage' && player.salvage < BARRICADE_COST * 4) || (drop.kind === 'ammo' && player.ammo < 75)) &&
    dist(player.x, player.y, drop.x, drop.y) < 130);
  if (supplies) {
    claimed.add(supplies.id);
    approach(input, player, supplies, map);
    return;
  }

  if (player.salvage >= BEAR_TRAP_REARM_COST + BARRICADE_COST && state.enemies.length === 0) {
    const trap = state.traps.find((t) => t.kind === 'bear_trap' && t.built && t.sprung &&
      !claimed.has(t.id) && dist(t.x, t.y, player.x, player.y) <= 150);
    if (trap) {
      claimed.add(trap.id);
      actOnTarget(input, player, state, map, trap);
      return;
    }
  }

  if (state.workbenchTier >= 2 && player.salvage >= STEEL_BARRICADE_COST + BARRICADE_COST) {
    let best = null;
    let bestCost = Infinity;
    for (const door of state.barricades) {
      if (door.tier !== 1 || door.hp !== door.maxHp || claimed.has(door.id) ||
          (!door.wasDamaged && !DEFENSE_IDS.includes(door.id))) continue;
      const d = dist(player.x, player.y, door.x + door.w / 2, door.y + door.h / 2);
      const cost = d - (door.wasDamaged ? 250 : 0) - (player.interactTargetId === door.id ? 1000 : 0);
      if (cost < bestCost && d / 155 + 2 < state.phaseTimer - 10) {
        best = door;
        bestCost = cost;
      }
    }
    if (best) {
      claimed.add(best.id);
      actOnTarget(input, player, state, map, { id: best.id, x: best.x + best.w / 2, y: best.y + best.h / 2 });
      return;
    }
  }

  const doors = state.barricades.filter((door) => (DEFENSE_IDS.includes(door.id) || door.id === 'courtyard_gate') &&
    door.hp < door.maxHp && !claimed.has(door.id));
  const damaged = doors.filter((door) => door.hp > 0);
  const repair = (damaged.length ? damaged : doors)
    .sort((a, b) => dist(player.x, player.y, a.x + a.w / 2, a.y + a.h / 2) -
      dist(player.x, player.y, b.x + b.w / 2, b.y + b.h / 2))[0];

  if (state.phaseTimer > 24 && (!repair?.hp || player.salvage < BARRICADE_COST) &&
      (!player.primary || player.salvage < BARRICADE_COST * 2)) {
    let best = null;
    let bestCost = Infinity;
    for (const crate of state.containers) {
      if (crate.opened || claimed.has(crate.id) || (crate.openerId && crate.openerId !== player.id)) continue;
      const outward = dist(player.x, player.y, crate.x, crate.y);
      const back = dist(crate.x, crate.y, home.x, home.y);
      if (back > 2200 || 13 + (outward + back) / 155 > state.phaseTimer) continue;
      const score = outward + 0.2 * back - (!player.primary && crate.kind === 'weapon_case' ? 400 : 0) -
        (crate.openerId === player.id ? 1200 : 0);
      if (score < bestCost) {
        best = crate;
        bestCost = score;
      }
    }
    if (best) {
      claimed.add(best.id);
      actOnTarget(input, player, state, map, best);
      return;
    }
  }

  if (repair && player.salvage >= BARRICADE_COST) {
    claimed.add(repair.id);
    actOnTarget(input, player, state, map, { id: repair.id, x: repair.x + repair.w / 2, y: repair.y + repair.h / 2 });
  } else if (dist(player.x, player.y, home.x, home.y) > 45) {
    approach(input, player, home, map);
  }
}

export function computeBotInputs(
  state: GameState,
  mapArg?: MapDef,
  squadOnly = false,
): Record<string, BotInput> {
  const map = mapArg ?? getMapById(state.mapId);
  const result: Record<string, BotInput> = {};
  const claimed = new Set<string>();
  const humans = state.playerOrder.map((id) => state.players[id]).filter((p) => !p.isBot && p.status === 'alive');
  const recall = state.phaseTimer <= 10 || (humans.length > 0 && humans.every((p) => p.ready));
  let role = 0;

  for (let idx = 0; idx < state.playerOrder.length; idx++) {
    const pid = state.playerOrder[idx];
    const p = state.players[pid];
    if (!p || (squadOnly && !p.isBot)) continue;
    const squadRole = p.isBot ? role++ : -1;
    const input: BotInput = createNeutralInput(state.tick);
    input.aimAngle = p.aimAngle;

    if (p.status === 'dead') {
      result[pid] = input;
      continue;
    }

    // Use medkit if injured, or stim when in combat during a wave
    if (p.status === 'alive') {
      if (p.utilities.medkit > 0 && p.hp < 55) {
        input.selectUtility = 'medkit';
        input.useUtility = state.tick % 2 === 0;
      } else if (p.utilities.stim > 0 && state.phase === 'wave' && p.stimTimer <= 0 && state.enemies.length >= 4) {
        input.selectUtility = 'stim';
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
      if (p.isBot) {
        if (p.status === 'alive') prepareSquadmate(input, p, state, map, claimed, recall);
        result[pid] = input;
        continue;
      }
      // 1. Pick up weapon drop if we have no primary
      if (!p.primary) {
        const drop = state.drops.find(
          (d) => d.kind === 'weapon' && d.weaponId !== 'glock17' && dist(p.x, p.y, d.x, d.y) < 420
        );
        if (drop) {
          const d = dist(p.x, p.y, drop.x, drop.y);
          if (d < 56) {
            input.interact = state.tick % 2 === 0;
          } else {
            const mv = moveToward(p, drop.x, drop.y, map);
            input.moveX = mv.x;
            input.moveY = mv.y;
          }
          result[pid] = input;
          continue;
        }
      }

      // 2. Scavenge a nearby unopened crate early in Prep if we need a primary or salvage
      if (state.phaseTimer > PREP_DURATION_SEC - 29 && (!p.primary || p.salvage < 30)) {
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
            const mv = moveToward(p, bestContainer.x, bestContainer.y, map);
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
            input.interact = true;
            input.targetId = openDoor.id;
          } else {
            const mv = moveToward(p, cx, cy, map);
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
        const mv = moveToward(p, home.x, home.y, map);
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
        if (ally && ally.status === 'downed' && (!p.isBot || !claimed.has(ally.id)) &&
            (!ally.reviverId || ally.reviverId === p.id)) {
          const d = dist(p.x, p.y, ally.x, ally.y) + (p.isBot && ally.isBot ? map.width : 0);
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
        const allySafe = !p.isBot || !state.enemies.some((enemy) =>
          dist(enemy.x, enemy.y, downedAlly.x, downedAlly.y) < 140 &&
          !raycastWalls(enemy.x, enemy.y, downedAlly.x, downedAlly.y, map).hit);
        if (p.isBot && allySafe && closestEnemyDist > 125) {
          claimed.add(downedAlly.id);
          input.aimAngle = Math.atan2(downedAlly.y - p.y, downedAlly.x - p.x);
          actOnTarget(input, p, state, map, downedAlly);
          result[pid] = input;
          continue;
        }
        if (!p.isBot && closestEnemyDist > 85) {
          if (bestAllyDist < 62) {
            input.interact = true;
            result[pid] = input;
            continue;
          }
          const mv = moveToward(p, downedAlly.x, downedAlly.y, map);
          input.moveX = mv.x;
          input.moveY = mv.y;
          result[pid] = input;
          continue;
        }
      }
    }

    if (p.isBot && p.status === 'alive' && state.phase === 'wave') {
      defendCompound(input, p, state, map, squadRole, activeDef.range, claimed);
      result[pid] = input;
      continue;
    }

    // 2. Find nearest enemy (preferring clear LOS)
    let bestEnemy = null;
    let bestScore = Infinity;
    for (const e of state.enemies) {
      const d = dist(p.x, p.y, e.x, e.y);
      const los = !raycastWalls(p.x, p.y, e.x, e.y, map).hit &&
        squadObstructionHitT(state, p.x, p.y, e.x, e.y) === 1;
      const score = d + (los ? 0 : 450);
      if (score < bestScore) {
        bestScore = score;
        bestEnemy = e;
      }
    }

    if (bestEnemy) {
      const d = dist(p.x, p.y, bestEnemy.x, bestEnemy.y);
      input.aimAngle = Math.atan2(bestEnemy.y - p.y, bestEnemy.x - p.x);
      const hasLos = !raycastWalls(p.x, p.y, bestEnemy.x, bestEnemy.y, map).hit &&
        squadObstructionHitT(state, p.x, p.y, bestEnemy.x, bestEnemy.y) === 1;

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
          const mv = moveToward(p, bestEnemy.x, bestEnemy.y, map);
          input.moveX = mv.x;
          input.moveY = mv.y;
        }
      }
    } else if (p.status === 'alive' && !isInsideCompound(p.x, p.y, map)) {
      const home = map.playerSpawns[idx % map.playerSpawns.length];
      const mv = moveToward(p, home.x, home.y, map);
      input.moveX = mv.x;
      input.moveY = mv.y;
    }

    result[pid] = input;
  }

  for (const id of state.playerOrder) {
    if (result[id]) manageRouteDoor(result[id], state.players[id], state, map, claimed);
  }
  return result;
}
