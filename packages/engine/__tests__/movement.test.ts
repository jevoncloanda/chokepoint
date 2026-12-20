import { describe, expect, it } from 'vitest';
import {
  applyPlayerLocomotion,
  circleIntersectsRect,
  COMPOUND_OFFSET,
  createGameState,
  createNeutralInput,
  DT,
  MAPS,
  PLAYER_RADIUS,
  playerMoveSpeed,
  stepSimulation,
  type LocomotionBody,
  type MapDef,
  type MapId,
} from '../src/index.js';

function body(x: number, y: number): LocomotionBody {
  return { x, y, vx: 0, vy: 0, dashTimer: 0, dashCooldown: 0, dashDirX: 0, dashDirY: 0 };
}

function expectClear(map: MapDef, b: LocomotionBody): void {
  expect(Number.isFinite(b.x) && Number.isFinite(b.y)).toBe(true);
  expect(Number.isFinite(b.vx) && Number.isFinite(b.vy)).toBe(true);
  for (const w of map.walls) {
    expect(circleIntersectsRect(b.x, b.y, PLAYER_RADIUS - 0.5, w),
      `${map.id} actor (${b.x}, ${b.y}) overlaps ${JSON.stringify(w)}`).toBe(false);
  }
  for (const c of map.lowCover) {
    expect(circleIntersectsRect(b.x, b.y, PLAYER_RADIUS - 0.5, c)).toBe(false);
  }
}

function run(
  map: MapDef,
  b: LocomotionBody,
  mx: number,
  my: number,
  ticks: number,
  dashEvery = 0
): void {
  const speed = playerMoveSpeed('alive', 'glock17', 0);
  const mag = Math.hypot(mx, my);
  const nx = mag > 1 ? mx / mag : mx;
  const ny = mag > 1 ? my / mag : my;
  for (let t = 0; t < ticks; t++) {
    b.dashTimer = Math.max(0, b.dashTimer - DT);
    b.dashCooldown = Math.max(0, b.dashCooldown - DT);
    const dash = dashEvery > 0 && t % dashEvery === 0;
    applyPlayerLocomotion(b, nx, ny, dash, Math.atan2(ny, nx), 'alive', speed, map, []);
    expectClear(map, b);
  }
}

describe('smooth locomotion & wall sliding', () => {
  it('accelerates to top speed within a few ticks and stops crisply', () => {
    const map = MAPS.safehouse;
    const b = body(1600 + COMPOUND_OFFSET.x, 1300 + COMPOUND_OFFSET.y);
    const speed = playerMoveSpeed('alive', 'glock17', 0);
    applyPlayerLocomotion(b, 1, 0, false, 0, 'alive', speed, map, []);
    expect(b.vx).toBeGreaterThan(speed * 0.7);
    applyPlayerLocomotion(b, 1, 0, false, 0, 'alive', speed, map, []);
    applyPlayerLocomotion(b, 1, 0, false, 0, 'alive', speed, map, []);
    expect(b.vx).toBeGreaterThan(speed * 0.95);
    expect(b.vx).toBeLessThanOrEqual(speed + 1e-9);
    for (let i = 0; i < 4; i++) applyPlayerLocomotion(b, 0, 0, false, 0, 'alive', speed, map, []);
    expect(b.vx).toBe(0);
    expect(b.vy).toBe(0);
  });

  it('slides along a wall when pushing diagonally into it instead of sticking', () => {
    const map = MAPS.safehouse;
    // Just inside the safehouse north wall (y 1000..1024), west room. Push up-right.
    const b = body(1200 + COMPOUND_OFFSET.x, 1024 + COMPOUND_OFFSET.y + PLAYER_RADIUS + 2);
    const x0 = b.x;
    run(map, b, 0.7071, -0.7071, 10);
    // Kept most of the parallel component (~170 u/s * 0.5 s ≈ 85).
    expect(b.x - x0).toBeGreaterThan(60);
    expect(b.y).toBeGreaterThanOrEqual(1024 + COMPOUND_OFFSET.y + PLAYER_RADIUS - 0.5);
  });

  it('glides past a door jamb corner when entering a doorway slightly off-centre', () => {
    const map = MAPS.safehouse;
    const door = map.doorways.find((d) => d.id === 'door_n')!;
    // Start outside, aligned so the circle clips the west jamb corner of the single door.
    const b = body(door.x + PLAYER_RADIUS - 6, door.y - 60);
    run(map, b, 0, 1, 30);
    // Ended up inside the compound (south of the wall) rather than trapped on the corner.
    expect(b.y).toBeGreaterThan(door.y + 60);
  });

  it('never traps, tunnels or NaNs while dashing into geometry on all three maps', () => {
    const dirs = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [1, 1],
      [-1, 1],
      [1, -1],
      [-1, -1],
    ];
    for (const id of ['safehouse', 'precinct', 'clinic'] as MapId[]) {
      const map = MAPS[id];
      for (const sp of map.playerSpawns) {
        for (const [dx, dy] of dirs) {
          const b = body(sp.x, sp.y);
          run(map, b, dx, dy, 120, 7);
        }
      }
    }
  });

  it('sanitises non-finite input in the full sim', () => {
    const state = createGameState({ seed: 7, mapId: 'safehouse', players: [{ id: 'a', name: 'A' }] });
    const inp = createNeutralInput(1);
    inp.moveX = Number.NaN;
    inp.moveY = Number.POSITIVE_INFINITY;
    for (let i = 0; i < 20; i++) stepSimulation(state, { a: { ...inp, seq: i + 1 } });
    const p = state.players.a;
    expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
    expect(Number.isFinite(p.vx) && Number.isFinite(p.vy)).toBe(true);
  });
});
