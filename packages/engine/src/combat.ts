import { distSq, raycastWalls, rayCircleT } from './map.js';
import { Rng } from './rng.js';
import {
  GameState,
  MapDef,
  PLAYER_MAX_HP,
  PlayerState,
  SimEvent,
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
  },
};

export const PRIMARY_WEAPONS: readonly WeaponId[] = ['m870', 'mp5', 'ak47'];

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
  player.reloadTimer -= dt;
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
    // Downed players bleed out slightly faster under direct hits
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
  events: SimEvent[]
): void {
  events.push({ type: 'explosion', x, y, radius });
  const r2 = radius * radius;

  // Damage enemies in blast radius
  for (let i = state.enemies.length - 1; i >= 0; i--) {
    const enemy = state.enemies[i];
    const d2 = distSq(x, y, enemy.x, enemy.y);
    if (d2 <= (radius + enemy.radius) * (radius + enemy.radius)) {
      const falloff = 1 - 0.45 * (Math.sqrt(d2) / Math.max(1, radius + enemy.radius));
      const dmg = Math.round(damage * Math.max(0.4, falloff));
      enemy.hp -= dmg;
      events.push({ type: 'enemy_hit', enemyId: enemy.id, x: enemy.x, y: enemy.y, damage: dmg });
      if (enemy.hp <= 0) {
        killEnemyAtIndex(state, i, ownerId, events);
      }
    }
  }

  // Optional friendly fire (OFF by default)
  if (state.friendlyFire) {
    for (const pid of state.playerOrder) {
      const p = state.players[pid];
      if (!p || p.status === 'dead') continue;
      const d2 = distSq(x, y, p.x, p.y);
      if (d2 <= r2) {
        applyDamageToPlayer(p, Math.round(damage * 0.35), events);
      }
    }
  }

  // Chain-detonate other built explosive barrels within radius
  for (const trap of state.traps) {
    if (trap.kind === 'barrel' && trap.built && trap.hp > 0) {
      const d2 = distSq(x, y, trap.x, trap.y);
      if (d2 > 1 && d2 <= r2) {
        trap.built = false;
        trap.hp = 0;
        triggerExplosion(state, trap.x, trap.y, 175, 160, ownerId, events);
      }
    }
  }
}

export function killEnemyAtIndex(
  state: GameState,
  index: number,
  killerId: string,
  events: SimEvent[]
): void {
  const enemy = state.enemies[index];
  state.enemies.splice(index, 1);
  state.totalKills += 1;

  const killer = state.players[killerId];
  const salvageReward = enemy.kind === 'brute' ? 12 : enemy.kind === 'spitter' ? 8 : 5;
  if (killer) {
    killer.kills += 1;
    killer.salvage += salvageReward;
  } else {
    // Distribute to first living player if killed by environmental trap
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
    const maxEndX = startX + Math.cos(angle) * def.range;
    const maxEndY = startY + Math.sin(angle) * def.range;

    // 1. Clip ray against solid walls
    const wallHit = raycastWalls(startX, startY, maxEndX, maxEndY, map);
    let endX = wallHit.x;
    let endY = wallHit.y;
    let bestT = 1.0;

    // 2. Check closest enemy along the wall-clipped segment
    let hitEnemyIdx = -1;
    for (let i = 0; i < state.enemies.length; i++) {
      const e = state.enemies[i];
      const t = rayCircleT(startX, startY, endX, endY, e.x, e.y, e.radius + 3);
      if (t !== null && t < bestT) {
        bestT = t;
        hitEnemyIdx = i;
      }
    }

    // 3. Check closest built explosive barrel along segment
    let hitBarrelIdx = -1;
    for (let i = 0; i < state.traps.length; i++) {
      const tr = state.traps[i];
      if (tr.kind !== 'barrel' || !tr.built || tr.hp <= 0) continue;
      const t = rayCircleT(startX, startY, endX, endY, tr.x, tr.y, tr.radius + 2);
      if (t !== null && t < bestT) {
        bestT = t;
        hitBarrelIdx = i;
        hitEnemyIdx = -1;
      }
    }

    if (hitBarrelIdx >= 0) {
      const hitX = startX + (endX - startX) * bestT;
      const hitY = startY + (endY - startY) * bestT;
      endX = hitX;
      endY = hitY;
      const barrel = state.traps[hitBarrelIdx];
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
      });
      if (barrel.hp <= 0) {
        barrel.built = false;
        barrel.hp = 0;
        triggerExplosion(state, barrel.x, barrel.y, 180, 170, player.id, events);
      }
    } else if (hitEnemyIdx >= 0) {
      const hitX = startX + (endX - startX) * bestT;
      const hitY = startY + (endY - startY) * bestT;
      endX = hitX;
      endY = hitY;
      const enemy = state.enemies[hitEnemyIdx];
      enemy.hp -= def.damage;
      events.push({
        type: 'shot',
        playerId: player.id,
        weaponId: def.id,
        x1: startX,
        y1: startY,
        x2: endX,
        y2: endY,
        hitEnemy: true,
      });
      events.push({
        type: 'enemy_hit',
        enemyId: enemy.id,
        x: hitX,
        y: hitY,
        damage: def.damage,
      });
      if (enemy.hp <= 0) {
        killEnemyAtIndex(state, hitEnemyIdx, player.id, events);
      }
    } else {
      events.push({
        type: 'shot',
        playerId: player.id,
        weaponId: def.id,
        x1: startX,
        y1: startY,
        x2: endX,
        y2: endY,
        hitEnemy: false,
      });
    }
  }

  // Auto-reload on empty magazine
  if (slot.mag <= 0) {
    startReload(player, events);
  }

  return true;
}

export function usePlayerUtility(
  state: GameState,
  player: PlayerState,
  events: SimEvent[]
): boolean {
  if (player.status !== 'alive' || !player.utility || player.utilityCount <= 0) return false;

  if (player.utility === 'medkit') {
    if (player.hp >= PLAYER_MAX_HP) return false;
    const healAmt = Math.min(PLAYER_MAX_HP - player.hp, 55);
    player.hp += healAmt;
    player.utilityCount -= 1;
    if (player.utilityCount <= 0) {
      player.utility = null;
      player.utilityCount = 0;
    }
    events.push({
      type: 'player_healed',
      playerId: player.id,
      x: player.x,
      y: player.y,
      amount: healAmt,
    });
    return true;
  }

  if (player.utility === 'frag') {
    player.utilityCount -= 1;
    if (player.utilityCount <= 0) {
      player.utility = null;
      player.utilityCount = 0;
    }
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

  return false;
}
