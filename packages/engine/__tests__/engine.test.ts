import { describe, expect, it } from 'vitest';
import {
  applyDamageToPlayer,
  BARRICADE_COST,
  circleIntersectsRect,
  computeBotInputs,
  createGameState,
  createNeutralInput,
  createWeaponSlot,
  DEFAULT_MAP,
  getMapById,
  MAPS,
  MARATHON_MAX_WAVE,
  MAX_ACTIVE_ENEMIES,
  PLAYER_MAX_HP,
  PLAYER_RADIUS,
  restoreCheckpoint,
  serializeCheckpoint,
  STANDARD_MAX_WAVE,
  stepSimulation,
  WEAPONS,
  type GameState,
  type MapDef,
  type MapId,
  type PlayerInput,
  type SimEvent,
} from '../src/index.js';

function assertStateHealthy(state: GameState): void {
  const map = getMapById(state.mapId);
  expect(Number.isFinite(state.phaseTimer)).toBe(true);
  expect(state.enemies.length).toBeLessThanOrEqual(MAX_ACTIVE_ENEMIES);

  for (const pid of state.playerOrder) {
    const p = state.players[pid];
    expect(Number.isFinite(p.x)).toBe(true);
    expect(Number.isFinite(p.y)).toBe(true);
    expect(Number.isFinite(p.hp)).toBe(true);
    expect(Number.isFinite(p.aimAngle)).toBe(true);
    expect(p.x).toBeGreaterThanOrEqual(PLAYER_RADIUS);
    expect(p.x).toBeLessThanOrEqual(map.width - PLAYER_RADIUS);
    expect(p.y).toBeGreaterThanOrEqual(PLAYER_RADIUS);
    expect(p.y).toBeLessThanOrEqual(map.height - PLAYER_RADIUS);
    if (p.status !== 'dead') {
      for (const wall of map.walls) {
        expect(circleIntersectsRect(p.x, p.y, PLAYER_RADIUS - 1, wall)).toBe(false);
      }
    }
  }

  for (const e of state.enemies) {
    expect(Number.isFinite(e.x)).toBe(true);
    expect(Number.isFinite(e.y)).toBe(true);
    expect(Number.isFinite(e.hp)).toBe(true);
    for (const wall of map.walls) {
      expect(circleIntersectsRect(e.x, e.y, e.radius - 1, wall)).toBe(false);
    }
  }
}

