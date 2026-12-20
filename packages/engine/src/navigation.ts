import { rayCircleT, rayRectT } from './map.js';
import type { MapDef, Rect } from './types.js';

const CELL = 32;
const MAX_FIELDS = 24;
type Point = { x: number; y: number };

interface NavigationGrid {
  cols: number;
  rows: number;
  blocked: Uint8Array;
  obstacles: Rect[];
  fields: Map<number, Int16Array>;
  queue: Int16Array;
}

const grids = new WeakMap<MapDef, Map<number, NavigationGrid>>();

function gridFor(map: MapDef, radius: number): NavigationGrid {
  let mapGrids = grids.get(map);
  if (!mapGrids) grids.set(map, mapGrids = new Map());
  const existing = mapGrids.get(radius);
  if (existing) return existing;

  const cols = Math.floor(map.width / CELL);
  const rows = Math.floor(map.height / CELL);
  const obstacles = [...map.walls, ...map.windows, ...map.lowCover];
  const blocked = new Uint8Array(cols * rows);
  for (let row = 0; row < rows; row++) {
    const y = row * CELL + CELL / 2;
    for (let col = 0; col < cols; col++) {
      const x = col * CELL + CELL / 2;
      if (x < radius + 4 || x > map.width - radius - 4 || y < radius + 4 || y > map.height - radius - 4 ||
          obstacles.some((r) => x >= r.x - radius && x <= r.x + r.w + radius &&
                                y >= r.y - radius && y <= r.y + r.h + radius)) {
        blocked[row * cols + col] = 1;
      }
    }
  }

  const grid = { cols, rows, blocked, obstacles, fields: new Map<number, Int16Array>(), queue: new Int16Array(blocked.length) };
  mapGrids.set(radius, grid);
  return grid;
}

function cellCenter(index: number, cols: number): Point {
  return { x: (index % cols + 0.5) * CELL, y: (Math.floor(index / cols) + 0.5) * CELL };
}

/** Sweep an actor's circle against the rectangle's straight sides and rounded corners. */
function canTravel(from: Point, to: Point, radius: number, obstacles: readonly Rect[]): boolean {
  const left = Math.min(from.x, to.x) - radius;
  const right = Math.max(from.x, to.x) + radius;
  const top = Math.min(from.y, to.y) - radius;
  const bottom = Math.max(from.y, to.y) + radius;
  for (const r of obstacles) {
    const endX = r.x + r.w;
    const endY = r.y + r.h;
    if (r.x > right || endX < left || r.y > bottom || endY < top) continue;
    if (rayRectT(from.x, from.y, to.x, to.y, { x: r.x - radius, y: r.y, w: r.w + radius * 2, h: r.h }) !== null ||
        rayRectT(from.x, from.y, to.x, to.y, { x: r.x, y: r.y - radius, w: r.w, h: r.h + radius * 2 }) !== null) {
      return false;
    }
    for (const x of [r.x, endX]) {
      for (const y of [r.y, endY]) {
        if (rayCircleT(from.x, from.y, to.x, to.y, x, y, radius) !== null) return false;
      }
    }
  }
  return true;
}

function nearestCell(grid: NavigationGrid, point: Point, clearance: number): number {
  const col = Math.floor(point.x / CELL);
  const row = Math.floor(point.y / CELL);
  let best = -1;
  let bestDistance = Infinity;
  for (let y = Math.max(0, row - 2); y <= Math.min(grid.rows - 1, row + 2); y++) {
    for (let x = Math.max(0, col - 2); x <= Math.min(grid.cols - 1, col + 2); x++) {
      const i = y * grid.cols + x;
      if (grid.blocked[i]) continue;
      const center = cellCenter(i, grid.cols);
      const distance = (point.x - center.x) ** 2 + (point.y - center.y) ** 2;
      if (distance < bestDistance && canTravel(point, center, clearance, grid.obstacles)) {
        best = i;
        bestDistance = distance;
      }
    }
  }
  return best;
}

/** All agents going to the same cell share one reverse breadth-first search. */
function routeField(grid: NavigationGrid, goal: number): Int16Array {
  const cached = grid.fields.get(goal);
  if (cached) return cached;

  let next: Int16Array;
  if (grid.fields.size >= MAX_FIELDS) {
    const oldest = grid.fields.keys().next().value!;
    next = grid.fields.get(oldest)!;
    grid.fields.delete(oldest);
  } else {
    next = new Int16Array(grid.blocked.length);
  }
  next.fill(-1);
  const queue = grid.queue;
  queue[0] = goal;
  next[goal] = goal;
  let tail = 1;
  for (let head = 0; head < tail; head++) {
    const i = queue[head];
    const col = i % grid.cols;
    // Cardinal links between clear cells cannot span an expanded obstacle on either map.
    for (let dir = 0; dir < 4; dir++) {
      if ((dir === 0 && col === 0) || (dir === 1 && col === grid.cols - 1)) continue;
      const n = dir === 0 ? i - 1 : dir === 1 ? i + 1 : dir === 2 ? i - grid.cols : i + grid.cols;
      if (n < 0 || n >= next.length || grid.blocked[n] || next[n] !== -1) continue;
      next[n] = i;
      queue[tail++] = n;
    }
  }

  grid.fields.set(goal, next);
  return next;
}

export function navigationWaypoint(map: MapDef, from: Point, to: Point, radius: number): Point {
  // Leave a little extra room at corners. Use the true approach clearance near walls.
  const grid = gridFor(map, radius > 22 ? 32 : 24);
  const clearance = radius - 0.5;
  if (canTravel(from, to, clearance, grid.obstacles)) return to;

  const goal = nearestCell(grid, to, Math.min(clearance, 12));
  const start = nearestCell(grid, from, clearance);
  if (goal < 0 || start < 0) return to;
  const field = routeField(grid, goal);
  let cell = start;
  let waypoint = cellCenter(cell, grid.cols);
  for (let i = 0; i < 8; i++) {
    const next = field[cell];
    if (next < 0 || next === cell) break;
    const candidate = cellCenter(next, grid.cols);
    if (!canTravel(from, candidate, clearance, grid.obstacles)) break;
    cell = next;
    waypoint = candidate;
  }
  return waypoint;
}
