export const TICK_RATE = 20;
export const DT = 1 / TICK_RATE;
export const MAX_PLAYERS = 6;
export const MAX_SQUAD_BOTS = 3;
export const MAX_ACTIVE_ENEMIES = 70;

export const STANDARD_MAX_WAVE = 10;
export const MARATHON_MAX_WAVE = 15;

export const PREP_DURATION_SEC = 55;
export const REVIVE_DURATION_SEC = 3.0;
export const BLEEDOUT_DURATION_SEC = 30.0;
export const CONTAINER_OPEN_SEC = 1.0;
export const STIM_DURATION_SEC = 6.0;
export const MARKSMAN_LOCK_SEC = 1.1;
export const BREACHER_TELEGRAPH_SEC = 0.85;
export const BREACHER_CHARGE_SEC = 0.55;

export const BARRICADE_COST = 15;
export const BARRICADE_MAX_HP = 120;
export const BARRICADE_T3_HP_MUL = 1.25;
export const INTERACT_PROGRESS_DELAY_SEC = 0.20;
export const BARRICADE_BUILD_HOLD_SEC = 0.62;
export const STEEL_BARRICADE_COST = 25;
export const SPIKED_BARRICADE_COST = 40;
export const BARRICADE_UPGRADE_SEC = 0.72;
export const WOOD_BREAKER_MULTIPLIER = 1.5;
export const BULKHEAD_THORNS_DAMAGE = 18;
export const WINDOW_WOOD_COST = 12;
export const WINDOW_WOOD_HP = 90;
export const WINDOW_STEEL_COST = 20;
export const WINDOW_STEEL_HP = 190;
export const WINDOW_CRAWL_SEC = 1.5;
export const WINDOW_HOLD_SEC = BARRICADE_BUILD_HOLD_SEC;
export const BEAR_TRAP_ROOT_SEC = 2.5;
export const BEAR_TRAP_REARM_COST = 5;
export const BEAR_TRAP_DAMAGE = 42;
export const WIRE_COST = 20;
export const BARREL_COST = 25;
export const WORKLAMP_COST = 20;
export const WORKLAMP_REPAIR_COST = 10;
export const WORKLAMP_MAX_HP = 70;
export const WORKLAMP_MAX_COUNT = 4;
export const WORKLAMP_LIGHT_RADIUS = 255;
export const INTERIOR_DOOR_MAX_HP = 45;
export const BENCH_AMMO_COST = 15;
export const BENCH_AMMO_AMOUNT = 35;
export const BENCH_MEDKIT_COST = 20;
export const BENCH_FRAG_COST = 25;
export const BENCH_STIM_COST = 30;
export const BENCH_T2_WEAPON_COST = 45;
export const BENCH_T3_WEAPON_COST = 70;
export const WORKBENCH_T2_COST = 60;
export const WORKBENCH_T3_COST = 110;
export const WEAPON_UPGRADE_T2_COST = 40;
export const WEAPON_UPGRADE_T3_COST = 75;
export const FRAG_MIN_RANGE = 60;
export const FRAG_MAX_RANGE = 420;
export const FRAG_DEFAULT_RANGE = 220;
export const FRAG_BLAST_RADIUS = 165;

/** Every utility type has its own pocket, each capped at this many charges. */
export const UTILITY_CAP = 3;
/** Order of the utility pockets in the loadout dock and the 3/4/5 hotkeys. */
export const UTILITY_ORDER = ['medkit', 'frag', 'stim'] as const;

