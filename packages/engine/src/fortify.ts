import { createWeaponSlot, killEnemyAtIndex, WEAPONS } from './combat.js';
import { DEPLOYABLES, isDeployable } from './deployables.js';
import { CONTAINER_PROMPTS, openContainer, pickupInteractiveDrop } from './loot.js';
import { circleIntersectsRect, clamp, dist, distSq } from './map.js';
import { Rng } from './rng.js';
import {
  BARRICADE_COST,
  BARRICADE_MAX_HP,
  BARRICADE_T3_HP_MUL,
  BARRICADE_UPGRADE_SEC,
  BEAR_TRAP_REARM_COST,
  BULKHEAD_THORNS_DAMAGE,
  STEEL_BARRICADE_COST,
  SPIKED_BARRICADE_COST,
  BENCH_AMMO_AMOUNT,
  BENCH_FRAG_COST,
  BENCH_STIM_COST,
  BENCH_T2_WEAPON_COST,
  BENCH_T3_WEAPON_COST,
  CONTAINER_OPEN_SEC,
  BarricadeTier,
  DoorwayBarricadeState,
  EnemyState,
  GameState,
  INTERACT_RADIUS,
  InteractPrompt,
  MapDef,
  PLAYER_MAX_HP,
  PLAYER_RADIUS,
  PlayerState,
  REVIVE_DURATION_SEC,
  SimEvent,
  WeaponId,
  WORKBENCH_T2_COST,
  WORKBENCH_T3_COST,
  WorkbenchTier,
  WORKLAMP_MAX_COUNT,
  WORKLAMP_REPAIR_COST,
  WOOD_BREAKER_MULTIPLIER,
} from './types.js';

const T2_CRAFT_WEAPONS: readonly WeaponId[] = ['m870', 'mp5', 'ak47'];
const T3_CRAFT_WEAPONS: readonly WeaponId[] = ['m24', 'm249'];

export function getBarricadeMaxHp(bench: WorkbenchTier, tier: BarricadeTier = 1): number {
  return Math.round(BARRICADE_MAX_HP * tier * (bench === 3 ? BARRICADE_T3_HP_MUL : 1));
}

export function getWorkbenchUpgradeCost(tier: WorkbenchTier): number | null {
  if (tier === 1) return WORKBENCH_T2_COST;
  if (tier === 2) return WORKBENCH_T3_COST;
  return null;
}

export function getWorkbenchCraftWeapon(tier: WorkbenchTier, craftIdx: number): WeaponId | null {
  if (tier === 2) return T2_CRAFT_WEAPONS[craftIdx % T2_CRAFT_WEAPONS.length];
  if (tier === 3) return T3_CRAFT_WEAPONS[craftIdx % T3_CRAFT_WEAPONS.length];
  return null;
}

export function applyWorkbenchBarricadeBonus(state: GameState): void {
  for (const b of state.barricades) {
    const newMax = getBarricadeMaxHp(state.workbenchTier, b.tier);
    if (b.maxHp !== newMax) {
      const ratio = b.maxHp > 0 ? b.hp / b.maxHp : 0;
      b.maxHp = newMax;
      if (b.hp > 0) {
        b.hp = Math.min(newMax, Math.max(b.hp, Math.round(newMax * ratio)));
      }
    }
  }
}

