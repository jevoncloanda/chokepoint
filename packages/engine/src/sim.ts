import {
  computeSpawnInterval,
  computeWaveEnemyTotal,
  getBossKindForWave,
  spawnSpecificEnemy,
  spawnWaveEnemy,
  updateEnemies,
} from './ai.js';
import {
  applyDamageToPlayer,
  createWeaponSlot,
  fireWeapon,
  getActiveWeaponSlot,
  startReload,
  triggerExplosion,
  updateReload,
  usePlayerUtility,
  WEAPONS,
} from './combat.js';
import { processPlayerInteract, updateBarbedWire } from './fortify.js';
import { processAutoPickups, spawnContainersForPrep } from './loot.js';
import {
  clamp,
  createInitialBarricades,
  createInitialTraps,
  distSq,
  getMapById,
  isInsideCompound,
  raycastWalls,
  resolveEntityCollisions,
} from './map.js';
import { createRng, Rng } from './rng.js';
import {
  CheckpointData,
  DASH_COOLDOWN_SEC,
  DASH_DURATION_SEC,
  DASH_SPEED,
  DT,
  GameMode,
  GameState,
  MapDef,
  MapId,
  MARATHON_MAX_WAVE,
  MAX_PLAYERS,
  PLAYER_DOWNED_SPEED,
  PLAYER_MAX_HP,
  PLAYER_RADIUS,
  PLAYER_SPEED,
  PlayerInput,
  PlayerState,
  PREP_DURATION_SEC,
  SimEvent,
  Snapshot,
  STANDARD_MAX_WAVE,
} from './types.js';

export interface CreateGameOptions {
  seed?: number;
  players: Array<{ id: string; name: string }>;
  mapId?: MapId;
  mode?: GameMode;
  map?: MapDef;
  friendlyFire?: boolean;
}

export function createPlayerState(
  id: string,
  name: string,
  index: number,
  map: MapDef
): PlayerState {
  const spawn = map.playerSpawns[index % map.playerSpawns.length];
  return {
    id,
    name: name.trim().slice(0, 18) || `Op ${index + 1}`,
    colorIndex: index % MAX_PLAYERS,
    x: spawn.x,
    y: spawn.y,
    vx: 0,
    vy: 0,
    aimAngle: -Math.PI / 2,
    hp: PLAYER_MAX_HP,
    maxHp: PLAYER_MAX_HP,
    status: 'alive',
    bleedoutTimer: 0,
    reviveProgress: 0,
    reviverId: null,
    activeSlot: 'sidearm',
    primary: null,
    sidearm: createWeaponSlot('glock17'),
    utility: 'medkit',
    utilityCount: 1,
    ammo: 30,
    salvage: 30,
    fireCooldown: 0,
    reloadTimer: 0,
    stimTimer: 0,
    dashTimer: 0,
    dashCooldown: 0,
    dashDirX: 0,
    dashDirY: 0,
    interactProgress: 0,
    interactTargetId: null,
    interactTargetKind: null,
    ready: false,
    lastProcessedSeq: 0,
    kills: 0,
    prevSwap: false,
    prevUseUtility: false,
    prevReady: false,
    prevDash: false,
    prevInteract: false,
  };
}

export function createGameState(options: CreateGameOptions): GameState {
  const map = options.map ?? getMapById(options.mapId);
  const mapId: MapId = options.mapId ?? map.id;
  const mode: GameMode = options.mode ?? 'standard';
  const targetWaves = mode === 'marathon' ? MARATHON_MAX_WAVE : STANDARD_MAX_WAVE;
  const seed = (options.seed ?? 1337) >>> 0;
  const rng = createRng(seed);

  const players: Record<string, PlayerState> = {};
  const playerOrder: string[] = [];

  const list = options.players.slice(0, MAX_PLAYERS);
  for (let i = 0; i < list.length; i++) {
    const p = createPlayerState(list[i].id, list[i].name, i, map);
    players[p.id] = p;
    playerOrder.push(p.id);
  }

  const state: GameState = {
    seed,
    rngState: rng.getState(),
    mapId,
    mode,
    targetWaves,
    tick: 0,
    phase: 'prep',
    wave: 1,
    phaseTimer: PREP_DURATION_SEC,
    enemiesRemainingToSpawn: 0,
    spawnTimer: 0,
    nextEntitySeq: 1,
    friendlyFire: options.friendlyFire ?? false,
    players,
    playerOrder,
    enemies: [],
    projectiles: [],
    barricades: createInitialBarricades(map),
    traps: createInitialTraps(map),
    containers: [],
    drops: [],
    totalKills: 0,
  };

  spawnContainersForPrep(state, map);
  return state;
}

