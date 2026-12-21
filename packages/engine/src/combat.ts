import { closedDoorHitT, distSq, raycastWalls, rayCircleT, rayRectT } from './map.js';
import { Rng } from './rng.js';
import {
  EnemyState,
  GameState,
  MapDef,
  PLAYER_MAX_HP,
  PlayerState,
  SimEvent,
  STIM_DURATION_SEC,
  SurfaceMaterial,
  UTILITY_CAP,
  UTILITY_ORDER,
  UtilityCounts,
  UtilityType,
  WeaponDef,
  WeaponId,
  WeaponSlotState,
} from './types.js';

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  glock17: {
    id: 'glock17',
    name: 'Glock 17',
    slot: 'sidearm',
    damage: 24,
    pellets: 1,
    spreadRad: 0.035,
    fireIntervalSec: 0.24,
    magSize: 15,
    reloadSec: 1.25,
    range: 620,
    unlimitedReserve: true,
    automatic: false,
    pierce: 1,
    moveSpeedMul: 1.0,
  },
  m870: {
    id: 'm870',
    name: 'M870',
    slot: 'primary',
    damage: 20,
    pellets: 6,
    spreadRad: 0.24,
    fireIntervalSec: 0.78,
    magSize: 6,
    reloadSec: 1.85,
    range: 420,
    unlimitedReserve: false,
    automatic: false,
    pierce: 1,
    moveSpeedMul: 0.98,
  },
  mp5: {
    id: 'mp5',
    name: 'MP5',
    slot: 'primary',
    damage: 22,
    pellets: 1,
    spreadRad: 0.065,
    fireIntervalSec: 0.1,
    magSize: 30,
    reloadSec: 1.55,
    range: 560,
    unlimitedReserve: false,
    automatic: true,
    pierce: 1,
    moveSpeedMul: 1.0,
  },
  ak47: {
    id: 'ak47',
    name: 'AK-47',
    slot: 'primary',
    damage: 38,
    pellets: 1,
    spreadRad: 0.045,
    fireIntervalSec: 0.15,
    magSize: 28,
    reloadSec: 1.8,
    range: 740,
    unlimitedReserve: false,
    automatic: true,
    pierce: 1,
    moveSpeedMul: 0.96,
  },
  m24: {
    id: 'm24',
    name: 'M24 DMR',
    slot: 'primary',
    damage: 88,
    pellets: 1,
    spreadRad: 0.012,
    fireIntervalSec: 0.56,
    magSize: 8,
    reloadSec: 1.9,
    range: 920,
    unlimitedReserve: false,
    automatic: false,
    pierce: 3,
    moveSpeedMul: 0.95,
  },
  m249: {
    id: 'm249',
    name: 'M249 LMG',
    slot: 'primary',
    damage: 28,
    pellets: 1,
    spreadRad: 0.095,
    fireIntervalSec: 0.085,
    magSize: 75,
    reloadSec: 2.75,
    range: 680,
    unlimitedReserve: false,
    automatic: true,
    pierce: 1,
    moveSpeedMul: 0.84,
  },
};

export const PRIMARY_WEAPONS: readonly WeaponId[] = ['m870', 'mp5', 'ak47', 'm24', 'm249'];

export function createWeaponSlot(weaponId: WeaponId): WeaponSlotState {
  return {
    weaponId,
    mag: WEAPONS[weaponId].magSize,
  };
}

export function getActiveWeaponSlot(player: PlayerState): WeaponSlotState {
  if (player.status === 'downed') {
    return player.sidearm;
  }
  if (player.activeSlot === 'primary' && player.primary) {
    return player.primary;
  }
  return player.sidearm;
}

export function startReload(player: PlayerState, events: SimEvent[]): boolean {
  if (player.status === 'dead' || player.reloadTimer > 0) return false;
  const slot = getActiveWeaponSlot(player);
  const def = WEAPONS[slot.weaponId];
  if (slot.mag >= def.magSize) return false;
  if (!def.unlimitedReserve && player.ammo <= 0) return false;

  player.reloadTimer = def.reloadSec;
  events.push({ type: 'reload_start', playerId: player.id, weaponId: def.id });
  return true;
}