export function bashBarricade(
  state: GameState, door: DoorwayBarricadeState, enemy: EnemyState, damage: number, events: SimEvent[],
): void {
  const { tier, id, x, y, w, h } = door;
  const woodBreaker = tier === 1 && (enemy.kind === 'brute' || enemy.kind === 'breacher' || enemy.isBoss);
  door.hp = Math.max(0, door.hp - damage * (woodBreaker ? WOOD_BREAKER_MULTIPLIER : 1));
  door.wasDamaged = true;
  events.push({ type: 'barricade_damaged', barricadeId: id, tier, x: x + w / 2, y: y + h / 2, hp: door.hp });
  if (door.hp === 0) {
    events.push({ type: 'barricade_broken', barricadeId: id, tier, x: x + w / 2, y: y + h / 2 });
    door.tier = 1;
    door.maxHp = getBarricadeMaxHp(state.workbenchTier);
  }
  if (tier === 3) {
    enemy.hp -= BULKHEAD_THORNS_DAMAGE;
    events.push({ type: 'enemy_hit', enemyId: enemy.id, x: enemy.x, y: enemy.y, damage: BULKHEAD_THORNS_DAMAGE });
    if (enemy.hp <= 0) killEnemyAtIndex(state, state.enemies.indexOf(enemy), '', events);
  }
}

function distToRect(px: number, py: number, rx: number, ry: number, rw: number, rh: number): number {
  const cx = clamp(px, rx, rx + rw);
  const cy = clamp(py, ry, ry + rh);
  return Math.hypot(px - cx, py - cy);
}

/**
 * Players and AI squadmates smoothly auto-kick closed interior wooden doors open as they approach,
 * so they never snag on interior dividers.
 */
export function autoKickInteriorDoors(
  state: GameState,
  player: PlayerState,
  events: SimEvent[],
): void {
  if (player.status !== 'alive') return;
  for (const door of state.interiorDoors) {
    if (door.status !== 'closed') continue;
    if (distToRect(player.x, player.y, door.x, door.y, door.w, door.h) <= PLAYER_RADIUS + 26) {
      door.status = 'open';
      const cx = door.x + door.w * 0.5;
      const cy = door.y + door.h * 0.5;
      door.swingDir = door.orientation === 'h'
        ? (player.y < cy ? 1 : -1)
        : (player.x < cx ? 1 : -1);
      events.push({ type: 'door_kicked', doorId: door.id, x: cx, y: cy });
    }
  }
}

/**
 * Determine the highest-priority contextual interaction available to a player.
 * Used identically by engine interact logic and HUD contextual prompts.
 */
