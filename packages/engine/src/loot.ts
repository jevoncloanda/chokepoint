import {
  addUtilityCharges,
  createWeaponSlot,
  getWeaponEffectiveMagSize,
  getWeaponTier,
  LEGENDARY_WEAPONS,
  STANDARD_PRIMARY_WEAPONS,
  WEAPONS,
} from './combat.js';
import { clamp, distSq, isInsideCompound, resolveEntityCollisions } from './map.js';
import { Rng } from './rng.js';
import {
  AUTO_PICKUP_RADIUS,
  FloorDropState,
  GameState,
  LootContainerKind,
  LootContainerState,
  MapDef,
  PlayerState,
  SimEvent,
  UtilityType,
} from './types.js';

export const CONTAINER_PROMPTS: Record<LootContainerKind, string> = {
  weapon_case: 'Open Weapon Case',
  med_cabinet: 'Search Med Cabinet',
  patrol_trunk: 'Search Patrol Trunk',
  tool_cache: 'Loot Tool Cache',
  supply_crate: 'Open Supply Crate',
};

const PATROL_WEAPONS = ['glock17', 'mp5', 'm870', 'vector'] as const;
const FIELD_WEAPONS = ['m870', 'mp5', 'ak47', 'm4a1', 'vector'] as const;
const HEAVY_WEAPONS = ['m24', 'm249', 'aa12'] as const;
const FIELD_UTILITIES: readonly UtilityType[] = ['frag', 'stim', 'medkit'];

export function spawnContainersForPrep(state: GameState, map: MapDef): void {
  state.containers = map.containerSpawns.map((sp) => ({
    id: sp.id,
    kind: sp.kind,
    x: sp.x,
    y: sp.y,
    opened: false,
    openProgress: 0,
    openerId: null,
  }));
}

function createSafeDropPos(
  baseX: number,
  baseY: number,
  angle: number,
  distFromCenter: number,
  map: MapDef
): { x: number; y: number } {
  const pos = {
    x: baseX + Math.cos(angle) * distFromCenter,
    y: baseY + Math.sin(angle) * distFromCenter,
  };
  resolveEntityCollisions(pos, 14, map, [], false);
  return pos;
}

export function openContainer(
  state: GameState,
  container: LootContainerState,
  map: MapDef,
  rng: Rng,
  events: SimEvent[]
): void {
  if (container.opened) return;
  container.opened = true;
  container.openProgress = 1;
  container.openerId = null;

  events.push({
    type: 'container_opened',
    containerId: container.id,
    kind: container.kind,
    x: container.x,
    y: container.y,
  });

  const dropsToSpawn: Array<Omit<FloorDropState, 'id' | 'x' | 'y'>> = [];

  switch (container.kind) {
    case 'weapon_case': {
      const outer = !map.training && !isInsideCompound(container.x, container.y, map);
      const legendaryOdds = outer ? Math.min(0.22, 0.07 + (state.wave - 1) * 0.025) : 0;
      const heavyOdds = Math.min(0.62, 0.14 + (state.wave - 1) * 0.055);
      const weaponId = map.training
        ? 'mp5'
        : outer && rng.next() < legendaryOdds
          ? rng.pick(LEGENDARY_WEAPONS)
          : rng.next() < heavyOdds
            ? rng.pick(HEAVY_WEAPONS)
            : rng.pick(FIELD_WEAPONS);
      dropsToSpawn.push({ kind: 'weapon', amount: 1, weaponId, weaponTier: 1 }, { kind: 'ammo', amount: rng.int(26, 46) });
      break;
    }
    case 'med_cabinet':
      dropsToSpawn.push(
        { kind: 'utility', amount: 1, utilityType: rng.next() < 0.7 ? 'medkit' : 'stim' },
        { kind: 'salvage', amount: rng.int(8, 16) },
      );
      break;
    case 'patrol_trunk': {
      // Patrol weapons include a loaded G17 replacement for the existing sidearm slot.
      dropsToSpawn.push({ kind: 'ammo', amount: rng.int(20, 38) }, { kind: 'salvage', amount: rng.int(12, 24) });
      const roll = rng.next();
      if (roll < 0.36) dropsToSpawn.push({ kind: 'utility', amount: 1, utilityType: 'frag' });
      else if (roll < 0.72) dropsToSpawn.push({ kind: 'weapon', amount: 1, weaponId: rng.pick(PATROL_WEAPONS) });
      break;
    }
    case 'tool_cache':
      dropsToSpawn.push({ kind: 'salvage', amount: rng.int(25, 45) });
      break;
    case 'supply_crate':
      dropsToSpawn.push({ kind: 'salvage', amount: rng.int(14, 28) }, { kind: 'ammo', amount: rng.int(16, 34) });
      if (rng.next() < 0.52) dropsToSpawn.push({ kind: 'utility', amount: 1, utilityType: rng.pick(FIELD_UTILITIES) });
      else if (rng.next() < 0.24) dropsToSpawn.push({ kind: 'weapon', amount: 1, weaponId: rng.pick(STANDARD_PRIMARY_WEAPONS), weaponTier: 1 });
      break;
  }

  const supplyScale = map.training ? 1 : 1 + (clamp(state.playerOrder.length, 1, 6) - 1) * 0.30;
  const baseAngle = rng.range(0, Math.PI * 2);
  for (let i = 0; i < dropsToSpawn.length; i++) {
    const angle = baseAngle + (i * Math.PI * 2) / dropsToSpawn.length;
    const pos = createSafeDropPos(container.x, container.y, angle, 34, map);
    const spec = dropsToSpawn[i];
    state.drops.push({
      id: `drop_${state.nextEntitySeq++}`,
      x: pos.x,
      y: pos.y,
      ...spec,
      amount: spec.kind === 'ammo' || spec.kind === 'salvage'
        ? Math.round(spec.amount * supplyScale) : spec.amount,
    });
  }
}