export function updateReload(player: PlayerState, dt: number, events: SimEvent[]): void {
  if (player.reloadTimer <= 0) return;
  const haste = player.stimTimer > 0 ? 1.65 : 1.0;
  player.reloadTimer -= dt * haste;
  if (player.reloadTimer > 0) return;
  player.reloadTimer = 0;

  const slot = getActiveWeaponSlot(player);
  const def = WEAPONS[slot.weaponId];
  const needed = def.magSize - slot.mag;
  if (needed <= 0) return;

  if (def.unlimitedReserve) {
    slot.mag = def.magSize;
  } else {
    const take = Math.min(needed, player.ammo);
    slot.mag += take;
    player.ammo -= take;
  }
  events.push({ type: 'reload_done', playerId: player.id, weaponId: def.id });
}

export function applyDamageToPlayer(
  player: PlayerState,
  damage: number,
  events: SimEvent[]
): void {
  if (player.status === 'dead' || damage <= 0) return;
  if (player.status === 'downed') {
    player.bleedoutTimer = Math.max(0, player.bleedoutTimer - damage * 0.08);
    events.push({ type: 'player_hit', playerId: player.id, x: player.x, y: player.y, damage });
    return;
  }

  player.hp = Math.max(0, player.hp - damage);
  events.push({ type: 'player_hit', playerId: player.id, x: player.x, y: player.y, damage });

  if (player.hp <= 0) {
    player.status = 'downed';
    player.hp = 0;
    player.bleedoutTimer = 30.0;
    player.reviveProgress = 0;
    player.reviverId = null;
    player.activeSlot = 'sidearm';
    player.reloadTimer = 0;
    player.stimTimer = 0;
    player.ready = false;
    player.interactProgress = 0;
    player.interactTargetId = null;
    player.interactTargetKind = null;
    events.push({ type: 'player_downed', playerId: player.id, x: player.x, y: player.y });
  }
}

export function triggerExplosion(
  state: GameState,
  x: number,
  y: number,
  radius: number,
  damage: number,
  ownerId: string,
  events: SimEvent[],
  isEnemyBlast = false
): void {
  events.push({ type: 'explosion', x, y, radius });
  const r2 = radius * radius;

  // Damage enemies in blast radius (bypasses Shielder frontal shield)
  // Bomber kills can detonate recursively and remove other enemies from the live list.
  const targets = state.enemies.slice();
  for (let i = targets.length - 1; i >= 0; i--) {
    const enemy = targets[i];
    const liveIndex = state.enemies.indexOf(enemy);
    if (liveIndex < 0) continue;
    const hitR = radius + enemy.radius;
    const d2 = distSq(x, y, enemy.x, enemy.y);
    if (d2 <= hitR * hitR) {
      const falloff = 1 - 0.45 * (Math.sqrt(d2) / Math.max(1, hitR));
      const dmg = Math.round(damage * Math.max(0.45, falloff));
      applyDamageToEnemy(state, enemy, dmg);
      events.push({ type: 'enemy_hit', enemyId: enemy.id, x: enemy.x, y: enemy.y, damage: dmg });
      if (enemy.hp <= 0) {
        killEnemyAtIndex(state, liveIndex, ownerId, events);
      }
    }
  }

  // Enemy blasts (Bombers) always damage nearby players; friendly blasts respect friendlyFire
  if (isEnemyBlast || state.friendlyFire) {
    for (const pid of state.playerOrder) {
      const p = state.players[pid];
      if (!p || p.status === 'dead') continue;
      const d2 = distSq(x, y, p.x, p.y);
      if (d2 <= r2) {
        const falloff = 1 - 0.4 * (Math.sqrt(d2) / Math.max(1, radius));
        const mult = isEnemyBlast ? 0.55 : 0.35;
        applyDamageToPlayer(p, Math.max(10, Math.round(damage * mult * falloff)), events);
      }
    }
  }

  // Chain-detonate built explosive barrels within radius
  for (const trap of state.traps) {
    if (trap.kind === 'barrel' && trap.built && trap.hp > 0) {
      const d2 = distSq(x, y, trap.x, trap.y);
      if (d2 > 1 && d2 <= r2) {
        trap.built = false;
        trap.hp = 0;
        state.runStats.trapsTriggered += 1;
        triggerExplosion(state, trap.x, trap.y, 175, 165, ownerId, events, false);
      }
    }
  }
}