export function addPlayerToState(
  state: GameState,
  id: string,
  name: string,
  map?: MapDef
): PlayerState | null {
  if (state.players[id]) return state.players[id];
  if (state.playerOrder.length >= MAX_PLAYERS) return null;
  const resolvedMap = map ?? getMapById(state.mapId);
  const idx = state.playerOrder.length;
  const player = createPlayerState(id, name, idx, resolvedMap);
  state.players[id] = player;
  state.playerOrder.push(id);
  return player;
}

export function removePlayerFromState(state: GameState, id: string): void {
  if (!state.players[id]) return;
  delete state.players[id];
  state.playerOrder = state.playerOrder.filter((pid) => pid !== id);
}

function sanitizeFinite(val: number, fallback = 0): number {
  return Number.isFinite(val) ? val : fallback;
}

function updateProjectiles(
  state: GameState,
  map: MapDef,
  dt: number,
  events: SimEvent[]
): void {
  for (let i = state.projectiles.length - 1; i >= 0; i--) {
    const proj = state.projectiles[i];
    const nextX = proj.x + proj.vx * dt;
    const nextY = proj.y + proj.vy * dt;
    proj.ttl -= dt;

    const wallHit = raycastWalls(proj.x, proj.y, nextX, nextY, map);
    if (wallHit.hit || proj.ttl <= 0) {
      const hitX = wallHit.hit ? wallHit.x : nextX;
      const hitY = wallHit.hit ? wallHit.y : nextY;
      state.projectiles.splice(i, 1);
      if (proj.kind === 'frag') {
        triggerExplosion(state, hitX, hitY, 165, proj.damage, proj.ownerId, events, false);
      }
      continue;
    }

    proj.x = nextX;
    proj.y = nextY;

    if (proj.kind === 'acid' || proj.kind === 'jugg_round') {
      let consumed = false;
      for (const pid of state.playerOrder) {
        const p = state.players[pid];
        if (!p || p.status === 'dead') continue;
        const r = proj.radius + PLAYER_RADIUS;
        if (distSq(proj.x, proj.y, p.x, p.y) <= r * r) {
          applyDamageToPlayer(p, proj.damage, events);
          consumed = true;
          break;
        }
      }
      if (consumed) {
        state.projectiles.splice(i, 1);
      }
    }
  }
}

function startWavePhase(state: GameState, map: MapDef, rng: Rng, events: SimEvent[]): void {
  state.phase = 'wave';
  state.phaseTimer = 0;
  const total = computeWaveEnemyTotal(state.wave, state.playerOrder.length);
  const bossKind = getBossKindForWave(state.wave);

  state.enemiesRemainingToSpawn = total;
  state.spawnTimer = 0.25;
  for (const pid of state.playerOrder) {
    const p = state.players[pid];
    if (p) p.ready = false;
  }

  if (bossKind) {
    spawnSpecificEnemy(state, bossKind, map, rng);
  }

  events.push({
    type: 'wave_start',
    wave: state.wave,
    totalEnemies: total + (bossKind ? 1 : 0),
    bossKind: bossKind ?? undefined,
  });
}

