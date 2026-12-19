import { describe, expect, it } from 'vitest';
import {
  applyDamageToPlayer,
  BARRICADE_COST,
  circleIntersectsRect,
  computeBotInputs,
  createGameState,
  createNeutralInput,
  DEFAULT_MAP,
  MAX_ACTIVE_ENEMIES,
  PLAYER_MAX_HP,
  PLAYER_RADIUS,
  restoreCheckpoint,
  serializeCheckpoint,
  stepSimulation,
  type GameState,
  type PlayerInput,
  type SimEvent,
} from '../src/index.js';

function assertStateHealthy(state: GameState): void {
  expect(Number.isFinite(state.phaseTimer)).toBe(true);
  expect(state.enemies.length).toBeLessThanOrEqual(MAX_ACTIVE_ENEMIES);

  for (const pid of state.playerOrder) {
    const p = state.players[pid];
    expect(Number.isFinite(p.x)).toBe(true);
    expect(Number.isFinite(p.y)).toBe(true);
    expect(Number.isFinite(p.hp)).toBe(true);
    expect(Number.isFinite(p.aimAngle)).toBe(true);
    expect(p.x).toBeGreaterThanOrEqual(PLAYER_RADIUS);
    expect(p.x).toBeLessThanOrEqual(DEFAULT_MAP.width - PLAYER_RADIUS);
    expect(p.y).toBeGreaterThanOrEqual(PLAYER_RADIUS);
    expect(p.y).toBeLessThanOrEqual(DEFAULT_MAP.height - PLAYER_RADIUS);
    if (p.status !== 'dead') {
      for (const wall of DEFAULT_MAP.walls) {
        expect(circleIntersectsRect(p.x, p.y, PLAYER_RADIUS - 1, wall)).toBe(false);
      }
    }
  }

  for (const e of state.enemies) {
    expect(Number.isFinite(e.x)).toBe(true);
    expect(Number.isFinite(e.y)).toBe(true);
    expect(Number.isFinite(e.hp)).toBe(true);
    for (const wall of DEFAULT_MAP.walls) {
      expect(circleIntersectsRect(e.x, e.y, e.radius - 1, wall)).toBe(false);
    }
  }
}