export const GENERATOR_MAX_HP = 550;
export const GENERATOR_WARNING_SEC = 1.5;
export const GENERATOR_REPAIR_COST = 20;
export const GENERATOR_REPAIR_SEC = BARRICADE_BUILD_HOLD_SEC;
export const GENERATOR_WAVE_BONUS = 20;
/** Seconds outside the compound during a siege before the HUD warns, and before ambushes start. */
export const EXPOSURE_WARN_SEC = 3.5;
export const EXPOSURE_AMBUSH_SEC = 4.5;
export const AMBUSH_INTERVAL_SEC = 6;
/** Warning tell (twig snap, snarl, edge rustle) before a treeline Stalker charges in. */
export const AMBUSH_TELL_SEC = 0.85;
/** A gunshot outdoors during a siege trims this much off the next ambush, at most once per cooldown. */
export const YARD_NOISE_AMBUSH_TRIM_SEC = 0.5;
export const YARD_NOISE_COOLDOWN_SEC = 1;
/** Outdoor gunfire pulls unalerted enemies within this radius toward the shot for this long. */
export const YARD_NOISE_RADIUS = 900;
export const YARD_NOISE_TTL_SEC = 4;
/** An enemy farther than this from its nearest target counts as unalerted. */
export const YARD_NOISE_ALERT_RANGE = 520;

/** Slow-burn tempo: Shamblers move at this fraction of the wave's baseline Swarmer speed. */
export const SHAMBLER_SPEED_MUL = 0.6;
/** Lone Shamblers left outside after every pulse has spawned speed up after this long. */
export const STRAGGLER_CATCHUP_SEC = 27;
export const STRAGGLER_SPEED_MUL = 1.1;
/** Seconds before a new pulse spawns that the `night_stir` cue fires. */
export const NIGHT_STIR_LEAD_SEC = 1.75;
/** Enemies within this range of a squadmate (or inside the compound) keep the HUD on HOSTILES. */
export const NIGHT_QUIET_RANGE = 650;
/** Survival-only dawn fade between the last kill and Prep. */
export const DAWN_DURATION_SEC = 6;
/** Outdoor Night Exposure lingers this long into the dawn fade. */
export const DAWN_EXPOSURE_LINGER_SEC = 3;
export const AMBUSH_MAX_PER_PLAYER = 2;
export const AMBUSH_MAX_TOTAL = 6;
/** Dash cooldown recovers at this rate while outside the compound during a siege. */
export const OUTDOOR_DASH_RECOVERY = 0.65;

export const PLAYER_RADIUS = 16;
export const PLAYER_SPEED = 240;
export const PLAYER_DOWNED_SPEED = 62;
export const PLAYER_MAX_HP = 100;
export const DASH_SPEED = 580;
export const DASH_DURATION_SEC = 0.18;
export const DASH_COOLDOWN_SEC = 2.5;
export const INTERACT_RADIUS = 72;
export const AUTO_PICKUP_RADIUS = 38;

export type SurvivalMapId = 'safehouse' | 'precinct' | 'clinic';
export type MapId = SurvivalMapId | 'tutorial';
export type TutorialStep = 0 | 1 | 2 | 3 | 4 | 5;
export type WorkbenchTier = 1 | 2 | 3;
export type BarricadeTier = 1 | 2 | 3;
export type WindowBarricadeTier = 0 | 1 | 2;
export type EnemyAnimState = 'move' | 'attack' | 'bash' | 'crawl' | 'spit';
export type DeployableKind = 'bear_trap' | 'sandbag' | 'tripwire';
export type InteriorDoorStatus = 'closed' | 'open' | 'broken';
export type GameMode = 'standard' | 'marathon';
export type WeaponId =
  | 'glock17'
  | 'm870'
  | 'mp5'
  | 'ak47'
  | 'm4a1'
  | 'vector'
  | 'aa12'
  | 'm24'
  | 'm249'
  | 'm82a1'
  | 'mk48';
export type WeaponRarity = 'standard' | 'legendary';
export type WeaponTier = 1 | 2 | 3;
export type UtilityType = 'medkit' | 'frag' | 'stim';
export type UtilityCounts = Record<UtilityType, number>;
export type EnemyKind =
  | 'swarmer'
  | 'brute'
  | 'spitter'
  | 'shielder'
  | 'marksman'
  | 'bomber'
  | 'juggernaut'
  | 'breacher';
export const NIGHT_TWIST_LABELS = {
  power_outage: 'POWER OUTAGE',
  heavy_fog: 'HEAVY FOG',
  storm_rain: 'STORM RAIN',
} as const;
export type NightTwist = keyof typeof NIGHT_TWIST_LABELS;

