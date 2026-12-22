import { clamp, closedDoorHitT, distSq, raycastWalls, rayCircleT, rayRectT, resolveEntityCollisions } from './map.js';
import { Rng } from './rng.js';
import {
  EnemyState,
  FRAG_BLAST_RADIUS,
  FRAG_DEFAULT_RANGE,
  FRAG_MAX_RANGE,
  FRAG_MIN_RANGE,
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
  WEAPON_UPGRADE_T2_COST,
  WEAPON_UPGRADE_T3_COST,
  WeaponDef,
  WeaponId,
  WeaponSlotState,
  WeaponTier,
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
  m4a1: {
    id: 'm4a1',
    name: 'M4A1',
    slot: 'primary',
    damage: 34,
    pellets: 1,
    spreadRad: 0.024,
    fireIntervalSec: 0.125,
    magSize: 30,
    reloadSec: 1.6,
    range: 780,
    unlimitedReserve: false,
    automatic: true,
    pierce: 1,
    moveSpeedMul: 0.98,
  },
  vector: {
    id: 'vector',
    name: 'Vector',
    slot: 'primary',
    damage: 18,
    pellets: 1,
    spreadRad: 0.072,
    fireIntervalSec: 0.068,
    magSize: 32,
    reloadSec: 1.25,
    range: 490,
    unlimitedReserve: false,
    automatic: true,
    pierce: 1,
    moveSpeedMul: 1.0,
  },
  aa12: {
    id: 'aa12',
    name: 'AA-12',
    slot: 'primary',
    damage: 16,
    pellets: 5,
    spreadRad: 0.26,
    fireIntervalSec: 0.28,
    magSize: 12,
    reloadSec: 2.15,
    range: 390,
    unlimitedReserve: false,
    automatic: true,
    pierce: 1,
    moveSpeedMul: 0.93,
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
  m82a1: {
    id: 'm82a1',
    name: 'M82A1',
    slot: 'primary',
    damage: 175,
    pellets: 1,
    spreadRad: 0.006,
    fireIntervalSec: 0.82,
    magSize: 6,
    reloadSec: 2.35,
    range: 1120,
    unlimitedReserve: false,
    automatic: false,
    pierce: 5,
    moveSpeedMul: 0.88,
    rarity: 'legendary',
    knockback: 46,
  },
  mk48: {
    id: 'mk48',
    name: 'Mk48',
    slot: 'primary',
    damage: 34,
    pellets: 1,
    spreadRad: 0.075,
    fireIntervalSec: 0.08,
    magSize: 120,
    reloadSec: 3.1,
    range: 740,
    unlimitedReserve: false,
    automatic: true,
    pierce: 1,
    moveSpeedMul: 0.84,
    firingMoveSpeedMul: 0.72,
    rarity: 'legendary',
  },
};

export const STANDARD_PRIMARY_WEAPONS: readonly WeaponId[] = [
  'm870',
  'mp5',
  'ak47',
  'm4a1',
  'vector',
  'aa12',
  'm24',
  'm249',
];
export const LEGENDARY_WEAPONS: readonly WeaponId[] = ['m82a1', 'mk48'];
export const PRIMARY_WEAPONS: readonly WeaponId[] = [...STANDARD_PRIMARY_WEAPONS, ...LEGENDARY_WEAPONS];

export function isLegendaryWeapon(weaponId: WeaponId): boolean {
  return WEAPONS[weaponId].rarity === 'legendary';
}

export function getWeaponTier(slot: WeaponSlotState): WeaponTier {
  return slot.tier === 2 || slot.tier === 3 ? slot.tier : 1;
}

export function getWeaponEffectiveDamage(slot: WeaponSlotState): number {
  const tier = getWeaponTier(slot);
  return Math.round(WEAPONS[slot.weaponId].damage * (1 + (tier - 1) * 0.2));
}

export function getWeaponEffectiveMagSize(slot: WeaponSlotState): number {
  const tier = getWeaponTier(slot);
  return Math.round(WEAPONS[slot.weaponId].magSize * (1 + (tier - 1) * 0.15));
}

export function getWeaponEffectiveReloadSec(slot: WeaponSlotState): number {
  const tier = getWeaponTier(slot);
  return Math.round(WEAPONS[slot.weaponId].reloadSec * (1 - (tier - 1) * 0.1) * 100) / 100;
}

export function getWeaponUpgradeCost(tier: WeaponTier): number | null {
  if (tier === 1) return WEAPON_UPGRADE_T2_COST;
  if (tier === 2) return WEAPON_UPGRADE_T3_COST;
  return null;
}

export function createWeaponSlot(weaponId: WeaponId, tier: WeaponTier = 1): WeaponSlotState {
  const slot: WeaponSlotState = { weaponId, mag: 0, tier };
  slot.mag = getWeaponEffectiveMagSize(slot);
  return slot;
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
  const magCap = getWeaponEffectiveMagSize(slot);
  if (slot.mag >= magCap) return false;
  if (!def.unlimitedReserve && player.ammo <= 0) return false;

  player.reloadTimer = getWeaponEffectiveReloadSec(slot);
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
  const magCap = getWeaponEffectiveMagSize(slot);
  const needed = magCap - slot.mag;
  if (needed <= 0) return;

  if (def.unlimitedReserve) {
    slot.mag = magCap;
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

  // Wave 5+ Boss / HVT kills drop a rare found-only Legendary weapon.
  if (state.wave >= 5 && (enemy.isBoss || enemy.kind === 'juggernaut' || enemy.kind === 'breacher')) {
    const pickIdx = (state.seed + state.wave + state.nextEntitySeq) % LEGENDARY_WEAPONS.length;
    state.drops.push({
      id: `drop_${state.nextEntitySeq++}`,
      kind: 'weapon',
      x: enemy.x,
      y: enemy.y,
      amount: 1,
      weaponId: LEGENDARY_WEAPONS[pickIdx],
      weaponTier: 1,
    });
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

      const baseDamage = getWeaponEffectiveDamage(slot);
      let dmg = baseDamage;
      let blockedByShield = false;
      if (enemy.kind === 'shielder' && isFrontalShieldHit(enemy.angle, dirX, dirY)) {
        dmg = Math.max(1, Math.round(baseDamage * 0.3));
        blockedByShield = true;
      }

      anyEnemyHit = true;
      applyDamageToEnemy(state, enemy, dmg);
      if (def.knockback && !blockedByShield && enemy.hp > 0) {
        const kbPos = { x: enemy.x + dirX * def.knockback, y: enemy.y + dirY * def.knockback };
        resolveEntityCollisions(kbPos, enemy.radius, map, state.barricades, true, state.interiorDoors);
        enemy.x = kbPos.x;
        enemy.y = kbPos.y;
      }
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
        barrel.hp -= getWeaponEffectiveDamage(slot);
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
  events: SimEvent[],
  map?: MapDef,
  throwTarget?: { x: number; y: number }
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

  let angle = player.aimAngle;
  let desiredDist = FRAG_DEFAULT_RANGE;
  if (throwTarget && Number.isFinite(throwTarget.x) && Number.isFinite(throwTarget.y)) {
    const dx = throwTarget.x - player.x;
    const dy = throwTarget.y - player.y;
    const rawDist = Math.hypot(dx, dy);
    if (rawDist > 1) {
      angle = Math.atan2(dy, dx);
      desiredDist = clamp(rawDist, FRAG_MIN_RANGE, FRAG_MAX_RANGE);
    }
  }

  const startX = player.x + Math.cos(angle) * 18;
  const startY = player.y + Math.sin(angle) * 18;
  let landX = player.x + Math.cos(angle) * desiredDist;
  let landY = player.y + Math.sin(angle) * desiredDist;
  if (map) {
    const wallHit = raycastWalls(player.x, player.y, landX, landY, map, state);
    if (wallHit.hit) {
      landX = wallHit.x;
      landY = wallHit.y;
    }
  }

  const flightDist = Math.max(16, Math.hypot(landX - startX, landY - startY));
  const ttl = Math.round(clamp(0.28 + flightDist / 560, 0.32, 1.05) * 100) / 100;
  const vx = (landX - startX) / ttl;
  const vy = (landY - startY) / ttl;
  const id = `proj_${state.nextEntitySeq++}`;
  state.projectiles.push({
    id,
    kind: 'frag',
    ownerId: player.id,
    x: startX,
    y: startY,
    vx,
    vy,
    radius: 7,
    damage: 145,
    ttl,
    maxTtl: ttl,
    startX,
    startY,
    targetX: landX,
    targetY: landY,
  });
  return true;
}

export { FRAG_BLAST_RADIUS };