/** Apply enemy damage without changing combat behavior; exclude overkill from stats. */
export function applyDamageToEnemy(state: GameState, enemy: EnemyState, damage: number): void {
  state.runStats.damageDealt += Math.min(Math.max(0, enemy.hp), damage);
  enemy.hp -= damage;
}

export function killEnemyAtIndex(
  state: GameState,
  index: number,
  killerId: string,
  events: SimEvent[]
): void {
  const enemy = state.enemies[index];
  if (!enemy) return;
  state.enemies.splice(index, 1);
  state.totalKills += 1;
  state.runStats.kills += 1;

  const rewardMap: Record<typeof enemy.kind, number> = {
    swarmer: 5,
    spitter: 8,
    bomber: 10,
    shielder: 12,
    marksman: 12,
    brute: 14,
    juggernaut: 45,
    breacher: 60,
  };
  const squadBonus = Math.max(0, Math.min(5, state.playerOrder.length - 1));
  const salvageReward = Math.round(rewardMap[enemy.kind] * (1 + squadBonus * 0.15));

  const killer = state.players[killerId];
  if (killer) {
    killer.kills += 1;
    killer.salvage += salvageReward;
  } else {
    for (const pid of state.playerOrder) {
      const p = state.players[pid];
      if (p && p.status !== 'dead') {
        p.salvage += salvageReward;
        break;
      }
    }
  }

  events.push({
    type: 'enemy_killed',
    enemyId: enemy.id,
    kind: enemy.kind,
    x: enemy.x,
    y: enemy.y,
    killerId,
  });

  // Bomber detonates on death, damaging nearby players and enemies and chaining barrels
  if (enemy.kind === 'bomber') {
    triggerExplosion(state, enemy.x, enemy.y, 135, 84, enemy.id, events, true);
  }
}

export function isFrontalShieldHit(
  enemyAngle: number,
  bulletDirX: number,
  bulletDirY: number
): boolean {
  const fx = Math.cos(enemyAngle);
  const fy = Math.sin(enemyAngle);
  // Vector from hit toward shooter is (-bulletDirX, -bulletDirY)
  const dot = fx * -bulletDirX + fy * -bulletDirY;
  return dot > 0.45;
}

export function squadObstructionHitT(
  state: GameState, x: number, y: number, endX: number, endY: number,
): number {
  let first = closedDoorHitT(state, x, y, endX, endY, true);
  for (const win of state.windows) {
    // Tier 1 wood planks block shots; unboarded windows and Tier 2 Steel Bars allow bullets through!
    if (win.tier !== 1 || win.hp <= 0) continue;
    const t = rayRectT(x, y, endX, endY, win);
    if (t !== null && t < first) first = t;
  }
  return first;
}