export type GamePhase = 'prep' | 'wave' | 'victory' | 'gameover';
export type EnemyTempo = 'shambler' | 'runner';
/** Atmospheric survival siege status shown instead of an exact enemy count. */
export type NightStatus = 'hostiles' | 'quiet' | 'dawn';
export type PlayerStatus = 'alive' | 'downed' | 'dead';
export type SurfaceMaterial = 'wall' | 'metal' | 'wood' | 'flesh';

export interface WeaponDef {
  id: WeaponId;
  name: string;
  slot: 'primary' | 'sidearm';
  damage: number;
  pellets: number;
  spreadRad: number;
  fireIntervalSec: number;
  magSize: number;
  reloadSec: number;
  range: number;
  unlimitedReserve: boolean;
  automatic: boolean;
  pierce: number;
  moveSpeedMul: number;
  rarity?: WeaponRarity;
  knockback?: number;
  firingMoveSpeedMul?: number;
}

export interface WeaponSlotState {
  weaponId: WeaponId;
  mag: number;
  /** Upgrade tier 1..3 (defaults to 1 when omitted in legacy checkpoints). */
  tier?: WeaponTier;
}

export interface PlayerInput {
  seq: number;
  moveX: number;
  moveY: number;
  aimAngle: number;
  fire: boolean;
  reload: boolean;
  interact: boolean;
  dash: boolean;
  swap: boolean;
  useUtility: boolean;
  ready: boolean;
  /** One-shot touch release and cancellation edges, consumed by the authoritative tick. */
  interactTap?: boolean;
  interactCancel?: boolean;
  pressed?: Partial<Record<'reload' | 'dash' | 'swap' | 'useUtility' | 'ready', boolean>>;
  /** Makes this utility pocket active (applied before `useUtility` on the same tick). */
  selectUtility?: UtilityType;
  /** Optional world-space target coordinates for thrown utilities (Frag Grenade). */
  throwTargetX?: number;
  throwTargetY?: number;
}

export function createNeutralInput(seq = 0): PlayerInput {
  return {
    seq,
    moveX: 0,
    moveY: 0,
    aimAngle: 0,
    fire: false,
    reload: false,
    interact: false,
    dash: false,
    swap: false,
    useUtility: false,
    ready: false,
  };
}

export interface PlayerState {
  isBot?: true;
  id: string;
  name: string;
  colorIndex: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  aimAngle: number;
  hp: number;
  maxHp: number;
  status: PlayerStatus;
  bleedoutTimer: number;
  reviveProgress: number;
  reviverId: string | null;
  activeSlot: 'primary' | 'sidearm';
  primary: WeaponSlotState | null;
  sidearm: WeaponSlotState;
  /** Independent pocket counts, each 0..UTILITY_CAP. */
  utilities: UtilityCounts;
  activeUtility: UtilityType;
  ammo: number;
  salvage: number;
  /** Continuous seconds spent outside the compound during a siege (0 indoors or in prep). */
  exposure: number;
  /** Countdown to the next treeline ambush while exposed. */
  ambushTimer: number;
  /** Seconds left on a telegraphed treeline ambush (0 when none is preparing). */
  ambushTell?: number;
  ambushTellX?: number;
  ambushTellY?: number;
  /** Cooldown before outdoor gunfire can trim the ambush timer again. */
  yardNoiseCooldown?: number;
  fireCooldown: number;
  reloadTimer: number;
  stimTimer: number;
  dashTimer: number;
  dashCooldown: number;
  dashDirX: number;
  dashDirY: number;
  interactProgress: number;
  interactHeldSec: number;
  interactCommitted: boolean;
  interactTargetId: string | null;
  interactTargetKind: 'container' | 'revive' | 'barricade' | 'window' | 'generator' | 'bench' | null;
  ready: boolean;
  lastProcessedSeq: number;
  kills: number;
  /** Internal edge-detection flags (reset on restore). */
  prevSwap: boolean;
  prevUseUtility: boolean;
  prevReady: boolean;
  prevDash: boolean;
  prevInteract: boolean;
}

