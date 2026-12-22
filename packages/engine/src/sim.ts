import {
  computeNightPulsePlan,
  computeSpawnInterval,
  computeWaveEnemyTotal,
  findAmbushSpawn,
  getBossKindForWave,
  spawnAmbusherAt,
  spawnSpecificEnemy,
  spawnWaveEnemy,
  updateEnemies,
} from './ai.js';
import {
  applyDamageToPlayer,
  createUtilityPockets,
  createWeaponSlot,
  fallbackActiveUtility,
  fireWeapon,
  getActiveWeaponSlot,
  getWeaponEffectiveMagSize,
  getWeaponTier,
  isUtilityType,
  selectActiveUtility,
  startReload,
  triggerExplosion,
  updateReload,
  usePlayerUtility,
} from './combat.js';
import { computeBotInputs } from './bot.js';
import { createDeployableSlots, updateDeployableTriggers } from './deployables.js';
import {
  applyWorkbenchBarricadeBonus,
  updateGeneratorCapacity,
  doorwayOccupied,
  getBarricadeMaxHp,
  processPlayerInteract,
  updateBarbedWire,
} from './fortify.js';
import { applyPlayerLocomotion, playerMoveSpeed } from './movement.js';
import { processAutoPickups, spawnContainersForPrep } from './loot.js';
import {
  clamp,
  createInitialBarricades,
  createInitialGenerator,
  createInitialInteriorDoors,
  createInitialTraps,
  createInitialWindows,
  createInitialWorklamps,
  distSq,
  getMapById,
  isInsideCompound,
  parseMapId,
  raycastWalls,
} from './map.js';
import { createRng, Rng } from './rng.js';
import {
  AMBUSH_INTERVAL_SEC,
  AMBUSH_TELL_SEC,
  BARRICADE_COST,
  CheckpointData,
  DAWN_DURATION_SEC,
  DAWN_EXPOSURE_LINGER_SEC,
  DT,
  EnemyTempo,
  EXPOSURE_AMBUSH_SEC,
  FRAG_BLAST_RADIUS,
  GameMode,
  GENERATOR_WAVE_BONUS,
  GameState,
  INTERIOR_DOOR_MAX_HP,
  InteriorDoorStatus,
  MapDef,
  MapId,
  MARATHON_MAX_WAVE,
  MAX_PLAYERS,
  MAX_SQUAD_BOTS,
  NIGHT_QUIET_RANGE,
  NIGHT_STIR_LEAD_SEC,
  NIGHT_TWIST_LABELS,
  NightStatus,
  NightTwist,
  OUTDOOR_DASH_RECOVERY,
  PLAYER_MAX_HP,
  PLAYER_RADIUS,
  PlayerInput,
  PlayerState,
  PREP_DURATION_SEC,
  SimEvent,
  Snapshot,
  STANDARD_MAX_WAVE,
  STRAGGLER_CATCHUP_SEC,
  STRAGGLER_SPEED_MUL,
  UTILITY_CAP,
  UTILITY_ORDER,
  WINDOW_STEEL_HP,
  WINDOW_WOOD_HP,
  WorkbenchTier,
  YARD_NOISE_AMBUSH_TRIM_SEC,
  YARD_NOISE_COOLDOWN_SEC,
  YARD_NOISE_TTL_SEC,
} from './types.js';

export interface CreateGameOptions {
  seed?: number;
  players: Array<{ id: string; name: string }>;
  mapId?: MapId;
  mode?: GameMode;
  map?: MapDef;
  friendlyFire?: boolean;
  botCount?: number;
  /** Test/fast-forward flag: go straight from the last kill to Prep without the dawn fade. */
  skipDawn?: boolean;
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
    utilities: { ...createUtilityPockets(), medkit: 1 },
    activeUtility: 'medkit',
    ammo: 30,
    salvage: 30,
    exposure: 0,
    ambushTimer: 0,
    fireCooldown: 0,
    reloadTimer: 0,
    stimTimer: 0,
    dashTimer: 0,
    dashCooldown: 0,
    dashDirX: 0,
    dashDirY: 0,
    interactProgress: 0,
    interactHeldSec: 0,
    interactCommitted: false,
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
  const mode: GameMode = map.training ? 'standard' : options.mode ?? 'standard';
  const targetWaves = map.training ? 1 : mode === 'marathon' ? MARATHON_MAX_WAVE : STANDARD_MAX_WAVE;
  const seed = (options.seed ?? 1337) >>> 0;
  const rng = createRng(seed);

  const players: Record<string, PlayerState> = {};
  const playerOrder: string[] = [];

  const list = options.players.slice(0, map.training ? 1 : MAX_PLAYERS);
  for (let i = 0; i < list.length; i++) {
    const p = createPlayerState(list[i].id, list[i].name, i, map);
    players[p.id] = p;
    playerOrder.push(p.id);
  }

  const state: GameState = {
    ...(map.training ? { tutorialStep: 0 } : {}),
    seed,
    botCount: 0,
    nightTwist: null,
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
    pulsesLeft: 0,
    pulseSpawnLeft: 0,
    pulseRunnersLeft: 0,
    lullTimer: 0,
    pulseAnchor: -1,
    stirPending: false,
    stragglerTimer: 0,
    dawnTimer: 0,
    ...(options.skipDawn ? { skipDawn: true as const } : {}),
    nextEntitySeq: 1,
    friendlyFire: options.friendlyFire ?? false,
    players,
    playerOrder,
    enemies: [],
    projectiles: [],
    barricades: createInitialBarricades(map),
    windows: createInitialWindows(map),
    traps: [...createInitialTraps(map), ...createDeployableSlots(map)],
    worklamps: createInitialWorklamps(map),
    interiorDoors: createInitialInteriorDoors(map),
    generator: createInitialGenerator(map),
    workbenchTier: 1,
    workbenchProgress: 0,
    workbenchCraftIdx: 0,
    containers: [],
    drops: [],
    runStats: {
      kills: 0, revives: 0, doorsReinforced: 0, trapsTriggered: 0,
      damageDealt: 0, waveReached: 1, generatorSavedCount: 0,
    },
    totalKills: 0,
    barricadesBuilt: 0,
    revives: 0,
  };