function assertMapInvariants(map: MapDef): void {
  // 1. All compound doorways >= 180
  for (const door of map.doorways) {
    const span = door.orientation === 'h' ? door.w : door.h;
    expect(span).toBeGreaterThanOrEqual(180);
  }

  // 2. Exterior street lanes >= 180
  const roads = map.zones.filter((z) => z.kind === 'road');
  expect(roads.length).toBeGreaterThanOrEqual(4);
  for (const r of roads) {
    expect(Math.min(r.w, r.h)).toBeGreaterThanOrEqual(180);
  }

  // 3. Indoor cover clearance >= 90 from every solid wall
  const cb = map.compoundBounds;
  const indoorCover = map.lowCover.filter(
    (c) => c.x >= cb.x && c.x + c.w <= cb.x + cb.w && c.y >= cb.y && c.y + c.h <= cb.y + cb.h
  );
  expect(indoorCover.length).toBeGreaterThanOrEqual(2);
  for (const cover of indoorCover) {
    for (const wall of map.walls) {
      const dx = Math.max(0, Math.max(wall.x - (cover.x + cover.w), cover.x - (wall.x + wall.w)));
      const dy = Math.max(0, Math.max(wall.y - (cover.y + cover.h), cover.y - (wall.y + wall.h)));
      expect(Math.hypot(dx, dy)).toBeGreaterThanOrEqual(90);
    }
  }

  // 4. Coarse grid BFS reachability from central spawn to every room wing, doorway, and loot crate
  const step = 40;
  const cols = Math.floor(map.width / step);
  const rows = Math.floor(map.height / step);
  const blocked = new Uint8Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const cx = c * step + step * 0.5;
      const cy = r * step + step * 0.5;
      for (const w of map.walls) {
        if (circleIntersectsRect(cx, cy, 14, w)) {
          blocked[r * cols + c] = 1;
          break;
        }
      }
    }
  }

  const visited = new Uint8Array(cols * rows);
  const startC = Math.floor(map.playerSpawns[0].x / step);
  const startR = Math.floor(map.playerSpawns[0].y / step);
  const queue: number[] = [startR * cols + startC];
  visited[startR * cols + startC] = 1;
  let head = 0;
  while (head < queue.length) {
    const idx = queue[head++];
    const r = Math.floor(idx / cols);
    const c = idx % cols;
    const neighbors = [
      [r - 1, c],
      [r + 1, c],
      [r, c - 1],
      [r, c + 1],
    ];
    for (const [nr, nc] of neighbors) {
      if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
      const nIdx = nr * cols + nc;
      if (visited[nIdx] || blocked[nIdx]) continue;
      visited[nIdx] = 1;
      queue.push(nIdx);
    }
  }

  const checkReachable = (x: number, y: number) => {
    const c = Math.floor(x / step);
    const r = Math.floor(y / step);
    expect(visited[r * cols + c]).toBe(1);
  };

  for (const sp of map.playerSpawns) checkReachable(sp.x, sp.y);
  for (const cr of map.containerSpawns) checkReachable(cr.x, cr.y);
  for (const st of map.supplyStations) checkReachable(st.x, st.y);
  for (const z of map.zones) {
    if (z.kind === 'outbuilding_floor' || z.kind === 'compound_floor') {
      checkReachable(z.x + z.w * 0.5, z.y + z.h * 0.5);
    }
  }
}