export function fireWeapon(
  state: GameState,
  player: PlayerState,
  map: MapDef,
  rng: Rng,
  events: SimEvent[]
): boolean {
  if (player.status === 'dead') return false;
  if (player.fireCooldown > 0 || player.reloadTimer > 0) return false;

  const slot = getActiveWeaponSlot(player);
  const def = WEAPONS[slot.weaponId];

  if (slot.mag <= 0) {
    startReload(player, events);
    return false;
  }

  slot.mag -= 1;
  player.fireCooldown = def.fireIntervalSec;

  const muzzleDist = 20;
  const startX = player.x + Math.cos(player.aimAngle) * muzzleDist;
  const startY = player.y + Math.sin(player.aimAngle) * muzzleDist;

  for (let p = 0; p < def.pellets; p++) {
    const spreadOffset = (rng.next() - 0.5) * 2 * def.spreadRad;
    const angle = player.aimAngle + spreadOffset;
    const dirX = Math.cos(angle);
    const dirY = Math.sin(angle);
    const maxEndX = startX + dirX * def.range;
    const maxEndY = startY + dirY * def.range;

    // 1. Clip ray against solid walls
    const wallHit = raycastWalls(startX, startY, maxEndX, maxEndY, map);
    let endX = wallHit.x;
    let endY = wallHit.y;
    // Solid unreinforced leaves and wooden window boards stop squad shots.
    const first = squadObstructionHitT(state, player.x, player.y, endX, endY);
    if (first < 1) {
      endX = player.x + (endX - player.x) * first;
      endY = player.y + (endY - player.y) * first;
    }

    // 1b. Bullets crossing any unblocked window shatter intact glass panes on first hit
    for (const win of state.windows) {
      if (!win.glassIntact) continue;
      if (rayRectT(player.x, player.y, endX, endY, win) !== null) {
        win.glassIntact = false;
        events.push({
          type: 'window_shattered',
          windowId: win.id,
          x: win.x + win.w * 0.5,
          y: win.y + win.h * 0.5,
        });
      }
    }

    // 2. Find closest built explosive barrel along wall-clipped segment
    let barrelT = 1.01;
    let hitBarrelIdx = -1;
    for (let i = 0; i < state.traps.length; i++) {
      const tr = state.traps[i];
      if (tr.kind !== 'barrel' || !tr.built || tr.hp <= 0) continue;
      const t = rayCircleT(startX, startY, endX, endY, tr.x, tr.y, tr.radius + 2);
      if (t !== null && t < barrelT) {
        barrelT = t;
        hitBarrelIdx = i;
      }
    }

    // 3. Collect all enemies intersected before barrel/wall, sorted by ascending t
    const enemyHits: Array<{ enemyId: string; t: number }> = [];
    for (let i = 0; i < state.enemies.length; i++) {
      const e = state.enemies[i];
      const t = rayCircleT(startX, startY, endX, endY, e.x, e.y, e.radius + 3);
      if (t !== null && t <= barrelT) {
        enemyHits.push({ enemyId: e.id, t });
      }
    }
    enemyHits.sort((a, b) => a.t - b.t);

    let remainingPierce = Math.max(1, def.pierce);
    let anyEnemyHit = false;
    let lastSurface: SurfaceMaterial | undefined = first < 1 ? 'wood' : wallHit.hit ? 'wall' : undefined;
    let stoppedByShield = false;
    let finalT = 1.0;

    for (const hit of enemyHits) {
      if (remainingPierce <= 0) break;
      const idx = state.enemies.findIndex((e) => e.id === hit.enemyId);
      if (idx < 0) continue;
      const enemy = state.enemies[idx];
      const hitX = startX + (endX - startX) * hit.t;
      const hitY = startY + (endY - startY) * hit.t;

      let dmg = def.damage;
      let blockedByShield = false;
      if (enemy.kind === 'shielder' && isFrontalShieldHit(enemy.angle, dirX, dirY)) {
        dmg = Math.max(1, Math.round(def.damage * 0.3));
        blockedByShield = true;
      }

      anyEnemyHit = true;
      applyDamageToEnemy(state, enemy, dmg);
      if (blockedByShield) {
        lastSurface = 'metal';
        events.push({ type: 'shield_block', enemyId: enemy.id, x: hitX, y: hitY });
      } else {
        lastSurface = 'flesh';
      }
      events.push({
        type: 'enemy_hit',
        enemyId: enemy.id,
        x: hitX,
        y: hitY,
        damage: dmg,
      });

      if (enemy.hp <= 0) {
        killEnemyAtIndex(state, idx, player.id, events);
      }

      remainingPierce -= 1;
      finalT = hit.t;
      if (blockedByShield) {
        stoppedByShield = true;
        break;
      }
    }

    // Check if the ray still reaches a barrel (when pierce not exhausted and not stopped by shield)
    if (!stoppedByShield && hitBarrelIdx >= 0 && remainingPierce > 0) {
      const barrel = state.traps[hitBarrelIdx];
      if (barrel && barrel.built && barrel.hp > 0) {
        endX = startX + (endX - startX) * barrelT;
        endY = startY + (endY - startY) * barrelT;
        barrel.hp -= def.damage;
        events.push({
          type: 'shot',
          playerId: player.id,
          weaponId: def.id,
          x1: startX,
          y1: startY,
          x2: endX,
          y2: endY,
          hitEnemy: true,
          hitSurface: 'metal',
        });
        if (barrel.hp <= 0) {
          barrel.built = false;
          barrel.hp = 0;
          state.runStats.trapsTriggered += 1;
          triggerExplosion(state, barrel.x, barrel.y, 180, 175, player.id, events, false);
        }
        continue;
      }
    }

    if (anyEnemyHit && (remainingPierce <= 0 || stoppedByShield)) {
      endX = startX + (endX - startX) * finalT;
      endY = startY + (endY - startY) * finalT;
    }

    events.push({
      type: 'shot',
      playerId: player.id,
      weaponId: def.id,
      x1: startX,
      y1: startY,
      x2: endX,
      y2: endY,
      hitEnemy: anyEnemyHit,
      hitSurface: lastSurface,
    });
  }

  if (slot.mag <= 0) {
    startReload(player, events);
  }

  return true;
}

