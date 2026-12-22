import { WEAPONS } from './combat.js';
import { clamp, resolveEntityCollisions } from './map.js';
import {
  DASH_COOLDOWN_SEC,
  DASH_DURATION_SEC,
  DASH_SPEED,
  DT,
  PLAYER_DOWNED_SPEED,
  PLAYER_RADIUS,
  PLAYER_SPEED,
  type DoorwayBarricadeState,
  type InteriorDoorState,
  type MapDef,
  type PlayerStatus,
  type WeaponId,
} from './types.js';

/**
 * Per-tick velocity blend toward the target velocity (fixed constants, no Math.exp, so the
 * host sim and client prediction agree bit-for-bit). At 20 Hz the player reaches ~95% of
 * top speed in 2 ticks and stops within 2 ticks: snappy, with no ice-skating.
 */
export const PLAYER_ACCEL_BLEND = 0.78;
export const PLAYER_DECEL_BLEND = 0.84;
/** Max displacement per collision sub-step; keeps dash from tunnelling through 24-unit walls. */
const MOVE_SUBSTEP = PLAYER_RADIUS * 0.5;

/** The subset of PlayerState that locomotion reads and writes (also used by client prediction). */
export interface LocomotionBody {
  x: number;
  y: number;
  vx: number;
  vy: number;
  dashTimer: number;
  dashCooldown: number;
  dashDirX: number;
  dashDirY: number;
}

export function playerMoveSpeed(status: PlayerStatus, weaponId: WeaponId, stimTimer: number, firing = false): number {
  if (status === 'downed') return PLAYER_DOWNED_SPEED;
  const def = WEAPONS[weaponId];
  const weaponWeight = firing && def.firingMoveSpeedMul !== undefined ? def.firingMoveSpeedMul : def.moveSpeedMul;
  const stimMul = stimTimer > 0 ? 1.32 : 1.0;
  return PLAYER_SPEED * weaponWeight * stimMul;
}

/**
 * Moves a circle by (dx, dy) with axis-separated sub-steps. Each axis is resolved on its own,
 * so pushing diagonally into a wall keeps the parallel component (wall sliding), and the
 * closest-point circle-vs-rect push rounds off rectangle corners (corner bevel) so players
 * glide around door jambs, cars and counters instead of snagging.
 */
export function moveCircleWithSlide(
  pos: { x: number; y: number },
  dx: number,
  dy: number,
  radius: number,
  map: MapDef,
  barricades: readonly DoorwayBarricadeState[],
  blockedBySandbags: boolean,
  interiorDoors?: readonly InteriorDoorState[],
): void {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
  const dist = Math.max(Math.abs(dx), Math.abs(dy));
  const steps = Math.max(1, Math.ceil(dist / MOVE_SUBSTEP));
  const sx = dx / steps;
  const sy = dy / steps;
  for (let i = 0; i < steps; i++) {
    const startX = pos.x;
    const startY = pos.y;
    if (sx !== 0) {
      pos.x += sx;
      resolveEntityCollisions(pos, radius, map, barricades, blockedBySandbags, interiorDoors);
    }
    if (sy !== 0) {
      pos.y += sy;
      resolveEntityCollisions(pos, radius, map, barricades, blockedBySandbags, interiorDoors);
    }
    if (!Number.isFinite(pos.x) || !Number.isFinite(pos.y)) {
      pos.x = startX;
      pos.y = startY;
      return;
    }
  }
}

/**
 * One fixed-timestep locomotion update shared by `stepSimulation` and client-side prediction.
 * `mx`/`my` must already be clamped to the unit disc. Timers must already be decremented.
 * Returns true when a dash started this tick.
 */
export function applyPlayerLocomotion(
  body: LocomotionBody,
  mx: number,
  my: number,
  justDash: boolean,
  aimAngle: number,
  status: PlayerStatus,
  maxSpeed: number,
  map: MapDef,
  barricades: readonly DoorwayBarricadeState[],
  interiorDoors?: readonly InteriorDoorState[],
): boolean {
  let dashStarted = false;
  const mag = Math.hypot(mx, my);
  if (justDash && status === 'alive' && body.dashCooldown <= 0) {
    body.dashTimer = DASH_DURATION_SEC;
    body.dashCooldown = DASH_COOLDOWN_SEC;
    if (mag > 0.1) {
      body.dashDirX = mx / mag;
      body.dashDirY = my / mag;
    } else {
      body.dashDirX = Math.cos(aimAngle);
      body.dashDirY = Math.sin(aimAngle);
    }
    dashStarted = true;
  }

  if (body.dashTimer > 0 && status === 'alive') {
    body.vx = body.dashDirX * DASH_SPEED;
    body.vy = body.dashDirY * DASH_SPEED;
  } else {
    const tx = mx * maxSpeed;
    const ty = my * maxSpeed;
    const blend = mag > 0.01 ? PLAYER_ACCEL_BLEND : PLAYER_DECEL_BLEND;
    body.vx += (tx - body.vx) * blend;
    body.vy += (ty - body.vy) * blend;
    // Never exceed the current top speed (e.g. right after a dash or when stim ends).
    const sp = Math.hypot(body.vx, body.vy);
    if (sp > maxSpeed && sp > 0) {
      body.vx = (body.vx / sp) * maxSpeed;
      body.vy = (body.vy / sp) * maxSpeed;
    }
    if (mag <= 0.01 && sp < 4) {
      body.vx = 0;
      body.vy = 0;
    }
  }
  if (!Number.isFinite(body.vx) || !Number.isFinite(body.vy)) {
    body.vx = 0;
    body.vy = 0;
  }

  const pos = { x: body.x, y: body.y };
  moveCircleWithSlide(pos, body.vx * DT, body.vy * DT, PLAYER_RADIUS, map, barricades, false, interiorDoors);
  // Kill velocity into walls so releasing a key against a wall doesn't "stick" then lurch.
  const movedX = pos.x - body.x;
  const movedY = pos.y - body.y;
  if (Math.abs(movedX) < Math.abs(body.vx * DT) * 0.25) body.vx *= 0.25;
  if (Math.abs(movedY) < Math.abs(body.vy * DT) * 0.25) body.vy *= 0.25;
  body.x = clamp(pos.x, PLAYER_RADIUS + 4, map.width - PLAYER_RADIUS - 4);
  body.y = clamp(pos.y, PLAYER_RADIUS + 4, map.height - PLAYER_RADIUS - 4);
  return dashStarted;
}
