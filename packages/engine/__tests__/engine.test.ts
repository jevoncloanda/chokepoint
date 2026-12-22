import { describe, expect, it } from 'vitest';
import {
  addPlayerToState,
  bashGenerator,
  triggerExplosion,
  killEnemyAtIndex,
  computeSpawnInterval,
  getGeneratorMaxHp,
  INTERACT_PROGRESS_DELAY_SEC,
  AMBUSH_MAX_PER_PLAYER,
  AMBUSH_MAX_TOTAL,
  AMBUSH_TELL_SEC,
  computeNightPulsePlan,
  computeWaveEnemyTotal,
  DAWN_DURATION_SEC,
  DAWN_EXPOSURE_LINGER_SEC,
  EXPOSURE_AMBUSH_SEC,
  NIGHT_STIR_LEAD_SEC,
  SHAMBLER_SPEED_MUL,
  STRAGGLER_CATCHUP_SEC,
  STRAGGLER_SPEED_MUL,
  YARD_NOISE_AMBUSH_TRIM_SEC,
  GENERATOR_MAX_HP,
  GENERATOR_REPAIR_COST,
  GENERATOR_REPAIR_SEC,
  GENERATOR_WAVE_BONUS,
  isPowerOut,
  OUTDOOR_DASH_RECOVERY,
  UTILITY_CAP,
  applyDamageToPlayer,
  BARRICADE_BUILD_HOLD_SEC,
  BARRICADE_COST,
  BARRICADE_MAX_HP,
  BARRICADE_T3_HP_MUL,
  BARRICADE_UPGRADE_SEC,
  BEAR_TRAP_DAMAGE,
  BEAR_TRAP_REARM_COST,
  BEAR_TRAP_ROOT_SEC,
  BULKHEAD_THORNS_DAMAGE,
  DT,
  BENCH_FRAG_COST,
  BENCH_STIM_COST,
  BENCH_T2_WEAPON_COST,
  BENCH_T3_WEAPON_COST,
  circleIntersectsRect,
  computeBotInputs,
  COMPOUND_OFFSET,
  distanceFromCompound,
  ENEMY_SPAWN_PLAYER_CLEARANCE,
  findBestInteractPrompt,
  fireWeapon,
  createGameState,
  createRng,
  createSnapshot,
  createNeutralInput,
  createWeaponSlot,
  DEFAULT_MAP,
  ENEMY_CONFIGS,
  isInsideCompound,
  getMapById,
  MAPS,
  MARATHON_MAX_WAVE,
  MAX_ACTIVE_ENEMIES,
  PLAYER_MAX_HP,
  PLAYER_RADIUS,
  openContainer,
  pickupInteractiveDrop,
  PRIMARY_WEAPONS,
  raycastWalls,
  spawnSpecificEnemy,
  restoreCheckpoint,
  STEEL_BARRICADE_COST,
  SPIKED_BARRICADE_COST,
  rollNightTwist,
  serializeCheckpoint,
  STANDARD_MAX_WAVE,
  stepSimulation,
  WEAPONS,
  FRAG_MAX_RANGE,
  FRAG_MIN_RANGE,
  getWeaponEffectiveDamage,
  getWeaponEffectiveMagSize,
  getWeaponEffectiveReloadSec,
  getWeaponTier,
  getWorkbenchCraftWeapon,
  isLegendaryWeapon,
  LEGENDARY_WEAPONS,
  STANDARD_PRIMARY_WEAPONS,
  upgradeEquippedWeapon,
  WEAPON_UPGRADE_T2_COST,
  WEAPON_UPGRADE_T3_COST,
  WINDOW_CRAWL_SEC,
  WINDOW_HOLD_SEC,
  WINDOW_STEEL_COST,
  WINDOW_STEEL_HP,
  WINDOW_WOOD_COST,
  WINDOW_WOOD_HP,
  WORKBENCH_T2_COST,
  WORKBENCH_T3_COST,
  WORKLAMP_COST,
  WORKLAMP_MAX_COUNT,
  WORKLAMP_REPAIR_COST,
  WOOD_BREAKER_MULTIPLIER,
  type GameState,
  type MapDef,
  type MapId,
  type PlayerInput,
  type LootContainerKind,
  type Rect,
  type SimEvent,
} from '../src/index.js';

function assertStateHealthy(state: GameState, checkDoors = false): void {
  const map = getMapById(state.mapId);
  const solids = [...map.walls, ...map.lowCover];
  if (checkDoors) {
    for (const b of state.barricades) if (b.doorOpen === false) solids.push(b);
    for (const door of state.interiorDoors) {
      if (door.status === 'closed' && !state.barricades.some((b) => b.id === door.id)) solids.push(door);
    }
  }
  expect(Number.isFinite(state.phaseTimer)).toBe(true);
  expect(state.enemies.length).toBeLessThanOrEqual(MAX_ACTIVE_ENEMIES);

  function assertActor(actor: { id: string; x: number; y: number; hp: number }, radius: number): void {
    const label = `${map.id} ${actor.id} at tick ${state.tick}`;
    expect(Number.isFinite(actor.x + actor.y + actor.hp), label).toBe(true);
    expect(actor.x >= radius && actor.x <= map.width - radius &&
           actor.y >= radius && actor.y <= map.height - radius, label).toBe(true);
    const obstacle = solids.find((r) => circleIntersectsRect(actor.x, actor.y, radius - 1, r));
    expect(obstacle, `${label} at (${actor.x}, ${actor.y}) overlaps geometry`).toBeUndefined();
  }

  for (const p of Object.values(state.players)) {
    expect(Number.isFinite(p.aimAngle)).toBe(true);
    if (p.status !== 'dead') assertActor(p, PLAYER_RADIUS);
  }
  for (const e of state.enemies) {
    assertActor(e, e.radius);
    const cover = state.traps.find((trap) => trap.kind === 'sandbag' && trap.built && trap.bounds &&
      circleIntersectsRect(e.x, e.y, e.radius - 1, trap.bounds));
    expect(cover, `${e.id} overlaps a sandbag on tick ${state.tick}`).toBeUndefined();
  }
}