export function createUtilityPockets(): UtilityCounts {
  return { medkit: 0, frag: 0, stim: 0 };
}

export function isUtilityType(value: unknown): value is UtilityType {
  return value === 'medkit' || value === 'frag' || value === 'stim';
}

export function utilityPocketFull(player: PlayerState, type: UtilityType): boolean {
  return player.utilities[type] >= UTILITY_CAP;
}

/** If the active pocket is empty, switch to the first pocket that still has charges. */
export function fallbackActiveUtility(player: PlayerState): void {
  if (player.utilities[player.activeUtility] > 0) return;
  for (const type of UTILITY_ORDER) {
    if (player.utilities[type] > 0) {
      player.activeUtility = type;
      return;
    }
  }
}

/** Adds charges to one pocket without touching the others. Returns false when it was already full. */
export function addUtilityCharges(player: PlayerState, type: UtilityType, amount = 1): boolean {
  if (utilityPocketFull(player, type)) return false;
  player.utilities[type] = Math.min(UTILITY_CAP, player.utilities[type] + Math.max(1, Math.floor(amount)));
  fallbackActiveUtility(player);
  return true;
}

/** Makes a pocket active; empty pockets cannot be selected. */
export function selectActiveUtility(player: PlayerState, type: UtilityType): boolean {
  if (player.utilities[type] <= 0) return false;
  player.activeUtility = type;
  return true;
}

export function usePlayerUtility(
  state: GameState,
  player: PlayerState,
  events: SimEvent[]
): boolean {
  if (player.status !== 'alive') return false;
  fallbackActiveUtility(player);
  const type = player.activeUtility;
  if (player.utilities[type] <= 0) return false;

  if (type === 'medkit') {
    if (player.hp >= PLAYER_MAX_HP) return false;
    const healAmt = Math.min(PLAYER_MAX_HP - player.hp, 55);
    player.hp += healAmt;
    player.utilities.medkit -= 1;
    fallbackActiveUtility(player);
    events.push({
      type: 'player_healed',
      playerId: player.id,
      x: player.x,
      y: player.y,
      amount: healAmt,
    });
    return true;
  }

  if (type === 'stim') {
    player.stimTimer = STIM_DURATION_SEC;
    player.utilities.stim -= 1;
    fallbackActiveUtility(player);
    events.push({
      type: 'stim_used',
      playerId: player.id,
      x: player.x,
      y: player.y,
    });
    return true;
  }

  player.utilities.frag -= 1;
  fallbackActiveUtility(player);
  const speed = 390;
  const id = `proj_${state.nextEntitySeq++}`;
  state.projectiles.push({
    id,
    kind: 'frag',
    ownerId: player.id,
    x: player.x + Math.cos(player.aimAngle) * 18,
    y: player.y + Math.sin(player.aimAngle) * 18,
    vx: Math.cos(player.aimAngle) * speed,
    vy: Math.sin(player.aimAngle) * speed,
    radius: 7,
    damage: 145,
    ttl: 1.05,
  });
  return true;
}