function transitionToNextPrep(
  state: GameState,
  map: MapDef,
  events: SimEvent[]
): void {
  const clearedWave = state.wave;
  events.push({ type: 'wave_clear', wave: clearedWave });

  if (clearedWave >= state.targetWaves) {
    state.phase = 'victory';
    state.enemiesRemainingToSpawn = 0;
    state.projectiles = [];
    events.push({ type: 'victory', wave: clearedWave, mode: state.mode });
    return;
  }

  state.wave += 1;
  state.phase = 'prep';
  state.phaseTimer = PREP_DURATION_SEC;
  state.enemiesRemainingToSpawn = 0;
  state.projectiles = [];
  state.drops = [];

  spawnContainersForPrep(state, map);

  for (let i = 0; i < state.playerOrder.length; i++) {
    const p = state.players[state.playerOrder[i]];
    if (!p) continue;
    p.ready = false;
    p.bleedoutTimer = 0;
    p.reviveProgress = 0;
    p.reviverId = null;
    p.salvage += 15;

    if (p.status === 'downed') {
      p.status = 'alive';
      p.hp = Math.max(p.hp, Math.round(PLAYER_MAX_HP * 0.5));
    } else if (p.status === 'dead') {
      const sp = map.playerSpawns[i % map.playerSpawns.length];
      p.status = 'alive';
      p.hp = Math.round(PLAYER_MAX_HP * 0.5);
      p.x = sp.x;
      p.y = sp.y;
      p.vx = 0;
      p.vy = 0;
    }
  }
}

/**
 * Deterministic fixed-timestep (20 Hz, DT = 1/20) co-op simulation step.
 */