function overlapsRect(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

/** Steps a cleared survival wave through its DAWN BREAKING fade, returning every event. */
function stepThroughDawn(state: GameState, inputs: Record<string, PlayerInput>): SimEvent[] {
  const events: SimEvent[] = [];
  const limit = Math.ceil(DAWN_DURATION_SEC / DT) + 4;
  for (let t = 0; t < limit && state.phase === 'wave'; t++) events.push(...stepSimulation(state, inputs));
  return events;
}

function assertMapInvariants(map: MapDef, extraTargets: Array<{ x: number; y: number }> = []): void {
  const solids = [...map.walls, ...map.lowCover];

  for (const door of map.doorways) {
    const span = door.orientation === 'h' ? door.w : door.h;
    if (door.doubleDoor) {
      expect(span, `${map.id} ${door.label} double door`).toBeGreaterThanOrEqual(180);
    } else {
      expect(span, `${map.id} ${door.label} single door`).toBeGreaterThanOrEqual(104);
      expect(span, `${map.id} ${door.label} single door`).toBeLessThanOrEqual(140);
    }
    expect(solids.some((solid) => overlapsRect(door, solid)), door.label).toBe(false);
  }

  for (const win of map.windows) {
    const span = win.orientation === 'h' ? win.w : win.h;
    expect(span, `${map.id} ${win.label}`).toBeGreaterThanOrEqual(96);
    expect(span, `${map.id} ${win.label}`).toBeLessThanOrEqual(108);
    expect(solids.some((solid) => overlapsRect(win, solid)), `${map.id} ${win.label}`).toBe(false);
  }

  // Inspect the widest continuous clear lane in every cross-section that has
  // different obstacles, including parked cars and the inside of each bend.
  const roads = map.zones.filter((z) => z.kind === 'road');
  expect(roads.length).toBeGreaterThanOrEqual(4);
  for (const road of roads) {
    const horizontal = road.w >= road.h;
    const along = (r: Rect) => horizontal ? [r.x, r.x + r.w] : [r.y, r.y + r.h];
    const across = (r: Rect) => horizontal ? [r.y, r.y + r.h] : [r.x, r.x + r.w];
    const [a, b] = along(road);
    const [near, far] = across(road);
    const obstacles = solids.filter((solid) => overlapsRect(road, solid));
    const cuts = [a, ...obstacles.flatMap(along).filter((edge) => edge > a && edge < b), b].sort((x, y) => x - y);
    for (let i = 1; i < cuts.length; i++) {
      const at = (cuts[i - 1] + cuts[i]) / 2;
      const blocked = obstacles.filter((r) => {
        const [lo, hi] = along(r);
        return at > lo && at < hi;
      }).map(across).sort(([lo], [other]) => lo - other);
      let cursor = near;
      let width = 0;
      for (const [lo, hi] of blocked) {
        width = Math.max(width, lo - cursor);
        cursor = Math.max(cursor, hi);
      }
      expect(Math.max(width, far - cursor), `${map.id} road at ${at}, ${JSON.stringify(road)}`).toBeGreaterThanOrEqual(180);
    }
  }

  const rooms = map.zones.filter((z) => z.kind === 'compound_floor' || z.kind === 'outbuilding_floor');
  const indoorCover = map.lowCover.filter((c) => rooms.some((room) => overlapsRect(room, c)));
  expect(indoorCover.length).toBeGreaterThanOrEqual(2);
  for (const cover of indoorCover) {
    for (const wall of map.walls) {
      const dx = Math.max(0, wall.x - cover.x - cover.w, cover.x - wall.x - wall.w);
      const dy = Math.max(0, wall.y - cover.y - cover.h, cover.y - wall.y - wall.h);
      expect(Math.hypot(dx, dy), `${map.id} cover at (${cover.x}, ${cover.y})`).toBeGreaterThanOrEqual(90);
    }
  }

  // Flood a fine grid with the largest enemy clearance, checking walls and
  // cover. A slightly inflated radius accounts for movement between samples.
  const step = 16;
  const radius = ENEMY_CONFIGS.breacher.radius + step / 2;
  const cols = Math.floor(map.width / step);
  const rows = Math.floor(map.height / step);
  const index = (x: number, y: number) => Math.floor(y / step) * cols + Math.floor(x / step);
  const blocked = new Uint8Array(cols * rows);
  const navSolids = [...solids, ...map.windows];
  for (let i = 0; i < blocked.length; i++) {
    const x = (i % cols + 0.5) * step;
    const y = (Math.floor(i / cols) + 0.5) * step;
    if (navSolids.some((r) => circleIntersectsRect(x, y, radius, r))) blocked[i] = 1;
  }

  const visited = new Uint8Array(blocked.length);
  const start = index(map.playerSpawns[0].x, map.playerSpawns[0].y);
  expect(blocked[start]).toBe(0);
  const queue = [start];
  visited[start] = 1;
  for (let head = 0; head < queue.length; head++) {
    const i = queue[head];
    const col = i % cols;
    for (const next of [col > 0 ? i - 1 : -1, col < cols - 1 ? i + 1 : -1, i - cols, i + cols]) {
      if (next < 0 || next >= visited.length || visited[next] || blocked[next]) continue;
      visited[next] = 1;
      queue.push(next);
    }
  }

  const targets = [
    ...map.playerSpawns, ...map.enemySpawns, ...map.containerSpawns, ...map.supplyStations,
    ...extraTargets,
    ...map.worklampSlots,
    ...map.doorways.map((d) => ({ x: d.x + d.w / 2, y: d.y + d.h / 2 })),
  ];
  for (const { x, y } of targets) {
    expect(visited[index(x, y)], `${map.id} unreachable at (${x}, ${y})`).toBe(1);
  }
  for (const room of rooms) {
    const reachable = queue.some((i) => {
      const x = (i % cols + 0.5) * step;
      const y = (Math.floor(i / cols) + 0.5) * step;
      return x > room.x + radius && x < room.x + room.w - radius &&
             y > room.y + radius && y < room.y + room.h - radius;
    });
    expect(reachable, `${map.id} unreachable room at (${room.x}, ${room.y})`).toBe(true);
  }
}

describe('run stats', () => {
  it('counts actual enemy HP removed, copies snapshots, and preserves checkpoint stats', () => {
    const state = createGameState({ seed: 8, players: [{ id: 'p', name: 'A' }] });
    const initial = createSnapshot(state);
    expect(initial.runStats).toEqual({
      kills: 0, revives: 0, doorsReinforced: 0, trapsTriggered: 0,
      damageDealt: 0, waveReached: 1, generatorSavedCount: 0,
    });
    const enemy = spawnSpecificEnemy(state, 'swarmer', DEFAULT_MAP, createRng(1), DEFAULT_MAP.playerSpawns[0])!;
    triggerExplosion(state, enemy.x, enemy.y, 100, 500, 'p', []);
    expect(state.runStats).toMatchObject({ damageDealt: enemy.maxHp, kills: 1 });
    expect(initial.runStats.kills).toBe(0);
    const saved = serializeCheckpoint(state);
    expect(restoreCheckpoint(saved).runStats).toEqual(state.runStats);
    const legacy = JSON.parse(saved);
    delete legacy.runStats;
    expect(restoreCheckpoint(legacy).runStats).toEqual({ ...initial.runStats, kills: 1 });
  });
});

describe('CHOKEPOINT pure co-op engine', () => {
  it('uses distinct L-, U-, and Cross-wing compound footprints and asymmetric outbuildings across all 3 maps', () => {
    const { safehouse, precinct, clinic } = MAPS;
    const inside = (x: number, y: number, map: MapDef) =>
      isInsideCompound(x + COMPOUND_OFFSET.x, y + COMPOUND_OFFSET.y, map);
    // Safehouse has a continuous upper bar and only a southwest leg.
    expect([1170, 1570, 2160].map((x) => inside(x, 1250, safehouse))).toEqual([true, true, true]);
    expect([1170, 1570, 2160].map((x) => inside(x, 2025, safehouse))).toEqual([true, false, false]);
    // The Precinct's open-air courtyard sits between two enclosed wings.
    expect([1120, 1650, 2190].map((x) => inside(x, 1200, precinct))).toEqual([true, true, true]);
    expect([1120, 1650, 2190].map((x) => inside(x, 1850, precinct))).toEqual([true, false, true]);
    // The Clinic has a T/Cross-wing field hospital silhouette: narrow north stem, full east-west wings, protruding south atrium.
    expect([1120, 1650, 2160].map((x) => inside(x, 1080, clinic))).toEqual([false, true, false]);
    expect([1120, 1650, 2160].map((x) => inside(x, 1560, clinic))).toEqual([true, true, true]);
    expect([1120, 1650, 2160].map((x) => inside(x, 1890, clinic))).toEqual([false, true, false]);

    const landmarks = (map: MapDef) => map.zones.filter((z) => z.poi);
    for (const map of [safehouse, precinct, clinic]) {
      expect([map.width, map.height]).toEqual([5600, 4800]);
      const sites = landmarks(map);
      expect(sites).toHaveLength(8);
      expect(new Set(sites.map(({ w, h }) => `${w}×${h}`)).size).toBe(sites.length);
      expect(new Set(sites.map((site) => site.label)).size).toBe(sites.length);
      expect(new Set(map.containerSpawns.map((c) => c.kind)).size).toBe(5);
      expect(map.worklampSlots).toHaveLength(WORKLAMP_MAX_COUNT);
    }
    expect(landmarks(safehouse).map(({ x, y }) => [x, y]))
      .not.toEqual(landmarks(precinct).map(({ x, y }) => [x, y]));
    expect(landmarks(clinic).map(({ x, y }) => [x, y]))
      .not.toEqual(landmarks(safehouse).map(({ x, y }) => [x, y]));
    expect(landmarks(clinic).map(({ x, y }) => [x, y]))
      .not.toEqual(landmarks(precinct).map(({ x, y }) => [x, y]));
  });

  it('keeps the 55-second prep skippable and places every wave spawn in the exterior band', () => {
    for (const map of Object.values(MAPS)) {
      if (map.training) continue;
      const state = createGameState({ seed: 701, mapId: map.id, players: [{ id: 'p1', name: 'Scout' }] });
      expect(state.phaseTimer).toBe(55);
      const ready = createNeutralInput(1);
      ready.ready = true;
      expect(stepSimulation(state, { p1: ready }).some((e) => e.type === 'wave_start')).toBe(true);

      const radius = ENEMY_CONFIGS.breacher.radius;
      const solids = [...map.walls, ...map.lowCover];
      for (const point of map.enemySpawns) {
        const d = distanceFromCompound(point.x, point.y, map.compoundBounds);
        expect(d).toBeGreaterThanOrEqual(1100);
        expect(d).toBeLessThanOrEqual(1750);
        expect(solids.some((r) => circleIntersectsRect(point.x, point.y, radius, r))).toBe(false);
        expect(isInsideCompound(point.x, point.y, map)).toBe(false);
      }
      for (let i = 0; i < 32; i++) {
        // A scavenger may be in the ring when the timer expires.
        const point = map.enemySpawns[i];
        Object.assign(state.players.p1, point);
        const enemy = spawnSpecificEnemy(state, 'breacher', map, createRng(700 + i))!;
        expect(Math.hypot(enemy.x - point.x, enemy.y - point.y)).toBeGreaterThanOrEqual(ENEMY_SPAWN_PLAYER_CLEARANCE);
      }
    }
  });

  it('rolls thematic loot, emits one opening event and preserves the sidearm slot', () => {
    const state = createGameState({ seed: 351, players: [{ id: 'p1', name: 'Scavenger' }] });
    const kinds: LootContainerKind[] = ['weapon_case', 'med_cabinet', 'patrol_trunk', 'tool_cache', 'supply_crate'];
    for (const kind of kinds) {
      const seen = new Set<string>();
      for (let seed = 1; seed <= 128; seed++) {
        const container = { ...state.containers[0], opened: false, kind };
        const rng = createRng(seed);
        const events: SimEvent[] = [];
        state.drops = [];
        openContainer(state, container, DEFAULT_MAP, rng, events);
        openContainer(state, container, DEFAULT_MAP, rng, events);
        expect(events.map((e) => e.type)).toEqual(['container_opened']);
        expect(container.opened).toBe(true);
        const ammo = state.drops.find((d) => d.kind === 'ammo');
        const salvage = state.drops.find((d) => d.kind === 'salvage');
        const weapon = state.drops.find((d) => d.kind === 'weapon')?.weaponId;
        const utility = state.drops.find((d) => d.kind === 'utility')?.utilityType;
        if (weapon) {
          if (kind !== 'patrol_trunk') expect(PRIMARY_WEAPONS).toContain(weapon);
          seen.add(weapon);
        }
        if (utility) seen.add(utility);
        if (kind === 'weapon_case') {
          expect(weapon).toBeDefined();
          expect(ammo?.amount).toBeGreaterThanOrEqual(26);
        } else if (kind === 'med_cabinet') {
          expect(['medkit', 'stim']).toContain(utility);
          expect(salvage?.amount).toBeLessThan(20);
          expect(weapon).toBeUndefined();
        } else if (kind === 'patrol_trunk') {
          expect(ammo?.amount).toBeGreaterThan(0);
          expect(salvage?.amount).toBeGreaterThan(0);
          if (weapon) expect(['glock17', 'm870', 'mp5', 'vector']).toContain(weapon);
          if (utility) expect(utility).toBe('frag');
        } else if (kind === 'tool_cache') {
          expect(state.drops).toHaveLength(1);
          expect(salvage?.amount).toBeGreaterThanOrEqual(25);
          expect(salvage?.amount).toBeLessThanOrEqual(45);
        } else {
          expect(ammo?.amount).toBeGreaterThan(0);
          expect(salvage?.amount).toBeGreaterThan(0);
        }
      }
      if (kind === 'weapon_case') expect(seen).toEqual(new Set(PRIMARY_WEAPONS));
      if (kind === 'med_cabinet') expect(seen).toEqual(new Set(['medkit', 'stim']));
      if (kind === 'patrol_trunk') expect(seen).toEqual(new Set(['glock17', 'm870', 'mp5', 'vector', 'frag']));
      if (kind === 'supply_crate') {
        expect(seen.has('frag')).toBe(true);
        expect(PRIMARY_WEAPONS.some((weapon) => seen.has(weapon))).toBe(true);
      }
    }
    const player = state.players.p1;
    player.sidearm.mag = 2;
    player.primary = createWeaponSlot('ak47');
    player.activeSlot = 'primary';
    state.drops = [{ id: 'patrol_g17', kind: 'weapon', weaponId: 'glock17', x: player.x, y: player.y, amount: 1 }];
    expect(pickupInteractiveDrop(state, player, 'patrol_g17', [])).toBe(true);
    expect(player.sidearm).toEqual(createWeaponSlot('glock17'));
    expect(player.primary).toEqual(createWeaponSlot('ak47'));
    expect(player.activeSlot).toBe('primary');
  });

  it('enforces all geometry and reachability invariants on Safehouse, Precinct, and Clinic', () => {
    assertMapInvariants(MAPS.safehouse);
    assertMapInvariants(MAPS.precinct);
    assertMapInvariants(MAPS.clinic);
  });

  it('keeps the Training Yard geometry and marked objectives reachable', () => {
    const map = MAPS.tutorial;
    expect([map.width, map.height]).toEqual([2000, 1600]);
    expect(map.doorways.filter((door) => !door.interiorDoor)).toHaveLength(2);
    expect(map.doorways.filter((door) => door.interiorDoor)).toHaveLength(1);
    expect(map.containerSpawns.map((container) => container.kind)).toEqual(['weapon_case', 'tool_cache']);
    assertMapInvariants(map);
  });

  it('takes a solo trainee from movement and salvage to a deterministic six-enemy clear', () => {
    const map = MAPS.tutorial;
    const training = map.training!;
    const run = (requestedPlayers: number) => {
      const state = createGameState({ mapId: map.id, seed: 892, botCount: 3, mode: 'marathon',
        players: [{ id: 'p', name: 'Trainee' }, ...Array.from({ length: requestedPlayers - 1 },
          (_, i) => ({ id: `extra_${i}`, name: 'Extra' }))] });
      const p = state.players.p;
      const events: SimEvent[] = [];
      expect(state.playerOrder).toEqual(['p']);
      expect(state.targetWaves).toBe(1);
      function tick(input: Partial<PlayerInput> = {}): void {
        events.push(...stepSimulation(state, { p: { ...createNeutralInput(state.tick + 1), ...input } }));
        assertStateHealthy(state, true);
      }
      function walk(target: { x: number; y: number }): void {
        for (let i = 0; i < 110; i++) {
          const dx = target.x - p.x;
          const dy = target.y - p.y;
          const d = Math.hypot(dx, dy);
          if (d < 12) return;
          tick({ moveX: dx / d, moveY: dy / d, aimAngle: Math.atan2(dy, dx) });
        }
        throw new Error(`Could not reach (${target.x}, ${target.y}) from (${p.x}, ${p.y})`);
      }
      function open(id: string): void {
        const container = state.containers.find((c) => c.id === id)!;
        walk(container);
        for (let i = 0; i < 32 && !container.opened; i++) tick({ interact: true });
        expect(container.opened).toBe(true);
        tick();
      }

      tick({ ready: true });
      expect(state.phase).toBe('prep');
      expect(state.tutorialStep).toBe(0);
      walk(training.moveZone);
      expect(state.tutorialStep).toBe(1);

      open(training.weaponCaseId);
      const weapon = state.drops.find((drop) => drop.kind === 'weapon')!;
      walk(weapon);
      tick({ interact: true });
      expect(p.primary?.weaponId).toBe('mp5');
      const initialSalvage = p.salvage;
      open(training.toolCacheId);
      const salvage = state.drops.find((drop) => drop.kind === 'salvage');
      if (salvage) walk(salvage);
      tick();
      expect(p.salvage).toBeGreaterThan(initialSalvage);
      expect(state.tutorialStep).toBe(2);

      walk(training.moveZone);
      walk({ x: 1000, y: 650 });
      for (let i = 0; i < Math.ceil(BARRICADE_BUILD_HOLD_SEC / DT) + 1; i++) tick({ interact: true });
      tick();
      expect(state.barricades.find((door) => door.id === training.barricadeId)?.hp).toBeGreaterThan(0);
      expect(state.tutorialStep).toBe(3);
      tick({ ready: true });
      expect(state.phase).toBe('wave');
      expect(createSnapshot(state).tutorialStep).toBe(4);
      expect(events).toContainEqual(expect.objectContaining({ type: 'wave_start', totalEnemies: 6 }));

      for (let i = 0; i < 900 && state.phase === 'wave'; i++) {
        const target = state.enemies.find((enemy) => !raycastWalls(p.x, p.y, enemy.x, enemy.y, map).hit);
        const aimAngle = target ? Math.atan2(target.y - p.y, target.x - p.x) : p.aimAngle;
        tick({ aimAngle, fire: !!target, reload: (p.primary?.mag ?? 0) < 4 });
      }
      expect(state.phase).toBe('victory');
      expect(createSnapshot(state).tutorialStep).toBe(5);
      expect(state.totalKills).toBe(6);
      return { snapshot: createSnapshot(state), events };
    };
    const solo = run(1);
    expect(run(4)).toEqual(solo);
    expect(run(6)).toEqual(solo);
  });

  it('is 100% deterministic for identical seed and inputs', () => {
    const a = createGameState({
      seed: 4242,
      mapId: 'precinct',
      players: [
        { id: 'p1', name: 'Alpha' },
        { id: 'p2', name: 'Bravo' },
      ],
    });
    const b = createGameState({
      seed: 4242,
      mapId: 'precinct',
      players: [
        { id: 'p1', name: 'Alpha' },
        { id: 'p2', name: 'Bravo' },
      ],
    });

    for (let t = 0; t < 160; t++) {
      stepSimulation(a, computeBotInputs(a));
      stepSimulation(b, computeBotInputs(b));
    }

    expect(a.rngState).toBe(b.rngState);
    expect(a.wave).toBe(b.wave);
    expect(a.players.p1.x).toBe(b.players.p1.x);
    expect(a.players.p1.y).toBe(b.players.p1.y);
    expect(a.enemies.length).toBe(b.enemies.length);
  });

  it('supports M24 piercing DMR, M249 LMG weight/fire, and Stim speed/reload haste', () => {
    const state = createGameState({
      seed: 88,
      players: [{ id: 'p1', name: 'Sniper' }],
    });
    const p = state.players.p1;
    state.phase = 'wave';
    state.enemiesRemainingToSpawn = 0;

    // 1. M24 pierces 3 enemies lined up horizontally
    p.primary = createWeaponSlot('m24');
    p.activeSlot = 'primary';
    p.x = 1440 + COMPOUND_OFFSET.x;
    p.y = 1400 + COMPOUND_OFFSET.y;
    state.enemies.push(
      { id: 'e1', kind: 'swarmer', x: 1540 + COMPOUND_OFFSET.x, y: 1400 + COMPOUND_OFFSET.y, vx: 0, vy: 0, angle: 0, hp: 50, maxHp: 50, radius: 14, speed: 0, attackCooldown: 5, slowTimer: 0 },
      { id: 'e2', kind: 'swarmer', x: 1620 + COMPOUND_OFFSET.x, y: 1400 + COMPOUND_OFFSET.y, vx: 0, vy: 0, angle: 0, hp: 50, maxHp: 50, radius: 14, speed: 0, attackCooldown: 5, slowTimer: 0 },
      { id: 'e3', kind: 'swarmer', x: 1700 + COMPOUND_OFFSET.x, y: 1400 + COMPOUND_OFFSET.y, vx: 0, vy: 0, angle: 0, hp: 50, maxHp: 50, radius: 14, speed: 0, attackCooldown: 5, slowTimer: 0 }
    );

    const shotInp = createNeutralInput(1);
    shotInp.aimAngle = 0;
    shotInp.fire = true;
    const evs = stepSimulation(state, { p1: shotInp });
    expect(evs.filter((e) => e.type === 'enemy_killed').length).toBe(3);
    expect(p.primary.mag).toBe(WEAPONS.m24.magSize - 1);

    // 2. M249 fires rapidly and moves slower than Glock 17 baseline
    p.primary = createWeaponSlot('m249');
    p.activeSlot = 'primary';
    p.fireCooldown = 0;
    const startX = p.x;
    const lmgMove = createNeutralInput(2);
    lmgMove.moveX = 1;
    lmgMove.fire = true;
    stepSimulation(state, { p1: lmgMove });
    const lmgDelta = p.x - startX;
    expect(p.primary.mag).toBe(WEAPONS.m249.magSize - 1);

    // 3. Stim boosts movement speed and reload haste
    p.utilities.stim = 1;
    p.activeUtility = 'stim';
    const stimInp = createNeutralInput(3);
    stimInp.useUtility = true;
    const stimEvs = stepSimulation(state, { p1: stimInp });
    expect(stimEvs.some((e) => e.type === 'stim_used')).toBe(true);
    expect(p.stimTimer).toBeGreaterThan(5);

    const stimStartX = p.x;
    const stimMove = createNeutralInput(4);
    stimMove.moveX = 1;
    stepSimulation(state, { p1: stimMove });
    expect(p.x - stimStartX).toBeGreaterThan(lmgDelta * 1.25);

    // Verify faster reload tick while Stim is active
    p.primary.mag = 0;
    p.ammo = 80;
    const relInp = createNeutralInput(5);
    relInp.reload = true;
    stepSimulation(state, { p1: relInp });
    const remBefore = p.reloadTimer;
    stepSimulation(state, { p1: createNeutralInput(6) });
    expect(remBefore - p.reloadTimer).toBeGreaterThan(0.075); // > 0.05 DT base
  });

  it('applies Shielder frontal damage mitigation (~70%) while flanks deal full damage', () => {
    const state = createGameState({
      seed: 404,
      players: [{ id: 'p1', name: 'Flanker' }],
    });
    const p = state.players.p1;
    p.primary = createWeaponSlot('ak47');
    p.activeSlot = 'primary';
    state.phase = 'wave';
    state.enemiesRemainingToSpawn = 0;

    // Shielder facing left (angle = PI) toward player at x=1500
    state.enemies.push({
      id: 'sh1',
      kind: 'shielder',
      x: 1620 + COMPOUND_OFFSET.x,
      y: 1400 + COMPOUND_OFFSET.y,
      vx: 0,
      vy: 0,
      angle: Math.PI,
      hp: 200,
      maxHp: 200,
      radius: 18,
      speed: 0,
      attackCooldown: 5,
      slowTimer: 0,
    });

    p.x = 1500 + COMPOUND_OFFSET.x;
    p.y = 1400 + COMPOUND_OFFSET.y;
    const frontShot = createNeutralInput(1);
    frontShot.aimAngle = 0;
    frontShot.fire = true;
    const evFront = stepSimulation(state, { p1: frontShot });
    expect(evFront.some((e) => e.type === 'shield_block')).toBe(true);
    const dmgFront = 200 - state.enemies[0].hp;
    expect(dmgFront).toBeLessThanOrEqual(Math.round(WEAPONS.ak47.damage * 0.35));

    // Flank from behind (player at x=1740 shooting left into Shielder's back)
    const hpBeforeFlank = state.enemies[0].hp;
    p.x = 1740 + COMPOUND_OFFSET.x;
    p.y = 1400 + COMPOUND_OFFSET.y;
    p.fireCooldown = 0;
    state.enemies[0].angle = Math.PI; // facing away from x=1740
    const flankShot = createNeutralInput(2);
    flankShot.aimAngle = Math.PI;
    flankShot.fire = true;
    const evFlank = stepSimulation(state, { p1: flankShot });
    expect(evFlank.some((e) => e.type === 'shield_block')).toBe(false);
    expect(hpBeforeFlank - state.enemies[0].hp).toBe(WEAPONS.ak47.damage);
  });

  it('enforces Marksman wall-LOS laser lock (~1.1s) before firing and resets when blocked by a wall', () => {
    const state = createGameState({
      seed: 505,
      players: [{ id: 'p1', name: 'Target' }],
    });
    const p = state.players.p1;
    state.phase = 'wave';
    state.enemiesRemainingToSpawn = 0;

    // 1. Wall-blocked LOS: player in living room, Marksman behind the garage partition
    p.x = 1640 + COMPOUND_OFFSET.x;
    p.y = 1100 + COMPOUND_OFFSET.y;
    state.enemies.push({
      id: 'mk1',
      kind: 'marksman',
      x: 1950 + COMPOUND_OFFSET.x,
      y: 1100 + COMPOUND_OFFSET.y,
      vx: 0,
      vy: 0,
      angle: Math.PI,
      hp: 80,
      maxHp: 80,
      radius: 15,
      speed: 0,
      attackCooldown: 0,
      slowTimer: 0,
      aimTimer: 0,
    });

    for (let t = 1; t <= 26; t++) {
      stepSimulation(state, { p1: createNeutralInput(t) });
    }
    expect(p.hp).toBe(PLAYER_MAX_HP);
    expect(state.enemies[0].aimTimer).toBe(0);

    // 2. Clear LOS in foyer: Marksman locks laser and fires after ~1.1s (22 ticks)
    p.x = 1460 + COMPOUND_OFFSET.x;
    p.y = 1400 + COMPOUND_OFFSET.y;
    state.enemies[0].x = 1720 + COMPOUND_OFFSET.x;
    state.enemies[0].y = 1400 + COMPOUND_OFFSET.y;
    state.enemies[0].attackCooldown = 0;

    let firedShot = false;
    for (let t = 30; t <= 60; t++) {
      const evs = stepSimulation(state, { p1: createNeutralInput(t) });
      if (evs.some((e) => e.type === 'enemy_shot' && e.kind === 'marksman')) {
        firedShot = true;
        break;
      }
    }
    expect(firedShot).toBe(true);
    expect(p.hp).toBeLessThan(PLAYER_MAX_HP);
  });

  it('detonates Bomber on death damaging players/enemies and chain-detonating red barrels', () => {
    const state = createGameState({
      seed: 606,
      players: [{ id: 'p1', name: 'Spotter' }],
    });
    const p = state.players.p1;
    state.phase = 'wave';
    state.enemiesRemainingToSpawn = 0;

    const barrel = state.traps.find((t) => t.kind === 'barrel')!;
    barrel.built = true;
    barrel.hp = 40;

    p.x = barrel.x - 95;
    p.y = barrel.y;
    p.primary = createWeaponSlot('m24');
    p.activeSlot = 'primary';

    state.enemies.push(
      {
        id: 'bm1',
        kind: 'bomber',
        x: barrel.x - 35,
        y: barrel.y,
        vx: 0,
        vy: 0,
        angle: Math.PI,
        hp: 40,
        maxHp: 40,
        radius: 15,
        speed: 0,
        attackCooldown: 5,
        slowTimer: 0,
      },
      {
        id: 'sw_near',
        kind: 'swarmer',
        x: barrel.x + 25,
        y: barrel.y,
        vx: 0,
        vy: 0,
        angle: 0,
        hp: 45,
        maxHp: 45,
        radius: 14,
        speed: 0,
        attackCooldown: 5,
        slowTimer: 0,
      }
    );

    const inp = createNeutralInput(1);
    inp.aimAngle = 0;
    inp.fire = true;
    const evs = stepSimulation(state, { p1: inp });

    const explosions = evs.filter((e) => e.type === 'explosion');
    expect(explosions.length).toBeGreaterThanOrEqual(2); // Bomber + chained barrel
    expect(barrel.built).toBe(false);
    expect(p.hp).toBeLessThan(PLAYER_MAX_HP); // Enemy bomber blast hurts nearby player
    expect(state.enemies.length).toBe(0);
  });

  it('spawns Wave 10 Juggernaut and Wave 15 Breacher bosses and completes Standard/Marathon victory', () => {
    // Standard Wave 10 -> Juggernaut -> Victory
    const std = createGameState({
      seed: 1010,
      mode: 'standard',
      players: [{ id: 'p1', name: 'Lead' }],
    });
    expect(std.targetWaves).toBe(STANDARD_MAX_WAVE);
    std.wave = 10;
    std.phaseTimer = 0.05;
    const evW10 = stepSimulation(std, { p1: createNeutralInput(1) });
    expect(evW10.some((e) => e.type === 'wave_start' && e.bossKind === 'juggernaut')).toBe(true);
    expect(std.enemies.some((e) => e.kind === 'juggernaut' && e.isBoss)).toBe(true);

    // Clear remaining wave 10 enemies -> DAWN BREAKING -> Standard Victory
    std.enemies = [];
    std.enemiesRemainingToSpawn = 0;
    const evVicStd = stepThroughDawn(std, { p1: createNeutralInput(2) });
    expect(std.phase).toBe('victory');
    expect(evVicStd.some((e) => e.type === 'dawn_breaking' && e.wave === 10)).toBe(true);
    expect(evVicStd.some((e) => e.type === 'victory' && e.mode === 'standard')).toBe(true);

    // Marathon Wave 15 -> Breacher -> Victory (explicit fast-forward flag skips the dawn fade)
    const mar = createGameState({
      seed: 1515,
      mapId: 'precinct',
      mode: 'marathon',
      players: [{ id: 'p1', name: 'Lead' }],
      skipDawn: true,
    });
    expect(mar.targetWaves).toBe(MARATHON_MAX_WAVE);
    mar.wave = 15;
    mar.phaseTimer = 0.05;
    const evW15 = stepSimulation(mar, { p1: createNeutralInput(1) });
    expect(evW15.some((e) => e.type === 'wave_start' && e.bossKind === 'breacher')).toBe(true);
    expect(mar.enemies.some((e) => e.kind === 'breacher' && e.isBoss)).toBe(true);

    mar.enemies = [];
    mar.enemiesRemainingToSpawn = 0;
    const evVicMar = stepSimulation(mar, { p1: createNeutralInput(2) });
    expect(mar.phase).toBe('victory');
    expect(evVicMar.some((e) => e.type === 'victory' && e.mode === 'marathon')).toBe(true);
  });

  it('opens a loot container on 1.0s hold and swaps primary weapon only on explicit interact', () => {
    const state = createGameState({
      seed: 777,
      players: [{ id: 'p1', name: 'Scout' }],
    });
    const p = state.players.p1;
    const weaponCrate = state.containers.find((c) => c.kind === 'weapon_case')!;
    p.x = weaponCrate.x;
    p.y = weaponCrate.y + 30;

    let openedEvent = false;
    for (let t = 1; t <= 22; t++) {
      const inp = createNeutralInput(t);
      inp.interact = true;
      const evs = stepSimulation(state, { p1: inp });
      if (evs.some((e) => e.type === 'container_opened')) openedEvent = true;
    }

    expect(openedEvent).toBe(true);
    const weaponDrop = state.drops.find((d) => d.kind === 'weapon');
    expect(weaponDrop).toBeDefined();

    p.x = weaponDrop!.x;
    p.y = weaponDrop!.y;
    stepSimulation(state, { p1: createNeutralInput(30) });
    expect(p.primary).toBeNull();

    const equipInput = createNeutralInput(31);
    equipInput.interact = true;
    stepSimulation(state, { p1: equipInput });
    expect(p.primary?.weaponId).toBe(weaponDrop!.weaponId);
  });

  it('keeps closed reinforced doors solid and lets zombies and players through an opened leaf', () => {
    const state = createGameState({
      seed: 99,
      players: [{ id: 'p1', name: 'Builder' }],
    });
    const p = state.players.p1;
    const northDoor = state.barricades.find((b) => b.id === 'door_n')!;
    p.salvage = BARRICADE_COST * 2;
    p.x = northDoor.x + northDoor.w * 0.5;
    p.y = northDoor.y + northDoor.h + 26;

    const holdBuild = () => {
      const evs: SimEvent[] = [];
      for (let i = 0; i < Math.ceil(BARRICADE_BUILD_HOLD_SEC / DT) + 1; i++) {
        const inp = createNeutralInput(state.tick + 1);
        inp.interact = true;
        evs.push(...stepSimulation(state, { p1: inp }));
      }
      stepSimulation(state, { p1: createNeutralInput(state.tick + 1) });
      return evs;
    };
    expect(holdBuild().some((e) => e.type === 'barricade_built')).toBe(true);
    expect(northDoor.hp).toBeGreaterThan(0);

    if (northDoor.hp < northDoor.maxHp) holdBuild();
    expect(northDoor.hp).toBe(northDoor.maxHp);

    for (let t = 0; t < 8; t++) {
      stepSimulation(state, { p1: { ...createNeutralInput(state.tick + 1), moveY: -1, dash: t === 0 } });
    }
    expect(p.y).toBeGreaterThanOrEqual(northDoor.y + northDoor.h + PLAYER_RADIUS - 1);
    expect(northDoor.doorOpen).toBe(false);

    stepSimulation(state, { p1: { ...createNeutralInput(state.tick + 1), interact: true } });
    stepSimulation(state, {});
    expect(northDoor.doorOpen).toBe(true);
    expect(northDoor.hp).toBe(northDoor.maxHp);
    for (let t = 4; t <= 24; t++) {
      const moveNorth = createNeutralInput(state.tick + 1);
      moveNorth.moveY = -1;
      stepSimulation(state, { p1: moveNorth });
    }
    expect(p.y).toBeLessThan(northDoor.y);

    p.x = northDoor.x + northDoor.w * 0.5;
    p.y = northDoor.y + 120;
    state.phase = 'wave';
    state.enemiesRemainingToSpawn = 0;
    state.enemies.push({
      id: 'brute_test',
      kind: 'brute',
      x: northDoor.x + northDoor.w * 0.5,
      y: northDoor.y - 26,
      vx: 0,
      vy: 0,
      angle: Math.PI / 2,
      hp: 200,
      maxHp: 200,
      radius: 22,
      speed: 100,
      attackCooldown: 0,
      slowTimer: 0,
    });

    const brute = state.enemies[0];
    for (let t = 0; t < 17; t++) stepSimulation(state, {});
    expect(brute.y).toBeGreaterThan(northDoor.y + northDoor.h);
    expect(northDoor.hp).toBe(northDoor.maxHp);
    brute.y = northDoor.y - 26;
    brute.attackCooldown = 0;
    // An open doorway cannot close on an actor standing in the leaf's path.
    brute.y = northDoor.y + northDoor.h / 2;
    Object.assign(p, { y: northDoor.y + northDoor.h + 55 });
    stepSimulation(state, { p1: { ...createNeutralInput(state.tick + 1), interact: true } });
    stepSimulation(state, {});
    expect(northDoor.doorOpen).toBe(true);
    brute.y = northDoor.y - 55;
    stepSimulation(state, { p1: { ...createNeutralInput(state.tick + 1), interact: true } });
    stepSimulation(state, {});
    expect(northDoor.doorOpen).toBe(false);

    let broken = false;
    for (let t = 30; t <= 160; t++) {
      const evs = stepSimulation(state, { p1: createNeutralInput(state.tick + 1) });
      if (evs.some((e) => e.type === 'barricade_broken')) {
        broken = true;
        break;
      }
    }
    expect(broken).toBe(true);
    expect(northDoor.hp).toBe(0);
  });

  it('holds to plate and spike doors, repairs first, and shoots through all reinforced tiers', () => {
    const state = createGameState({ seed: 31, players: [{ id: 'p', name: 'Builder' }] });
    const p = state.players.p;
    const map = MAPS.safehouse;
    const door = state.barricades.find((b) => b.id === 'door_n')!;
    Object.assign(p, { x: door.x + door.w / 2, y: door.y + door.h + 64, salvage: 150 });
    const hold = (seconds: number) => {
      stepSimulation(state, {});
      for (let i = 0; i < Math.ceil(seconds / DT); i++) {
        stepSimulation(state, { p: { ...createNeutralInput(state.tick + 1), interact: true } });
      }
    };
    hold(BARRICADE_BUILD_HOLD_SEC + DT);
    expect([door.tier, door.hp, p.salvage]).toEqual([1, 120, 150 - BARRICADE_COST]);
    expect(findBestInteractPrompt(state, p, map, door.id)).toMatchObject({ label: 'Open Door' });
    expect(door.tier).toBe(1);
    state.workbenchTier = 2;
    door.hp -= 12;
    expect(findBestInteractPrompt(state, p, map)?.label).toContain('Repair');
    hold(1);
    expect([door.tier, door.hp]).toEqual([1, 120]);
    hold(BARRICADE_UPGRADE_SEC - 2 * DT);
    expect(door.tier).toBe(1);
    hold(BARRICADE_UPGRADE_SEC + DT);
    expect([door.tier, door.hp, p.salvage]).toEqual([2, 240, 150 - 2 * BARRICADE_COST - STEEL_BARRICADE_COST]);
    expect(findBestInteractPrompt(state, p, map, door.id)).toMatchObject({ label: 'Open Door' });
    state.workbenchTier = 3;
    expect(findBestInteractPrompt(state, p, map)).toMatchObject({ upgradeTier: 3, cost: SPIKED_BARRICADE_COST });
    hold(BARRICADE_UPGRADE_SEC + DT);
    expect([door.tier, door.hp, p.salvage]).toEqual([3, 450,
      150 - 2 * BARRICADE_COST - STEEL_BARRICADE_COST - SPIKED_BARRICADE_COST]);

    for (const tier of [0, 1, 2, 3] as const) {
      door.tier = tier || 1;
      door.hp = tier ? 120 * tier : 0;
      door.doorOpen = false;
      const enemy = spawnSpecificEnemy(state, 'brute', map, createRng(3), { x: p.x, y: door.y - 30 })!;
      p.aimAngle = -Math.PI / 2;
      p.fireCooldown = 0;
      const before = enemy.hp;
      fireWeapon(state, p, map, createRng(2), []);
      expect(before - enemy.hp).toBe(tier === 0 ? 0 : WEAPONS.glock17.damage);
      state.enemies.length = 0;
    }
  });

  it('stops attackers at the doorway, rewards wood-breakers, and returns spiked thorns', () => {
    for (const kind of ['brute', 'breacher'] as const) {
      for (const tier of [1, 2, 3] as const) {
        const state = createGameState({ seed: 12, players: [{ id: 'p', name: 'Guard' }] });
        state.phase = 'wave';
        const door = state.barricades.find((b) => b.id === 'door_n')!;
        Object.assign(door, { tier, hp: 120 * tier, maxHp: 120 * tier, doorOpen: false });
        const x = door.x + door.w / 2;
        Object.assign(state.players.p, { x, y: door.y + door.h + 60 });
        const enemy = spawnSpecificEnemy(state, kind, MAPS.safehouse, createRng(1), {
          x, y: door.y - ENEMY_CONFIGS[kind].radius - 3,
        })!;
        enemy.attackCooldown = 0;
        enemy.chargeCooldown = 4;
        const hp = enemy.hp;
        const events = stepSimulation(state, {});
        expect(events).toContainEqual(expect.objectContaining({ type: 'barricade_damaged', tier }));
        expect(door.hp).toBe(Math.max(0, 120 * tier -
          ENEMY_CONFIGS[kind].barricadeDamage * (tier === 1 ? WOOD_BREAKER_MULTIPLIER : 1)));
        expect(enemy.hp).toBe(hp - (tier === 3 ? BULKHEAD_THORNS_DAMAGE : 0));
        expect(circleIntersectsRect(enemy.x, enemy.y, enemy.radius - 1, door)).toBe(false);
      }
    }
  });

  it('stops incoming spit at closed reinforced leaves and allows it through an open leaf', () => {
    const map = MAPS.safehouse;
    const state = createGameState({ players: [{ id: 'p', name: 'Lead' }] });
    const door = state.barricades.find((b) => b.id === 'door_n')!;
    const x = door.x + door.w / 2;
    Object.assign(door, { hp: door.maxHp, doorOpen: false });
    Object.assign(state.players.p, { x, y: door.y + door.h + 40 });
    state.phase = 'wave';
    state.enemiesRemainingToSpawn = 1;
    state.spawnTimer = 99;
    const spitter = spawnSpecificEnemy(state, 'spitter', map, createRng(4), { x, y: door.y - 118 })!;
    spitter.attackCooldown = 0;
    stepSimulation(state, {});
    expect(state.projectiles).toHaveLength(0);
    state.projectiles.push({
      id: 'test_acid', kind: 'acid', ownerId: spitter.id, x, y: door.y - 10,
      vx: 0, vy: 320, radius: 6, damage: 14, ttl: 1,
    });
    expect(stepSimulation(state, {})).toContainEqual(expect.objectContaining({ type: 'acid_splat', x, y: door.y }));
    expect(state.players.p.hp).toBe(PLAYER_MAX_HP);
    stepSimulation(state, { p: { ...createNeutralInput(state.tick + 1), interact: true } });
    stepSimulation(state, {});
    expect(door.doorOpen).toBe(true);
    for (let t = 0; t < 24 && state.players.p.hp === PLAYER_MAX_HP; t++) stepSimulation(state, {});
    expect(state.players.p.hp).toBeLessThan(PLAYER_MAX_HP);
  });

  it('squadmates tap a closed door on recall and close it after crossing in a siege', () => {
    const map = MAPS.safehouse;
    const state = createGameState({ map, botCount: 1, players: [{ id: 'p', name: 'Lead' }] });
    const bot = state.players['bot:voss'];
    const north = state.barricades.find((b) => b.id === 'door_n')!;
    Object.assign(north, { doorOpen: false, hp: north.maxHp });
    const x = north.x + north.w / 2;
    Object.assign(bot, { x, y: north.y - 59 });
    state.phaseTimer = 10;
    const events: SimEvent[] = [];
    for (let t = 0; t < 34 && bot.y < north.y + north.h + PLAYER_RADIUS; t++) {
      events.push(...stepSimulation(state, {}));
      assertStateHealthy(state);
    }
    expect(events).toContainEqual(expect.objectContaining({ type: 'door_toggled', doorId: north.id, open: true }));
    expect(bot.y).toBeGreaterThan(north.y + north.h);
    expect(north.hp).toBe(north.maxHp);

    state.phase = 'wave';
    state.enemiesRemainingToSpawn = 1;
    state.spawnTimer = 99;
    Object.assign(bot, { y: north.y + north.h + PLAYER_RADIUS + 5, vx: 0, vy: 220 });
    for (let t = 0; t < 3; t++) events.push(...stepSimulation(state, {}));
    expect(events).toContainEqual(expect.objectContaining({ type: 'door_toggled', doorId: north.id, open: false }));
    expect(north.doorOpen).toBe(false);
  });

  it('keeps fortified rooms reachable with every sandbag installed and exposes each build spot', () => {
    for (const map of [MAPS.safehouse, MAPS.precinct, MAPS.clinic]) {
      const state = createGameState({ mapId: map.id, players: [{ id: 'p', name: 'Builder' }] });
      const sites = state.traps.filter((slot) => slot.bounds);
      expect(state.barricades.some((door) => door.interior), map.id).toBe(true);
      expect(sites.filter((slot) => slot.kind === 'bear_trap'), map.id).toHaveLength(6);
      const sandbags = sites.filter((slot) => slot.kind === 'sandbag');
      expect(sandbags, map.id).toHaveLength(4);
      expect(sites.filter((slot) => slot.kind === 'tripwire'), map.id).toHaveLength(3);
      const p = state.players.p;
      p.salvage = 100;
      for (const site of sites) {
        Object.assign(p, { x: site.x, y: site.y });
        expect(findBestInteractPrompt(state, p, map), `${map.id} ${site.id}`).toMatchObject({
          targetId: site.id, affordable: site.kind !== 'tripwire',
        });
      }
      assertMapInvariants({
        ...map, lowCover: [...map.lowCover, ...sandbags.map((slot) => ({ ...slot.bounds!, kind: 'crate' as const }))],
      }, sites.filter((slot) => slot.kind !== 'sandbag'));
    }
  });

  it('springs and re-arms bear traps, lets bullets skim sandbags, and detonates mines with knockback', () => {
    const state = createGameState({ seed: 42, players: [{ id: 'p', name: 'Builder' }] });
    const map = MAPS.safehouse;
    const p = state.players.p;
    const [bear, sandbag, mine] = (['bear_trap', 'sandbag', 'tripwire'] as const)
      .map((kind) => state.traps.find((trap) => trap.kind === kind)!);
    const press = () => {
      stepSimulation(state, {});
      return stepSimulation(state, { p: { ...createNeutralInput(state.tick + 1), interact: true } });
    };
    p.salvage = 150;
    Object.assign(p, { x: bear.x, y: bear.y });
    press();
    expect([bear.built, p.salvage]).toEqual([true, 135]);
    state.phase = 'wave';
    state.enemiesRemainingToSpawn = 1;
    state.spawnTimer = 120;
    const rooted = spawnSpecificEnemy(state, 'breacher', map, createRng(2), { x: bear.x, y: bear.y })!;
    rooted.chargeTimer = 0.5;
    rooted.chargeDirX = 1;
    rooted.chargeDirY = 0;
    const events = stepSimulation(state, {});
    expect(events).toContainEqual(expect.objectContaining({ type: 'trap_sprung', trapId: bear.id }));
    expect([bear.sprung, rooted.rootTimer, rooted.hp, rooted.chargeTimer])
      .toEqual([true, BEAR_TRAP_ROOT_SEC, rooted.maxHp - BEAR_TRAP_DAMAGE, 0]);
    const locked = { x: rooted.x, y: rooted.y };
    for (let i = 0; i < BEAR_TRAP_ROOT_SEC / DT; i++) stepSimulation(state, {});
    expect(rooted).toMatchObject(locked);
    expect(rooted.rootTimer).toBeUndefined();
    state.enemies.length = 0;
    press();
    expect([bear.sprung, p.salvage]).toEqual([undefined, 135 - BEAR_TRAP_REARM_COST]);

    Object.assign(p, { x: sandbag.x, y: sandbag.y });
    press();
    expect([sandbag.built, sandbag.hp, p.salvage]).toEqual([true, 180, 135 - BEAR_TRAP_REARM_COST - 20]);
    Object.assign(p, { x: sandbag.x, y: sandbag.y + 80, aimAngle: -Math.PI / 2 });
    const br = spawnSpecificEnemy(state, 'brute', map, createRng(1), { x: sandbag.x, y: sandbag.y - 72 })!;
    fireWeapon(state, p, map, createRng(3), []);
    expect(br.hp).toBe(br.maxHp - WEAPONS.glock17.damage);
    for (let i = 0; i < 32 && sandbag.hp === 180; i++) {
      stepSimulation(state, {});
      expect(circleIntersectsRect(br.x, br.y, br.radius - 1, sandbag.bounds!)).toBe(false);
      assertStateHealthy(state);
    }
    expect(sandbag.hp).toBeLessThan(180);
    state.enemies.length = 0;

    Object.assign(p, { x: mine.x, y: mine.y });
    const before = p.salvage;
    press();
    expect([mine.built, p.salvage]).toEqual([false, before]);
    state.workbenchTier = 2;
    press();
    expect([mine.built, p.salvage]).toEqual([true, before - 30]);
    const vertical = mine.bounds!.h > mine.bounds!.w;
    const victim = spawnSpecificEnemy(state, 'brute', map, createRng(2),
      { x: mine.x + (vertical ? 15 : 0), y: mine.y + (vertical ? 0 : 15) })!;
    const nearby = spawnSpecificEnemy(state, 'brute', map, createRng(3), { x: mine.x + 47, y: mine.y + 47 })!;
    const blast = stepSimulation(state, {});
    expect(blast).toContainEqual(expect.objectContaining({ type: 'explosion', x: mine.x, y: mine.y }));
    expect(mine.built).toBe(false);
    expect(state.runStats.trapsTriggered).toBe(2);
    expect(victim.hp).toBeLessThan(victim.maxHp);
    expect(nearby.hp).toBeLessThan(nearby.maxHp);
    expect(Math.hypot(nearby.x - mine.x, nearby.y - mine.y)).toBeGreaterThan(80);
    assertStateHealthy(state);
  });

  it('lets squadmates upgrade damaged-traffic doors and re-arm traps, and restores all fortifications', () => {
    const map = MAPS.safehouse;
    const state = createGameState({ seed: 5, botCount: 1, players: [{ id: 'p', name: 'Lead' }] });
    const bot = state.players['bot:voss'];
    const door = state.barricades.find((item) => item.id === 'door_n')!;
    Object.assign(door, { hp: door.maxHp, wasDamaged: true });
    Object.assign(bot, { x: door.x + door.w / 2, y: door.y + door.h + 45, salvage: 70 });
    state.workbenchTier = 2;
    for (let i = 0; i < 24 && door.tier === 1; i++) stepSimulation(state, {});
    expect([door.tier, door.hp, bot.salvage]).toEqual([2, 240, 70 - STEEL_BARRICADE_COST]);
    const bear = state.traps.find((t) => t.kind === 'bear_trap')!;
    Object.assign(bear, { built: true, hp: 1, sprung: true, ownerId: 'p' });
    Object.assign(bot, { x: bear.x, y: bear.y });
    for (let i = 0; i < 5 && bear.sprung; i++) stepSimulation(state, {});
    expect([bear.sprung, bot.salvage]).toEqual([undefined, 70 - STEEL_BARRICADE_COST - BEAR_TRAP_REARM_COST]);

    const inner = state.barricades.find((item) => item.interior)!;
    state.workbenchTier = 3;
    Object.assign(inner, { tier: 3, hp: 284, maxHp: 450 });
    Object.assign(door, { hp: 200, maxHp: 300 });
    bear.sprung = true;
    const sandbag = state.traps.find((t) => t.kind === 'sandbag')!;
    const tripwire = state.traps.find((t) => t.kind === 'tripwire')!;
    Object.assign(sandbag, { built: true, hp: 133, ownerId: 'p' });
    Object.assign(tripwire, { built: true, hp: 1, ownerId: 'p' });
    const restored = restoreCheckpoint(serializeCheckpoint(state), map);
    for (const fort of [door, inner]) expect(restored.barricades.find((item) => item.id === fort.id)).toEqual(fort);
    for (const trap of [bear, sandbag, tripwire]) expect(restored.traps.find((item) => item.id === trap.id)).toEqual(trap);
  });

  it('handles downed state, sidearm shooting while downed, and 3.0s teammate revive to 40% HP', () => {
    const state = createGameState({
      seed: 123,
      players: [
        { id: 'p1', name: 'DownedOp' },
        { id: 'p2', name: 'MedicOp' },
      ],
    });
    const p1 = state.players.p1;
    const p2 = state.players.p2;
    p2.x = p1.x + 32;
    p2.y = p1.y;

    const dmgEvents: SimEvent[] = [];
    applyDamageToPlayer(p1, PLAYER_MAX_HP, dmgEvents);
    expect(p1.status).toBe('downed');

    const p1Fire = createNeutralInput(1);
    p1Fire.fire = true;
    const fireEvs = stepSimulation(state, { p1: p1Fire, p2: createNeutralInput(1) });
    expect(fireEvs.some((e) => e.type === 'shot' && e.weaponId === 'glock17')).toBe(true);

    let revived = false;
    for (let t = 2; t <= 66; t++) {
      const revInp = createNeutralInput(t);
      revInp.interact = true;
      const evs = stepSimulation(state, { p1: createNeutralInput(t), p2: revInp });
      if (evs.some((e) => e.type === 'player_revived' && e.playerId === 'p1')) {
        revived = true;
        break;
      }
    }
    expect(revived).toBe(true);
    expect(state.runStats.revives).toBe(1);
    expect(p1.status).toBe('alive');
    expect(p1.hp).toBe(Math.round(PLAYER_MAX_HP * 0.4));
  });

  it('round-trips wave-start JSON checkpoints preserving mapId and mode', () => {
    const state = createGameState({
      seed: 9001,
      mapId: 'precinct',
      mode: 'marathon',
      players: [
        { id: 'p1', name: 'Host' },
        { id: 'p2', name: 'Peer' },
      ],
    });
    state.wave = 7;
    state.totalKills = 94;
    state.players.p1.primary = { weaponId: 'm24', mag: 8 };
    state.players.p1.utilities = { medkit: 1, frag: 3, stim: 2 };
    state.players.p1.activeUtility = 'stim';
    state.barricades[0].hp = 90;

    const restored = restoreCheckpoint(serializeCheckpoint(state));
    expect(restored.mapId).toBe('precinct');
    expect(restored.mode).toBe('marathon');
    expect(restored.targetWaves).toBe(MARATHON_MAX_WAVE);
    expect(restored.wave).toBe(7);
    expect(restored.players.p1.primary?.weaponId).toBe('m24');
    expect(restored.players.p1.utilities).toEqual({ medkit: 1, frag: 3, stim: 2 });
    expect(restored.players.p1.activeUtility).toBe('stim');
    expect(restored.barricades[0].hp).toBe(90);
    assertStateHealthy(restored);
  });

  it('supports Supply Bench Ammo and Medkit purchases with Salvage', () => {
    const state = createGameState({
      seed: 314,
      players: [{ id: 'p1', name: 'Quartermaster' }],
    });
    const p = state.players.p1;
    p.salvage = 40;
    p.ammo = 10;
    p.utilities = { medkit: 0, frag: 0, stim: 0 };

    const ammoBench = DEFAULT_MAP.supplyStations.find((s) => s.kind === 'ammo')!;
    p.x = ammoBench.x;
    p.y = ammoBench.y + 24;
    const buyAmmo = createNeutralInput(1);
    buyAmmo.interact = true;
    stepSimulation(state, { p1: buyAmmo });
    expect(p.ammo).toBeGreaterThan(10);

    stepSimulation(state, { p1: createNeutralInput(2) });
    const medBench = DEFAULT_MAP.supplyStations.find((s) => s.kind === 'medkit')!;
    p.x = medBench.x;
    p.y = medBench.y + 24;
    const buyMed = createNeutralInput(3);
    buyMed.interact = true;
    stepSimulation(state, { p1: buyMed });
    expect(p.utilities.medkit).toBe(1);
    expect(p.activeUtility).toBe('medkit');
  });

  it('breaches the Precinct outer gate before the inner sally port from the south', () => {
    const state = createGameState({ seed: 89, mapId: 'precinct', players: [{ id: 'p1', name: 'Defender' }] });
    state.phase = 'wave';
    state.enemiesRemainingToSpawn = 0;
    const player = state.players.p1;
    player.x = 1635 + COMPOUND_OFFSET.x;
    player.y = 1320 + COMPOUND_OFFSET.y;
    const gate = state.barricades.find((b) => b.id === 'courtyard_gate')!;
    const sally = state.barricades.find((b) => b.id === 'door_s')!;
    gate.hp = gate.maxHp;
    gate.doorOpen = false;
    sally.hp = sally.maxHp;
    sally.doorOpen = false;
    const { hp, radius, speed } = ENEMY_CONFIGS.brute;
    state.enemies.push({
      id: 'south_brute', kind: 'brute', x: 1635 + COMPOUND_OFFSET.x, y: 2150 + COMPOUND_OFFSET.y,
      vx: 0, vy: 0, angle: 0, hp, maxHp: hp, radius, speed, attackCooldown: 0, slowTimer: 0,
    });

    const broken: string[] = [];
    for (let t = 0; t < 420 && broken.length < 2; t++) {
      for (const event of stepSimulation(state, { p1: createNeutralInput(t) })) {
        if (event.type === 'barricade_broken') broken.push(event.barricadeId);
      }
    }
    expect(broken).toEqual([gate.id, sally.id]);
  });

  it('adds zero to three bot squadmates in solo and co-op and makes room for late humans', () => {
    for (const count of [1, 2, 3, 4, 5, 6]) {
      const players = Array.from({ length: count }, (_, i) => ({ id: `p${i}`, name: `Operator ${i}` }));
      for (const botCount of [0, 1, 2, 3]) {
        const state = createGameState({ seed: 12, players, botCount });
        const live = createSnapshot(state).players;
        expect(live.filter((p) => p.isBot)).toHaveLength(Math.min(botCount, 6 - count));
        expect(live.filter((p) => !p.isBot)).toHaveLength(count);
        expect(new Set(live.map((p) => p.colorIndex)).size).toBe(live.length);
      }
    }

    const players = Array.from({ length: 3 }, (_, i) => ({ id: `p${i}`, name: `Operator ${i}` }));
    const state = createGameState({ seed: 12, players, botCount: 3 });
    state.players['bot:voss'].salvage = 46;
    expect(restoreCheckpoint(serializeCheckpoint(state)).players['bot:voss'].colorIndex)
      .toBe(state.players['bot:voss'].colorIndex);
    expect(addPlayerToState(state, 'late-peer', 'Reinforcement')?.isBot).toBeUndefined();
    expect(state.playerOrder).toHaveLength(6);
    expect(state.players['late-peer']).toBeDefined();
    expect(state.playerOrder.filter((id) => state.players[id].isBot)).toHaveLength(2);
    expect(new Set(state.playerOrder.map((id) => state.players[id].colorIndex)).size).toBe(6);

    const solo = restoreCheckpoint(serializeCheckpoint(state), undefined, [{ id: 'solo', name: 'Solo' }]);
    expect(solo.botCount).toBe(3);
    expect(solo.playerOrder.filter((id) => !solo.players[id].isBot)).toEqual(['solo']);
    expect(solo.players['bot:voss'].salvage).toBe(46);
    expect(solo.playerOrder.filter((id) => solo.players[id].isBot)).toHaveLength(3);
  });

  it('squadmates claim separate loot, equip a primary, repair and board doors, and rally on Ready', () => {
    for (const map of Object.values(MAPS)) {
      if (map.training) continue;
      const state = createGameState({ seed: 142, mapId: map.id, botCount: 3, players: [{ id: 'p', name: 'Lead' }] });
      const signals: SimEvent[] = [];
      const damaged = state.barricades.find((b) => b.id === 'door_n')!;
      damaged.hp = 30;
      const bots = Object.values(state.players).filter((p) => p.isBot);
      for (let t = 0; t < 780; t++) signals.push(...stepSimulation(state, {}));
      expect(signals.filter((e) => e.type === 'container_opened').length, map.id).toBeGreaterThanOrEqual(2);
      expect(bots.some((bot) => bot.primary), map.id).toBe(true);
      expect(damaged.hp, map.id).toBe(damaged.maxHp);
      expect(state.barricades.some((b) => b !== damaged && b.hp > 0), map.id).toBe(true);

      const outside = map.containerSpawns.find((crate) => crate.id === 'crate_yard_n')!;
      Object.assign(bots[0], { x: outside.x, y: outside.y });
      state.phaseTimer = 10;
      expect(computeBotInputs(state, map, true)[bots[0].id].dash, map.id).toBe(true);
      const ready = createNeutralInput(state.tick);
      ready.ready = true;
      stepSimulation(state, { p: ready });
      expect(bots.every((bot) => bot.ready), map.id).toBe(true);
      for (let t = 0; t < 250 && state.phase === 'prep'; t++) stepSimulation(state, {});
      expect(state.phase, map.id).toBe('wave');
      expect(bots.every((bot) => isInsideCompound(bot.x, bot.y, map)), map.id).toBe(true);
    }
  });

  it('squadmates prioritize and safely revive a downed human', () => {
    const state = createGameState({ seed: 20, players: [{ id: 'p', name: 'Lead' }], botCount: 2 });
    state.phase = 'wave';
    state.enemiesRemainingToSpawn = 1;
    state.spawnTimer = 30;
    const human = state.players.p;
    applyDamageToPlayer(human, human.hp + 1, []);
    const voss = state.players['bot:voss'];
    voss.x = human.x + 50;
    voss.y = human.y;
    const keller = state.players['bot:keller'];
    keller.x = voss.x + 20;
    keller.y = human.y;
    applyDamageToPlayer(keller, keller.hp + 1, []);
    const events: SimEvent[] = [];
    for (let t = 0; t < 80; t++) events.push(...stepSimulation(state, {}));
    expect(events.find((e) => e.type === 'player_revived')).toMatchObject({ playerId: human.id, reviverId: voss.id });
    expect(human.status).toBe('alive');
  });

  it('rolls all three night twists deterministically and preserves the next siege in checkpoints', () => {
    const kinds = ['power_outage', 'heavy_fog', 'storm_rain'] as const;
    const seeds = Array.from({ length: 80 }, (_, i) => i + 1);
    for (const seed of seeds) {
      expect([1, 2].map((wave) => rollNightTwist(seed, wave))).toEqual([null, null]);
    }
    expect(seeds.some((seed) => rollNightTwist(seed, 3) === null)).toBe(true);
    for (const kind of kinds) {
      const seed = seeds.find((value) => rollNightTwist(value, 3) === kind)!;
      const state = createGameState({ seed, players: [{ id: 'p', name: 'Lead' }] });
      state.wave = 3;
      const ready = createNeutralInput(1);
      ready.ready = true;
      expect(stepSimulation(state, { p: ready })).toContainEqual(expect.objectContaining({ type: 'wave_start', nightTwist: kind }));
      expect(createSnapshot(state).nightTwist).toBe(kind);
      const restored = restoreCheckpoint(serializeCheckpoint(state));
      expect([restored.phase, restored.wave, restored.nightTwist]).toEqual(['prep', 3, kind]);
      expect(stepSimulation(restored, { p: ready })).toContainEqual(expect.objectContaining({ type: 'wave_start', nightTwist: kind }));
    }
  });

  for (const mapId of ['safehouse', 'precinct', 'clinic'] as const) {
    it(`clears waves one through three with a mixed human and AI roster on ${mapId}`, () => {
      const humans = [{ id: 'lead', name: 'Lead' }, { id: 'peer', name: 'Peer' }];
      const run = (humanCount: number, validate: boolean) => {
        const state = createGameState({ seed: 142, mapId, botCount: 2, players: humans.slice(0, humanCount) });
        for (let tick = 0; tick < 8100; tick++) {
          const { lead, peer } = computeBotInputs(state);
          const events = stepSimulation(state, { lead, peer });
          if (validate) assertStateHealthy(state, true);
          if (state.phase === 'gameover') throw new Error(`Lost wave ${state.wave} on ${mapId} at tick ${tick}`);
          if (events.some((e) => e.type === 'wave_clear' && e.wave === 3)) return state;
        }
        throw new Error(`Did not clear wave ${state.wave} on ${mapId}, ${state.enemies.length} enemies remained`);
      };
      for (const humanCount of [1, 2]) expect(run(humanCount, true)).toEqual(run(humanCount, false));
    }, 35_000);
  }

  for (const mapId of ['safehouse', 'precinct', 'clinic'] as MapId[]) {
    it(`clears wave one deterministically with 1, 2, 4, and 6 headless bots on ${mapId}`, () => {
      for (const count of [1, 2, 4, 6]) {
        const players = Array.from({ length: count }, (_, i) => ({
          id: `p${i + 1}`,
          name: `Op${i + 1}`,
        }));
        const run = (checkCollisions: boolean) => {
          const state = createGameState({ seed: 2026 + count * 17, mapId, players });
          state.workbenchTier = 3;
          const front = state.barricades.find((door) => door.id === 'door_n')!;
          Object.assign(front, { tier: 2, hp: 300, maxHp: 300, doorOpen: false });
          for (const slot of state.traps) {
            if (slot.bounds) Object.assign(slot, { built: true, hp: slot.maxHp });
          }
          const maxTicks = count === 1 ? 2400 : 2800;
          for (let t = 0; t < maxTicks; t++) {
            const events = stepSimulation(state, computeBotInputs(state));
            if (checkCollisions) assertStateHealthy(state, true);
            if (events.some((e) => e.type === 'wave_clear')) return state;
          }
          throw new Error(`${mapId} with ${count} bots did not clear wave one`);
        };
        expect(run(true)).toEqual(run(false));
      }
    }, 15_000);
  }

  it('tactical worklamps unlock at Workbench T2, deploy up to cap 4, take enemy damage, and repair cleanly', () => {
    const state = createGameState({ seed: 808, mapId: 'clinic', players: [{ id: 'p1', name: 'Lead' }] });
    const map = getMapById('clinic');
    const player = state.players.p1;
    player.salvage = 200;
    expect(state.worklamps).toHaveLength(WORKLAMP_MAX_COUNT);

    const tapInteract = (pid = 'p1'): SimEvent[] => {
      const inp = createNeutralInput(state.tick + 1);
      inp.interact = true;
      const ev = stepSimulation(state, { [pid]: inp });
      stepSimulation(state, {});
      return ev;
    };

    // Locked at Workbench Tier 1
    const firstLamp = state.worklamps[0];
    player.x = firstLamp.x;
    player.y = firstLamp.y;
    const lockedPrompt = findBestInteractPrompt(state, player, map, firstLamp.id);
    expect(lockedPrompt?.kind).toBe('worklamp');
    expect(lockedPrompt?.affordable).toBe(false);
    expect(lockedPrompt?.label).toContain('Needs Bench T2');
    tapInteract();
    expect(firstLamp.built).toBe(false);

    // Unlock Workbench Tier 2 and deploy all 4 worklamps
    state.workbenchTier = 2;
    const placedEvents: SimEvent[] = [];
    for (const wl of state.worklamps) {
      player.x = wl.x;
      player.y = wl.y;
      const beforeSalvage = player.salvage;
      const prompt = findBestInteractPrompt(state, player, map, wl.id);
      expect(prompt).toMatchObject({ kind: 'worklamp', cost: WORKLAMP_COST, affordable: true });
      placedEvents.push(...tapInteract());
      expect(wl.built).toBe(true);
      expect(wl.hp).toBe(wl.maxHp);
      expect(player.salvage).toBe(beforeSalvage - WORKLAMP_COST);
    }
    expect(placedEvents.filter((e) => e.type === 'worklamp_placed')).toHaveLength(WORKLAMP_MAX_COUNT);

    // Undefended worklamp gets bashed, damaged, and broken by zombies during wave
    state.phase = 'wave';
    state.enemiesRemainingToSpawn = 0;
    // Move player away so zombie targets the undefended worklamp
    player.x = map.playerSpawns[0].x;
    player.y = map.playerSpawns[0].y;
    spawnSpecificEnemy(state, 'swarmer', map, createRng(state.rngState), { x: firstLamp.x + 12, y: firstLamp.y });
    const bashEvents: SimEvent[] = [];
    for (let t = 0; t < 200 && firstLamp.built; t++) {
      bashEvents.push(...stepSimulation(state, {}));
    }
    expect(bashEvents.some((e) => e.type === 'worklamp_damaged' && e.worklampId === firstLamp.id)).toBe(true);
    expect(bashEvents.some((e) => e.type === 'worklamp_broken' && e.worklampId === firstLamp.id)).toBe(true);
    expect(firstLamp.built).toBe(false);
    expect(firstLamp.hp).toBe(0);

    // Damaged (still built) worklamp can be repaired for WORKLAMP_REPAIR_COST
    const secondLamp = state.worklamps[1];
    secondLamp.hp = 25;
    player.x = secondLamp.x;
    player.y = secondLamp.y;
    const repairPrompt = findBestInteractPrompt(state, player, map, secondLamp.id);
    expect(repairPrompt).toMatchObject({ kind: 'worklamp', cost: WORKLAMP_REPAIR_COST, affordable: true });
    const salvageBeforeRepair = player.salvage;
    tapInteract();
    expect(secondLamp.hp).toBe(secondLamp.maxHp);
    expect(player.salvage).toBe(salvageBeforeRepair - WORKLAMP_REPAIR_COST);
  });

  it('interior doors require a tap, block movement and attacks, and reset between waves', () => {
    for (const mapId of ['safehouse', 'precinct', 'clinic'] as const) {
      const state = createGameState({ seed: 909, mapId, players: [{ id: 'p1', name: 'Lead' }] });
      const map = getMapById(mapId);
      expect(state.interiorDoors.length, mapId).toBeGreaterThanOrEqual(2);
      const door = state.interiorDoors[0];
      expect(door.status).toBe('closed');
      expect(door.hp).toBe(door.maxHp);

      // Walking and dashing cannot open a closed interior leaf.
      const player = state.players.p1;
      const cx = door.x + door.w * 0.5;
      const cy = door.y + door.h * 0.5;
      player.x = door.orientation === 'h' ? cx : door.x - PLAYER_RADIUS - 10;
      player.y = door.orientation === 'h' ? door.y - PLAYER_RADIUS - 10 : cy;
      const movement = door.orientation === 'h' ? { moveY: 1 } : { moveX: 1 };
      for (let t = 0; t < 9; t++) stepSimulation(state, { p1: { ...createNeutralInput(state.tick + 1), ...movement, dash: t === 0 } });
      expect(door.status).toBe('closed');
      expect(door.orientation === 'h' ? player.y : player.x)
        .toBeLessThan((door.orientation === 'h' ? door.y : door.x) - PLAYER_RADIUS + 1);
      stepSimulation(state, { p1: { ...createNeutralInput(state.tick + 1), interact: true } });
      expect(stepSimulation(state, {})).toContainEqual(expect.objectContaining({ type: 'door_toggled', doorId: door.id, open: true }));
      expect(door.status).toBe('open');
      for (let t = 0; t < 12; t++) stepSimulation(state, { p1: { ...createNeutralInput(state.tick + 1), ...movement } });
      expect(door.orientation === 'h' ? player.y : player.x)
        .toBeGreaterThan((door.orientation === 'h' ? door.y + door.h : door.x + door.w) + PLAYER_RADIUS);

      // Re-close door for enemy bashing check
      door.status = 'closed';
      door.hp = door.maxHp;
      const board = state.barricades.find((b) => b.id === door.id);
      if (board) board.doorOpen = false;
      state.phase = 'wave';
      state.enemiesRemainingToSpawn = 0;
      // Put player on one side and swarmer on the opposite side of the closed interior door
      player.x = door.orientation === 'h' ? cx : door.x + door.w + 90;
      player.y = door.orientation === 'h' ? door.y + door.h + 90 : cy;
      const ex = door.orientation === 'h' ? cx : door.x - 28;
      const ey = door.orientation === 'h' ? door.y - 28 : cy;
      spawnSpecificEnemy(state, 'swarmer', map, createRng(state.rngState), { x: ex, y: ey });

      const enemyEvents: SimEvent[] = [];
      let ticksUntilBroken = 0;
      for (let t = 0; t < 160 && door.status === 'closed'; t++) {
        ticksUntilBroken++;
        enemyEvents.push(...stepSimulation(state, {}));
        assertStateHealthy(state);
      }
      expect(ticksUntilBroken, mapId).toBeGreaterThan(10);
      expect(enemyEvents.some((e) => e.type === 'door_damaged' && e.doorId === door.id), mapId).toBe(true);
      expect(enemyEvents.some((e) => e.type === 'door_broken' && e.doorId === door.id), mapId).toBe(true);
      expect(enemyEvents.filter((e) => e.type === 'zombie_breach'), mapId)
        .toEqual([{ type: 'zombie_breach', x: cx, y: cy }]);
      expect(door.status, mapId).toBe('broken');
      expect(door.hp, mapId).toBe(0);

      // Clear wave -> dawn -> interior door resets cleanly to closed with full HP
      state.enemies = [];
      stepThroughDawn(state, {});
      expect(state.phase, mapId).toBe('prep');
      expect(door.status, mapId).toBe('closed');
      expect(door.hp, mapId).toBe(door.maxHp);
    }
  });

  it('upgradeable workbench pools Salvage T1 -> T2 -> T3, unlocks items/+25% barricades, and round-trips checkpoints on Clinic', () => {
    const state = createGameState({
      seed: 1337,
      mapId: 'clinic',
      players: [
        { id: 'p1', name: 'Lead' },
        { id: 'p2', name: 'Medic' },
      ],
    });
    const map = getMapById('clinic');
    const bench = map.supplyStations.find((s) => s.kind === 'workbench')!;
    const armory = map.supplyStations.find((s) => s.kind === 'armory')!;
    const ordnance = map.supplyStations.find((s) => s.kind === 'ordnance')!;
    expect(bench).toBeDefined();
    expect(armory).toBeDefined();
    expect(ordnance).toBeDefined();

    const tapInteract = (pid: string): SimEvent[] => {
      const inp = createNeutralInput(state.tick + 1);
      inp.interact = true;
      const ev = stepSimulation(state, { [pid]: inp });
      stepSimulation(state, {});
      return ev;
    };

    const p1 = state.players.p1;
    const p2 = state.players.p2;
    p1.x = bench.x;
    p1.y = bench.y;
    p2.x = bench.x + 12;
    p2.y = bench.y;

    // Shared Salvage pooling for Tier 1 -> Tier 2 (60 Salvage total: p1 invests 35, p2 invests remaining 25)
    p1.salvage = 35;
    p2.salvage = 40;
    tapInteract('p1');
    expect(state.workbenchTier).toBe(1);
    expect(state.workbenchProgress).toBe(35);
    expect(p1.salvage).toBe(0);

    const t2Events = tapInteract('p2');
    expect(t2Events.some((e) => e.type === 'workbench_upgraded' && e.tier === 2)).toBe(true);
    expect(state.workbenchTier).toBe(2);
    expect(state.workbenchProgress).toBe(0);
    expect(p2.salvage).toBe(40 - (WORKBENCH_T2_COST - 35));

    // Tier 2 unlocks Frag Grenades at ordnance station
    p1.salvage = 200;
    p1.utilities = { medkit: 0, frag: 0, stim: 0 };
    p1.x = ordnance.x;
    p1.y = ordnance.y;
    const fragPrompt = findBestInteractPrompt(state, p1, map, ordnance.id);
    expect(fragPrompt).toMatchObject({ kind: 'bench', cost: BENCH_FRAG_COST, affordable: true });
    tapInteract('p1');
    expect(p1.utilities.frag).toBe(1);
    expect(p1.activeUtility).toBe('frag');

    // Tier 2 unlocks M870 / MP5 / AK-47 rotation at armory station
    p1.x = armory.x;
    p1.y = armory.y;
    const craftedT2: string[] = [];
    for (let i = 0; i < 3; i++) {
      state.drops = [];
      const prompt = findBestInteractPrompt(state, p1, map, armory.id);
      expect(prompt).toMatchObject({ kind: 'bench', cost: BENCH_T2_WEAPON_COST, affordable: true });
      tapInteract('p1');
      if (p1.primary) craftedT2.push(p1.primary.weaponId);
    }
    expect(craftedT2).toEqual(['m870', 'mp5', 'ak47']);

    // Build a barricade before Tier 3 so we can verify +25% bonus upgrades both existing and new barricades
    const doorN = state.barricades.find((b) => b.id === 'door_n')!;
    expect(doorN.maxHp).toBe(BARRICADE_MAX_HP);
    p1.salvage = 400;
    p1.x = doorN.x + doorN.w * 0.5;
    p1.y = doorN.y + doorN.h + 28;
    for (let i = 0; i < Math.ceil(BARRICADE_BUILD_HOLD_SEC / DT) + 1; i++) {
      const inp = createNeutralInput(state.tick + 1);
      inp.interact = true;
      stepSimulation(state, { p1: inp });
    }
    stepSimulation(state, {});
    expect(doorN.hp).toBe(BARRICADE_MAX_HP);
    expect(state.barricadesBuilt).toBe(1);
    expect(state.runStats.doorsReinforced).toBe(1);

    // Upgrade Workbench Tier 2 -> Tier 3 (110 Salvage)
    p1.x = bench.x;
    p1.y = bench.y;
    const t3Events = tapInteract('p1');
    expect(t3Events.some((e) => e.type === 'workbench_upgraded' && e.tier === 3)).toBe(true);
    expect(state.workbenchTier).toBe(3);
    expect(doorN.maxHp).toBe(Math.round(BARRICADE_MAX_HP * BARRICADE_T3_HP_MUL));
    expect(doorN.hp).toBe(doorN.maxHp);

    // Tier 3 unlocks Stim Packs at Workbench and M24 / M249 at Armory
    p1.utilities.stim = 0;
    const stimPrompt = findBestInteractPrompt(state, p1, map, bench.id);
    expect(stimPrompt).toMatchObject({ kind: 'bench', cost: BENCH_STIM_COST, affordable: true });
    tapInteract('p1');
    expect(p1.utilities.stim).toBe(1);
    expect(p1.utilities.frag).toBe(1);

    p1.x = armory.x;
    p1.y = armory.y;
    const craftedT3: string[] = [];
    for (let i = 0; i < 2; i++) {
      state.drops = [];
      const prompt = findBestInteractPrompt(state, p1, map, armory.id);
      expect(prompt).toMatchObject({ kind: 'bench', cost: BENCH_T3_WEAPON_COST, affordable: true });
      tapInteract('p1');
      if (p1.primary) craftedT3.push(p1.primary.weaponId);
    }
    expect(new Set(craftedT3)).toEqual(new Set(['m24', 'm249']));

    // Place a worklamp and serialize & restore checkpoint
    const lamp0 = state.worklamps[0];
    p1.salvage = 100;
    p1.x = lamp0.x;
    p1.y = lamp0.y;
    tapInteract('p1');
    expect(lamp0.built).toBe(true);

    const checkpoint = serializeCheckpoint(state);
    const restored = restoreCheckpoint(checkpoint);
    expect(restored.mapId).toBe('clinic');
    expect(restored.workbenchTier).toBe(3);
    expect(restored.workbenchProgress).toBe(0);
    expect(restored.barricadesBuilt).toBe(1);
    expect(restored.barricades.find((b) => b.id === 'door_n')?.maxHp).toBe(
      Math.round(BARRICADE_MAX_HP * BARRICADE_T3_HP_MUL)
    );
    expect(restored.worklamps.find((w) => w.id === lamp0.id)?.built).toBe(true);
    expect(restored.interiorDoors.every((d) => d.status === 'closed' && d.hp === d.maxHp)).toBe(true);
    expect(WORKBENCH_T3_COST).toBe(110);
  });

  it('quick-tapping unbarricaded doors toggles open/close for free while holding 0.62s builds wood barricades', () => {
    const state = createGameState({ seed: 221, mapId: 'safehouse', players: [{ id: 'p1', name: 'Lead' }] });
    const map = MAPS.safehouse;
    const p = state.players.p1;
    const door = state.barricades.find((b) => b.id === 'door_n')!;
    Object.assign(p, { x: door.x + door.w * 0.5, y: door.y + door.h + 28, salvage: 0 });
    expect(door.doorOpen).not.toBe(false);
    expect(door.hp).toBe(0);

    // Prompt advertises Tap Close + Hold Barricade cleanly on PC and Touch
    const openPrompt = findBestInteractPrompt(state, p, map, door.id);
    expect(openPrompt).toMatchObject({ kind: 'barricade', dualTapHold: true, cost: BARRICADE_COST });
    expect(openPrompt?.label).toContain('Close');
    expect(openPrompt?.touchLabel).toContain('Tap: Close');

    // Quick tap (2 ticks held, then released) closes the door for FREE even with 0 salvage
    const tapEvs: SimEvent[] = [];
    for (let i = 0; i < 2; i++) {
      tapEvs.push(...stepSimulation(state, { p1: { ...createNeutralInput(state.tick + 1), interact: true } }));
    }
    tapEvs.push(...stepSimulation(state, { p1: createNeutralInput(state.tick + 1) }));
    expect(tapEvs).toContainEqual(expect.objectContaining({ type: 'door_toggled', doorId: door.id, open: false }));
    expect(door.doorOpen).toBe(false);
    expect(door.hp).toBe(0);
    expect(p.salvage).toBe(0);

    const closedPrompt = findBestInteractPrompt(state, p, map, door.id);
    expect(closedPrompt?.label).toContain('Open');
    expect(closedPrompt?.touchLabel).toContain('Tap: Open');

    // Quick tap again re-opens the door for free
    const reopenEvs: SimEvent[] = [];
    reopenEvs.push(...stepSimulation(state, { p1: { ...createNeutralInput(state.tick + 1), interact: true } }));
    reopenEvs.push(...stepSimulation(state, { p1: createNeutralInput(state.tick + 1) }));
    expect(reopenEvs).toContainEqual(expect.objectContaining({ type: 'door_toggled', doorId: door.id, open: true }));
    expect(door.doorOpen).toBe(true);

    // Holding >= BARRICADE_BUILD_HOLD_SEC with salvage builds Tier 1 Wood barricade
    p.salvage = BARRICADE_COST;
    const holdEvs: SimEvent[] = [];
    for (let i = 0; i < Math.ceil(BARRICADE_BUILD_HOLD_SEC / DT) + 1; i++) {
      holdEvs.push(...stepSimulation(state, { p1: { ...createNeutralInput(state.tick + 1), interact: true } }));
    }
    expect(holdEvs).toContainEqual(expect.objectContaining({ type: 'barricade_built', barricadeId: door.id, tier: 1 }));
    expect(door.hp).toBe(BARRICADE_MAX_HP);
    expect(door.doorOpen).toBe(false);
    expect(p.salvage).toBe(0);
  });

  it('consumes a between-tick touch tap once and resolves an unfinished hold as a tap', () => {
    const state = createGameState({ seed: 221, players: [{ id: 'p1', name: 'Lead' }] });
    const player = state.players.p1;
    const door = state.barricades.find((entry) => entry.id === 'door_n')!;
    Object.assign(player, { x: door.x + door.w / 2, y: door.y + door.h + 32, salvage: 50 });
    const tap = { ...createNeutralInput(1), interactTap: true };
    expect(stepSimulation(state, { p1: tap })).toContainEqual(
      expect.objectContaining({ type: 'door_toggled', doorId: door.id, open: false }),
    );
    expect(stepSimulation(state, { p1: tap })).not.toContainEqual(
      expect.objectContaining({ type: 'door_toggled' }),
    );

    function hold(seconds: number): void {
      for (let i = 0; i < Math.ceil(seconds / DT); i++) {
        stepSimulation(state, { p1: { ...createNeutralInput(state.tick + 1), interact: true } });
      }
    }
    hold(INTERACT_PROGRESS_DELAY_SEC);
    expect(player.interactProgress).toBe(0);
    hold(0.30);
    expect(player.interactProgress).toBeGreaterThan(0);
    stepSimulation(state, { p1: { ...createNeutralInput(state.tick + 1), interactTap: true } });
    expect(door.doorOpen).toBe(true);
    expect(door.hp).toBe(0);
    expect(player.salvage).toBe(50);

    hold(0.3);
    stepSimulation(state, { p1: { ...createNeutralInput(state.tick + 1), interactCancel: true } });
    expect(door.doorOpen).toBe(true);
    expect(player.interactProgress).toBe(0);

    hold(BARRICADE_BUILD_HOLD_SEC + DT);
    expect(door.hp).toBe(BARRICADE_MAX_HP);
    stepSimulation(state, { p1: { ...createNeutralInput(state.tick + 1), interactTap: true } });
    expect(door.doorOpen).toBe(false);
    expect(player.salvage).toBe(50 - BARRICADE_COST);
  });

  it('windows shatter on shots, let standard zombies crawl in ~1.5s, block crawling when boarded, pass bullets through Steel Bars, and round-trip checkpoints', () => {
    for (const mapId of ['safehouse', 'precinct', 'clinic'] as const) {
      expect(MAPS[mapId].windows.length, mapId).toBeGreaterThanOrEqual(4);
    }

    const state = createGameState({ seed: 303, mapId: 'safehouse', players: [{ id: 'p1', name: 'Defender' }] });
    const map = MAPS.safehouse;
    const p = state.players.p1;
    const win = state.windows.find((w) => w.orientation === 'h')!;
    expect(win.glassIntact).toBe(true);
    expect(win.tier).toBe(0);

    const cx = win.x + win.w * 0.5;
    const cy = win.y + win.h * 0.5;
    // Determine inside vs outside normal for this horizontal exterior window
    const northInside = isInsideCompound(cx, win.y - 36, map);
    const inDir = northInside ? -1 : 1;
    const outDir = -inDir;

    // 1. Bullets pass through intact window, hit enemy outside, and shatter glass
    state.phase = 'wave';
    state.enemiesRemainingToSpawn = 1;
    state.spawnTimer = 999;
    p.x = cx;
    p.y = cy + inDir * 56;
    p.aimAngle = outDir > 0 ? Math.PI / 2 : -Math.PI / 2;
    const outsideTarget = spawnSpecificEnemy(state, 'brute', map, createRng(1), { x: cx, y: cy + outDir * 60 })!;
    const hpBefore = outsideTarget.hp;
    const shotEvs: SimEvent[] = [];
    fireWeapon(state, p, map, createRng(2), shotEvs);
    expect(outsideTarget.hp).toBe(hpBefore - WEAPONS.glock17.damage);
    expect(win.glassIntact).toBe(false);
    expect(shotEvs).toContainEqual(expect.objectContaining({ type: 'window_shattered', windowId: win.id }));
    expect(shotEvs.some((e) => e.type === 'zombie_breach')).toBe(false);
    state.enemies.length = 0;

    // 2. Standard zombie (swarmer) crawls over unboarded window in ~1.5s and is shootable mid-crawl
    // Board all doors so the swarmer chooses the unboarded window route cleanly
    for (const b of state.barricades) Object.assign(b, { hp: b.maxHp, doorOpen: false });
    const crawler = spawnSpecificEnemy(state, 'swarmer', map, createRng(3), { x: cx, y: cy + outDir * 30 })!;
    let enteredCrawl = false;
    let midCrawlShotHit = false;
    let ticks = 0;
    for (let t = 0; t < 75; t++) {
      ticks++;
      stepSimulation(state, { p1: createNeutralInput(state.tick + 1) });
      if (crawler.animState === 'crawl') {
        enteredCrawl = true;
        if (!midCrawlShotHit) {
          const hpMid = crawler.hp;
          p.aimAngle = Math.atan2(crawler.y - p.y, crawler.x - p.x);
          p.fireCooldown = 0;
          fireWeapon(state, p, map, createRng(4), []);
          midCrawlShotHit = crawler.hp < hpMid;
        }
      }
      if (enteredCrawl && !crawler.crawlWindowId) break;
    }
    expect(enteredCrawl).toBe(true);
    expect(midCrawlShotHit).toBe(true);
    expect(ticks).toBeGreaterThanOrEqual(Math.floor(WINDOW_CRAWL_SEC / DT) - 2);
    expect(isInsideCompound(crawler.x, crawler.y, map)).toBe(true);
    state.enemies.length = 0;

    // 3. Brutes never crawl through narrow windows
    const brute = spawnSpecificEnemy(state, 'brute', map, createRng(5), { x: cx, y: cy + outDir * 32 })!;
    for (let t = 0; t < 30; t++) stepSimulation(state, { p1: createNeutralInput(state.tick + 1) });
    expect(brute.crawlWindowId).toBeUndefined();
    expect(brute.animState).not.toBe('crawl');
    state.enemies.length = 0;

    // 4. Reinforce Window Tier 1 (Wood Planks, 12 Salvage, 90 HP) -> blocks bullets & crawling
    p.salvage = 100;
    p.x = cx;
    p.y = cy + inDir * 44;
    const holdWin = (duration = WINDOW_HOLD_SEC) => {
      const evs: SimEvent[] = [];
      for (let i = 0; i < Math.ceil(duration / DT) + 1; i++) {
        evs.push(...stepSimulation(state, { p1: { ...createNeutralInput(state.tick + 1), interact: true } }));
      }
      stepSimulation(state, { p1: createNeutralInput(state.tick + 1) });
      return evs;
    };
    const woodEvs = holdWin();
    expect(woodEvs).toContainEqual(expect.objectContaining({ type: 'window_barricaded', windowId: win.id, tier: 1 }));
    expect([win.tier, win.hp, p.salvage]).toEqual([1, WINDOW_WOOD_HP, 100 - WINDOW_WOOD_COST]);

    const blockedEnemy = spawnSpecificEnemy(state, 'swarmer', map, createRng(6), { x: cx, y: cy + outDir * 56 })!;
    p.aimAngle = outDir > 0 ? Math.PI / 2 : -Math.PI / 2;
    p.fireCooldown = 0;
    const hpWoodBefore = blockedEnemy.hp;
    fireWeapon(state, p, map, createRng(7), []);
    expect(blockedEnemy.hp).toBe(hpWoodBefore); // Tier 1 wood blocks bullets
    state.enemies.length = 0;

    // 5. Upgrade Window Tier 2 (Steel Bars, 20 Salvage, Workbench T2, 190 HP) -> blocks crawl, lets bullets OUT
    state.workbenchTier = 2;
    const steelEvs = holdWin(BARRICADE_UPGRADE_SEC);
    expect(steelEvs).toContainEqual(expect.objectContaining({ type: 'window_barricaded', windowId: win.id, tier: 2 }));
    expect([win.tier, win.hp, p.salvage]).toEqual([2, WINDOW_STEEL_HP, 100 - WINDOW_WOOD_COST - WINDOW_STEEL_COST]);

    const steelTarget = spawnSpecificEnemy(state, 'brute', map, createRng(8), { x: cx, y: cy + outDir * 56 })!;
    p.aimAngle = outDir > 0 ? Math.PI / 2 : -Math.PI / 2;
    p.fireCooldown = 0;
    const hpSteelBefore = steelTarget.hp;
    fireWeapon(state, p, map, createRng(9), []);
    expect(steelTarget.hp).toBe(hpSteelBefore - WEAPONS.glock17.damage); // Steel bars allow bullets cleanly OUT

    // 6. Checkpoint round-trip preserves window glass, tier, and HP
    win.hp = 140;
    const restored = restoreCheckpoint(serializeCheckpoint(state), map);
    const restoredWin = restored.windows.find((w) => w.id === win.id)!;
    expect(restoredWin).toMatchObject({ glassIntact: false, tier: 2, hp: 140, maxHp: WINDOW_STEEL_HP });
  });

  it('transitions zombie animState cleanly through bash, attack, crawl, and spit', () => {
    const state = createGameState({ seed: 414, mapId: 'safehouse', players: [{ id: 'p1', name: 'Tester' }] });
    const map = MAPS.safehouse;
    const p = state.players.p1;
    state.phase = 'wave';
    state.enemiesRemainingToSpawn = 0;

    // 1. bash: brute hitting a barricaded door
    const door = state.barricades.find((b) => b.id === 'door_n')!;
    door.hp = door.maxHp;
    door.doorOpen = false;
    Object.assign(p, { x: door.x + door.w * 0.5, y: door.y + door.h + 70 });
    const basher = spawnSpecificEnemy(state, 'brute', map, createRng(1), {
      x: door.x + door.w * 0.5, y: door.y - ENEMY_CONFIGS.brute.radius - 2,
    })!;
    basher.attackCooldown = 0;
    stepSimulation(state, {});
    expect(basher.animState).toBe('bash');
    expect(createSnapshot(state).enemies.find((e) => e.id === basher.id)?.animState).toBe('bash');
    state.enemies.length = 0;

    // 2. attack: swarmer punching a player in melee range
    const attacker = spawnSpecificEnemy(state, 'swarmer', map, createRng(2), { x: p.x + 24, y: p.y })!;
    attacker.attackCooldown = 0;
    stepSimulation(state, {});
    expect(attacker.animState).toBe('attack');
    state.enemies.length = 0;

    // 3. spit: spitter firing acid at clear LOS target + acid_splat on hit
    const spitter = spawnSpecificEnemy(state, 'spitter', map, createRng(3), { x: p.x + 150, y: p.y })!;
    spitter.attackCooldown = 0;
    stepSimulation(state, {});
    expect(spitter.animState).toBe('spit');
    expect(state.projectiles.some((pr) => pr.kind === 'acid')).toBe(true);
    let splatted = false;
    for (let t = 0; t < 40 && !splatted; t++) {
      const evs = stepSimulation(state, {});
      if (evs.some((e) => e.type === 'acid_splat')) splatted = true;
    }
    expect(splatted).toBe(true);
    state.enemies.length = 0;

    // 4. crawl: swarmer climbing over an unboarded window
    const win = state.windows[0];
    const cx = win.x + win.w * 0.5;
    const cy = win.y + win.h * 0.5;
    const outX = win.orientation === 'v' ? (isInsideCompound(win.x - 36, cy, map) ? win.x + win.w + 26 : win.x - 26) : cx;
    const outY = win.orientation === 'h' ? (isInsideCompound(cx, win.y - 36, map) ? win.y + win.h + 26 : win.y - 26) : cy;
    const crawler = spawnSpecificEnemy(state, 'swarmer', map, createRng(4), { x: outX, y: outY })!;
    let sawCrawl = false;
    for (let t = 0; t < 25 && !sawCrawl; t++) {
      stepSimulation(state, {});
      if (crawler.animState === 'crawl') sawCrawl = true;
    }
    expect(sawCrawl).toBe(true);
  });
});

describe('Defend the house: utility pockets, Compound Generator and night exposure', () => {
  const outdoorSpot = (map: MapDef) => {
    const b = map.compoundBounds;
    const solids = [...map.walls, ...map.lowCover, ...map.windows];
    for (let d = 320; d < 900; d += 40) {
      for (const [x, y] of [[b.x - d, b.y + b.h / 2], [b.x + b.w + d, b.y + b.h / 2], [b.x + b.w / 2, b.y - d], [b.x + b.w / 2, b.y + b.h + d]]) {
        if (x < 80 || y < 80 || x > map.width - 80 || y > map.height - 80) continue;
        if (solids.some((r) => circleIntersectsRect(x, y, PLAYER_RADIUS + 6, r))) continue;
        if (map.zones.some((z) => (z.kind === 'compound_floor' || z.kind === 'outbuilding_floor') &&
            circleIntersectsRect(x, y, PLAYER_RADIUS + 6, z))) continue;
        return { x, y };
      }
    }
    throw new Error(`no outdoor spot on ${map.id}`);
  };

  it('carries Medkit, Frag and Stim pockets at once, switches and auto-falls back, and round-trips checkpoints', () => {
    const state = createGameState({ seed: 77, players: [{ id: 'p1', name: 'Packer' }] });
    const p = state.players.p1;
    expect(p.utilities).toEqual({ medkit: 1, frag: 0, stim: 0 });
    expect(p.activeUtility).toBe('medkit');

    const events: SimEvent[] = [];
    const offer = (type: 'medkit' | 'frag' | 'stim', i: number) => {
      const id = `pocket_${type}_${i}`;
      state.drops.push({ id, kind: 'utility', x: p.x, y: p.y, amount: 1, utilityType: type });
      return pickupInteractiveDrop(state, p, id, events);
    };
    // Frags and Stims never displace the Medkit (and vice versa); each pocket caps at 3.
    expect([0, 1, 2, 3].map((i) => offer('frag', i))).toEqual([true, true, true, false]);
    expect([0, 1, 2, 3].map((i) => offer('stim', i))).toEqual([true, true, true, false]);
    expect([0, 1, 2].map((i) => offer('medkit', i))).toEqual([true, true, false]);
    expect(p.utilities).toEqual({ medkit: UTILITY_CAP, frag: UTILITY_CAP, stim: UTILITY_CAP });
    expect(state.drops.filter((d) => d.kind === 'utility')).toHaveLength(3);
    state.drops = [];

    const select = createNeutralInput(1);
    select.selectUtility = 'frag';
    stepSimulation(state, { p1: select });
    expect(p.activeUtility).toBe('frag');

    for (let i = 0; i < 3; i++) {
      const throwFrag = createNeutralInput(state.tick + 1);
      throwFrag.useUtility = true;
      stepSimulation(state, { p1: throwFrag });
      stepSimulation(state, { p1: createNeutralInput(state.tick + 1) });
    }
    expect(p.utilities).toEqual({ medkit: 3, frag: 0, stim: 3 });
    expect(p.activeUtility).toBe('medkit');

    // An empty pocket cannot be selected; the active one stays put.
    const empty = createNeutralInput(state.tick + 1);
    empty.selectUtility = 'frag';
    stepSimulation(state, { p1: empty });
    expect(p.activeUtility).toBe('medkit');

    p.activeUtility = 'stim';
    const restored = restoreCheckpoint(serializeCheckpoint(state));
    expect(restored.players.p1.utilities).toEqual({ medkit: 3, frag: 0, stim: 3 });
    expect(restored.players.p1.activeUtility).toBe('stim');

    // Checkpoints written before the pockets still restore their single slot.
    const legacy = JSON.parse(serializeCheckpoint(state));
    delete legacy.players[0].utilities;
    delete legacy.players[0].activeUtility;
    legacy.players[0].utility = 'frag';
    legacy.players[0].utilityCount = 2;
    const fromLegacy = restoreCheckpoint(JSON.stringify(legacy));
    expect(fromLegacy.players.p1.utilities).toEqual({ medkit: 0, frag: 2, stim: 0 });
    expect(fromLegacy.players.p1.activeUtility).toBe('frag');
  });

  it('places a solid 550 HP Compound Generator in each survival compound and none in the Training Yard', () => {
    for (const mapId of ['safehouse', 'precinct', 'clinic'] as const) {
      const map = getMapById(mapId);
      const state = createGameState({ seed: 3, mapId, players: [{ id: 'p1', name: 'Tech' }] });
      expect(state.generator).toMatchObject({ hp: GENERATOR_MAX_HP, maxHp: GENERATOR_MAX_HP, online: true });
      expect(map.generator && map.lowCover.includes(map.generator)).toBe(true);
      const g = map.generator!;
      expect(isInsideCompound(g.x + g.w / 2, g.y + g.h / 2, map)).toBe(true);
      for (const door of map.doorways) {
        const dx = Math.max(0, door.x - g.x - g.w, g.x - door.x - door.w);
        const dy = Math.max(0, door.y - g.y - g.h, g.y - door.y - door.h);
        expect(Math.hypot(dx, dy), `${mapId} ${door.label}`).toBeGreaterThanOrEqual(80);
      }
      for (const spot of [...map.playerSpawns, ...map.supplyStations, ...map.containerSpawns]) {
        expect(circleIntersectsRect(spot.x, spot.y, 40, g), `${mapId} at (${spot.x}, ${spot.y})`).toBe(false);
      }
      assertMapInvariants(map);
    }
    expect(createGameState({ mapId: 'tutorial', players: [{ id: 'p1', name: 'Rookie' }] }).generator).toBeNull();
  });

  it('raiders bash the Generator once the house is empty, stall it into a Power Outage, and a 20 Salvage hold repairs it', () => {
    const map = getMapById('safehouse');
    const state = createGameState({ seed: 21, mapId: 'safehouse', players: [{ id: 'p1', name: 'Runner' }] });
    const p = state.players.p1;
    Object.assign(p, outdoorSpot(map));
    state.phase = 'wave';
    state.enemiesRemainingToSpawn = 0;
    const gen = state.generator!;
    const rng = createRng(9);
    for (let i = 0; i < 9; i++) {
      spawnSpecificEnemy(state, 'swarmer', map, rng, { x: gen.x - 70 - (i % 3) * 34, y: gen.y + 120 + Math.floor(i / 3) * 34 });
    }
    gen.hp = 40;
    const seen: SimEvent['type'][] = [];
    for (let t = 0; t < 400 && gen.online; t++) {
      p.hp = PLAYER_MAX_HP;
      for (const ev of stepSimulation(state, {})) seen.push(ev.type);
    }
    expect(seen).toContain('generator_damaged');
    expect(seen).toContain('generator_down');
    expect(gen).toMatchObject({ hp: 0, online: false, intact: false });
    expect(isPowerOut(state)).toBe(true);
    assertStateHealthy(state);

    // Workbench crafting is disabled during the outage.
    state.phase = 'prep';
    state.enemies = [];
    const bench = map.supplyStations.find((s) => s.kind === 'workbench')!;
    Object.assign(p, { x: bench.x, y: bench.y + 30 });
    expect(findBestInteractPrompt(state, p, map, bench.id)).toMatchObject({ label: 'Workbench · Power Out', affordable: false });

    // Hold the action at the generator: 20 Salvage restores full HP and the lights.
    Object.assign(p, { x: gen.x + gen.w / 2, y: gen.y + gen.h + PLAYER_RADIUS + 8, salvage: GENERATOR_REPAIR_COST + 5 });
    expect(findBestInteractPrompt(state, p, map)).toMatchObject({ kind: 'generator', cost: GENERATOR_REPAIR_COST, affordable: true });
    const repaired: SimEvent['type'][] = [];
    for (let t = 0; t < Math.ceil(GENERATOR_REPAIR_SEC / DT) + 2; t++) {
      const hold = createNeutralInput(state.tick + 1);
      hold.interact = true;
      for (const ev of stepSimulation(state, { p1: hold })) repaired.push(ev.type);
    }
    expect(repaired).toContain('generator_repaired');
    expect(gen).toMatchObject({ hp: GENERATOR_MAX_HP, online: true });
    expect(p.salvage).toBe(5);
    expect(isPowerOut(state)).toBe(false);
  });

  it('Generator raiders prioritize a nearby reachable defender', () => {
    const map = MAPS.safehouse;
    const state = createGameState({ seed: 21, players: [{ id: 'p1', name: 'Guard' }] });
    const gen = state.generator!;
    const player = state.players.p1;
    const enemy = spawnSpecificEnemy(state, 'swarmer', map, createRng(6), {
      x: gen.x - 25, y: gen.y + gen.h / 2,
    })!;
    enemy.id = 'c'; // Deterministic raider bucket.
    enemy.attackCooldown = 0;
    Object.assign(player, { x: enemy.x - 38, y: enemy.y });
    state.phase = 'wave';
    state.enemiesRemainingToSpawn = 0;
    stepSimulation(state, {});
    expect(player.hp).toBe(PLAYER_MAX_HP - ENEMY_CONFIGS.swarmer.meleeDamage);
    expect(gen.hp).toBe(gen.maxHp);

    Object.assign(player, outdoorSpot(map));
    enemy.attackCooldown = 0;
    expect(stepSimulation(state, {})).toContainEqual(expect.objectContaining({ type: 'generator_damaged' }));
  });

  it('damps sustained Generator damage, warns at both thresholds, and upgrades with the Workbench', () => {
    const map = MAPS.safehouse;
    const state = createGameState({ seed: 22, players: [{ id: 'p1', name: 'Tech' }] });
    const player = state.players.p1;
    const gen = state.generator!;
    const warnings: SimEvent[] = [];
    for (let i = 0; i < 6; i++) bashGenerator(state, ENEMY_CONFIGS.brute.barricadeDamage, warnings);
    expect(6 * ENEMY_CONFIGS.brute.barricadeDamage).toBeGreaterThan(220);
    expect(gen).toMatchObject({ hp: 406, online: true });
    bashGenerator(state, ENEMY_CONFIGS.breacher.barricadeDamage, warnings);
    expect(gen.hp).toBe(382);
    for (let i = 0; i < 17; i++) bashGenerator(state, ENEMY_CONFIGS.swarmer.barricadeDamage, warnings);
    expect(gen.hp).toBeCloseTo(215.4);
    expect(warnings.filter((event) => event.type === 'generator_warning').map((event) => event.threshold))
      .toEqual([75, 40]);

    const bench = map.supplyStations.find((station) => station.kind === 'workbench')!;
    Object.assign(player, { x: bench.x, y: bench.y + 30, salvage: WORKBENCH_T2_COST + WORKBENCH_T3_COST });
    const ratio = gen.hp / gen.maxHp;
    for (const maxHp of [750, 950]) {
      stepSimulation(state, { p1: { ...createNeutralInput(state.tick + 1), interactTap: true } });
      expect(gen.maxHp).toBe(maxHp);
      expect(gen.hp / gen.maxHp).toBeCloseTo(ratio);
    }
    const checkpoint = serializeCheckpoint(state);
    expect(restoreCheckpoint(checkpoint).generator?.hp).toBeCloseTo(gen.hp);
    const legacy = JSON.parse(checkpoint);
    legacy.generator = { hp: 110 };
    expect(restoreCheckpoint(JSON.stringify(legacy)).generator).toMatchObject({ hp: 475, maxHp: 950 });
    expect(GENERATOR_REPAIR_COST).toBe(20);
  });

  it.each([
    { squad: 1, total: 13, swarmerHp: 46, bossHp: 780, genHp: 550, supply: 1, bounty: 5 },
    { squad: 2, total: 19, swarmerHp: 53, bossHp: 897, genHp: 578, supply: 1.30, bounty: 6 },
    { squad: 4, total: 32, swarmerHp: 67, bossHp: 1131, genHp: 633, supply: 1.90, bounty: 7 },
    { squad: 6, total: 44, swarmerHp: 81, bossHp: 1365, genHp: 688, supply: 2.50, bounty: 9 },
  ])('balances a squad of $squad with a fixed live cap and melee damage', (row) => {
    const map = MAPS.safehouse;
    const players = Array.from({ length: row.squad }, (_, i) => ({ id: `p${i}`, name: `Player ${i}` }));
    const state = createGameState({ seed: 37, players });
    const player = state.players.p0;
    const solo = createGameState({ seed: 37, players: players.slice(0, 1) });
    const ready = Object.fromEntries(players.map(({ id }) => [id, { ...createNeutralInput(1), ready: true }]));
    stepSimulation(state, ready);
    expect(state.enemies.length + state.enemiesRemainingToSpawn).toBe(row.total);
    expect(state.generator?.maxHp).toBe(row.genHp);
    expect(computeSpawnInterval(1, row.squad)).toBeCloseTo(1.15 / (1 + 0.16 * (row.squad - 1)));

    Object.assign(player, outdoorSpot(map));
    const spawn = { x: player.x + 32, y: player.y };
    const swarmer = spawnSpecificEnemy(state, 'swarmer', map, createRng(6), spawn)!;
    expect(swarmer.maxHp).toBe(row.swarmerHp);
    swarmer.attackCooldown = 0;
    stepSimulation(state, {});
    expect(PLAYER_MAX_HP - player.hp).toBe(12);
    const before = player.salvage;
    killEnemyAtIndex(state, state.enemies.indexOf(swarmer), player.id, []);
    expect(player.salvage - before).toBe(row.bounty);

    state.wave = 10;
    const boss = spawnSpecificEnemy(state, 'juggernaut', map, createRng(6), spawn)!;
    expect(boss.maxHp).toBe(row.bossHp);
    for (let i = 0; i < 80; i++) spawnSpecificEnemy(state, 'swarmer', map, createRng(6), spawn);
    expect(state.enemies).toHaveLength(70);

    for (const world of [solo, state]) {
      const container = world.containers.find((entry) => entry.kind === 'supply_crate')!;
      openContainer(world, container, map, createRng(22), []);
    }
    for (const kind of ['ammo', 'salvage'] as const) {
      const base = solo.drops.find((drop) => drop.kind === kind)!.amount;
      expect(state.drops.find((drop) => drop.kind === kind)?.amount).toBe(Math.round(base * row.supply));
    }
  });

  it('counts AI squadmates in Generator capacity and spawn stats like humans', () => {
    const map = MAPS.safehouse;
    const lead = { id: 'lead', name: 'Lead' };
    const bots = createGameState({ seed: 20, players: [lead], botCount: 2 });
    const humans = createGameState({ seed: 20, players: [lead, { id: 'a', name: 'A' }, { id: 'b', name: 'B' }] });
    expect(bots.playerOrder).toHaveLength(3);
    expect(bots.generator?.maxHp).toBe(getGeneratorMaxHp(1, 3));
    expect(bots.generator?.maxHp).toBe(humans.generator?.maxHp);
    const spawn = outdoorSpot(map);
    expect(spawnSpecificEnemy(bots, 'brute', map, createRng(6), spawn)?.maxHp)
      .toBe(spawnSpecificEnemy(humans, 'brute', map, createRng(6), spawn)?.maxHp);
  });

  it('awards +20 Salvage to each squadmate only when the Generator stays online for the whole wave', () => {
    for (const intact of [true, false]) {
      const state = createGameState({ seed: 8, mapId: 'precinct', players: [{ id: 'p1', name: 'A' }, { id: 'p2', name: 'B' }] });
      const ready = createNeutralInput(1);
      ready.ready = true;
      stepSimulation(state, { p1: ready, p2: ready });
      expect(state.phase).toBe('wave');
      state.enemies = [];
      state.enemiesRemainingToSpawn = 0;
      state.pendingBoss = undefined;
      if (!intact) state.generator!.intact = false;
      const before = [state.players.p1.salvage, state.players.p2.salvage];
      const events = stepThroughDawn(state, {});
      expect(state.phase).toBe('prep');
      expect(events.filter((e) => e.type === 'wave_clear')).toHaveLength(1);
      expect(events.filter((e) => e.type === 'generator_bonus')).toHaveLength(intact ? 1 : 0);
      const bonus = intact ? GENERATOR_WAVE_BONUS : 0;
      expect([state.players.p1.salvage, state.players.p2.salvage]).toEqual(before.map((s) => s + 15 + bonus));
      expect(events.some((e) => e.type === 'generator_bonus')).toBe(intact);
      expect(state.runStats).toMatchObject({ waveReached: 2, generatorSavedCount: intact ? 1 : 0 });
    }
  });

  it('exposes players outside only during a siege: slower dash recovery, a warning timer and bounded treeline ambushes', () => {
    const map = getMapById('clinic');
    const state = createGameState({ seed: 31, mapId: 'clinic', players: [{ id: 'p1', name: 'Scout' }, { id: 'p2', name: 'Anchor' }] });
    const scout = state.players.p1;
    const anchor = state.players.p2;
    Object.assign(scout, outdoorSpot(map));

    // Prep scavenging is 100% safe.
    scout.dashCooldown = 1;
    for (let t = 0; t < 20; t++) stepSimulation(state, {});
    expect(scout.exposure).toBe(0);
    expect(scout.dashCooldown).toBe(0);
    expect(state.enemies).toHaveLength(0);

    state.phase = 'wave';
    state.enemiesRemainingToSpawn = 40;
    state.spawnTimer = 9999;
    scout.dashCooldown = 1;
    anchor.dashCooldown = 1;
    for (let t = 0; t < 20; t++) stepSimulation(state, {});
    expect(scout.exposure).toBeCloseTo(1, 5);
    expect(scout.dashCooldown).toBeCloseTo(1 - OUTDOOR_DASH_RECOVERY, 5);
    expect(anchor.exposure).toBe(0);
    expect(anchor.dashCooldown).toBe(0);
    expect(state.enemies).toHaveLength(0);

    let ambushes = 0;
    for (let t = 0; t < 600; t++) {
      scout.hp = PLAYER_MAX_HP;
      Object.assign(scout, { status: 'alive' });
      const events = stepSimulation(state, {});
      ambushes += events.filter((e) => e.type === 'ambush').length;
      const stalkers = state.enemies.filter((e) => e.ambush);
      expect(stalkers.length).toBeLessThanOrEqual(AMBUSH_MAX_TOTAL);
      expect(stalkers.filter((e) => Math.hypot(e.x - scout.x, e.y - scout.y) < 1000).length)
        .toBeLessThanOrEqual(AMBUSH_MAX_PER_PLAYER);
    }
    expect(scout.exposure).toBeGreaterThan(EXPOSURE_AMBUSH_SEC);
    expect(ambushes).toBeGreaterThanOrEqual(1);
    expect(state.enemiesRemainingToSpawn).toBe(40);
    assertStateHealthy(state);

    // The Training Yard never exposes the trainee.
    const training = createGameState({ mapId: 'tutorial', players: [{ id: 'p1', name: 'Rookie' }] });
    training.phase = 'wave';
    Object.assign(training.players.p1, { x: 1000, y: 300 });
    for (let t = 0; t < 10; t++) stepSimulation(training, {});
    expect(training.players.p1.exposure).toBe(0);
  });
});

describe('Slow-burn night pacing, mystery status, dawn fade and outdoor danger', () => {
  const squad = (count: number) => Array.from({ length: count }, (_, i) => ({ id: `p${i}`, name: `Op ${i}` }));
  const readyAll = (ids: string[]) =>
    Object.fromEntries(ids.map((id) => [id, { ...createNeutralInput(1), ready: true }]));
  const yardSpot = (map: MapDef) => {
    const b = map.compoundBounds;
    const solids = [...map.walls, ...map.lowCover, ...map.windows];
    for (let d = 360; d < 900; d += 40) {
      for (const [x, y] of [[b.x - d, b.y + b.h / 2], [b.x + b.w + d, b.y + b.h / 2], [b.x + b.w / 2, b.y - d], [b.x + b.w / 2, b.y + b.h + d]]) {
        if (x < 80 || y < 80 || x > map.width - 80 || y > map.height - 80) continue;
        if (solids.some((r) => circleIntersectsRect(x, y, PLAYER_RADIUS + 6, r))) continue;
        if (map.zones.some((z) => (z.kind === 'compound_floor' || z.kind === 'outbuilding_floor') &&
            circleIntersectsRect(x, y, PLAYER_RADIUS + 6, z))) continue;
        return { x, y };
      }
    }
    throw new Error(`no yard spot on ${map.id}`);
  };
  const startWave = (count: number, wave: number, mapId: MapId = 'safehouse', seed = 4242) => {
    const players = squad(count);
    const state = createGameState({ seed: seed + wave * 7 + count, mapId, players });
    state.wave = wave;
    stepSimulation(state, readyAll(players.map((p) => p.id)));
    expect(state.phase).toBe('wave');
    return state;
  };

  /** Lets a whole wave spawn while the squad stays alive indoors, recording every regular spawn. */
  const recordSpawns = (count: number, wave: number) => {
    const state = startWave(count, wave);
    const total = state.enemies.length + state.enemiesRemainingToSpawn;
    const seen = new Set<string>();
    const spawns: Array<{ tick: number; tempo?: string; kind: string; speed: number }> = [];
    const stirs: number[] = [];
    const record = () => {
      for (const e of state.enemies) {
        if (seen.has(e.id) || e.ambush) continue;
        seen.add(e.id);
        spawns.push({ tick: state.tick, tempo: e.tempo, kind: e.kind, speed: e.speed });
      }
    };
    record();
    for (let t = 0; t < 4000 && state.enemiesRemainingToSpawn > 0; t++) {
      for (const id of state.playerOrder) Object.assign(state.players[id], { hp: PLAYER_MAX_HP, status: 'alive' });
      const events = stepSimulation(state, {});
      if (events.some((e) => e.type === 'night_stir')) stirs.push(state.tick);
      record();
    }
    expect(state.enemiesRemainingToSpawn).toBe(0);
    const gaps: Array<{ from: number; to: number }> = [];
    for (let i = 1; i < spawns.length; i++) {
      if ((spawns[i].tick - spawns[i - 1].tick) * DT > 3) gaps.push({ from: spawns[i - 1].tick, to: spawns[i].tick });
    }
    return { state, total, spawns, stirs, gaps };
  };

  it('mixes slow Shamblers with a few fast Runners across staggered Wave 1-2 pulses with eerie lulls', () => {
    for (const { count, wave } of [{ count: 1, wave: 1 }, { count: 2, wave: 2 }, { count: 6, wave: 1 }]) {
      const label = `${count}p W${wave}`;
      const { total, spawns, stirs, gaps } = recordSpawns(count, wave);
      const plan = computeNightPulsePlan(wave, total, count);
      // Total per-wave count and the 1-6 player scaling table are untouched.
      expect(total, label).toBe(computeWaveEnemyTotal(wave, count));
      expect(spawns, label).toHaveLength(total);
      expect(gaps.length + 1, label).toBe(plan.pulses);
      for (const gap of gaps) {
        const sec = (gap.to - gap.from) * DT;
        expect(sec, label).toBeGreaterThanOrEqual(6);
        expect(sec, label).toBeLessThanOrEqual(9.5);
      }
      // A distant stir lands ~1.75s before each new pulse arrives.
      expect(stirs, label).toHaveLength(gaps.length);
      stirs.forEach((tick, i) => {
        const lead = (gaps[i].to - tick) * DT;
        expect(lead, label).toBeGreaterThanOrEqual(NIGHT_STIR_LEAD_SEC - 0.1);
        expect(lead, label).toBeLessThanOrEqual(NIGHT_STIR_LEAD_SEC + 0.45);
      });

      const runners = spawns.filter((s) => s.tempo === 'runner');
      const shamblers = spawns.filter((s) => s.tempo === 'shambler');
      expect(runners.length, label).toBe(plan.runnersPerPulse * plan.pulses);
      expect(plan.runnersPerPulse, label).toBeGreaterThanOrEqual(2);
      expect(plan.runnersPerPulse, label).toBeLessThanOrEqual(3);
      expect(runners.every((s) => s.kind === 'swarmer'), label).toBe(true);
      const share = shamblers.length / total;
      expect(share, label).toBeGreaterThanOrEqual(0.68);
      expect(share, label).toBeLessThanOrEqual(0.82);

      const runnerSpeed = runners[0].speed;
      for (const s of shamblers.filter((entry) => entry.kind === 'swarmer')) {
        expect(s.speed / runnerSpeed, label).toBeGreaterThanOrEqual(0.55);
        expect(s.speed / runnerSpeed, label).toBeLessThanOrEqual(0.65);
      }
      expect(SHAMBLER_SPEED_MUL).toBeCloseTo(0.6);
    }
  }, 30_000);

  it('tightens lulls to 4-6s on Waves 3-4 and keeps near-continuous pressure on Waves 5+', () => {
    const w3 = recordSpawns(1, 3);
    expect(w3.gaps).toHaveLength(2);
    for (const gap of w3.gaps) {
      const sec = (gap.to - gap.from) * DT;
      expect(sec).toBeGreaterThanOrEqual(4);
      expect(sec).toBeLessThanOrEqual(6.5);
    }
    const w3Shamblers = w3.spawns.filter((s) => s.tempo === 'shambler').length / w3.total;
    expect(w3Shamblers).toBeGreaterThan(0.25);
    expect(w3Shamblers).toBeLessThan(0.75);

    const w5 = recordSpawns(1, 5);
    for (let i = 1; i < w5.spawns.length; i++) {
      expect((w5.spawns[i].tick - w5.spawns[i - 1].tick) * DT).toBeLessThanOrEqual(3);
    }
    expect(w5.spawns.filter((s) => s.tempo === 'shambler').length / w5.total).toBeLessThan(0.3);
  }, 30_000);

  it('speeds up one stranded final Shambler after ~27s so no walker stalls the wave', () => {
    const state = startWave(1, 1);
    state.enemies = [];
    Object.assign(state, { enemiesRemainingToSpawn: 1, pulseSpawnLeft: 1, pulseRunnersLeft: 0, lullTimer: 0, spawnTimer: 0 });
    stepSimulation(state, {});
    const walker = state.enemies[0];
    expect(walker.tempo).toBe('shambler');
    expect(state.enemiesRemainingToSpawn).toBe(0);
    const slow = walker.speed;
    walker.rootTimer = 1000;
    for (let t = 0; t < Math.round((STRAGGLER_CATCHUP_SEC - 1) / DT); t++) stepSimulation(state, {});
    expect(walker.speed).toBe(slow);
    for (let t = 0; t < Math.round(1.5 / DT); t++) stepSimulation(state, {});
    expect(walker.speed).toBeGreaterThan(slow);
    expect(walker.speed).toBeLessThanOrEqual(walker.baseSpeed! * STRAGGLER_SPEED_MUL + 1e-9);
    for (let t = 0; t < Math.round(4 / DT); t++) stepSimulation(state, {});
    expect(walker.speed).toBeCloseTo(walker.baseSpeed! * STRAGGLER_SPEED_MUL, 5);
    expect(walker.speed / walker.baseSpeed!).toBeGreaterThanOrEqual(1);
    expect(walker.speed / walker.baseSpeed!).toBeLessThanOrEqual(1.15);
  });

  it('breaks dawn for ~6s after the last survival kill, then pays wave-clear and the Generator bonus once', () => {
    const map = getMapById('precinct');
    const state = createGameState({ seed: 8, mapId: 'precinct', players: squad(2) });
    stepSimulation(state, readyAll(['p0', 'p1']));
    const [lead, scout] = [state.players.p0, state.players.p1];
    expect(['hostiles', 'quiet']).toContain(createSnapshot(state).nightStatus);
    Object.assign(scout, yardSpot(map), { exposure: 10, ambushTimer: 0 });
    state.enemies = [];
    state.enemiesRemainingToSpawn = 0;
    const before = [lead.salvage, scout.salvage];

    const first = stepSimulation(state, {});
    expect(first).toContainEqual({ type: 'dawn_breaking', wave: 1 });
    expect(first.some((e) => e.type === 'wave_clear' || e.type === 'generator_bonus')).toBe(false);
    expect(state.phase).toBe('wave');
    const snap = createSnapshot(state);
    expect(snap.nightStatus).toBe('dawn');
    expect(snap.dawnTimer).toBeCloseTo(DAWN_DURATION_SEC, 5);
    expect([lead.salvage, scout.salvage]).toEqual(before);

    const events: SimEvent[] = [...first];
    let ticks = 1;
    let lingered = false;
    while (state.phase === 'wave' && ticks < 400) {
      events.push(...stepSimulation(state, {}));
      ticks++;
      const elapsed = DAWN_DURATION_SEC - state.dawnTimer;
      if (state.phase === 'wave' && elapsed < DAWN_EXPOSURE_LINGER_SEC - DT) {
        expect(scout.exposure).toBeGreaterThan(EXPOSURE_AMBUSH_SEC);
        lingered = true;
      }
      if (state.phase === 'wave' && elapsed > DAWN_EXPOSURE_LINGER_SEC + DT) expect(scout.exposure).toBe(0);
    }
    expect(lingered).toBe(true);
    expect(ticks * DT).toBeGreaterThanOrEqual(DAWN_DURATION_SEC);
    expect(ticks * DT).toBeLessThanOrEqual(DAWN_DURATION_SEC + 0.15);
    expect(state.phase).toBe('prep');
    // No new ambushes once dawn begins, even for an exposed operator.
    expect(events.some((e) => e.type === 'ambush' || e.type === 'ambush_warning')).toBe(false);
    expect(state.enemies).toHaveLength(0);
    expect(events.filter((e) => e.type === 'wave_clear')).toHaveLength(1);
    expect(events.filter((e) => e.type === 'generator_bonus')).toHaveLength(1);
    const paid = 15 + GENERATOR_WAVE_BONUS;
    expect([lead.salvage, scout.salvage]).toEqual(before.map((s) => s + paid));
    const prepEvents = Array.from({ length: 40 }, () => stepSimulation(state, {})).flat();
    expect(prepEvents.some((e) => e.type === 'wave_clear' || e.type === 'generator_bonus')).toBe(false);
    expect([lead.salvage, scout.salvage]).toEqual(before.map((s) => s + paid));
    expect(createSnapshot(state).nightStatus).toBeUndefined();

    // Tutorial and the explicit fast-forward flag both skip straight past dawn.
    const training = createGameState({ mapId: 'tutorial', players: [{ id: 'p1', name: 'Rookie' }] });
    Object.assign(training, { phase: 'wave', enemiesRemainingToSpawn: 0, enemies: [] });
    expect(createSnapshot(training).nightStatus).toBeUndefined();
    expect(stepSimulation(training, {}).some((e) => e.type === 'dawn_breaking')).toBe(false);
    expect(training.phase).toBe('victory');
    const fast = createGameState({ seed: 8, players: squad(1), skipDawn: true });
    stepSimulation(fast, readyAll(['p0']));
    Object.assign(fast, { enemies: [], enemiesRemainingToSpawn: 0 });
    stepSimulation(fast, {});
    expect(fast.phase).toBe('prep');
  });

  it('keeps Night Exposure and full-speed telegraphed treeline ambushes active through a quiet Wave 1 lull', () => {
    const map = getMapById('clinic');
    const state = startWave(2, 1, 'clinic');
    const scout = state.players.p0;
    state.enemies = [];
    Object.assign(state, { lullTimer: 60, stirPending: false });
    expect(state.enemiesRemainingToSpawn).toBeGreaterThan(0);
    expect(createSnapshot(state).nightStatus).toBe('quiet');
    Object.assign(scout, yardSpot(map), { exposure: 0, ambushTimer: 0, dashCooldown: 1 });

    const start = state.tick;
    let warning: { tick: number; x: number; y: number } | null = null;
    let ambushTick = -1;
    let tellSeen = false;
    for (let t = 0; t < 200 && ambushTick < 0; t++) {
      scout.hp = PLAYER_MAX_HP;
      const events = stepSimulation(state, {});
      const warn = events.find((e) => e.type === 'ambush_warning');
      if (warn && warn.type === 'ambush_warning') warning = { tick: state.tick, x: warn.x, y: warn.y };
      if (warning && state.tick > warning.tick) tellSeen ||= (createSnapshot(state).players[0].ambushTell ?? 0) > 0;
      if (events.some((e) => e.type === 'ambush' && e.playerId === scout.id)) ambushTick = state.tick;
      if (t === 19) expect(scout.dashCooldown).toBeCloseTo(1 - OUTDOOR_DASH_RECOVERY, 5);
    }
    expect(state.lullTimer).toBeGreaterThan(0);
    expect(warning).not.toBeNull();
    expect((warning!.tick - start) * DT).toBeCloseTo(EXPOSURE_AMBUSH_SEC, 1);
    expect(tellSeen).toBe(true);
    const tell = (ambushTick - warning!.tick) * DT;
    expect(tell).toBeGreaterThanOrEqual(AMBUSH_TELL_SEC - 1e-6);
    expect(tell).toBeLessThanOrEqual(AMBUSH_TELL_SEC + DT + 1e-6);
    expect(AMBUSH_TELL_SEC).toBeCloseTo(0.85);
    const stalker = state.enemies.find((e) => e.ambush)!;
    expect(stalker.tempo).toBe('runner');
    // Wave 1 Shambler ratio never slows the treeline Stalker.
    expect(stalker.speed).toBeCloseTo(ENEMY_CONFIGS.swarmer.speed * 1.3, 5);

    // The live-enemy cap of 70 blocks any further tell or ambush.
    const capped = startWave(1, 1, 'clinic');
    capped.enemies = [];
    Object.assign(capped, { lullTimer: 60, stirPending: false });
    const far = capped.players.p0;
    for (let i = 0; i < MAX_ACTIVE_ENEMIES + 5; i++) spawnSpecificEnemy(capped, 'swarmer', map, createRng(i), map.enemySpawns[0]);
    for (const e of capped.enemies) e.rootTimer = 1000;
    expect(capped.enemies).toHaveLength(MAX_ACTIVE_ENEMIES);
    Object.assign(far, yardSpot(map), { exposure: 10, ambushTimer: 0 });
    const cappedEvents = Array.from({ length: 80 }, () => {
      far.hp = PLAYER_MAX_HP;
      return stepSimulation(capped, {});
    }).flat();
    expect(cappedEvents.some((e) => e.type === 'ambush' || e.type === 'ambush_warning')).toBe(false);
    expect(capped.enemies.length).toBeLessThanOrEqual(MAX_ACTIVE_ENEMIES);
  });

  it('makes outdoor gunfire loud: it trims the ambush cooldown and lures unalerted enemies to the shot', () => {
    const map = getMapById('safehouse');
    const run = (shoot: boolean) => {
      const state = startWave(1, 1, 'safehouse', 77);
      state.enemies = [];
      Object.assign(state, { lullTimer: 60, stirPending: false });
      const p = state.players.p0;
      const spot = yardSpot(map);
      Object.assign(p, spot, { exposure: 6, ambushTimer: 4 });
      if (shoot) {
        const fire = { ...createNeutralInput(10), fire: true, aimAngle: Math.PI / 2 };
        const events = stepSimulation(state, { p0: fire });
        expect(events.some((e) => e.type === 'shot' && e.playerId === 'p0')).toBe(true);
        expect(p.ambushTimer).toBeCloseTo(4 - DT - YARD_NOISE_AMBUSH_TRIM_SEC, 5);
        expect(state.yardNoise).toMatchObject({ x: spot.x, y: spot.y });
        // Rapid follow-up shots inside the 1s cooldown do not stack the trim.
        for (let t = 0; t < 10; t++) stepSimulation(state, { p0: { ...fire, seq: 11 + t } });
        expect(p.ambushTimer).toBeCloseTo(4 - 11 * DT - YARD_NOISE_AMBUSH_TRIM_SEC, 5);
      }
      // The shooter slips back inside; an unalerted walker near the yard heads for the shot instead.
      Object.assign(p, map.playerSpawns[0]);
      const c = map.compoundBounds;
      const cx = c.x + c.w / 2;
      const cy = c.y + c.h / 2;
      const len = Math.hypot(spot.x - cx, spot.y - cy);
      const walker = spawnSpecificEnemy(state, 'swarmer', map, createRng(3), {
        x: spot.x - ((spot.x - cx) / len) * 220, y: spot.y - ((spot.y - cy) / len) * 220,
      })!;
      expect(isInsideCompound(walker.x, walker.y, map)).toBe(false);
      expect(Math.hypot(walker.x - p.x, walker.y - p.y)).toBeGreaterThan(520);
      const startD = Math.hypot(walker.x - spot.x, walker.y - spot.y);
      for (let t = 0; t < 20; t++) stepSimulation(state, {});
      return Math.hypot(walker.x - spot.x, walker.y - spot.y) - startD;
    };
    expect(run(true)).toBeLessThan(-60);
    expect(run(false)).toBeGreaterThan(0);
  });
});

describe('Expanded arsenal, Legendaries, bench weapon upgrades, and target-point Frag throws', () => {
  it('fires, reloads, and damages with all 5 new weapons, pierces with M82A1, and keeps Legendaries found-only', () => {
    const map = getMapById('safehouse');
    const state = createGameState({ seed: 91, players: [{ id: 'p1', name: 'Lead' }], mapId: 'safehouse' });
    const p = state.players.p1;
    p.ammo = 400;
    p.x = map.compoundBounds.x + 220;
    p.y = map.compoundBounds.y + 220;

    for (const weaponId of ['m4a1', 'vector', 'aa12', 'm82a1', 'mk48'] as const) {
      p.primary = createWeaponSlot(weaponId);
      p.activeSlot = 'primary';
      p.fireCooldown = 0;
      p.reloadTimer = 0;
      state.enemies = [
        {
          id: `e_${weaponId}`,
          kind: 'brute',
          x: p.x + 120,
          y: p.y,
          vx: 0,
          vy: 0,
          angle: Math.PI,
          hp: 500,
          maxHp: 500,
          radius: 18,
          speed: 70,
          attackCooldown: 0,
          slowTimer: 0,
        },
      ];
      const beforeMag = p.primary.mag;
      const events = stepSimulation(state, { p1: { ...createNeutralInput(state.tick + 1), fire: true, aimAngle: 0 } });
      expect(events.some((e) => e.type === 'shot' && e.weaponId === weaponId)).toBe(true);
      expect(p.primary.mag).toBe(beforeMag - 1);
      expect(state.enemies[0].hp).toBeLessThan(500);

      // Reload back to full magazine
      stepSimulation(state, { p1: { ...createNeutralInput(state.tick + 1), reload: true, aimAngle: 0 } });
      expect(p.reloadTimer).toBeGreaterThan(0);
      for (let t = 0; t < 80 && p.reloadTimer > 0; t++) stepSimulation(state, {});
      expect(p.primary.mag).toBe(WEAPONS[weaponId].magSize);
    }

    // M82A1 pierces multiple zombies in a line and applies knockback
    p.primary = createWeaponSlot('m82a1');
    p.activeSlot = 'primary';
    p.fireCooldown = 0;
    state.enemies = [0, 1, 2].map((i) => ({
      id: `line_${i}`,
      kind: 'brute',
      x: p.x + 110 + i * 55,
      y: p.y,
      vx: 0,
      vy: 0,
      angle: Math.PI,
      hp: 300,
      maxHp: 300,
      radius: 18,
      speed: 70,
      attackCooldown: 0,
      slowTimer: 0,
    }));
    const startXs = state.enemies.map((e) => e.x);
    stepSimulation(state, { p1: { ...createNeutralInput(state.tick + 1), fire: true, aimAngle: 0 } });
    for (let i = 0; i < 3; i++) {
      expect(state.enemies[i].hp).toBe(300 - WEAPONS.m82a1.damage);
      expect(state.enemies[i].x).toBeGreaterThan(startXs[i]);
    }

    // Mk48 holds a massive 120-round magazine and Legendaries are tagged & excluded from Bench crafting
    expect(WEAPONS.mk48.magSize).toBe(120);
    expect(isLegendaryWeapon('m82a1')).toBe(true);
    expect(isLegendaryWeapon('mk48')).toBe(true);
    expect(isLegendaryWeapon('m4a1')).toBe(false);
    for (const tier of [1, 2, 3] as const) {
      for (let idx = 0; idx < 12; idx++) {
        const crafted = getWorkbenchCraftWeapon(tier, idx);
        if (crafted) expect(LEGENDARY_WEAPONS).not.toContain(crafted);
      }
    }
    expect(STANDARD_PRIMARY_WEAPONS).toEqual(expect.arrayContaining(['m4a1', 'vector', 'aa12']));
  });

  it('upgrades equipped weapons T1 -> T2 -> T3 at the bench, boosts stats, caps at T3, and round-trips checkpoints', () => {
    const state = createGameState({ seed: 42, players: [{ id: 'p1', name: 'Lead' }], mapId: 'safehouse' });
    const p = state.players.p1;
    p.primary = createWeaponSlot('m4a1');
    p.activeSlot = 'primary';
    p.salvage = 200;
    state.workbenchTier = 2;

    const baseDmg = getWeaponEffectiveDamage(p.primary);
    const baseMag = getWeaponEffectiveMagSize(p.primary);
    const baseReload = getWeaponEffectiveReloadSec(p.primary);
    expect(getWeaponTier(p.primary)).toBe(1);

    // T1 -> T2
    expect(upgradeEquippedWeapon(state, p, [])).toBe(true);
    expect(p.salvage).toBe(200 - WEAPON_UPGRADE_T2_COST);
    expect(getWeaponTier(p.primary)).toBe(2);
    expect(getWeaponEffectiveDamage(p.primary)).toBeGreaterThan(baseDmg);
    expect(getWeaponEffectiveMagSize(p.primary)).toBeGreaterThan(baseMag);
    expect(getWeaponEffectiveReloadSec(p.primary)).toBeLessThan(baseReload);

    // T2 -> T3
    const t2Dmg = getWeaponEffectiveDamage(p.primary);
    expect(upgradeEquippedWeapon(state, p, [])).toBe(true);
    expect(p.salvage).toBe(200 - WEAPON_UPGRADE_T2_COST - WEAPON_UPGRADE_T3_COST);
    expect(getWeaponTier(p.primary)).toBe(3);
    expect(getWeaponEffectiveDamage(p.primary)).toBeGreaterThan(t2Dmg);

    // Caps cleanly at T3
    expect(upgradeEquippedWeapon(state, p, [])).toBe(false);
    expect(getWeaponTier(p.primary)).toBe(3);

    // Checkpoint round-trip preserves tier, and legacy checkpoints without tier default to 1
    const restored = restoreCheckpoint(serializeCheckpoint(state));
    expect(getWeaponTier(restored.players.p1.primary!)).toBe(3);
    const legacy = JSON.parse(serializeCheckpoint(state));
    delete legacy.players[0].primary.tier;
    delete legacy.players[0].sidearm.tier;
    const restoredLegacy = restoreCheckpoint(legacy);
    expect(getWeaponTier(restoredLegacy.players.p1.primary!)).toBe(1);
    expect(getWeaponTier(restoredLegacy.players.p1.sidearm)).toBe(1);
  });

  it('lands Frag Grenades at short, mid, and clamped max target distances instead of a single fixed distance', () => {
    const map = getMapById('safehouse');
    const measureThrow = (targetDist: number) => {
      const state = createGameState({ seed: 55, players: [{ id: 'p1', name: 'Lead' }], mapId: 'safehouse' });
      const p = state.players.p1;
      // Place in open road space clear of compound walls
      p.x = 600;
      p.y = 600;
      p.utilities = { medkit: 0, frag: 1, stim: 0 };
      p.activeUtility = 'frag';
      const inp = createNeutralInput(1);
      inp.useUtility = true;
      inp.aimAngle = 0;
      inp.throwTargetX = p.x + targetDist;
      inp.throwTargetY = p.y;
      stepSimulation(state, { p1: inp }, map);
      const frag = state.projectiles.find((pr) => pr.kind === 'frag')!;
      expect(frag).toBeDefined();
      let blastX = frag.x;
      let blastY = frag.y;
      for (let t = 0; t < 40; t++) {
        const evs = stepSimulation(state, {}, map);
        const ex = evs.find((e) => e.type === 'explosion');
        if (ex && ex.type === 'explosion') {
          blastX = ex.x;
          blastY = ex.y;
          break;
        }
      }
      return Math.hypot(blastX - p.x, blastY - p.y);
    };

    const shortDist = measureThrow(100);
    const midDist = measureThrow(240);
    const clampedMaxDist = measureThrow(700);
    const clampedMinDist = measureThrow(15);

    expect(shortDist).toBeGreaterThanOrEqual(85);
    expect(shortDist).toBeLessThanOrEqual(118);
    expect(midDist).toBeGreaterThanOrEqual(220);
    expect(midDist).toBeLessThanOrEqual(260);
    expect(clampedMaxDist).toBeGreaterThanOrEqual(FRAG_MAX_RANGE - 25);
    expect(clampedMaxDist).toBeLessThanOrEqual(FRAG_MAX_RANGE + 25);
    expect(clampedMinDist).toBeGreaterThanOrEqual(FRAG_MIN_RANGE - 15);
    expect(clampedMinDist).toBeLessThanOrEqual(FRAG_MIN_RANGE + 20);
  });
});