export interface EnemyState {
  id: string;
  kind: EnemyKind;
  isBoss?: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  hp: number;
  maxHp: number;
  radius: number;
  speed: number;
  attackCooldown: number;
  slowTimer: number;
  rootTimer?: number;
  /** Compact action animation state synced in snapshots. */
  animState?: EnemyAnimState;
  animTimer?: number;
  animPhase?: number;
  animSwing?: 1 | -1;
  /** Active window crawl state (engine-internal crossing interpolation). */
  crawlWindowId?: string;
  crawlTimer?: number;
  crawlStartX?: number;
  crawlStartY?: number;
  crawlEndX?: number;
  crawlEndY?: number;
  /** Marksman laser lock state (0..MARKSMAN_LOCK_SEC). */
  aimTimer?: number;
  aimTargetX?: number;
  aimTargetY?: number;
  /** Breacher boss telegraph & charge state. */
  telegraphTimer?: number;
  chargeTimer?: number;
  chargeCooldown?: number;
  chargeDirX?: number;
  chargeDirY?: number;
  /** Treeline ambusher spawned against a player lingering outside during a siege. */
  ambush?: true;
  /** Night tempo archetype for regular wave spawns. */
  tempo?: EnemyTempo;
  /** Natural (non-Shambler) speed, used by the straggler catch-up. */
  baseSpeed?: number;
  /** Juggernaut burst state. */
  burstRemaining?: number;
  burstCooldown?: number;
}

export interface ProjectileState {
  id: string;
  kind: 'acid' | 'frag' | 'jugg_round';
  ownerId: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  damage: number;
  ttl: number;
  maxTtl?: number;
  startX?: number;
  startY?: number;
  targetX?: number;
  targetY?: number;
}

export interface DoorwayBarricadeState {
  id: string;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
  orientation: 'h' | 'v';
  tier: BarricadeTier;
  interior?: true;
  doubleDoor?: true;
  wasDamaged?: true;
  /** Physical leaf position, independent of reinforcement. */
  doorOpen?: boolean;
  /** Light leaf HP when shut without a barricade (enemies can bash it open). */
  leafHp?: number;
  hp: number;
  maxHp: number;
}

export interface MapWindow extends Rect {
  id: string;
  label: string;
  orientation: 'h' | 'v';
}

export interface WindowState extends MapWindow {
  glassIntact: boolean;
  tier: WindowBarricadeTier;
  hp: number;
  maxHp: number;
}

export interface TrapSlotState {
  id: string;
  kind: 'wire' | 'barrel' | DeployableKind;
  x: number;
  y: number;
  radius: number;
  hp: number;
  maxHp: number;
  built: boolean;
  cost: number;
  bounds?: Rect;
  sprung?: true;
  ownerId?: string;
}

export interface WorklampState {
  id: string;
  x: number;
  y: number;
  angle: number;
  hp: number;
  maxHp: number;
  built: boolean;
  cost: number;
}

export interface GeneratorState extends Rect {
  hp: number;
  maxHp: number;
  online: boolean;
  /** Stayed online for the whole current wave (earns the defense bonus). */
  intact: boolean;
}

export interface InteriorDoorState {
  id: string;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
  orientation: 'h' | 'v';
  status: InteriorDoorStatus;
  hp: number;
  maxHp: number;
  swingDir: 1 | -1;
}

export interface SupplyStationState {
  id: string;
  kind: 'ammo' | 'medkit' | 'workbench' | 'armory' | 'ordnance';
  x: number;
  y: number;
  cost: number;
  label: string;
}

export type LootContainerKind = 'weapon_case' | 'med_cabinet' | 'patrol_trunk' | 'tool_cache' | 'supply_crate';

export interface LootContainerState {
  id: string;
  kind: LootContainerKind;
  x: number;
  y: number;
  opened: boolean;
  openProgress: number;
  openerId: string | null;
}