export function findBestInteractPrompt(
  state: GameState,
  player: PlayerState,
  map: MapDef,
  targetId?: string,
): InteractPrompt | null {
  if (player.status !== 'alive') return null;

  // 1. Downed teammate revive (highest priority)
  let bestDowned: PlayerState | null = null;
  let bestDownedDist = INTERACT_RADIUS + 8;
  for (const pid of state.playerOrder) {
    if (pid === player.id || (targetId && targetId !== pid)) continue;
    const ally = state.players[pid];
    if (!ally || ally.status !== 'downed') continue;
    const d = dist(player.x, player.y, ally.x, ally.y);
    if (d < bestDownedDist) {
      bestDownedDist = d;
      bestDowned = ally;
    }
  }
  if (bestDowned) {
    return {
      kind: 'revive',
      targetId: bestDowned.id,
      label: `Revive ${bestDowned.name}`,
      progress: bestDowned.reviveProgress,
    };
  }

  // 2. Unopened loot container
  let bestContainerDist = INTERACT_RADIUS;
  let bestContainerId: string | null = null;
  let bestContainerLabel = '';
  let bestContainerProgress = 0;
  for (const c of state.containers) {
    if (targetId && targetId !== c.id) continue;
    if (c.opened) continue;
    const d = dist(player.x, player.y, c.x, c.y);
    if (d < bestContainerDist) {
      bestContainerDist = d;
      bestContainerId = c.id;
      bestContainerLabel = CONTAINER_PROMPTS[c.kind];
      bestContainerProgress = c.openProgress;
    }
  }
  if (bestContainerId) {
    return {
      kind: 'container',
      targetId: bestContainerId,
      label: bestContainerLabel,
      progress: bestContainerProgress,
    };
  }

  // 3. Interactive floor drops (weapon / utility)
  let bestDropDist = INTERACT_RADIUS;
  let bestDropPrompt: InteractPrompt | null = null;
  for (const drop of state.drops) {
    if (targetId && targetId !== drop.id) continue;
    if (drop.kind !== 'weapon' && drop.kind !== 'utility') continue;
    const d = dist(player.x, player.y, drop.x, drop.y);
    if (d < bestDropDist) {
      if (drop.kind === 'weapon' && drop.weaponId) {
        const weapon = WEAPONS[drop.weaponId];
        if (weapon.slot === 'sidearm' && player.sidearm.mag >= weapon.magSize) continue;
        bestDropDist = d;
        bestDropPrompt = {
          kind: 'drop',
          targetId: drop.id,
          label: weapon.slot === 'sidearm' ? `Restock ${weapon.name}`
            : player.primary ? `Swap ${weapon.name}` : `Equip ${weapon.name}`,
        };
      } else if (drop.kind === 'utility' && drop.utilityType) {
        const atCap = player.utility === drop.utilityType && player.utilityCount >= 2;
        if (!atCap) {
          bestDropDist = d;
          const label =
            drop.utilityType === 'medkit'
              ? 'Take Medkit'
              : drop.utilityType === 'stim'
                ? 'Take Stim'
                : 'Take Frag';
          bestDropPrompt = {
            kind: 'drop',
            targetId: drop.id,
            label,
          };
        }
      }
    }
  }
  if (bestDropPrompt) return bestDropPrompt;

  // 4. Compound doorway barricade (build, repair, or hold to upgrade).
  let bestBarricadeDist = INTERACT_RADIUS + 18;
  let bestBarricadePrompt: InteractPrompt | null = null;
  for (const b of state.barricades) {
    if (targetId && targetId !== b.id) continue;
    const upgradeTier = b.hp < b.maxHp ? undefined
      : b.tier === 1 && state.workbenchTier >= 2 ? 2
      : b.tier === 2 && state.workbenchTier >= 3 ? 3 : undefined;
    if (b.hp >= b.maxHp && !upgradeTier) continue;
    const d = distToRect(player.x, player.y, b.x, b.y, b.w, b.h);
    if (d < bestBarricadeDist) {
      bestBarricadeDist = d;
      const cost = upgradeTier === 2 ? STEEL_BARRICADE_COST : upgradeTier === 3 ? SPIKED_BARRICADE_COST : BARRICADE_COST;
      const action = upgradeTier === 2 ? 'Hold for Steel Plating' : upgradeTier === 3 ? 'Hold for Spiked Bulkhead'
        : b.hp > 0 ? 'Repair Barricade' : b.interior ? 'Reinforce Interior Door' : 'Barricade';
      bestBarricadePrompt = {
        kind: 'barricade',
        targetId: b.id,
        label: `${action} (${cost})`,
        cost,
        affordable: player.salvage >= cost,
        upgradeTier,
        progress: upgradeTier && player.interactTargetId === b.id ? player.interactProgress : undefined,
      };
    }
  }
  if (bestBarricadePrompt) return bestBarricadePrompt;

  // 5. Placeable trap slot (Barbed Wire / Explosive Barrel)
  let bestTrapDist = INTERACT_RADIUS;
  let bestTrapPrompt: InteractPrompt | null = null;
  for (const tr of state.traps) {
    if (targetId && targetId !== tr.id) continue;
    const rearm = tr.kind === 'bear_trap' && tr.built && tr.sprung;
    if (tr.built && !rearm) continue;
    const d = dist(player.x, player.y, tr.x, tr.y);
    if (d < bestTrapDist) {
      bestTrapDist = d;
      const deployable = isDeployable(tr.kind) ? tr.kind : undefined;
      const spec = deployable ? DEPLOYABLES[deployable] : undefined;
      const cost = rearm ? BEAR_TRAP_REARM_COST : tr.cost;
      const name = rearm ? 'Re-arm Bear Trap' : spec ? `Place ${spec.name}`
        : tr.kind === 'wire' ? 'Barbed Wire' : 'Explosive Barrel';
      const locked = !!spec && state.workbenchTier < spec.tier;
      const occupied = tr.kind === 'sandbag' && !!tr.bounds && state.enemies.some((enemy) =>
        circleIntersectsRect(enemy.x, enemy.y, enemy.radius, tr.bounds!));
      bestTrapPrompt = {
        kind: 'trap',
        targetId: tr.id,
        label: locked ? `${name} · Needs Bench T${spec!.tier}` : occupied ? `${name} · Occupied` : `${name} (${cost})`,
        cost,
        affordable: !locked && !occupied && player.salvage >= cost,
        deployable,
      };
    }
  }
  if (bestTrapPrompt && !bestTrapPrompt.deployable) return bestTrapPrompt;

  // 5b. Placeable / repairable Tactical Worklamps (unlocked at Workbench Tier 2, capped at 4)
  let bestLampDist = INTERACT_RADIUS;
  let bestLampPrompt: InteractPrompt | null = null;
  const builtLampCount = state.worklamps.filter((w) => w.built && w.hp > 0).length;
  for (const wl of state.worklamps) {
    if (targetId && targetId !== wl.id) continue;
    const d = dist(player.x, player.y, wl.x, wl.y);
    if (d >= bestLampDist) continue;
    if (!wl.built) {
      if (state.workbenchTier < 2) {
        bestLampDist = d;
        bestLampPrompt = {
          kind: 'worklamp',
          targetId: wl.id,
          label: 'Worklamp · Needs Bench T2',
          cost: wl.cost,
          affordable: false,
        };
      } else if (builtLampCount < WORKLAMP_MAX_COUNT) {
        bestLampDist = d;
        bestLampPrompt = {
          kind: 'worklamp',
          targetId: wl.id,
          label: `Place Worklamp (${wl.cost})`,
          cost: wl.cost,
          affordable: player.salvage >= wl.cost,
        };
      }
    } else if (wl.hp < wl.maxHp) {
      bestLampDist = d;
      bestLampPrompt = {
        kind: 'worklamp',
        targetId: wl.id,
        label: `Repair Worklamp (${WORKLAMP_REPAIR_COST})`,
        cost: WORKLAMP_REPAIR_COST,
        affordable: player.salvage >= WORKLAMP_REPAIR_COST,
      };
    }
  }
  if (bestLampPrompt && bestLampDist <= bestTrapDist) return bestLampPrompt;

  // 6. Compound Supply Benches & Upgradeable Workbench
  let bestBenchDist = INTERACT_RADIUS;
  let bestBenchPrompt: InteractPrompt | null = null;
  for (const st of map.supplyStations) {
    if (targetId && targetId !== st.id) continue;
    const d = dist(player.x, player.y, st.x, st.y);
    if (d >= bestBenchDist) continue;

    if (st.kind === 'ammo') {
      bestBenchDist = d;
      bestBenchPrompt = {
        kind: 'bench',
        targetId: st.id,
        label: `Buy Ammo +${BENCH_AMMO_AMOUNT} (${st.cost})`,
        cost: st.cost,
        affordable: player.salvage >= st.cost,
      };
    } else if (st.kind === 'medkit') {
      if (!(player.utility === 'medkit' && player.utilityCount >= 2)) {
        bestBenchDist = d;
        bestBenchPrompt = {
          kind: 'bench',
          targetId: st.id,
          label: `Buy Medkit (${st.cost})`,
          cost: st.cost,
          affordable: player.salvage >= st.cost,
        };
      }
    } else if (st.kind === 'workbench') {
      const nextCost = getWorkbenchUpgradeCost(state.workbenchTier);
      if (nextCost !== null) {
        const nextTier = state.workbenchTier + 1;
        const remaining = Math.max(1, nextCost - state.workbenchProgress);
        bestBenchDist = d;
        bestBenchPrompt = {
          kind: 'bench',
          targetId: st.id,
          label: state.workbenchProgress > 0
            ? `Upgrade Bench T${nextTier} (${remaining} left)`
            : `Upgrade Bench T${nextTier} (${nextCost})`,
          cost: remaining,
          affordable: player.salvage > 0,
        };
      } else if (!(player.utility === 'stim' && player.utilityCount >= 2)) {
        bestBenchDist = d;
        bestBenchPrompt = {
          kind: 'bench',
          targetId: st.id,
          label: `Buy Stim Pack (${BENCH_STIM_COST})`,
          cost: BENCH_STIM_COST,
          affordable: player.salvage >= BENCH_STIM_COST,
        };
      }
    } else if (st.kind === 'armory') {
      bestBenchDist = d;
      const weaponId = getWorkbenchCraftWeapon(state.workbenchTier, state.workbenchCraftIdx);
      if (!weaponId) {
        bestBenchPrompt = {
          kind: 'bench',
          targetId: st.id,
          label: 'Weapon Rack · Needs Bench T2',
          cost: BENCH_T2_WEAPON_COST,
          affordable: false,
        };
      } else {
        const cost = state.workbenchTier >= 3 ? BENCH_T3_WEAPON_COST : BENCH_T2_WEAPON_COST;
        bestBenchPrompt = {
          kind: 'bench',
          targetId: st.id,
          label: `Craft ${WEAPONS[weaponId].name} (${cost})`,
          cost,
          affordable: player.salvage >= cost,
        };
      }
    } else if (st.kind === 'ordnance') {
      if (state.workbenchTier < 2) {
        bestBenchDist = d;
        bestBenchPrompt = {
          kind: 'bench',
          targetId: st.id,
          label: 'Frag Grenades · Needs Bench T2',
          cost: BENCH_FRAG_COST,
          affordable: false,
        };
      } else if (!(player.utility === 'frag' && player.utilityCount >= 2)) {
        bestBenchDist = d;
        bestBenchPrompt = {
          kind: 'bench',
          targetId: st.id,
          label: `Buy Frag Grenade (${BENCH_FRAG_COST})`,
          cost: BENCH_FRAG_COST,
          affordable: player.salvage >= BENCH_FRAG_COST,
        };
      }
    }
  }
  if (bestBenchPrompt && bestBenchDist <= bestTrapDist) return bestBenchPrompt;
  if (bestTrapPrompt) return bestTrapPrompt;

  // 7. Shut an open interior wooden door (only when standing clear of the auto-kick zone)
  for (const door of state.interiorDoors) {
    if (targetId && targetId !== door.id) continue;
    if (door.status !== 'open') continue;
    const d = distToRect(player.x, player.y, door.x, door.y, door.w, door.h);
    if (d > PLAYER_RADIUS + 28 && d < INTERACT_RADIUS + 8) {
      return {
        kind: 'interior_door',
        targetId: door.id,
        label: `Shut ${door.label}`,
      };
    }
  }

  return null;
}