describe('CHOKEPOINT pure co-op engine', () => {
  it('enforces doorway width >= 180 and indoor cover clearance >= 90', () => {
    for (const door of DEFAULT_MAP.doorways) {
      const span = door.orientation === 'h' ? door.w : door.h;
      expect(span).toBeGreaterThanOrEqual(180);
    }

    // Check indoor cover objects against every compound wall
    const cb = DEFAULT_MAP.compoundBounds;
    const indoorCover = DEFAULT_MAP.lowCover.filter(
      (c) => c.x >= cb.x && c.x + c.w <= cb.x + cb.w && c.y >= cb.y && c.y + c.h <= cb.y + cb.h
    );
    expect(indoorCover.length).toBeGreaterThanOrEqual(2);

    for (const cover of indoorCover) {
      for (const wall of DEFAULT_MAP.walls) {
        const dx = Math.max(0, Math.max(wall.x - (cover.x + cover.w), cover.x - (wall.x + wall.w)));
        const dy = Math.max(0, Math.max(wall.y - (cover.y + cover.h), cover.y - (wall.y + wall.h)));
        const clearance = Math.hypot(dx, dy);
        expect(clearance).toBeGreaterThanOrEqual(90);
      }
    }
  });

  it('is 100% deterministic for identical seed and inputs', () => {
    const a = createGameState({
      seed: 4242,
      players: [
        { id: 'p1', name: 'Alpha' },
        { id: 'p2', name: 'Bravo' },
      ],
    });
    const b = createGameState({
      seed: 4242,
      players: [
        { id: 'p1', name: 'Alpha' },
        { id: 'p2', name: 'Bravo' },
      ],
    });

    for (let t = 0; t < 160; t++) {
      const inputsA = computeBotInputs(a);
      const inputsB = computeBotInputs(b);
      stepSimulation(a, inputsA);
      stepSimulation(b, inputsB);
    }

    expect(a.rngState).toBe(b.rngState);
    expect(a.wave).toBe(b.wave);
    expect(a.players.p1.x).toBe(b.players.p1.x);
    expect(a.players.p1.y).toBe(b.players.p1.y);
    expect(a.enemies.length).toBe(b.enemies.length);
  });

  it('opens a loot container on 1.0s hold and swaps primary weapon only on explicit interact', () => {
    const state = createGameState({
      seed: 777,
      players: [{ id: 'p1', name: 'Scout' }],
    });
    const p = state.players.p1;
    const weaponCrate = state.containers.find((c) => c.kind === 'weapon')!;
    expect(weaponCrate).toBeDefined();

    // Move player next to weapon crate
    p.x = weaponCrate.x;
    p.y = weaponCrate.y + 30;

    // Hold interact for 1.0s (20 ticks)
    let openedEvent = false;
    for (let t = 1; t <= 22; t++) {
      const inp = createNeutralInput(t);
      inp.interact = true;
      const evs = stepSimulation(state, { p1: inp });
      if (evs.some((e) => e.type === 'container_opened')) openedEvent = true;
    }

    expect(openedEvent).toBe(true);
    expect(weaponCrate.opened).toBe(true);
    const weaponDrop = state.drops.find((d) => d.kind === 'weapon');
    expect(weaponDrop).toBeDefined();

    // Walking over weapon drop does NOT auto-equip it
    p.x = weaponDrop!.x;
    p.y = weaponDrop!.y;
    stepSimulation(state, { p1: createNeutralInput(30) });
    expect(p.primary).toBeNull();

    // Explicit interact equips weapon
    const equipInput = createNeutralInput(31);
    equipInput.interact = true;
    stepSimulation(state, { p1: equipInput });
    expect(p.primary).not.toBeNull();
    expect(p.primary!.weaponId).toBe(weaponDrop!.weaponId);
    expect(p.activeSlot).toBe('primary');
  });

  it('supports building barricades, blocking/bashing by enemies, and players walking through', () => {
    const state = createGameState({
      seed: 99,
      players: [{ id: 'p1', name: 'Builder' }],
    });
    const p = state.players.p1;
    const northDoor = state.barricades.find((b) => b.id === 'door_n')!;
    p.salvage = BARRICADE_COST * 2;
    p.x = northDoor.x + northDoor.w * 0.5;
    p.y = northDoor.y + northDoor.h + 26;

    // Press interact twice to fully barricade
    const press1 = createNeutralInput(1);
    press1.interact = true;
    const ev1 = stepSimulation(state, { p1: press1 });
    expect(ev1.some((e) => e.type === 'barricade_built')).toBe(true);
    expect(northDoor.hp).toBeGreaterThan(0);
    expect(p.salvage).toBe(BARRICADE_COST);

    // Release and press again to repair to full
    stepSimulation(state, { p1: createNeutralInput(2) });
    const press2 = createNeutralInput(3);
    press2.interact = true;
    stepSimulation(state, { p1: press2 });
    expect(northDoor.hp).toBe(northDoor.maxHp);

    // Player can pass north through barricaded doorway
    const startY = p.y;
    for (let t = 4; t <= 24; t++) {
      const moveNorth = createNeutralInput(t);
      moveNorth.moveY = -1;
      stepSimulation(state, { p1: moveNorth });
    }
    expect(p.y).toBeLessThan(northDoor.y);
    expect(startY).toBeGreaterThan(northDoor.y);

    // Move player back inside compound and start wave so Brute bashes barricade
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

    let damaged = false;
    let broken = false;
    for (let t = 30; t <= 160; t++) {
      const evs = stepSimulation(state, { p1: createNeutralInput(t) });
      if (evs.some((e) => e.type === 'barricade_damaged')) damaged = true;
      if (evs.some((e) => e.type === 'barricade_broken')) broken = true;
      if (broken) break;
    }

    expect(damaged).toBe(true);
    expect(broken).toBe(true);
    expect(northDoor.hp).toBe(0);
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

    // Down p1
    const dmgEvents: SimEvent[] = [];
    applyDamageToPlayer(p1, PLAYER_MAX_HP, dmgEvents);
    expect(p1.status).toBe('downed');
    expect(p1.bleedoutTimer).toBe(30);
    expect(dmgEvents.some((e) => e.type === 'player_downed')).toBe(true);

    // Downed player can still fire Glock 17 sidearm
    const p1Fire = createNeutralInput(1);
    p1Fire.fire = true;
    const fireEvs = stepSimulation(state, { p1: p1Fire, p2: createNeutralInput(1) });
    expect(fireEvs.some((e) => e.type === 'shot' && e.weaponId === 'glock17')).toBe(true);

    // Medic holds interact for 3.0s (60 ticks) to revive to 40% HP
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
    expect(p1.status).toBe('alive');
    expect(p1.hp).toBe(Math.round(PLAYER_MAX_HP * 0.4));
  });

  it('supports explosive barrel detonation and barbed wire slowing without friendly fire', () => {
    const state = createGameState({
      seed: 555,
      players: [{ id: 'p1', name: 'Demo' }],
    });
    const p = state.players.p1;
    const barrel = state.traps.find((t) => t.kind === 'barrel')!;
    const wire = state.traps.find((t) => t.kind === 'wire')!;
    barrel.built = true;
    barrel.hp = 20;
    wire.built = true;
    wire.hp = 100;

    state.phase = 'wave';
    state.enemiesRemainingToSpawn = 0;
    state.enemies.push(
      {
        id: 'e_barrel',
        kind: 'swarmer',
        x: barrel.x + 25,
        y: barrel.y,
        vx: 0,
        vy: 0,
        angle: 0,
        hp: 45,
        maxHp: 45,
        radius: 14,
        speed: 170,
        attackCooldown: 1,
        slowTimer: 0,
      },
      {
        id: 'e_wire',
        kind: 'brute',
        x: wire.x,
        y: wire.y,
        vx: 0,
        vy: 0,
        angle: 0,
        hp: 150,
        maxHp: 150,
        radius: 22,
        speed: 100,
        attackCooldown: 1,
        slowTimer: 0,
      }
    );

    // Stand near barrel and shoot it; friendly fire is OFF so player stays at full HP
    p.x = barrel.x - 60;
    p.y = barrel.y;
    const inp = createNeutralInput(1);
    inp.aimAngle = 0;
    inp.fire = true;
    const evs = stepSimulation(state, { p1: inp });

    expect(evs.some((e) => e.type === 'explosion')).toBe(true);
    expect(barrel.built).toBe(false);
    expect(p.hp).toBe(PLAYER_MAX_HP);
    expect(state.enemies.find((e) => e.id === 'e_barrel')).toBeUndefined();

    const wiredBrute = state.enemies.find((e) => e.id === 'e_wire')!;
    expect(wiredBrute.slowTimer).toBeGreaterThan(0);
    expect(wiredBrute.hp).toBeLessThan(150);
  });

  it('round-trips wave-start JSON checkpoints cleanly', () => {
    const state = createGameState({
      seed: 9001,
      players: [
        { id: 'p1', name: 'Host' },
        { id: 'p2', name: 'Peer' },
      ],
    });
    state.wave = 3;
    state.totalKills = 42;
    state.players.p1.primary = { weaponId: 'ak47', mag: 28 };
    state.players.p1.ammo = 95;
    state.players.p1.salvage = 65;
    state.barricades[0].hp = 90;
    state.traps[0].built = true;

    const json = serializeCheckpoint(state);
    const restored = restoreCheckpoint(json);

    expect(restored.wave).toBe(3);
    expect(restored.phase).toBe('prep');
    expect(restored.totalKills).toBe(42);
    expect(restored.seed).toBe(9001);
    expect(restored.rngState).toBe(state.rngState);
    expect(restored.players.p1.primary?.weaponId).toBe('ak47');
    expect(restored.players.p1.ammo).toBe(95);
    expect(restored.players.p1.salvage).toBe(65);
    expect(restored.barricades[0].hp).toBe(90);
    expect(restored.traps[0].built).toBe(true);
    assertStateHealthy(restored);
  });

  it('runs a 4-player multi-wave headless co-op simulation cleanly with zero NaN or wall traps', () => {
    const state = createGameState({
      seed: 2026,
      players: [
        { id: 'p1', name: 'Alpha' },
        { id: 'p2', name: 'Bravo' },
        { id: 'p3', name: 'Charlie' },
        { id: 'p4', name: 'Delta' },
      ],
    });

    let wavesCleared = 0;
    let totalShots = 0;
    let cratesOpened = 0;

    for (let t = 0; t < 3600; t++) {
      const inputs: Record<string, PlayerInput> = computeBotInputs(state);
      const evs = stepSimulation(state, inputs);
      for (const e of evs) {
        if (e.type === 'wave_clear') wavesCleared += 1;
        if (e.type === 'shot') totalShots += 1;
        if (e.type === 'container_opened') cratesOpened += 1;
      }
      if (t % 40 === 0) assertStateHealthy(state);
      if (wavesCleared >= 2) break;
    }

    assertStateHealthy(state);
    expect(wavesCleared).toBeGreaterThanOrEqual(2);
    expect(totalShots).toBeGreaterThan(20);
    expect(cratesOpened).toBeGreaterThanOrEqual(1);
    expect(state.phase).not.toBe('gameover');
  });

  it('runs a 6-player multi-wave headless co-op simulation respecting active enemy cap <= 70', () => {
    const state = createGameState({
      seed: 6060,
      players: [
        { id: 'p1', name: 'One' },
        { id: 'p2', name: 'Two' },
        { id: 'p3', name: 'Three' },
        { id: 'p4', name: 'Four' },
        { id: 'p5', name: 'Five' },
        { id: 'p6', name: 'Six' },
      ],
    });

    let wavesCleared = 0;
    let maxEnemiesSeen = 0;

    for (let t = 0; t < 4000; t++) {
      const inputs = computeBotInputs(state);
      const evs = stepSimulation(state, inputs);
      if (state.enemies.length > maxEnemiesSeen) maxEnemiesSeen = state.enemies.length;
      for (const e of evs) {
        if (e.type === 'wave_clear') wavesCleared += 1;
      }
      if (t % 50 === 0) assertStateHealthy(state);
      if (wavesCleared >= 2) break;
    }

    assertStateHealthy(state);
    expect(maxEnemiesSeen).toBeLessThanOrEqual(MAX_ACTIVE_ENEMIES);
    expect(wavesCleared).toBeGreaterThanOrEqual(2);
    expect(state.phase).not.toBe('gameover');
  });

  it('supports Supply Bench Ammo and Medkit purchases with Salvage', () => {
    const state = createGameState({
      seed: 314,
      players: [{ id: 'p1', name: 'Quartermaster' }],
    });
    const p = state.players.p1;
    p.salvage = 40;
    p.ammo = 10;
    p.utility = null;
    p.utilityCount = 0;

    const ammoBench = DEFAULT_MAP.supplyStations.find((s) => s.kind === 'ammo')!;
    p.x = ammoBench.x;
    p.y = ammoBench.y + 24;
    const buyAmmo = createNeutralInput(1);
    buyAmmo.interact = true;
    stepSimulation(state, { p1: buyAmmo });
    expect(p.ammo).toBeGreaterThan(10);
    expect(p.salvage).toBe(40 - ammoBench.cost);

    // Release interact, move to medkit bench, and buy a medkit
    stepSimulation(state, { p1: createNeutralInput(2) });
    const medBench = DEFAULT_MAP.supplyStations.find((s) => s.kind === 'medkit')!;
    p.x = medBench.x;
    p.y = medBench.y + 24;
    const buyMed = createNeutralInput(3);
    buyMed.interact = true;
    stepSimulation(state, { p1: buyMed });
    expect(p.utility).toBe('medkit');
    expect(p.utilityCount).toBe(1);
    expect(p.salvage).toBe(40 - ammoBench.cost - medBench.cost);
  });

  it('runs a 1-player solo headless simulation through Wave 1 cleanly', () => {
    const state = createGameState({
      seed: 101,
      players: [{ id: 'solo', name: 'LoneWolf' }],
    });

    let wavesCleared = 0;
    for (let t = 0; t < 2600; t++) {
      const inputs = computeBotInputs(state);
      const evs = stepSimulation(state, inputs);
      if (evs.some((e) => e.type === 'wave_clear')) wavesCleared += 1;
      if (t % 40 === 0) assertStateHealthy(state);
      if (wavesCleared >= 1) break;
    }

    assertStateHealthy(state);
    expect(wavesCleared).toBeGreaterThanOrEqual(1);
    expect(state.phase).not.toBe('gameover');
  });
});