describe('CHOKEPOINT pure co-op engine', () => {
  it('enforces all geometry and reachability invariants on Safehouse and Precinct', () => {
    assertMapInvariants(MAPS.safehouse);
    assertMapInvariants(MAPS.precinct);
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
    p.x = 1440;
    p.y = 1400;
    state.enemies.push(
      { id: 'e1', kind: 'swarmer', x: 1540, y: 1400, vx: 0, vy: 0, angle: 0, hp: 50, maxHp: 50, radius: 14, speed: 0, attackCooldown: 5, slowTimer: 0 },
      { id: 'e2', kind: 'swarmer', x: 1620, y: 1400, vx: 0, vy: 0, angle: 0, hp: 50, maxHp: 50, radius: 14, speed: 0, attackCooldown: 5, slowTimer: 0 },
      { id: 'e3', kind: 'swarmer', x: 1700, y: 1400, vx: 0, vy: 0, angle: 0, hp: 50, maxHp: 50, radius: 14, speed: 0, attackCooldown: 5, slowTimer: 0 }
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
    p.utility = 'stim';
    p.utilityCount = 1;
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
      x: 1620,
      y: 1400,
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

    p.x = 1500;
    p.y = 1400;
    const frontShot = createNeutralInput(1);
    frontShot.aimAngle = 0;
    frontShot.fire = true;
    const evFront = stepSimulation(state, { p1: frontShot });
    expect(evFront.some((e) => e.type === 'shield_block')).toBe(true);
    const dmgFront = 200 - state.enemies[0].hp;
    expect(dmgFront).toBeLessThanOrEqual(Math.round(WEAPONS.ak47.damage * 0.35));

    // Flank from behind (player at x=1740 shooting left into Shielder's back)
    const hpBeforeFlank = state.enemies[0].hp;
    p.x = 1740;
    p.y = 1400;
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

    // 1. Wall-blocked LOS: player in west room, Marksman in central foyer separated by divider x=1380 (y:1024..1250)
    p.x = 1280;
    p.y = 1120;
    state.enemies.push({
      id: 'mk1',
      kind: 'marksman',
      x: 1520,
      y: 1120,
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
    p.x = 1460;
    p.y = 1400;
    state.enemies[0].x = 1720;
    state.enemies[0].y = 1400;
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

    // Clear remaining wave 10 enemies -> Standard Victory
    std.enemies = [];
    std.enemiesRemainingToSpawn = 0;
    const evVicStd = stepSimulation(std, { p1: createNeutralInput(2) });
    expect(std.phase).toBe('victory');
    expect(evVicStd.some((e) => e.type === 'victory' && e.mode === 'standard')).toBe(true);

    // Marathon Wave 15 -> Breacher -> Victory
    const mar = createGameState({
      seed: 1515,
      mapId: 'precinct',
      mode: 'marathon',
      players: [{ id: 'p1', name: 'Lead' }],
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
    const weaponCrate = state.containers.find((c) => c.kind === 'weapon')!;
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

    const press1 = createNeutralInput(1);
    press1.interact = true;
    expect(stepSimulation(state, { p1: press1 }).some((e) => e.type === 'barricade_built')).toBe(
      true
    );
    expect(northDoor.hp).toBeGreaterThan(0);

    stepSimulation(state, { p1: createNeutralInput(2) });
    const press2 = createNeutralInput(3);
    press2.interact = true;
    stepSimulation(state, { p1: press2 });
    expect(northDoor.hp).toBe(northDoor.maxHp);

    for (let t = 4; t <= 24; t++) {
      const moveNorth = createNeutralInput(t);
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

    let broken = false;
    for (let t = 30; t <= 160; t++) {
      const evs = stepSimulation(state, { p1: createNeutralInput(t) });
      if (evs.some((e) => e.type === 'barricade_broken')) {
        broken = true;
        break;
      }
    }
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
    state.players.p1.utility = 'stim';
    state.players.p1.utilityCount = 2;
    state.barricades[0].hp = 90;

    const restored = restoreCheckpoint(serializeCheckpoint(state));
    expect(restored.mapId).toBe('precinct');
    expect(restored.mode).toBe('marathon');
    expect(restored.targetWaves).toBe(MARATHON_MAX_WAVE);
    expect(restored.wave).toBe(7);
    expect(restored.players.p1.primary?.weaponId).toBe('m24');
    expect(restored.players.p1.utility).toBe('stim');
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
    p.utility = null;
    p.utilityCount = 0;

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
    expect(p.utility).toBe('medkit');
    expect(p.utilityCount).toBe(1);
  });

  for (const mapId of ['safehouse', 'precinct'] as MapId[]) {
    it(`runs 1-, 4-, and 6-player headless bot sims cleanly on ${mapId}`, () => {
      for (const count of [1, 4, 6]) {
        const players = Array.from({ length: count }, (_, i) => ({
          id: `p${i + 1}`,
          name: `Op${i + 1}`,
        }));
        const state = createGameState({ seed: 2026 + count * 17, mapId, players });
        const maxTicks = count === 1 ? 2400 : 2800;
        let wavesCleared = 0;
        let maxEnemies = 0;

        for (let t = 0; t < maxTicks; t++) {
          const inputs: Record<string, PlayerInput> = computeBotInputs(state);
          const evs = stepSimulation(state, inputs);
          if (state.enemies.length > maxEnemies) maxEnemies = state.enemies.length;
          if (evs.some((e) => e.type === 'wave_clear')) wavesCleared += 1;
          if (t % 50 === 0) assertStateHealthy(state);
          if (wavesCleared >= 1) break;
        }

        assertStateHealthy(state);
        expect(maxEnemies).toBeLessThanOrEqual(MAX_ACTIVE_ENEMIES);
        expect(wavesCleared).toBeGreaterThanOrEqual(1);
        expect(state.phase).not.toBe('gameover');
      }
    });
  }
});