export function processPlayerInteract(
  state: GameState,
  player: PlayerState,
  holdingInteract: boolean,
  justPressedInteract: boolean,
  map: MapDef,
  dt: number,
  rng: Rng,
  events: SimEvent[],
  targetId?: string,
): void {
  if (player.status !== 'alive' || !holdingInteract ||
      (targetId && player.interactTargetId && targetId !== player.interactTargetId)) {
    // Release any active container/revive progress held by this player
    if (player.interactTargetKind === 'container' && player.interactTargetId) {
      const c = state.containers.find((it) => it.id === player.interactTargetId);
      if (c && c.openerId === player.id && !c.opened) {
        c.openerId = null;
        c.openProgress = 0;
      }
    } else if (player.interactTargetKind === 'revive' && player.interactTargetId) {
      const ally = state.players[player.interactTargetId];
      if (ally && ally.reviverId === player.id) {
        ally.reviverId = null;
        ally.reviveProgress = 0;
      }
    }
    player.interactProgress = 0;
    player.interactTargetId = null;
    player.interactTargetKind = null;
    return;
  }

  const prompt = findBestInteractPrompt(state, player, map, targetId);
  if (!prompt) {
    player.interactProgress = 0;
    player.interactTargetId = null;
    player.interactTargetKind = null;
    return;
  }

  if (player.interactTargetKind === 'barricade' &&
      (prompt.targetId !== player.interactTargetId || !prompt.upgradeTier)) {
    player.interactProgress = 0;
    player.interactTargetId = null;
    player.interactTargetKind = null;
  }
  if (prompt.kind === 'barricade' && prompt.upgradeTier) {
    if (!prompt.affordable) {
      player.interactProgress = 0;
      player.interactTargetId = null;
      player.interactTargetKind = null;
      return;
    }
    if (!justPressedInteract && player.interactTargetId !== prompt.targetId) return;
    if (player.interactTargetId !== prompt.targetId) player.interactProgress = 0;
    player.interactTargetId = prompt.targetId;
    player.interactTargetKind = 'barricade';
    player.interactProgress += dt / BARRICADE_UPGRADE_SEC;
    if (player.interactProgress + 1e-9 < 1) return;
    const b = state.barricades.find((door) => door.id === prompt.targetId)!;
    player.salvage -= prompt.cost!;
    b.tier = prompt.upgradeTier;
    b.maxHp = getBarricadeMaxHp(state.workbenchTier, b.tier);
    b.hp = b.maxHp;
    events.push({ type: 'barricade_built', barricadeId: b.id, tier: b.tier, x: b.x + b.w / 2, y: b.y + b.h / 2, hp: b.hp });
    player.interactProgress = 0;
    player.interactTargetId = null;
    player.interactTargetKind = null;
    return;
  }

  // Hold interactions: Revive (3.0s) & Open Container (1.0s)
  if (prompt.kind === 'revive') {
    const ally = state.players[prompt.targetId];
    if (!ally || ally.status !== 'downed') return;
    ally.reviverId = player.id;
    ally.reviveProgress = Math.min(1, ally.reviveProgress + dt / REVIVE_DURATION_SEC);
    player.interactTargetId = ally.id;
    player.interactTargetKind = 'revive';
    player.interactProgress = ally.reviveProgress;

    if (ally.reviveProgress >= 1) {
      ally.status = 'alive';
      ally.hp = Math.round(PLAYER_MAX_HP * 0.4);
      ally.bleedoutTimer = 0;
      ally.reviveProgress = 0;
      ally.reviverId = null;
      player.interactProgress = 0;
      player.interactTargetId = null;
      player.interactTargetKind = null;
      state.revives += 1;
      events.push({
        type: 'player_revived',
        playerId: ally.id,
        reviverId: player.id,
        x: ally.x,
        y: ally.y,
      });
    }
    return;
  }

  if (prompt.kind === 'container') {
    const container = state.containers.find((c) => c.id === prompt.targetId);
    if (!container || container.opened) return;
    container.openerId = player.id;
    container.openProgress = Math.min(1, container.openProgress + dt / CONTAINER_OPEN_SEC);
    player.interactTargetId = container.id;
    player.interactTargetKind = 'container';
    player.interactProgress = container.openProgress;

    if (container.openProgress >= 1) {
      openContainer(state, container, map, rng, events);
      player.interactProgress = 0;
      player.interactTargetId = null;
      player.interactTargetKind = null;
    }
    return;
  }

  // Instant edge-triggered interactions: Drops, Barricades, Traps, Worklamps, Supply Bench, Interior Doors
  if (!justPressedInteract) return;

  if (prompt.kind === 'drop') {
    pickupInteractiveDrop(state, player, prompt.targetId, events);
    return;
  }

  if (prompt.kind === 'barricade') {
    const b = state.barricades.find((it) => it.id === prompt.targetId);
    if (!b || b.hp >= b.maxHp || player.salvage < BARRICADE_COST) return;
    player.salvage -= BARRICADE_COST;
    b.hp = b.hp === 0 && !map.training ? b.maxHp : Math.min(b.maxHp, b.hp + Math.round(b.maxHp * 0.5));
    if (b.hp > b.maxHp - 15) b.hp = b.maxHp;
    state.barricadesBuilt += 1;
    events.push({
      type: 'barricade_built',
      barricadeId: b.id,
      tier: b.tier,
      x: b.x + b.w * 0.5,
      y: b.y + b.h * 0.5,
      hp: b.hp,
    });
    return;
  }

  if (prompt.kind === 'trap') {
    const tr = state.traps.find((it) => it.id === prompt.targetId);
    if (!tr || !prompt.affordable || prompt.cost === undefined) return;
    player.salvage -= prompt.cost;
    tr.built = true;
    tr.hp = tr.maxHp;
    tr.sprung = undefined;
    if (isDeployable(tr.kind)) tr.ownerId = player.id;
    events.push({
      type: 'trap_placed',
      trapId: tr.id,
      kind: tr.kind,
      x: tr.x,
      y: tr.y,
    });
    return;
  }

  if (prompt.kind === 'worklamp') {
    const wl = state.worklamps.find((it) => it.id === prompt.targetId);
    if (!wl) return;
    if (!wl.built) {
      if (state.workbenchTier < 2) return;
      const activeCount = state.worklamps.filter((w) => w.built && w.hp > 0).length;
      if (activeCount >= WORKLAMP_MAX_COUNT || player.salvage < wl.cost) return;
      player.salvage -= wl.cost;
      wl.built = true;
      wl.hp = wl.maxHp;
      events.push({ type: 'worklamp_placed', worklampId: wl.id, x: wl.x, y: wl.y, hp: wl.hp });
    } else if (wl.hp < wl.maxHp && player.salvage >= WORKLAMP_REPAIR_COST) {
      player.salvage -= WORKLAMP_REPAIR_COST;
      wl.hp = wl.maxHp;
      events.push({ type: 'worklamp_placed', worklampId: wl.id, x: wl.x, y: wl.y, hp: wl.hp });
    }
    return;
  }

  if (prompt.kind === 'interior_door') {
    const door = state.interiorDoors.find((it) => it.id === prompt.targetId);
    if (door && door.status === 'open') {
      door.status = 'closed';
    }
    return;
  }

  if (prompt.kind === 'bench') {
    const st = map.supplyStations.find((it) => it.id === prompt.targetId);
    if (!st) return;

    if (st.kind === 'ammo') {
      if (player.salvage < st.cost) return;
      player.salvage -= st.cost;
      player.ammo += BENCH_AMMO_AMOUNT;
      events.push({
        type: 'pickup',
        playerId: player.id,
        kind: 'ammo',
        label: `+${BENCH_AMMO_AMOUNT} Ammo`,
        x: st.x,
        y: st.y,
      });
    } else if (st.kind === 'medkit') {
      if (player.salvage < st.cost) return;
      if (player.utility === 'medkit' && player.utilityCount >= 2) return;
      player.salvage -= st.cost;
      if (player.utility === 'medkit') {
        player.utilityCount = Math.min(2, player.utilityCount + 1);
      } else {
        player.utility = 'medkit';
        player.utilityCount = 1;
      }
      events.push({
        type: 'pickup',
        playerId: player.id,
        kind: 'utility',
        label: 'Field Medkit',
        x: st.x,
        y: st.y,
      });
    } else if (st.kind === 'workbench') {
      const nextCost = getWorkbenchUpgradeCost(state.workbenchTier);
      if (nextCost !== null) {
        if (player.salvage <= 0) return;
        const needed = Math.max(1, nextCost - state.workbenchProgress);
        const spend = Math.min(player.salvage, needed);
        player.salvage -= spend;
        state.workbenchProgress += spend;
        if (state.workbenchProgress >= nextCost) {
          state.workbenchTier = (state.workbenchTier + 1) as WorkbenchTier;
          state.workbenchProgress = 0;
          state.workbenchCraftIdx = 0;
          applyWorkbenchBarricadeBonus(state);
          events.push({
            type: 'workbench_upgraded',
            tier: state.workbenchTier,
            x: st.x,
            y: st.y,
          });
        } else {
          events.push({
            type: 'pickup',
            playerId: player.id,
            kind: 'salvage',
            label: `Bench +${spend} (${nextCost - state.workbenchProgress} left)`,
            x: st.x,
            y: st.y,
          });
        }
      } else {
        // Tier 3 unlocked Stim Packs at Workbench
        if (player.salvage < BENCH_STIM_COST) return;
        if (player.utility === 'stim' && player.utilityCount >= 2) return;
        player.salvage -= BENCH_STIM_COST;
        if (player.utility === 'stim') {
          player.utilityCount = Math.min(2, player.utilityCount + 1);
        } else {
          player.utility = 'stim';
          player.utilityCount = 1;
        }
        events.push({
          type: 'pickup',
          playerId: player.id,
          kind: 'utility',
          label: 'Combat Stim',
          x: st.x,
          y: st.y,
        });
      }
    } else if (st.kind === 'armory') {
      const weaponId = getWorkbenchCraftWeapon(state.workbenchTier, state.workbenchCraftIdx);
      if (!weaponId) return;
      const cost = state.workbenchTier >= 3 ? BENCH_T3_WEAPON_COST : BENCH_T2_WEAPON_COST;
      if (player.salvage < cost) return;
      player.salvage -= cost;
      const previous = player.primary;
      player.primary = createWeaponSlot(weaponId);
      player.activeSlot = 'primary';
      player.reloadTimer = 0;
      state.workbenchCraftIdx += 1;
      if (previous) {
        state.drops.push({
          id: `drop_${state.nextEntitySeq++}`,
          kind: 'weapon',
          x: st.x,
          y: st.y + 26,
          amount: 1,
          weaponId: previous.weaponId,
        });
      }
      events.push({
        type: 'pickup',
        playerId: player.id,
        kind: 'weapon',
        label: WEAPONS[weaponId].name,
        x: st.x,
        y: st.y,
      });
    } else if (st.kind === 'ordnance') {
      if (state.workbenchTier < 2 || player.salvage < BENCH_FRAG_COST) return;
      if (player.utility === 'frag' && player.utilityCount >= 2) return;
      player.salvage -= BENCH_FRAG_COST;
      if (player.utility === 'frag') {
        player.utilityCount = Math.min(2, player.utilityCount + 1);
      } else {
        player.utility = 'frag';
        player.utilityCount = 1;
      }
      events.push({
        type: 'pickup',
        playerId: player.id,
        kind: 'utility',
        label: 'Frag Grenade',
        x: st.x,
        y: st.y,
      });
    }
  }
}

/**
 * Update active Barbed Wire traps: apply 40% slow + chip damage to enemies inside radius.
 */
export function updateBarbedWire(
  state: GameState,
  dt: number,
  events: SimEvent[]
): void {
  for (const trap of state.traps) {
    if (trap.kind !== 'wire' || !trap.built || trap.hp <= 0) continue;
    const hitR = trap.radius;
    for (let i = state.enemies.length - 1; i >= 0; i--) {
      const enemy = state.enemies[i];
      const radSum = hitR + enemy.radius;
      if (distSq(trap.x, trap.y, enemy.x, enemy.y) <= radSum * radSum) {
        enemy.slowTimer = 0.45;
        enemy.hp -= 10 * dt;
        trap.hp -= 2.2 * dt;
        if (enemy.hp <= 0) {
          killEnemyAtIndex(state, i, '', events);
        }
        if (trap.hp <= 0) {
          trap.built = false;
          trap.hp = 0;
          break;
        }
      }
    }
  }
}