export function stepSimulation(
  state: GameState,
  inputsByPlayer: Record<string, PlayerInput | undefined>,
  map?: MapDef
): SimEvent[] {
  const events: SimEvent[] = [];
  if (state.phase === 'gameover' || state.phase === 'victory') return events;

  const resolvedMap = map ?? getMapById(state.mapId);
  const rng = createRng(state.rngState);
  state.tick += 1;

  // 1. Update each player
  for (const pid of state.playerOrder) {
    const p = state.players[pid];
    if (!p) continue;
    const raw = inputsByPlayer[pid];

    const moveX = raw ? clamp(sanitizeFinite(raw.moveX, 0), -1, 1) : 0;
    const moveY = raw ? clamp(sanitizeFinite(raw.moveY, 0), -1, 1) : 0;
    const aimAngle = raw ? sanitizeFinite(raw.aimAngle, p.aimAngle) : p.aimAngle;
    const fire = raw ? Boolean(raw.fire) : false;
    const reload = raw ? Boolean(raw.reload) : false;
    const interact = raw ? Boolean(raw.interact) : false;
    const dash = raw ? Boolean(raw.dash) : false;
    const swap = raw ? Boolean(raw.swap) : false;
    const useUtility = raw ? Boolean(raw.useUtility) : false;
    const ready = raw ? Boolean(raw.ready) : false;

    if (raw && Number.isFinite(raw.seq) && raw.seq > p.lastProcessedSeq) {
      p.lastProcessedSeq = raw.seq;
    }

    p.aimAngle = aimAngle;

    if (p.fireCooldown > 0) p.fireCooldown = Math.max(0, p.fireCooldown - DT);
    if (p.dashCooldown > 0) p.dashCooldown = Math.max(0, p.dashCooldown - DT);
    if (p.dashTimer > 0) p.dashTimer = Math.max(0, p.dashTimer - DT);
    if (p.stimTimer > 0) p.stimTimer = Math.max(0, p.stimTimer - DT);

    if (p.status === 'dead') {
      p.vx = 0;
      p.vy = 0;
      p.prevSwap = swap;
      p.prevUseUtility = useUtility;
      p.prevReady = ready;
      p.prevDash = dash;
      p.prevInteract = interact;
      continue;
    }

    if (p.status === 'downed') {
      if (!p.reviverId) {
        p.bleedoutTimer = Math.max(0, p.bleedoutTimer - DT);
      }
      if (p.bleedoutTimer <= 0) {
        p.status = 'dead';
        p.hp = 0;
        p.vx = 0;
        p.vy = 0;
        events.push({ type: 'player_dead', playerId: p.id, x: p.x, y: p.y });
        continue;
      }
    }

    const justSwap = swap && !p.prevSwap;
    const justUseUtility = useUtility && !p.prevUseUtility;
    const justReady = ready && !p.prevReady;
    const justDash = dash && !p.prevDash;
    const justInteract = interact && !p.prevInteract;

    p.prevSwap = swap;
    p.prevUseUtility = useUtility;
    p.prevReady = ready;
    p.prevDash = dash;
    p.prevInteract = interact;

    if (justSwap && p.status === 'alive' && p.primary) {
      p.activeSlot = p.activeSlot === 'primary' ? 'sidearm' : 'primary';
      p.reloadTimer = 0;
    }

    if (justUseUtility && p.status === 'alive') {
      usePlayerUtility(state, p, events);
    }

    if (justReady && state.phase === 'prep' && p.status === 'alive') {
      p.ready = !p.ready;
    }

    let mx = moveX;
    let my = moveY;
    const mag = Math.hypot(mx, my);
    if (mag > 1) {
      mx /= mag;
      my /= mag;
    }

    if (justDash && p.status === 'alive' && p.dashCooldown <= 0) {
      p.dashTimer = DASH_DURATION_SEC;
      p.dashCooldown = DASH_COOLDOWN_SEC;
      if (mag > 0.1) {
        p.dashDirX = mx;
        p.dashDirY = my;
      } else {
        p.dashDirX = Math.cos(p.aimAngle);
        p.dashDirY = Math.sin(p.aimAngle);
      }
      events.push({ type: 'dash', playerId: p.id, x: p.x, y: p.y });
    }

    if (p.dashTimer > 0 && p.status === 'alive') {
      p.vx = p.dashDirX * DASH_SPEED;
      p.vy = p.dashDirY * DASH_SPEED;
    } else if (p.status === 'downed') {
      p.vx = mx * PLAYER_DOWNED_SPEED;
      p.vy = my * PLAYER_DOWNED_SPEED;
    } else {
      const weaponWeight = WEAPONS[getActiveWeaponSlot(p).weaponId].moveSpeedMul;
      const stimMul = p.stimTimer > 0 ? 1.32 : 1.0;
      const speed = PLAYER_SPEED * weaponWeight * stimMul;
      p.vx = mx * speed;
      p.vy = my * speed;
    }

    const pos = { x: p.x + p.vx * DT, y: p.y + p.vy * DT };
    resolveEntityCollisions(pos, PLAYER_RADIUS, resolvedMap, state.barricades, false);
    p.x = pos.x;
    p.y = pos.y;

    processAutoPickups(state, p, events);
    processPlayerInteract(state, p, interact, justInteract, resolvedMap, DT, rng, events);

    updateReload(p, DT, events);
    if (reload) {
      startReload(p, events);
    }
    if (fire && p.interactTargetKind === null) {
      fireWeapon(state, p, resolvedMap, rng, events);
    }
  }

  // 2. Update projectiles & barbed wire
  updateProjectiles(state, resolvedMap, DT, events);
  updateBarbedWire(state, DT, events);

  // 3. Phase logic
  if (state.phase === 'prep') {
    state.phaseTimer = Math.max(0, state.phaseTimer - DT);

    let livingCount = 0;
    let readyInsideCount = 0;
    for (const pid of state.playerOrder) {
      const p = state.players[pid];
      if (!p || p.status !== 'alive') continue;
      livingCount += 1;
      if (p.ready && isInsideCompound(p.x, p.y, resolvedMap)) {
        readyInsideCount += 1;
      }
    }

    if (state.phaseTimer <= 0 || (livingCount > 0 && readyInsideCount === livingCount)) {
      startWavePhase(state, resolvedMap, rng, events);
    }
  } else if (state.phase === 'wave') {
    if (state.enemiesRemainingToSpawn > 0) {
      state.spawnTimer -= DT;
      if (state.spawnTimer <= 0) {
        spawnWaveEnemy(state, resolvedMap, rng);
        state.spawnTimer = computeSpawnInterval(state.wave, state.playerOrder.length);
      }
    }

    updateEnemies(state, resolvedMap, DT, events);

    let aliveCount = 0;
    let downedCount = 0;
    for (const pid of state.playerOrder) {
      const p = state.players[pid];
      if (!p) continue;
      if (p.status === 'alive') aliveCount += 1;
      else if (p.status === 'downed') downedCount += 1;
    }

    if (state.playerOrder.length > 0 && aliveCount === 0 && downedCount === 0) {
      state.phase = 'gameover';
      events.push({ type: 'game_over', wave: state.wave });
    } else if (state.enemiesRemainingToSpawn <= 0 && state.enemies.length === 0) {
      transitionToNextPrep(state, resolvedMap, events);
    }
  }

  state.rngState = rng.getState();
  return events;
}