  updateGeneratorCapacity(state);
  spawnContainersForPrep(state, map);
  if (!map.training) setSquadBots(state, options.botCount ?? 0, map);
  return state;
}

const BOT_CALLSIGNS = ['Voss', 'Keller', 'Marek'] as const;
const NIGHT_TWISTS = Object.keys(NIGHT_TWIST_LABELS) as NightTwist[];

export function rollNightTwist(seed: number, wave: number): NightTwist | null {
  if (wave < 3) return null;
  // A separate seeded roll keeps loot and combat RNG independent of weather.
  const rng = createRng(seed ^ Math.imul(wave, 0x9e3779b1));
  return rng.next() < 0.6 ? rng.pick(NIGHT_TWISTS) : null;
}

function freeSquadSlot(state: GameState): number {
  const used = new Set(state.playerOrder.map((id) => state.players[id].colorIndex));
  for (let i = 0; i < MAX_PLAYERS; i++) if (!used.has(i)) return i;
  return 0;
}

export function setSquadBots(state: GameState, count: number, map = getMapById(state.mapId)): void {
  state.botCount = Number.isFinite(count) ? clamp(Math.trunc(count), 0, MAX_SQUAD_BOTS) : 0;
  const bots = state.playerOrder.filter((id) => state.players[id].isBot);
  const capacity = Math.min(state.botCount, MAX_PLAYERS - (state.playerOrder.length - bots.length));
  for (const id of bots.slice(capacity)) removePlayerFromState(state, id);
  for (const name of BOT_CALLSIGNS) {
    if (bots.length >= capacity) break;
    const id = `bot:${name.toLowerCase()}`;
    if (state.players[id]) continue;
    const bot = createPlayerState(id, name, freeSquadSlot(state), map);
    bot.isBot = true;
    state.players[id] = bot;
    state.playerOrder.push(id);
    bots.push(id);
  }
  updateGeneratorCapacity(state);
}

export function addPlayerToState(
  state: GameState,
  id: string,
  name: string,
  map = getMapById(state.mapId)
): PlayerState | null {
  if (state.players[id]) return state.players[id];
  if (state.playerOrder.length >= MAX_PLAYERS) {
    const spareBot = [...state.playerOrder].reverse().find((pid) => state.players[pid].isBot);
    if (!spareBot) return null;
    removePlayerFromState(state, spareBot);
  }
  const player = createPlayerState(id, name, freeSquadSlot(state), map);
  state.players[id] = player;
  state.playerOrder.push(id);
  updateGeneratorCapacity(state);
  return player;
}

export function removePlayerFromState(state: GameState, id: string): void {
  if (!state.players[id]) return;
  delete state.players[id];
  state.playerOrder = state.playerOrder.filter((pid) => pid !== id);
  updateGeneratorCapacity(state);
  for (const crate of state.containers) {
    if (crate.openerId !== id) continue;
    crate.openerId = null;
    if (!crate.opened) crate.openProgress = 0;
  }
  for (const ally of Object.values(state.players)) {
    if (ally.reviverId !== id) continue;
    ally.reviverId = null;
    ally.reviveProgress = 0;
  }
}

function sanitizeFinite(val: number, fallback = 0): number {
  return Number.isFinite(val) ? val : fallback;
}