export interface FloorDropState {
  id: string;
  kind: 'salvage' | 'ammo' | 'weapon' | 'utility';
  x: number;
  y: number;
  amount: number;
  weaponId?: WeaponId;
  weaponTier?: WeaponTier;
  utilityType?: UtilityType;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ZoneRect extends Rect {
  kind: 'grass' | 'road' | 'sidewalk' | 'compound_floor' | 'outbuilding_floor' | 'parking_lot';
  label?: string;
  poi?: boolean;
  surface?: 'dirt';
  floor?: 'wood' | 'concrete' | 'tile';
  lampRadius?: number;
  lampTint?: 'warm' | 'cold';
}

export interface MapWall extends Rect {
  kind?: 'fence';
}

export interface CoverRect extends Rect {
  kind: 'car' | 'counter' | 'crate' | 'cruiser' | 'van' | 'generator';
  color?: string;
  angle?: number;
}

export interface MapDecal {
  kind: 'cell_bars' | 'parking_lines' | 'helipad_mark' | 'tactical_stripe';
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface MapDef {
  id: MapId;
  name: string;
  width: number;
  height: number;
  compoundBounds: Rect;
  zones: ZoneRect[];
  walls: MapWall[];
  lowCover: CoverRect[];
  /** Compound Generator footprint (also listed in lowCover so it collides). */
  generator?: CoverRect;
  decals?: MapDecal[];
  doorways: Array<{
    id: string;
    label: string;
    x: number;
    y: number;
    w: number;
    h: number;
    orientation: 'h' | 'v';
    interiorDoor?: boolean;
    doubleDoor?: true;
  }>;
  windows: MapWindow[];
  trapSlots: Array<{
    id: string;
    kind: 'wire' | 'barrel';
    x: number;
    y: number;
    radius: number;
    cost: number;
  }>;
  worklampSlots: Array<{
    id: string;
    x: number;
    y: number;
    angle: number;
    cost: number;
  }>;
  supplyStations: SupplyStationState[];
  containerSpawns: Array<{
    id: string;
    kind: LootContainerKind;
    x: number;
    y: number;
  }>;
  playerSpawns: Array<{ x: number; y: number }>;
  enemySpawns: Array<{ x: number; y: number }>;
  training?: {
    moveZone: { x: number; y: number; radius: number };
    weaponCaseId: string;
    toolCacheId: string;
    barricadeId: string;
  };
}

export type SimEvent =
  | {
      type: 'shot';
      playerId: string;
      weaponId: WeaponId;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      hitEnemy?: boolean;
      hitSurface?: SurfaceMaterial;
    }
  | {
      type: 'enemy_shot';
      enemyId: string;
      kind: EnemyKind;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
    }
  | { type: 'shield_block'; enemyId: string; x: number; y: number }
  | { type: 'enemy_hit'; enemyId: string; x: number; y: number; damage: number }
  | { type: 'enemy_killed'; enemyId: string; kind: EnemyKind; x: number; y: number; killerId: string }
  | { type: 'player_hit'; playerId: string; x: number; y: number; damage: number }
  | { type: 'player_downed'; playerId: string; x: number; y: number }
  | { type: 'player_revived'; playerId: string; reviverId: string; x: number; y: number }
  | { type: 'player_dead'; playerId: string; x: number; y: number }
  | { type: 'player_healed'; playerId: string; x: number; y: number; amount: number }
  | { type: 'stim_used'; playerId: string; x: number; y: number }
  | { type: 'reload_start'; playerId: string; weaponId: WeaponId }
  | { type: 'reload_done'; playerId: string; weaponId: WeaponId }
  | { type: 'dash'; playerId: string; x: number; y: number }
  | { type: 'container_opened'; containerId: string; kind: LootContainerState['kind']; x: number; y: number }
  | { type: 'pickup'; playerId: string; kind: FloorDropState['kind']; label: string; x: number; y: number }
  | { type: 'barricade_built'; barricadeId: string; tier: BarricadeTier; x: number; y: number; hp: number }
  | { type: 'barricade_damaged'; barricadeId: string; tier: BarricadeTier; x: number; y: number; hp: number }
  | { type: 'barricade_broken'; barricadeId: string; tier: BarricadeTier; x: number; y: number }
  | { type: 'door_toggled'; doorId: string; open: boolean; x: number; y: number; material: 'wood' | 'steel' }
  | { type: 'window_shattered'; windowId: string; x: number; y: number }
  | { type: 'window_barricaded'; windowId: string; tier: 1 | 2; x: number; y: number; hp: number }
  | { type: 'window_damaged'; windowId: string; tier: 1 | 2; x: number; y: number; hp: number }
  | { type: 'window_broken'; windowId: string; tier: 1 | 2; x: number; y: number }
  | { type: 'acid_splat'; x: number; y: number }
  | { type: 'trap_placed'; trapId: string; kind: TrapSlotState['kind']; x: number; y: number }
  | { type: 'trap_sprung'; trapId: string; x: number; y: number }
  | { type: 'sandbag_hit'; x: number; y: number; broken: boolean }
  | { type: 'worklamp_placed'; worklampId: string; x: number; y: number; hp: number }
  | { type: 'worklamp_damaged'; worklampId: string; x: number; y: number; hp: number }
  | { type: 'worklamp_broken'; worklampId: string; x: number; y: number }
  | { type: 'door_kicked'; doorId: string; x: number; y: number }
  | { type: 'door_damaged'; doorId: string; x: number; y: number; hp: number }
  | { type: 'zombie_breach'; x: number; y: number }
  | { type: 'door_broken'; doorId: string; x: number; y: number }
  | { type: 'workbench_upgraded'; tier: WorkbenchTier; x: number; y: number }
  | { type: 'explosion'; x: number; y: number; radius: number }
  | { type: 'generator_damaged'; x: number; y: number; hp: number }
  | { type: 'generator_warning'; x: number; y: number; threshold: 75 | 40 }
  | { type: 'generator_down'; x: number; y: number }
  | { type: 'generator_repaired'; playerId: string; x: number; y: number }
  | { type: 'generator_bonus'; wave: number; amount: number }
  | { type: 'ambush'; playerId: string; x: number; y: number }
  | { type: 'ambush_warning'; playerId: string; x: number; y: number }
  | { type: 'night_stir'; x: number; y: number }
  | { type: 'dawn_breaking'; wave: number }
  | { type: 'wave_start'; wave: number; totalEnemies: number; bossKind?: EnemyKind; nightTwist?: NightTwist }
  | { type: 'wave_clear'; wave: number }
  | { type: 'victory'; wave: number; mode: GameMode }
  | { type: 'game_over'; wave: number };

export interface RunStats {
  kills: number;
  revives: number;
  /** Completed doorway builds, repairs, and upgrades, excluding windows. */
  doorsReinforced: number;
  /** Bear traps sprung, tripwire mines detonated, and barrels exploded. */
  trapsTriggered: number;
  /** Enemy HP removed, excluding overkill. */
  damageDealt: number;
  /** Highest wave entered, including the initial prep. */
  waveReached: number;
  /** Waves cleared without allowing the generator to go offline. */
  generatorSavedCount: number;
}

export interface GameState {
  tutorialStep?: TutorialStep;
  botCount: number;
  nightTwist: NightTwist | null;
  seed: number;
  rngState: number;
  mapId: MapId;
  mode: GameMode;
  targetWaves: number;
  tick: number;
  phase: GamePhase;
  wave: number;
  phaseTimer: number;
  enemiesRemainingToSpawn: number;
  spawnTimer: number;
  /** Spawn pulses left in this wave, including the one underway. */
  pulsesLeft: number;
  /** Regular spawns left in the current pulse (0 = no pulse cap, spawn continuously). */
  pulseSpawnLeft: number;
  /** Fast Runners still owed to the current Waves 1-2 pulse. */
  pulseRunnersLeft: number;
  /** Quiet lull countdown between pulses. */
  lullTimer: number;
  /** enemySpawns index the next Shambler pulse gathers around (-1 = random). */
  pulseAnchor: number;
  stirPending: boolean;
  /** Seconds the last one or two regular enemies have loitered outside after all pulses spawned. */
  stragglerTimer: number;
  /** Seconds left in the survival `dawn` sub-phase (0 when not breaking). */
  dawnTimer: number;
  /** Explicit test fast-forward: skip the dawn fade. */
  skipDawn?: true;
  /** Last outdoor gunshot during a siege, luring unalerted enemies. */
  yardNoise?: { x: number; y: number; ttl: number };
  pendingBoss?: EnemyKind;
  nextEntitySeq: number;
  friendlyFire: boolean;
  players: Record<string, PlayerState>;
  playerOrder: string[];
  enemies: EnemyState[];
  projectiles: ProjectileState[];
  barricades: DoorwayBarricadeState[];
  windows: WindowState[];
  traps: TrapSlotState[];
  worklamps: WorklampState[];
  interiorDoors: InteriorDoorState[];
  generator: GeneratorState | null;
  workbenchTier: WorkbenchTier;
  workbenchProgress: number;
  workbenchCraftIdx: number;
  containers: LootContainerState[];
  drops: FloorDropState[];
  runStats: RunStats;
  totalKills: number;
  barricadesBuilt: number;
  revives: number;
}

export interface Snapshot {
  tutorialStep?: TutorialStep;
  nightTwist: NightTwist | null;
  tick: number;
  mapId: MapId;
  mode: GameMode;
  targetWaves: number;
  phase: GamePhase;
  wave: number;
  phaseTimer: number;
  enemiesRemaining: number;
  /** Seconds left in the survival dawn fade (0 when not breaking). */
  dawnTimer: number;
  /** Survival siege status for the HUD (absent in Prep and the Training Yard). */
  nightStatus?: NightStatus;
  runStats: RunStats;
  totalKills: number;
  barricadesBuilt: number;
  revives: number;
  workbenchTier: WorkbenchTier;
  workbenchProgress: number;
  workbenchCraftIdx: number;
  players: PlayerState[];
  enemies: EnemyState[];
  projectiles: ProjectileState[];
  barricades: DoorwayBarricadeState[];
  windows: WindowState[];
  traps: TrapSlotState[];
  worklamps: WorklampState[];
  interiorDoors: InteriorDoorState[];
  generator: GeneratorState | null;
  containers: LootContainerState[];
  drops: FloorDropState[];
}

export interface CheckpointData {
  botCount?: number;
  nightTwist?: NightTwist | null;
  version: 1;
  seed: number;
  rngState: number;
  mapId?: MapId;
  mode?: GameMode;
  wave: number;
  totalKills: number;
  runStats?: RunStats;
  barricadesBuilt?: number;
  revives?: number;
  workbenchTier?: WorkbenchTier;
  workbenchProgress?: number;
  workbenchCraftIdx?: number;
  players: Array<{
    isBot?: true;
    id: string;
    name: string;
    colorIndex: number;
    primary: WeaponSlotState | null;
    sidearm: WeaponSlotState;
    utilities?: UtilityCounts;
    activeUtility?: UtilityType;
    /** Pre-pockets checkpoints stored a single utility slot. */
    utility?: UtilityType | null;
    utilityCount?: number;
    ammo: number;
    salvage: number;
    kills: number;
  }>;
  barricades: Array<{ id: string; hp: number; tier?: BarricadeTier; wasDamaged?: true; doorOpen?: boolean; leafHp?: number }>;
  windows?: Array<{ id: string; glassIntact: boolean; tier: WindowBarricadeTier; hp: number }>;
  traps: Array<{ id: string; built: boolean; hp: number; sprung?: true; ownerId?: string }>;
  worklamps?: Array<{ id: string; built: boolean; hp: number }>;
  interiorDoors?: Array<{ id: string; status: InteriorDoorStatus; hp: number }>;
  generator?: { hp: number; maxHp?: number };
}

export interface InteractPrompt {
  label: string;
  /** Optional concise touch-only label (omits keyboard hints like [E]). */
  touchLabel?: string;
  cost?: number;
  affordable?: boolean;
  kind: 'revive' | 'container' | 'drop' | 'barricade' | 'window' | 'trap' | 'worklamp' | 'bench' | 'interior_door' | 'generator';
  targetId: string;
  progress?: number;
  upgradeTier?: 2 | 3;
  deployable?: DeployableKind;
  /** True when tapping toggles open/close for free while holding builds a barricade. */
  dualTapHold?: boolean;
}