export function createSnapshot(state: GameState): Snapshot {
  return {
    tick: state.tick,
    mapId: state.mapId,
    mode: state.mode,
    targetWaves: state.targetWaves,
    phase: state.phase,
    wave: state.wave,
    phaseTimer: Math.round(state.phaseTimer * 10) / 10,
    enemiesRemaining: state.enemies.length + state.enemiesRemainingToSpawn,
    totalKills: state.totalKills,
    players: state.playerOrder
      .map((id) => state.players[id])
      .filter((p): p is PlayerState => Boolean(p))
      .map((p) => ({
        ...p,
        primary: p.primary ? { ...p.primary } : null,
        sidearm: { ...p.sidearm },
      })),
    enemies: state.enemies.map((e) => ({ ...e })),
    projectiles: state.projectiles.map((pr) => ({ ...pr })),
    barricades: state.barricades.map((b) => ({ ...b })),
    traps: state.traps.map((t) => ({ ...t })),
    containers: state.containers.map((c) => ({ ...c })),
    drops: state.drops.map((d) => ({ ...d })),
  };
}

export function serializeCheckpoint(state: GameState): string {
  const data: CheckpointData = {
    version: 1,
    seed: state.seed,
    rngState: state.rngState,
    mapId: state.mapId,
    mode: state.mode,
    wave: state.wave,
    totalKills: state.totalKills,
    players: state.playerOrder
      .map((id) => state.players[id])
      .filter((p): p is PlayerState => Boolean(p))
      .map((p) => ({
        id: p.id,
        name: p.name,
        colorIndex: p.colorIndex,
        primary: p.primary ? { ...p.primary } : null,
        sidearm: { ...p.sidearm },
        utility: p.utility,
        utilityCount: p.utilityCount,
        ammo: p.ammo,
        salvage: p.salvage,
        kills: p.kills,
      })),
    barricades: state.barricades.map((b) => ({ id: b.id, hp: b.hp })),
    traps: state.traps.map((t) => ({ id: t.id, built: t.built, hp: t.hp })),
  };
  return JSON.stringify(data);
}

export function restoreCheckpoint(
  raw: string | CheckpointData,
  map?: MapDef
): GameState {
  const data: CheckpointData = typeof raw === 'string' ? (JSON.parse(raw) as CheckpointData) : raw;
  if (!data || data.version !== 1 || !Array.isArray(data.players) || data.players.length === 0) {
    throw new Error('Invalid checkpoint payload');
  }

  const mapId: MapId = data.mapId === 'precinct' ? 'precinct' : 'safehouse';
  const mode: GameMode = data.mode === 'marathon' ? 'marathon' : 'standard';
  const resolvedMap = map ?? getMapById(mapId);

  const state = createGameState({
    seed: data.seed,
    mapId,
    mode,
    players: data.players.map((p) => ({ id: p.id, name: p.name })),
    map: resolvedMap,
  });

  state.rngState = data.rngState >>> 0;
  state.wave = Math.max(1, Math.floor(data.wave));
  state.totalKills = Math.max(0, Math.floor(data.totalKills));
  state.phase = 'prep';
  state.phaseTimer = PREP_DURATION_SEC;

  for (let i = 0; i < data.players.length; i++) {
    const saved = data.players[i];
    const p = state.players[saved.id];
    if (!p) continue;
    p.colorIndex = saved.colorIndex;
    p.primary = saved.primary ? { ...saved.primary } : null;
    p.sidearm = { ...saved.sidearm };
    p.activeSlot = p.primary ? 'primary' : 'sidearm';
    p.utility = saved.utility;
    p.utilityCount = clamp(saved.utilityCount, 0, 2);
    p.ammo = Math.max(0, saved.ammo);
    p.salvage = Math.max(0, saved.salvage);
    p.kills = Math.max(0, saved.kills);
    p.hp = PLAYER_MAX_HP;
    p.status = 'alive';
  }

  for (const sb of data.barricades) {
    const b = state.barricades.find((it) => it.id === sb.id);
    if (b) b.hp = clamp(sb.hp, 0, b.maxHp);
  }
  for (const st of data.traps) {
    const t = state.traps.find((it) => it.id === st.id);
    if (t) {
      t.built = Boolean(st.built);
      t.hp = clamp(st.hp, 0, t.maxHp);
    }
  }

  return state;
}
