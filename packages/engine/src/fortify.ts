import { killEnemyAtIndex, WEAPONS } from './combat.js';
import { CONTAINER_PROMPTS, openContainer, pickupInteractiveDrop } from './loot.js';
import { clamp, dist, distSq } from './map.js';
import { Rng } from './rng.js';
import {
  BARRICADE_COST,
  BARRICADE_MAX_HP,
  BENCH_AMMO_AMOUNT,
  CONTAINER_OPEN_SEC,
  GameState,
  INTERACT_RADIUS,
  InteractPrompt,
  MapDef,
  PLAYER_MAX_HP,
  PlayerState,
  REVIVE_DURATION_SEC,
  SimEvent,
} from './types.js';

function distToRect(px: number, py: number, rx: number, ry: number, rw: number, rh: number): number {
  const cx = clamp(px, rx, rx + rw);
  const cy = clamp(py, ry, ry + rh);
  return Math.hypot(px - cx, py - cy);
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

  // 4. Compound doorway barricade (build or repair)
  let bestBarricadeDist = INTERACT_RADIUS + 18;
  let bestBarricadePrompt: InteractPrompt | null = null;
  for (const b of state.barricades) {
    if (targetId && targetId !== b.id) continue;
    if (b.hp >= b.maxHp) continue;
    const d = distToRect(player.x, player.y, b.x, b.y, b.w, b.h);
    if (d < bestBarricadeDist) {
      bestBarricadeDist = d;
      bestBarricadePrompt = {
        kind: 'barricade',
        targetId: b.id,
        label: b.hp > 0 ? `Repair Barricade (${BARRICADE_COST})` : `Barricade (${BARRICADE_COST})`,
        cost: BARRICADE_COST,
        affordable: player.salvage >= BARRICADE_COST,
      };
    }
  }
  if (bestBarricadePrompt) return bestBarricadePrompt;

  // 5. Placeable trap slot (Barbed Wire / Explosive Barrel)
  let bestTrapDist = INTERACT_RADIUS;
  let bestTrapPrompt: InteractPrompt | null = null;
  for (const tr of state.traps) {
    if (targetId && targetId !== tr.id) continue;
    if (tr.built) continue;
    const d = dist(player.x, player.y, tr.x, tr.y);
    if (d < bestTrapDist) {
      bestTrapDist = d;
      bestTrapPrompt = {
        kind: 'trap',
        targetId: tr.id,
        label: tr.kind === 'wire' ? `Barbed Wire (${tr.cost})` : `Explosive Barrel (${tr.cost})`,
        cost: tr.cost,
        affordable: player.salvage >= tr.cost,
      };
    }
  }
  if (bestTrapPrompt) return bestTrapPrompt;

  // 6. Compound Supply Bench
  let bestBenchDist = INTERACT_RADIUS;
  let bestBenchPrompt: InteractPrompt | null = null;
  for (const st of map.supplyStations) {
    if (targetId && targetId !== st.id) continue;
    const d = dist(player.x, player.y, st.x, st.y);
    if (d < bestBenchDist) {
      const canBuy =
        st.kind === 'ammo' ||
        !(player.utility === 'medkit' && player.utilityCount >= 2);
      if (canBuy) {
        bestBenchDist = d;
        bestBenchPrompt = {
          kind: 'bench',
          targetId: st.id,
          label:
            st.kind === 'ammo'
              ? `Buy Ammo +${BENCH_AMMO_AMOUNT} (${st.cost})`
              : `Buy Medkit (${st.cost})`,
          cost: st.cost,
          affordable: player.salvage >= st.cost,
        };
      }
    }
  }
  return bestBenchPrompt;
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

  // Instant edge-triggered interactions: Drops, Barricades, Traps, Supply Bench
  if (!justPressedInteract) return;

  if (prompt.kind === 'drop') {
    pickupInteractiveDrop(state, player, prompt.targetId, events);
    return;
  }

  if (prompt.kind === 'barricade') {
    const b = state.barricades.find((it) => it.id === prompt.targetId);
    if (!b || b.hp >= b.maxHp || player.salvage < BARRICADE_COST) return;
    player.salvage -= BARRICADE_COST;
    b.hp = Math.min(b.maxHp, b.hp + Math.round(BARRICADE_MAX_HP * 0.5));
    if (b.hp > b.maxHp - 15) b.hp = b.maxHp;
    events.push({
      type: 'barricade_built',
      barricadeId: b.id,
      x: b.x + b.w * 0.5,
      y: b.y + b.h * 0.5,
      hp: b.hp,
    });
    return;
  }

  if (prompt.kind === 'trap') {
    const tr = state.traps.find((it) => it.id === prompt.targetId);
    if (!tr || tr.built || player.salvage < tr.cost) return;
    player.salvage -= tr.cost;
    tr.built = true;
    tr.hp = tr.maxHp;
    events.push({
      type: 'trap_placed',
      trapId: tr.id,
      kind: tr.kind,
      x: tr.x,
      y: tr.y,
    });
    return;
  }

  if (prompt.kind === 'bench') {
    const st = map.supplyStations.find((it) => it.id === prompt.targetId);
    if (!st || player.salvage < st.cost) return;
    if (st.kind === 'ammo') {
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