function firedShot(events: SimEvent[], from: number, playerId: string): boolean {
  for (let i = from; i < events.length; i++) {
    const ev = events[i];
    if (ev.type === 'shot' && ev.playerId === playerId) return true;
  }
  return false;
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

    const wallHit = raycastWalls(proj.x, proj.y, nextX, nextY, map, state);
    if (wallHit.hit || proj.ttl <= 0) {
      const hitX = wallHit.hit ? wallHit.x : nextX;
      const hitY = wallHit.hit ? wallHit.y : nextY;
      state.projectiles.splice(i, 1);
      if (proj.kind === 'frag') {
        triggerExplosion(state, hitX, hitY, FRAG_BLAST_RADIUS, proj.damage, proj.ownerId, events, false);
      } else if (proj.kind === 'acid') {
        events.push({ type: 'acid_splat', x: hitX, y: hitY });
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
          if (proj.kind === 'acid') {
            events.push({ type: 'acid_splat', x: proj.x, y: proj.y });
          }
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

function clearAmbushTell(p: PlayerState): void {
  if (p.ambushTell === undefined) return;
  p.ambushTell = undefined;
  p.ambushTellX = undefined;
  p.ambushTellY = undefined;
}

/** Opens the next spawn pulse, splitting what is left evenly across the remaining pulses. */
function beginSpawnPulse(state: GameState): void {
  const pulses = Math.max(1, state.pulsesLeft);
  state.pulseSpawnLeft = Math.ceil(state.enemiesRemainingToSpawn / pulses);
  const plan = computeNightPulsePlan(state.wave, state.enemiesRemainingToSpawn, state.playerOrder.length);
  state.pulseRunnersLeft = state.wave <= 2
    ? Math.min(plan.runnersPerPulse, Math.floor(state.pulseSpawnLeft / 3)) : 0;
}

function rollSpawnTempo(state: GameState, rng: Rng): EnemyTempo {
  if (state.wave <= 2) {
    // Exactly the pulse's Runner quota, placed unpredictably among its Shamblers.
    const share = state.pulseSpawnLeft > 0 ? state.pulseRunnersLeft / state.pulseSpawnLeft : 0.25;
    return rng.next() < share ? 'runner' : 'shambler';
  }
  const plan = computeNightPulsePlan(state.wave, state.enemiesRemainingToSpawn, state.playerOrder.length);
  return rng.next() < plan.shamblerShare ? 'shambler' : 'runner';
}

function updateWaveSpawning(state: GameState, map: MapDef, rng: Rng, events: SimEvent[]): void {
  if (state.enemiesRemainingToSpawn <= 0) return;
  if (map.training) {
    state.spawnTimer -= DT;
    if (state.spawnTimer <= 0) {
      spawnWaveEnemy(state, map, rng);
      state.spawnTimer = 1.5;
    }
    return;
  }

  // Eerie lull between pulses, broken by a distant stir just before the next group approaches.
  if (state.lullTimer > 0) {
    state.lullTimer = Math.max(0, state.lullTimer - DT);
    if (state.stirPending && state.lullTimer <= NIGHT_STIR_LEAD_SEC) {
      state.stirPending = false;
      const anchor = map.enemySpawns[state.pulseAnchor];
      if (anchor) events.push({ type: 'night_stir', x: anchor.x, y: anchor.y });
    }
    if (state.lullTimer > 1e-6) return;
    state.lullTimer = 0;
    beginSpawnPulse(state);
    state.spawnTimer = 0.25;
    return;
  }

  state.spawnTimer -= DT;
  if (state.spawnTimer > 0) return;
  const tempo = rollSpawnTempo(state, rng);
  const spawned = spawnWaveEnemy(state, map, rng, tempo);
  state.spawnTimer = computeSpawnInterval(state.wave, state.playerOrder.length);
  if (!spawned || state.pulseSpawnLeft <= 0) return;
  state.pulseSpawnLeft -= 1;
  if (tempo === 'runner' && state.pulseRunnersLeft > 0) state.pulseRunnersLeft -= 1;
  if (state.pulseSpawnLeft > 0 || state.enemiesRemainingToSpawn <= 0) return;
  const plan = computeNightPulsePlan(state.wave, state.enemiesRemainingToSpawn, state.playerOrder.length);
  state.pulsesLeft = Math.max(1, state.pulsesLeft - 1);
  state.lullTimer = plan.lullMin + rng.next() * (plan.lullMax - plan.lullMin);
  state.pulseAnchor = map.enemySpawns.length ? rng.int(0, map.enemySpawns.length - 1) : -1;
  state.stirPending = true;
}

/**
 * Treeline ambushes hunt players who linger outside, including through quiet lulls, but only
 * while the wave still has regular pressure so an exposed player can never stall it forever.
 * Each charge is telegraphed for AMBUSH_TELL_SEC first.
 */
function updateAmbushes(state: GameState, map: MapDef, rng: Rng, events: SimEvent[]): void {
  if (map.training) return;
  const pressure = state.dawnTimer <= 0 &&
    (state.enemiesRemainingToSpawn > 0 || state.enemies.some((e) => !e.ambush));
  for (const pid of state.playerOrder) {
    const p = state.players[pid];
    if (!p) continue;
    if (!pressure || p.status !== 'alive' || p.exposure < EXPOSURE_AMBUSH_SEC) {
      clearAmbushTell(p);
      continue;
    }
    if (p.ambushTell !== undefined) {
      p.ambushTell = Math.max(0, p.ambushTell - DT);
      if (p.ambushTell > 1e-6) continue;
      const x = p.ambushTellX ?? p.x;
      const y = p.ambushTellY ?? p.y;
      clearAmbushTell(p);
      const stalker = spawnAmbusherAt(state, map, rng, p, x, y);
      if (stalker) events.push({ type: 'ambush', playerId: p.id, x: stalker.x, y: stalker.y });
      continue;
    }
    p.ambushTimer -= DT;
    if (p.ambushTimer > 0) continue;
    p.ambushTimer = AMBUSH_INTERVAL_SEC;
    const spot = findAmbushSpawn(state, map, rng, p);
    if (!spot) continue;
    p.ambushTell = AMBUSH_TELL_SEC;
    p.ambushTellX = spot.x;
    p.ambushTellY = spot.y;
    events.push({ type: 'ambush_warning', playerId: p.id, x: spot.x, y: spot.y });
  }
}

/** Once every pulse has spawned, one or two Shamblers loitering outside eventually pick up the pace. */
function updateStragglers(state: GameState, map: MapDef): void {
  if (map.training || state.enemiesRemainingToSpawn > 0 || state.pendingBoss) {
    state.stragglerTimer = 0;
    return;
  }
  let count = 0;
  let outside = true;
  for (const e of state.enemies) {
    if (e.ambush) continue;
    count += 1;
    if (count > 2) break;
    if (isInsideCompound(e.x, e.y, map)) outside = false;
  }
  if (count === 0 || count > 2 || !outside) {
    state.stragglerTimer = 0;
    return;
  }
  state.stragglerTimer += DT;
  if (state.stragglerTimer < STRAGGLER_CATCHUP_SEC) return;
  for (const e of state.enemies) {
    if (e.ambush || e.tempo !== 'shambler' || !e.baseSpeed) continue;
    const target = e.baseSpeed * STRAGGLER_SPEED_MUL;
    // Smooth ~2.5s ramp up to a brisk walk.
    if (e.speed < target) e.speed = Math.min(target, e.speed + target * 0.4 * DT);
  }
}

function startDawn(state: GameState, events: SimEvent[]): void {
  state.dawnTimer = DAWN_DURATION_SEC;
  state.yardNoise = undefined;
  state.lullTimer = 0;
  state.stirPending = false;
  for (const pid of state.playerOrder) {
    const p = state.players[pid];
    if (p) clearAmbushTell(p);
  }
  events.push({ type: 'dawn_breaking', wave: state.wave });
}

function computeNightStatus(state: GameState): NightStatus | undefined {
  if (state.phase !== 'wave') return undefined;
  const map = getMapById(state.mapId);
  if (map.training) return undefined;
  if (state.dawnTimer > 0) return 'dawn';
  // QUIET only during a lull between pulses, and only while nothing is close or inside.
  if (state.lullTimer <= 0 || state.enemiesRemainingToSpawn <= 0 || state.pendingBoss) return 'hostiles';
  for (const e of state.enemies) {
    if (isInsideCompound(e.x, e.y, map)) return 'hostiles';
    for (const pid of state.playerOrder) {
      const p = state.players[pid];
      if (p && p.status !== 'dead' && distSq(e.x, e.y, p.x, p.y) < NIGHT_QUIET_RANGE ** 2) return 'hostiles';
    }
  }
  return 'quiet';
}

function startWavePhase(state: GameState, map: MapDef, rng: Rng, events: SimEvent[]): void {
  state.phase = 'wave';
  state.nightTwist = rollNightTwist(state.seed, state.wave);
  state.phaseTimer = 0;
  const total = map.training ? 6 : computeWaveEnemyTotal(state.wave, state.playerOrder.length);
  if (map.training) state.tutorialStep = 4;
  const bossKind = getBossKindForWave(state.wave);

  state.enemiesRemainingToSpawn = total;
  state.spawnTimer = 0.25;
  state.lullTimer = 0;
  state.stirPending = false;
  state.pulseAnchor = -1;
  state.stragglerTimer = 0;
  state.dawnTimer = 0;
  state.yardNoise = undefined;
  if (map.training) {
    // The Training Yard keeps its fast continuous six-zombie drill.
    state.pulsesLeft = 0;
    state.pulseSpawnLeft = 0;
    state.pulseRunnersLeft = 0;
  } else {
    state.pulsesLeft = computeNightPulsePlan(state.wave, total, state.playerOrder.length).pulses;
    beginSpawnPulse(state);
  }
  if (state.generator) state.generator.intact = state.generator.online;
  for (const pid of state.playerOrder) {
    const p = state.players[pid];
    if (p) p.ready = false;
  }

  state.pendingBoss = bossKind && !spawnSpecificEnemy(state, bossKind, map, rng) ? bossKind : undefined;

  events.push({
    type: 'wave_start',
    wave: state.wave,
    totalEnemies: total + (bossKind ? 1 : 0),
    bossKind: bossKind ?? undefined,
    nightTwist: state.nightTwist ?? undefined,
  });
}

function transitionToNextPrep(
  state: GameState,
  map: MapDef,
  events: SimEvent[]
): void {
  const clearedWave = state.wave;
  state.dawnTimer = 0;
  state.lullTimer = 0;
  state.pulsesLeft = 0;
  state.pulseSpawnLeft = 0;
  state.pulseRunnersLeft = 0;
  state.pulseAnchor = -1;
  state.stirPending = false;
  state.stragglerTimer = 0;
  state.yardNoise = undefined;
  for (const pid of state.playerOrder) {
    const p = state.players[pid];
    if (p) clearAmbushTell(p);
  }
  events.push({ type: 'wave_clear', wave: clearedWave });

  // Defense reward: the Generator stayed online for the whole wave.
  const gen = state.generator;
  if (gen && gen.online && gen.intact) {
    state.runStats.generatorSavedCount += 1;
    for (const pid of state.playerOrder) {
      const p = state.players[pid];
      if (!p) continue;
      p.salvage += GENERATOR_WAVE_BONUS;
      events.push({
        type: 'pickup', playerId: p.id, kind: 'salvage', label: `+${GENERATOR_WAVE_BONUS} Generator Bonus`, x: p.x, y: p.y,
      });
    }
    events.push({ type: 'generator_bonus', wave: clearedWave, amount: GENERATOR_WAVE_BONUS });
  }

  if (clearedWave >= state.targetWaves) {
    state.phase = 'victory';
    if (map.training) state.tutorialStep = 5;
    state.enemiesRemainingToSpawn = 0;
    state.projectiles = [];
    events.push({ type: 'victory', wave: clearedWave, mode: state.mode });
    return;
  }

  state.wave += 1;
  state.runStats.waveReached = state.wave;
  state.nightTwist = rollNightTwist(state.seed, state.wave);
  state.phase = 'prep';
  state.phaseTimer = PREP_DURATION_SEC;
  state.enemiesRemainingToSpawn = 0;
  state.projectiles = [];
  state.drops = [];

  spawnContainersForPrep(state, map);
  setSquadBots(state, state.botCount, map);
  for (const door of state.interiorDoors) {
    const b = state.barricades.find((item) => item.interior && item.id === door.id);
    const open = b && b.hp > 0 ? b.doorOpen !== false : doorwayOccupied(state, door);
    door.status = open ? 'open' : 'closed';
    door.hp = door.maxHp;
    door.swingDir = 1;
    if (b) b.doorOpen = open;
  }
  for (const b of state.barricades) {
    if (b.hp <= 0) {
      b.leafHp = INTERIOR_DOOR_MAX_HP;
    }
  }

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

function advanceTrainingPrep(state: GameState, map: MapDef): void {
  const training = map.training;
  const player = state.players[state.playerOrder[0]];
  if (!training || player?.status !== 'alive') return;
  switch (state.tutorialStep) {
    case 0: {
      const { x, y, radius } = training.moveZone;
      if (distSq(x, y, player.x, player.y) <= radius ** 2) state.tutorialStep = 1;
      break;
    }
    case 1:
      if (player.primary && state.containers.every((c) =>
          (c.id !== training.toolCacheId && c.id !== training.weaponCaseId) || c.opened) &&
          !state.drops.some((drop) => drop.kind === 'salvage')) state.tutorialStep = 2;
      break;
    case 2:
      if (isInsideCompound(player.x, player.y, map) &&
          state.barricades.some((b) => b.id === training.barricadeId && b.hp > 0)) state.tutorialStep = 3;
      break;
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

  const botInputs = state.botCount > 0 ? computeBotInputs(state, resolvedMap, true) : {};
  // 1. Update each player
  for (const pid of state.playerOrder) {
    const p = state.players[pid];
    if (!p) continue;
    const botInput = botInputs[pid];
    const raw = p.isBot ? botInput : inputsByPlayer[pid];

    const moveX = raw ? clamp(sanitizeFinite(raw.moveX, 0), -1, 1) : 0;
    const moveY = raw ? clamp(sanitizeFinite(raw.moveY, 0), -1, 1) : 0;
    const aimAngle = raw ? sanitizeFinite(raw.aimAngle, p.aimAngle) : p.aimAngle;
    const fire = raw ? Boolean(raw.fire) : false;
    const reload = Boolean(raw?.reload);
    const interact = raw ? Boolean(raw.interact) : false;
    const dash = raw ? Boolean(raw.dash) : false;
    const swap = raw ? Boolean(raw.swap) : false;
    const useUtility = raw ? Boolean(raw.useUtility) : false;
    const ready = raw ? Boolean(raw.ready) : false;

    const freshInput = raw && Number.isFinite(raw.seq) && raw.seq > p.lastProcessedSeq;
    const presses = freshInput ? raw.pressed : undefined;
    if (freshInput) {
      p.lastProcessedSeq = raw.seq;
    }

    p.aimAngle = aimAngle;

    // OUTSIDE IN THE DARK: during a siege the exterior saps dash recovery and builds exposure.
    // It holds through quiet lulls and the first seconds of dawn, until the light clears.
    const dawnCleared = state.dawnTimer > 0 && DAWN_DURATION_SEC - state.dawnTimer >= DAWN_EXPOSURE_LINGER_SEC;
    const exposed = state.phase === 'wave' && !dawnCleared && !resolvedMap.training && p.status === 'alive' &&
      !isInsideCompound(p.x, p.y, resolvedMap);
    if (exposed) {
      p.exposure += DT;
    } else {
      p.exposure = 0;
      p.ambushTimer = 0;
      clearAmbushTell(p);
    }

    if (p.yardNoiseCooldown) p.yardNoiseCooldown = Math.max(0, p.yardNoiseCooldown - DT);
    if (p.fireCooldown > 0) p.fireCooldown = Math.max(0, p.fireCooldown - DT);
    if (p.dashCooldown > 0) {
      p.dashCooldown = Math.max(0, p.dashCooldown - DT * (exposed ? OUTDOOR_DASH_RECOVERY : 1));
    }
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
      // Nothing is left to finish a downed operator once dawn is breaking.
      if (!p.reviverId && state.dawnTimer <= 0) {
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

    const justSwap = presses?.swap || (swap && !p.prevSwap);
    const justUseUtility = presses?.useUtility || (useUtility && !p.prevUseUtility);
    const justReady = presses?.ready || (ready && !p.prevReady);
    const justDash = Boolean(presses?.dash || (dash && !p.prevDash));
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

    const selected = raw?.selectUtility;
    if (p.status === 'alive' && isUtilityType(selected)) selectActiveUtility(p, selected);

    if (justUseUtility && p.status === 'alive') {
      const throwTarget =
        raw &&
        typeof raw.throwTargetX === 'number' &&
        typeof raw.throwTargetY === 'number' &&
        Number.isFinite(raw.throwTargetX) &&
        Number.isFinite(raw.throwTargetY)
          ? { x: raw.throwTargetX, y: raw.throwTargetY }
          : undefined;
      usePlayerUtility(state, p, events, resolvedMap, throwTarget);
    }

    if (justReady && state.phase === 'prep' && p.status === 'alive' &&
        (!resolvedMap.training || state.tutorialStep === 3)) {
      p.ready = !p.ready;
    }

    let mx = moveX;
    let my = moveY;
    const mag = Math.hypot(mx, my);
    if (mag > 1) {
      mx /= mag;
      my /= mag;
    }

    const startX = p.x;
    const startY = p.y;
    const maxSpeed = playerMoveSpeed(p.status, getActiveWeaponSlot(p).weaponId, p.stimTimer, fire && p.reloadTimer <= 0);
    if (
      applyPlayerLocomotion(p, mx, my, justDash, p.aimAngle, p.status, maxSpeed, resolvedMap,
        state.barricades, state.interiorDoors)
    ) {
      events.push({ type: 'dash', playerId: p.id, x: startX, y: startY });
    }
    processAutoPickups(state, p, events);
    const targetId = raw && 'targetId' in raw && typeof raw.targetId === 'string' ? raw.targetId : undefined;
    const interactRelease = freshInput && (raw.interactTap || raw.interactCancel);
    if (interactRelease) {
      processPlayerInteract(state, p, false, false, resolvedMap, DT, rng, events, targetId,
        raw.interactTap ? 'tap' : 'cancel');
    }
    if (interact || !interactRelease) {
      processPlayerInteract(state, p, interact, Boolean(justInteract || interactRelease),
        resolvedMap, DT, rng, events, targetId);
    }
    if (p.isBot && p.status === 'alive' && state.phase === 'prep' && p.salvage >= BARRICADE_COST * 3) {
      const ally = state.playerOrder.map((id) => state.players[id]).find((player) => !player.isBot &&
        player.status === 'alive' && player.salvage < BARRICADE_COST && distSq(p.x, p.y, player.x, player.y) < 96 ** 2);
      if (ally) {
        const amount = BARRICADE_COST - ally.salvage;
        p.salvage -= amount;
        ally.salvage += amount;
        events.push({ type: 'pickup', playerId: ally.id, kind: 'salvage', label: `+${amount} Shared Salvage`, x: ally.x, y: ally.y });
      }
    }

    updateReload(p, DT, events);
    if (reload || presses?.reload) {
      startReload(p, events);
    }
    if (fire && p.interactTargetKind === null) {
      const before = events.length;
      fireWeapon(state, p, resolvedMap, rng, events);
      if (exposed && state.dawnTimer <= 0 && firedShot(events, before, p.id)) {
        // LOUD YARD: the shot carries into the treeline.
        state.yardNoise = { x: p.x, y: p.y, ttl: YARD_NOISE_TTL_SEC };
        if (!p.yardNoiseCooldown) {
          p.ambushTimer = Math.max(0, p.ambushTimer - YARD_NOISE_AMBUSH_TRIM_SEC);
          p.yardNoiseCooldown = YARD_NOISE_COOLDOWN_SEC;
        }
      }
    }
  }

  // 2. Update projectiles & barbed wire
  updateProjectiles(state, resolvedMap, DT, events);
  updateBarbedWire(state, DT, events);

  // 3. Phase logic
  if (state.phase === 'prep') {
    if (resolvedMap.training) advanceTrainingPrep(state, resolvedMap);
    else state.phaseTimer = Math.max(0, state.phaseTimer - DT);

    const humans = state.playerOrder.map((id) => state.players[id]).filter((p) => !p.isBot && p.status === 'alive');
    const humansReady = humans.length > 0 && humans.every((p) => p.ready);
    let livingCount = 0;
    let readyInsideCount = 0;
    for (const pid of state.playerOrder) {
      const p = state.players[pid];
      if (!p || p.status !== 'alive') continue;
      livingCount += 1;
      if (p.isBot) p.ready = humansReady;
      if (p.ready && isInsideCompound(p.x, p.y, resolvedMap)) {
        readyInsideCount += 1;
      }
    }

    if ((!resolvedMap.training && state.phaseTimer <= 0) || (livingCount > 0 && readyInsideCount === livingCount)) {
      startWavePhase(state, resolvedMap, rng, events);
    }
  } else if (state.phase === 'wave' && state.dawnTimer > 0) {
    // DAWN BREAKING: the night settles before the Prep timer, bonus and checkpoint.
    state.dawnTimer = Math.max(0, state.dawnTimer - DT);
    if (state.dawnTimer <= 1e-6) {
      state.dawnTimer = 0;
      transitionToNextPrep(state, resolvedMap, events);
    }
  } else if (state.phase === 'wave') {
    if (state.pendingBoss && spawnSpecificEnemy(state, state.pendingBoss, resolvedMap, rng)) {
      state.pendingBoss = undefined;
    }
    updateWaveSpawning(state, resolvedMap, rng, events);
    updateAmbushes(state, resolvedMap, rng, events);
    if (state.yardNoise) {
      state.yardNoise.ttl -= DT;
      if (state.yardNoise.ttl <= 1e-6) state.yardNoise = undefined;
    }

    updateEnemies(state, resolvedMap, DT, events);
    updateStragglers(state, resolvedMap);
    updateDeployableTriggers(state, resolvedMap, events);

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
    } else if (!state.pendingBoss && state.enemiesRemainingToSpawn <= 0 && state.enemies.length === 0) {
      if (resolvedMap.training || state.skipDawn) transitionToNextPrep(state, resolvedMap, events);
      else startDawn(state, events);
    }
  }

  state.rngState = rng.getState();
  return events;
}

export function createSnapshot(state: GameState): Snapshot {
  const nightStatus = computeNightStatus(state);
  return {
    ...(state.tutorialStep === undefined ? {} : { tutorialStep: state.tutorialStep }),
    tick: state.tick,
    nightTwist: state.nightTwist,
    mapId: state.mapId,
    mode: state.mode,
    targetWaves: state.targetWaves,
    phase: state.phase,
    wave: state.wave,
    phaseTimer: Math.round(state.phaseTimer * 10) / 10,
    enemiesRemaining: state.enemies.length + state.enemiesRemainingToSpawn + (state.pendingBoss ? 1 : 0),
    dawnTimer: Math.round(state.dawnTimer * 100) / 100,
    ...(nightStatus ? { nightStatus } : {}),
    runStats: { ...state.runStats },
    totalKills: state.totalKills,
    barricadesBuilt: state.barricadesBuilt,
    revives: state.revives,
    workbenchTier: state.workbenchTier,
    workbenchProgress: state.workbenchProgress,
    workbenchCraftIdx: state.workbenchCraftIdx,
    players: state.playerOrder
      .map((id) => state.players[id])
      .filter((p): p is PlayerState => Boolean(p))
      .map((p) => ({
        ...p,
        primary: p.primary ? { ...p.primary } : null,
        sidearm: { ...p.sidearm },
        utilities: { ...p.utilities },
      })),
    enemies: state.enemies.map((e) => ({ ...e })),
    projectiles: state.projectiles.map((pr) => ({ ...pr })),
    barricades: state.barricades.map((b) => ({ ...b })),
    windows: state.windows.map((w) => ({ ...w })),
    traps: state.traps.map((t) => ({ ...t })),
    worklamps: state.worklamps.map((w) => ({ ...w })),
    interiorDoors: state.interiorDoors.map((d) => ({ ...d })),
    generator: state.generator ? { ...state.generator } : null,
    containers: state.containers.map((c) => ({ ...c })),
    drops: state.drops.map((d) => ({ ...d })),
  };
}

export function serializeCheckpoint(state: GameState): string {
  const data: CheckpointData = {
    version: 1,
    botCount: state.botCount,
    nightTwist: state.nightTwist,
    seed: state.seed,
    rngState: state.rngState,
    mapId: state.mapId,
    mode: state.mode,
    wave: state.wave,
    runStats: { ...state.runStats },
    totalKills: state.totalKills,
    barricadesBuilt: state.barricadesBuilt,
    revives: state.revives,
    workbenchTier: state.workbenchTier,
    workbenchProgress: state.workbenchProgress,
    workbenchCraftIdx: state.workbenchCraftIdx,
    players: state.playerOrder
      .map((id) => state.players[id])
      .filter((p): p is PlayerState => Boolean(p))
      .map((p) => ({
        id: p.id,
        isBot: p.isBot,
        name: p.name,
        colorIndex: p.colorIndex,
        primary: p.primary ? { ...p.primary } : null,
        sidearm: { ...p.sidearm },
        utilities: { ...p.utilities },
        activeUtility: p.activeUtility,
        ammo: p.ammo,
        salvage: p.salvage,
        kills: p.kills,
      })),
    barricades: state.barricades.map((b) => ({
      id: b.id,
      hp: b.hp,
      tier: b.tier,
      wasDamaged: b.wasDamaged,
      doorOpen: b.doorOpen,
      leafHp: b.leafHp,
    })),
    windows: state.windows.map((w) => ({
      id: w.id,
      glassIntact: w.glassIntact,
      tier: w.tier,
      hp: w.hp,
    })),
    traps: state.traps.map((t) => ({ id: t.id, built: t.built, hp: t.hp, sprung: t.sprung, ownerId: t.ownerId })),
    worklamps: state.worklamps.map((w) => ({ id: w.id, built: w.built, hp: w.hp })),
    interiorDoors: state.interiorDoors.map((d) => ({ id: d.id, status: d.status, hp: d.hp })),
    ...(state.generator ? { generator: { hp: state.generator.hp, maxHp: state.generator.maxHp } } : {}),
  };
  return JSON.stringify(data);
}

const VALID_DOOR_STATUSES: readonly InteriorDoorStatus[] = ['closed', 'open', 'broken'];

export function restoreCheckpoint(
  raw: string | CheckpointData,
  map?: MapDef,
  humans?: CreateGameOptions['players'],
): GameState {
  const data: CheckpointData = typeof raw === 'string' ? (JSON.parse(raw) as CheckpointData) : raw;
  if (!data || data.version !== 1 || !Array.isArray(data.players) || data.players.length === 0) {
    throw new Error('Invalid checkpoint payload');
  }

  const mapId: MapId = parseMapId(data.mapId);
  const mode: GameMode = data.mode === 'marathon' ? 'marathon' : 'standard';
  const resolvedMap = map ?? getMapById(mapId);

  const savedHumans = data.players.filter((p) => !p.isBot);
  const roster = humans ?? savedHumans;
  const rosterIds = new Set(roster.map((p) => p.id));
  const unclaimed = savedHumans.filter((p) => !rosterIds.has(p.id));
  const equipment = roster.map((p) => ({
    ...p, saved: savedHumans.find((entry) => entry.id === p.id) ?? unclaimed.shift(),
  }));
  const state = createGameState({ seed: data.seed, mapId, mode, players: roster, map: resolvedMap });
  if (resolvedMap.training) return state;
  const savedBots = data.players.filter((p) => p.isBot);
  setSquadBots(state, data.botCount ?? savedBots.length, resolvedMap);

  state.rngState = data.rngState >>> 0;
  state.wave = Math.max(1, Math.floor(data.wave));
  const savedTwist = data.nightTwist;
  state.nightTwist = savedTwist === null || (savedTwist && NIGHT_TWISTS.includes(savedTwist))
    ? savedTwist : rollNightTwist(state.seed, state.wave);
  state.totalKills = Math.max(0, Math.floor(data.totalKills));
  state.barricadesBuilt = Math.max(0, Math.floor(data.barricadesBuilt ?? 0));
  state.revives = Math.max(0, Math.floor(data.revives ?? 0));
  const savedStats = data.runStats;
  const nonnegative = (value: number | undefined): number =>
    value !== undefined && Number.isFinite(value) ? Math.max(0, value) : 0;
  state.runStats = {
    kills: state.totalKills,
    revives: state.revives,
    doorsReinforced: Math.floor(nonnegative(savedStats?.doorsReinforced)),
    trapsTriggered: Math.floor(nonnegative(savedStats?.trapsTriggered)),
    damageDealt: nonnegative(savedStats?.damageDealt),
    waveReached: state.wave,
    generatorSavedCount: Math.floor(nonnegative(savedStats?.generatorSavedCount)),
  };
  const tier = data.workbenchTier;
  state.workbenchTier = tier === 2 || tier === 3 ? (tier as WorkbenchTier) : 1;
  state.workbenchProgress = Math.max(0, Math.floor(data.workbenchProgress ?? 0));
  state.workbenchCraftIdx = Math.max(0, Math.floor(data.workbenchCraftIdx ?? 0));
  applyWorkbenchBarricadeBonus(state);
  updateGeneratorCapacity(state);
  state.phase = 'prep';
  state.phaseTimer = PREP_DURATION_SEC;

  const loadouts = new Map([
    ...equipment.map(({ id, saved }) => [id, saved] as const),
    ...savedBots.map((saved) => [saved.id, saved] as const),
  ]);
  const usedColors = new Set<number>();
  for (const id of state.playerOrder) {
    const p = state.players[id];
    const saved = loadouts.get(id);
    const color = saved?.colorIndex ?? -1;
    if (Number.isInteger(color) && color >= 0 && color < MAX_PLAYERS && !usedColors.has(color)) {
      usedColors.add(color);
      p.colorIndex = color;
    } else {
      p.colorIndex = -1;
    }
    if (!saved) continue;
    p.primary = saved.primary
      ? {
          weaponId: saved.primary.weaponId,
          tier: getWeaponTier(saved.primary),
          mag: clamp(saved.primary.mag, 0, getWeaponEffectiveMagSize(saved.primary)),
        }
      : null;
    p.sidearm = {
      weaponId: saved.sidearm.weaponId,
      tier: getWeaponTier(saved.sidearm),
      mag: clamp(saved.sidearm.mag, 0, getWeaponEffectiveMagSize(saved.sidearm)),
    };
    p.activeSlot = p.primary ? 'primary' : 'sidearm';
    p.utilities = createUtilityPockets();
    if (saved.utilities && typeof saved.utilities === 'object') {
      for (const type of UTILITY_ORDER) {
        const count = Number(saved.utilities[type]);
        p.utilities[type] = Number.isFinite(count) ? clamp(Math.floor(count), 0, UTILITY_CAP) : 0;
      }
    } else if (isUtilityType(saved.utility)) {
      // Legacy single-slot checkpoint.
      const count = Number(saved.utilityCount);
      p.utilities[saved.utility] = Number.isFinite(count) ? clamp(Math.floor(count), 0, UTILITY_CAP) : 0;
    }
    p.activeUtility = isUtilityType(saved.activeUtility) ? saved.activeUtility
      : isUtilityType(saved.utility) ? saved.utility : 'medkit';
    fallbackActiveUtility(p);
    p.ammo = Math.max(0, saved.ammo);
    p.salvage = Math.max(0, saved.salvage);
    p.kills = Math.max(0, saved.kills);
    p.hp = PLAYER_MAX_HP;
    p.status = 'alive';
  }

  for (const id of state.playerOrder) {
    if (state.players[id].colorIndex < 0) state.players[id].colorIndex = freeSquadSlot(state);
  }

  for (const sb of data.barricades) {
    const b = state.barricades.find((it) => it.id === sb.id);
    if (b) {
      b.tier = sb.tier === 2 || sb.tier === 3 ? sb.tier : 1;
      b.maxHp = getBarricadeMaxHp(state.workbenchTier, b.tier);
      b.hp = clamp(sb.hp, 0, b.maxHp);
      b.wasDamaged = sb.wasDamaged === true ? true : undefined;
      if (typeof sb.doorOpen === 'boolean') b.doorOpen = sb.doorOpen;
      else b.doorOpen = b.hp === 0 && !b.interior;
      if (typeof sb.leafHp === 'number' && Number.isFinite(sb.leafHp)) b.leafHp = clamp(sb.leafHp, 0, INTERIOR_DOOR_MAX_HP);
    }
  }
  for (const swin of data.windows ?? []) {
    const win = state.windows.find((it) => it.id === swin.id);
    if (win) {
      win.glassIntact = Boolean(swin.glassIntact);
      win.tier = swin.tier === 1 || swin.tier === 2 ? swin.tier : 0;
      win.maxHp = win.tier === 2 ? WINDOW_STEEL_HP : win.tier === 1 ? WINDOW_WOOD_HP : 0;
      win.hp = clamp(swin.hp, 0, win.maxHp);
    }
  }
  for (const st of data.traps) {
    const t = state.traps.find((it) => it.id === st.id);
    if (t) {
      t.built = Boolean(st.built);
      t.hp = clamp(st.hp, 0, t.maxHp);
      t.sprung = t.kind === 'bear_trap' && t.built && st.sprung === true ? true : undefined;
      t.ownerId = typeof st.ownerId === 'string' ? st.ownerId : undefined;
    }
  }
  for (const sw of data.worklamps ?? []) {
    const wl = state.worklamps.find((it) => it.id === sw.id);
    if (wl) {
      wl.built = Boolean(sw.built);
      wl.hp = clamp(sw.hp, 0, wl.maxHp);
    }
  }
  for (const sd of data.interiorDoors ?? []) {
    const door = state.interiorDoors.find((it) => it.id === sd.id);
    if (door) {
      door.status = VALID_DOOR_STATUSES.includes(sd.status) ? sd.status : 'closed';
      door.hp = clamp(sd.hp, 0, door.maxHp);
    }
  }
  for (const door of state.interiorDoors) {
    const b = state.barricades.find((item) => item.interior && item.id === door.id);
    if (b && b.hp > 0) door.status = b.doorOpen === false ? 'closed' : 'open';
    else if (b) b.doorOpen = door.status !== 'closed';
  }
  const gen = state.generator;
  const savedGenHp = Number(data.generator?.hp);
  if (gen && Number.isFinite(savedGenHp)) {
    const savedMaxHp = Number(data.generator?.maxHp);
    // Early v1 checkpoints recorded only HP, against the original 220 HP capacity.
    const previousCapacity = Number.isFinite(savedMaxHp) && savedMaxHp > 0 ? savedMaxHp : 220;
    gen.hp = clamp(savedGenHp / previousCapacity, 0, 1) * gen.maxHp;
    gen.online = gen.hp > 0;
    gen.intact = gen.online;
  }

  return state;
}