export function processAutoPickups(
  state: GameState,
  player: PlayerState,
  events: SimEvent[]
): void {
  if (player.status !== 'alive') return;
  const r2 = AUTO_PICKUP_RADIUS * AUTO_PICKUP_RADIUS;

  for (let i = state.drops.length - 1; i >= 0; i--) {
    const drop = state.drops[i];
    if (drop.kind !== 'salvage' && drop.kind !== 'ammo') continue;
    if (distSq(player.x, player.y, drop.x, drop.y) > r2) continue;

    if (drop.kind === 'salvage') {
      player.salvage += drop.amount;
      events.push({
        type: 'pickup',
        playerId: player.id,
        kind: 'salvage',
        label: `+${drop.amount} Salvage`,
        x: drop.x,
        y: drop.y,
      });
    } else {
      player.ammo += drop.amount;
      events.push({
        type: 'pickup',
        playerId: player.id,
        kind: 'ammo',
        label: `+${drop.amount} Ammo`,
        x: drop.x,
        y: drop.y,
      });
    }
    state.drops.splice(i, 1);
  }
}

export function getUtilityLabel(utility: UtilityType): string {
  if (utility === 'medkit') return 'Field Medkit';
  if (utility === 'stim') return 'Combat Stim';
  return 'Frag Grenade';
}

export function pickupInteractiveDrop(
  state: GameState,
  player: PlayerState,
  dropId: string,
  events: SimEvent[]
): boolean {
  if (player.status !== 'alive') return false;
  const idx = state.drops.findIndex((d) => d.id === dropId);
  if (idx < 0) return false;
  const drop = state.drops[idx];

  if (drop.kind === 'weapon' && drop.weaponId) {
    const weapon = WEAPONS[drop.weaponId];
    const dropTier = drop.weaponTier === 2 || drop.weaponTier === 3 ? drop.weaponTier : 1;
    if (weapon.slot === 'sidearm') {
      const sideCap = getWeaponEffectiveMagSize(player.sidearm);
      const sideTier = getWeaponTier(player.sidearm);
      if (player.sidearm.mag >= sideCap && dropTier <= sideTier) return false;
      player.sidearm = createWeaponSlot(drop.weaponId, Math.max(sideTier, dropTier) as 1 | 2 | 3);
      if (player.activeSlot === 'sidearm') player.reloadTimer = 0;
    } else {
      const previous = player.primary;
      player.primary = createWeaponSlot(drop.weaponId, dropTier);
      player.activeSlot = 'primary';
      player.reloadTimer = 0;
      if (previous) {
        state.drops.push({
          id: `drop_${state.nextEntitySeq++}`,
          kind: 'weapon',
          x: drop.x,
          y: drop.y,
          amount: 1,
          weaponId: previous.weaponId,
          weaponTier: getWeaponTier(previous),
        });
      }
    }
    state.drops.splice(idx, 1);
    events.push({
      type: 'pickup',
      playerId: player.id,
      kind: 'weapon',
      label: WEAPONS[drop.weaponId].name,
      x: drop.x,
      y: drop.y,
    });
    return true;
  }

  if (drop.kind === 'utility' && drop.utilityType) {
    // Each utility has its own pocket, so a pickup never displaces another type.
    if (!addUtilityCharges(player, drop.utilityType, drop.amount)) return false;
    state.drops.splice(idx, 1);
    events.push({
      type: 'pickup',
      playerId: player.id,
      kind: 'utility',
      label: getUtilityLabel(drop.utilityType),
      x: drop.x,
      y: drop.y,
    });
    return true;
  }

  return false;
}
