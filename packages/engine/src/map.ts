import {
  BARREL_COST,
  BARRICADE_MAX_HP,
  BENCH_AMMO_COST,
  BENCH_MEDKIT_COST,
  DoorwayBarricadeState,
  MapDef,
  MapId,
  Rect,
  TrapSlotState,
  WIRE_COST,
} from './types.js';

const WALL_T = 24;

/**
 * Map 1: Suburban Safehouse (~3200x2800).
 * - Central roofless cutaway Compound with >= 200 wide doorways (>= 180 req)
 *   and >= 140 indoor cover clearance (>= 90 req).
 * - Surrounded by sidewalks, asphalt streets, parked cars, and 4 lootable outbuildings.
 */
export function createNeighborhoodMap(): MapDef {
  const width = 3200;
  const height = 2800;

  const compoundBounds: Rect = { x: 1100, y: 1000, w: 1000, h: 800 };

  const zones: MapDef['zones'] = [
    { x: 0, y: 0, w: width, h: height, kind: 'grass' },
    { x: 640, y: 560, w: 1920, h: 240, kind: 'road' },
    { x: 640, y: 2000, w: 1920, h: 240, kind: 'road' },
    { x: 640, y: 560, w: 260, h: 1680, kind: 'road' },
    { x: 2300, y: 560, w: 260, h: 1680, kind: 'road' },
    { x: 1470, y: 0, w: 260, h: 560, kind: 'road' },
    { x: 1470, y: 2240, w: 260, h: 560, kind: 'road' },
    { x: 0, y: 1270, w: 640, h: 260, kind: 'road' },
    { x: 2560, y: 1270, w: 640, h: 260, kind: 'road' },

    { x: 900, y: 800, w: 1400, h: 1200, kind: 'sidewalk' },
    { x: 1100, y: 1000, w: 1000, h: 800, kind: 'compound_floor', label: 'SAFEHOUSE' },

    { x: 180, y: 160, w: 400, h: 340, kind: 'outbuilding_floor', label: 'CORNER MART' },
    { x: 2620, y: 160, w: 400, h: 340, kind: 'outbuilding_floor', label: 'AUTO GARAGE' },
    { x: 180, y: 2300, w: 400, h: 340, kind: 'outbuilding_floor', label: 'CLINIC' },
    { x: 2620, y: 2300, w: 400, h: 340, kind: 'outbuilding_floor', label: 'HARDWARE' },
  ];

  const walls: Rect[] = [
    // Central compound exterior walls
    { x: 1100, y: 1000, w: 400, h: WALL_T },
    { x: 1700, y: 1000, w: 400, h: WALL_T },
    { x: 1100, y: 1776, w: 400, h: WALL_T },
    { x: 1700, y: 1776, w: 400, h: WALL_T },
    { x: 1100, y: 1000, w: WALL_T, h: 300 },
    { x: 1100, y: 1500, w: WALL_T, h: 300 },
    { x: 2076, y: 1000, w: WALL_T, h: 300 },
    { x: 2076, y: 1500, w: WALL_T, h: 300 },

    // Interior room dividers (300-wide interior doorways)
    { x: 1380, y: 1024, w: WALL_T, h: 226 },
    { x: 1380, y: 1550, w: WALL_T, h: 226 },
    { x: 1796, y: 1024, w: WALL_T, h: 226 },
    { x: 1796, y: 1550, w: WALL_T, h: 226 },

    // NW Corner Mart
    { x: 180, y: 160, w: 400, h: WALL_T },
    { x: 180, y: 160, w: WALL_T, h: 340 },
    { x: 180, y: 476, w: 120, h: WALL_T },
    { x: 500, y: 476, w: 80, h: WALL_T },
    { x: 556, y: 160, w: WALL_T, h: 70 },
    { x: 556, y: 430, w: WALL_T, h: 70 },

    // NE Auto Garage
    { x: 2620, y: 160, w: 400, h: WALL_T },
    { x: 2996, y: 160, w: WALL_T, h: 340 },
    { x: 2620, y: 476, w: 80, h: WALL_T },
    { x: 2900, y: 476, w: 120, h: WALL_T },
    { x: 2620, y: 160, w: WALL_T, h: 70 },
    { x: 2620, y: 430, w: WALL_T, h: 70 },

    // SW Clinic
    { x: 180, y: 2616, w: 400, h: WALL_T },
    { x: 180, y: 2300, w: WALL_T, h: 340 },
    { x: 180, y: 2300, w: 120, h: WALL_T },
    { x: 500, y: 2300, w: 80, h: WALL_T },
    { x: 556, y: 2300, w: WALL_T, h: 70 },
    { x: 556, y: 2570, w: WALL_T, h: 70 },

    // SE Hardware
    { x: 2620, y: 2616, w: 400, h: WALL_T },
    { x: 2996, y: 2300, w: WALL_T, h: 340 },
    { x: 2620, y: 2300, w: 80, h: WALL_T },
    { x: 2900, y: 2300, w: 120, h: WALL_T },
    { x: 2620, y: 2300, w: WALL_T, h: 70 },
    { x: 2620, y: 2570, w: WALL_T, h: 70 },
  ];

  const lowCover: MapDef['lowCover'] = [
    { x: 1545, y: 1185, w: 110, h: 42, kind: 'counter' },
    { x: 1545, y: 1573, w: 110, h: 42, kind: 'counter' },
    { x: 1060, y: 635, w: 128, h: 58, kind: 'car', color: '#4d657d' },
    { x: 1960, y: 655, w: 128, h: 58, kind: 'car', color: '#8f4c42' },
    { x: 1120, y: 2085, w: 128, h: 58, kind: 'car', color: '#6b7556' },
    { x: 1940, y: 2065, w: 128, h: 58, kind: 'car', color: '#7a7568' },
    { x: 725, y: 1020, w: 58, h: 128, kind: 'car', color: '#5b6670' },
    { x: 745, y: 1640, w: 58, h: 128, kind: 'car', color: '#846949' },
    { x: 2410, y: 1030, w: 58, h: 128, kind: 'car', color: '#475c6c' },
    { x: 2390, y: 1650, w: 58, h: 128, kind: 'car', color: '#754e4e' },
    { x: 350, y: 900, w: 68, h: 68, kind: 'crate' },
    { x: 2780, y: 900, w: 68, h: 68, kind: 'crate' },
    { x: 350, y: 1840, w: 68, h: 68, kind: 'crate' },
    { x: 2780, y: 1840, w: 68, h: 68, kind: 'crate' },
  ];

  const doorways: MapDef['doorways'] = [
    { id: 'door_n', label: 'North Door', x: 1500, y: 1000, w: 200, h: WALL_T, orientation: 'h' },
    { id: 'door_s', label: 'South Door', x: 1500, y: 1776, w: 200, h: WALL_T, orientation: 'h' },
    { id: 'door_w', label: 'West Door', x: 1100, y: 1300, w: WALL_T, h: 200, orientation: 'v' },
    { id: 'door_e', label: 'East Door', x: 2076, y: 1300, w: WALL_T, h: 200, orientation: 'v' },
  ];

  const trapSlots: MapDef['trapSlots'] = [
    { id: 'wire_n', kind: 'wire', x: 1600, y: 910, radius: 52, cost: WIRE_COST },
    { id: 'wire_s', kind: 'wire', x: 1600, y: 1890, radius: 52, cost: WIRE_COST },
    { id: 'wire_w', kind: 'wire', x: 1010, y: 1400, radius: 52, cost: WIRE_COST },
    { id: 'wire_e', kind: 'wire', x: 2190, y: 1400, radius: 52, cost: WIRE_COST },
    { id: 'barrel_nw', kind: 'barrel', x: 1410, y: 880, radius: 22, cost: BARREL_COST },
    { id: 'barrel_se', kind: 'barrel', x: 1790, y: 1920, radius: 22, cost: BARREL_COST },
    { id: 'barrel_sw', kind: 'barrel', x: 960, y: 1570, radius: 22, cost: BARREL_COST },
    { id: 'barrel_ne', kind: 'barrel', x: 2240, y: 1230, radius: 22, cost: BARREL_COST },
  ];

  const supplyStations: MapDef['supplyStations'] = [
    { id: 'bench_ammo', kind: 'ammo', x: 1490, y: 1400, cost: BENCH_AMMO_COST, label: 'Ammo Bench' },
    { id: 'bench_medkit', kind: 'medkit', x: 1710, y: 1400, cost: BENCH_MEDKIT_COST, label: 'Medkit Bench' },
  ];

  const containerSpawns: MapDef['containerSpawns'] = [
    { id: 'crate_yard_n', kind: 'weapon', x: 1600, y: 830 },
    { id: 'crate_yard_s', kind: 'supply', x: 1600, y: 1965 },
    { id: 'crate_nw_1', kind: 'weapon', x: 280, y: 260 },
    { id: 'crate_nw_2', kind: 'supply', x: 450, y: 250 },
    { id: 'crate_ne_1', kind: 'weapon', x: 2900, y: 260 },
    { id: 'crate_ne_2', kind: 'supply', x: 2740, y: 260 },
    { id: 'crate_sw_1', kind: 'med', x: 280, y: 2520 },
    { id: 'crate_sw_2', kind: 'weapon', x: 450, y: 2520 },
    { id: 'crate_se_1', kind: 'supply', x: 2900, y: 2520 },
    { id: 'crate_se_2', kind: 'weapon', x: 2740, y: 2520 },
    { id: 'crate_alley_w', kind: 'med', x: 460, y: 1120 },
    { id: 'crate_alley_e', kind: 'supply', x: 2740, y: 1680 },
  ];

  const playerSpawns = [
    { x: 1600, y: 1340 },
    { x: 1600, y: 1460 },
    { x: 1260, y: 1340 },
    { x: 1260, y: 1460 },
    { x: 1940, y: 1340 },
    { x: 1940, y: 1460 },
  ];

  const enemySpawns = [
    { x: 1540, y: 70 },
    { x: 1660, y: 70 },
    { x: 960, y: 70 },
    { x: 2240, y: 70 },
    { x: 1540, y: 2730 },
    { x: 1660, y: 2730 },
    { x: 960, y: 2730 },
    { x: 2240, y: 2730 },
    { x: 70, y: 1330 },
    { x: 70, y: 1470 },
    { x: 70, y: 800 },
    { x: 70, y: 2000 },
    { x: 3130, y: 1330 },
    { x: 3130, y: 1470 },
    { x: 3130, y: 800 },
    { x: 3130, y: 2000 },
  ];

  return {
    id: 'safehouse',
    name: 'Safehouse',
    width,
    height,
    compoundBounds,
    zones,
    walls,
    lowCover,
    doorways,
    trapSlots,
    supplyStations,
    containerSpawns,
    playerSpawns,
    enemySpawns,
  };
}

/**
 * Map 2: Central Police Precinct (~3200x2800).
 * - Multi-room police station: Main Lobby, Holding Cells (west), Armory/Evidence (east),
 *   and paved South Parking Lot with patrol cruisers.
 * - Surrounded by wide avenues (>= 240 lanes) and 4 lootable perimeter buildings.
 * - All doorways >= 200 (>= 180 req), all indoor cover clearance >= 136 (>= 90 req).
 */
export function createPrecinctMap(): MapDef {
  const width = 3200;
  const height = 2800;

  const compoundBounds: Rect = { x: 1040, y: 960, w: 1120, h: 880 };

  const zones: MapDef['zones'] = [
    // Urban civic lawn & outer pavement base
    { x: 0, y: 0, w: width, h: height, kind: 'grass' },
    // Wide perimeter loop avenues (>= 260 wide)
    { x: 580, y: 520, w: 2040, h: 260, kind: 'road' }, // North boulevard
    { x: 580, y: 2140, w: 2040, h: 240, kind: 'road' }, // South avenue
    { x: 580, y: 520, w: 260, h: 1860, kind: 'road' }, // West avenue
    { x: 2360, y: 520, w: 260, h: 1860, kind: 'road' }, // East avenue
    // Entry roads to map edge
    { x: 1470, y: 0, w: 260, h: 520, kind: 'road' },
    { x: 1470, y: 2380, w: 260, h: 420, kind: 'road' },
    { x: 0, y: 1270, w: 580, h: 260, kind: 'road' },
    { x: 2620, y: 1270, w: 580, h: 260, kind: 'road' },

    // Civic plaza sidewalk around Precinct
    { x: 840, y: 780, w: 1520, h: 1080, kind: 'sidewalk' },
    // Paved south patrol parking lot
    { x: 840, y: 1840, w: 1520, h: 300, kind: 'parking_lot', label: 'PATROL LOT' },

    // Central Police Station interior cutaway floor
    { x: 1040, y: 960, w: 1120, h: 880, kind: 'compound_floor', label: 'PRECINCT HQ' },

    // 4 Outer Lootable Buildings
    { x: 160, y: 140, w: 380, h: 340, kind: 'outbuilding_floor', label: 'DISPATCH' },
    { x: 2660, y: 140, w: 380, h: 340, kind: 'outbuilding_floor', label: 'BAIL BONDS' },
    { x: 160, y: 2320, w: 380, h: 340, kind: 'outbuilding_floor', label: 'IMPOUND' },
    { x: 2660, y: 2320, w: 380, h: 340, kind: 'outbuilding_floor', label: 'FORENSICS' },
  ];

  const decals: MapDef['decals'] = [
    // Holding cell bars (visual cutaway decals in West Wing)
    { kind: 'cell_bars', x: 1068, y: 990, w: 308, h: 120 },
    { kind: 'cell_bars', x: 1068, y: 1690, w: 308, h: 120 },
    // Armory tactical floor markings (East Wing)
    { kind: 'tactical_stripe', x: 1836, y: 1004, w: 280, h: 90 },
    { kind: 'tactical_stripe', x: 1836, y: 1706, w: 280, h: 90 },
    // Painted parking stall lines in South Patrol Lot
    { kind: 'parking_lines', x: 920, y: 1920, w: 460, h: 160 },
    { kind: 'parking_lines', x: 1820, y: 1920, w: 460, h: 160 },
  ];

  const walls: Rect[] = [
    // ===== PRECINCT EXTERIOR WALLS (x: 1040..2160, y: 960..1840) =====
    // North wall (doorway x: 1500..1700 = 200 wide)
    { x: 1040, y: 960, w: 460, h: WALL_T },
    { x: 1700, y: 960, w: 460, h: WALL_T },
    // South wall (doorway x: 1500..1700 = 200 wide)
    { x: 1040, y: 1816, w: 460, h: WALL_T },
    { x: 1700, y: 1816, w: 460, h: WALL_T },
    // West wall (doorway y: 1300..1500 = 200 tall)
    { x: 1040, y: 960, w: WALL_T, h: 340 },
    { x: 1040, y: 1500, w: WALL_T, h: 340 },
    // East wall (doorway y: 1300..1500 = 200 tall)
    { x: 2136, y: 960, w: WALL_T, h: 340 },
    { x: 2136, y: 1500, w: WALL_T, h: 340 },

    // ===== INTERIOR PARTITIONS (Holding Cells West, Armory/Evidence East) =====
    // West divider (x=1380): 280-wide central doorway y [1260..1540]
    { x: 1380, y: 984, w: WALL_T, h: 276 },
    { x: 1380, y: 1540, w: WALL_T, h: 276 },
    // East divider (x=1796): 280-wide central doorway y [1260..1540]
    { x: 1796, y: 984, w: WALL_T, h: 276 },
    { x: 1796, y: 1540, w: WALL_T, h: 276 },

    // ===== OUTBUILDING 1: NW DISPATCH (x: 160..540, y: 140..480) =====
    { x: 160, y: 140, w: 380, h: WALL_T },
    { x: 160, y: 140, w: WALL_T, h: 340 },
    // South 200-wide doorway [260..460]
    { x: 160, y: 456, w: 100, h: WALL_T },
    { x: 460, y: 456, w: 80, h: WALL_T },
    // East 200-wide doorway [210..410]
    { x: 516, y: 140, w: WALL_T, h: 70 },
    { x: 516, y: 410, w: WALL_T, h: 70 },

    // ===== OUTBUILDING 2: NE BAIL BONDS (x: 2660..3040, y: 140..480) =====
    { x: 2660, y: 140, w: 380, h: WALL_T },
    { x: 3016, y: 140, w: WALL_T, h: 340 },
    // South 200-wide doorway [2740..2940]
    { x: 2660, y: 456, w: 80, h: WALL_T },
    { x: 2940, y: 456, w: 100, h: WALL_T },
    // West 200-wide doorway [210..410]
    { x: 2660, y: 140, w: WALL_T, h: 70 },
    { x: 2660, y: 410, w: WALL_T, h: 70 },

    // ===== OUTBUILDING 3: SW IMPOUND (x: 160..540, y: 2320..2660) =====
    { x: 160, y: 2636, w: 380, h: WALL_T },
    { x: 160, y: 2320, w: WALL_T, h: 340 },
    // North 200-wide doorway [260..460]
    { x: 160, y: 2320, w: 100, h: WALL_T },
    { x: 460, y: 2320, w: 80, h: WALL_T },
    // East 200-wide doorway [2390..2590]
    { x: 516, y: 2320, w: WALL_T, h: 70 },
    { x: 516, y: 2590, w: WALL_T, h: 70 },

    // ===== OUTBUILDING 4: SE FORENSICS (x: 2660..3040, y: 2320..2660) =====
    { x: 2660, y: 2636, w: 380, h: WALL_T },
    { x: 3016, y: 2320, w: WALL_T, h: 340 },
    // North 200-wide doorway [2740..2940]
    { x: 2660, y: 2320, w: 80, h: WALL_T },
    { x: 2940, y: 2320, w: 100, h: WALL_T },
    // West 200-wide doorway [2390..2590]
    { x: 2660, y: 2320, w: WALL_T, h: 70 },
    { x: 2660, y: 2590, w: WALL_T, h: 70 },
  ];

  // Low cover: indoor desks maintain >= 136 clearance from all walls (>= 90 req)
  const lowCover: MapDef['lowCover'] = [
    // Precinct Lobby Reception & Evidence Desks
    { x: 1540, y: 1170, w: 120, h: 42, kind: 'counter' },
    { x: 1540, y: 1588, w: 120, h: 42, kind: 'counter' },
    // Patrol Cruisers in South Parking Lot (wide clearance from doors)
    { x: 1080, y: 1965, w: 132, h: 58, kind: 'cruiser', color: '#1e293b' },
    { x: 1988, y: 1965, w: 132, h: 58, kind: 'cruiser', color: '#1e293b' },
    // Perimeter Patrol Cruisers & Cars on wide avenues
    { x: 1060, y: 615, w: 132, h: 58, kind: 'cruiser', color: '#1e293b' },
    { x: 2010, y: 615, w: 132, h: 58, kind: 'cruiser', color: '#1e293b' },
    { x: 680, y: 1010, w: 58, h: 132, kind: 'cruiser', color: '#1e293b' },
    { x: 680, y: 1650, w: 58, h: 128, kind: 'car', color: '#586776' },
    { x: 2460, y: 1010, w: 58, h: 128, kind: 'car', color: '#64748b' },
    { x: 2460, y: 1650, w: 58, h: 132, kind: 'cruiser', color: '#1e293b' },
    // Alley supply cover crates
    { x: 320, y: 900, w: 68, h: 68, kind: 'crate' },
    { x: 2810, y: 900, w: 68, h: 68, kind: 'crate' },
    { x: 320, y: 1840, w: 68, h: 68, kind: 'crate' },
    { x: 2810, y: 1840, w: 68, h: 68, kind: 'crate' },
  ];

  const doorways: MapDef['doorways'] = [
    { id: 'door_n', label: 'Lobby Entrance', x: 1500, y: 960, w: 200, h: WALL_T, orientation: 'h' },
    { id: 'door_s', label: 'Sally Port', x: 1500, y: 1816, w: 200, h: WALL_T, orientation: 'h' },
    { id: 'door_w', label: 'Cell Block Door', x: 1040, y: 1300, w: WALL_T, h: 200, orientation: 'v' },
    { id: 'door_e', label: 'Armory Gate', x: 2136, y: 1300, w: WALL_T, h: 200, orientation: 'v' },
  ];

  const trapSlots: MapDef['trapSlots'] = [
    { id: 'wire_n', kind: 'wire', x: 1600, y: 870, radius: 52, cost: WIRE_COST },
    { id: 'wire_s', kind: 'wire', x: 1600, y: 1925, radius: 52, cost: WIRE_COST },
    { id: 'wire_w', kind: 'wire', x: 950, y: 1400, radius: 52, cost: WIRE_COST },
    { id: 'wire_e', kind: 'wire', x: 2250, y: 1400, radius: 52, cost: WIRE_COST },
    { id: 'barrel_nw', kind: 'barrel', x: 1400, y: 850, radius: 22, cost: BARREL_COST },
    { id: 'barrel_se', kind: 'barrel', x: 1800, y: 1940, radius: 22, cost: BARREL_COST },
    { id: 'barrel_sw', kind: 'barrel', x: 910, y: 1575, radius: 22, cost: BARREL_COST },
    { id: 'barrel_ne', kind: 'barrel', x: 2290, y: 1225, radius: 22, cost: BARREL_COST },
  ];

  const supplyStations: MapDef['supplyStations'] = [
    { id: 'bench_ammo', kind: 'ammo', x: 1480, y: 1400, cost: BENCH_AMMO_COST, label: 'Armory Bench' },
    { id: 'bench_medkit', kind: 'medkit', x: 1720, y: 1400, cost: BENCH_MEDKIT_COST, label: 'Trauma Bench' },
  ];

  const containerSpawns: MapDef['containerSpawns'] = [
    { id: 'crate_yard_n', kind: 'weapon', x: 1600, y: 790 },
    { id: 'crate_yard_s', kind: 'supply', x: 1600, y: 2045 },
    { id: 'crate_nw_1', kind: 'weapon', x: 255, y: 245 },
    { id: 'crate_nw_2', kind: 'supply', x: 420, y: 245 },
    { id: 'crate_ne_1', kind: 'weapon', x: 2940, y: 245 },
    { id: 'crate_ne_2', kind: 'supply', x: 2770, y: 245 },
    { id: 'crate_sw_1', kind: 'med', x: 255, y: 2540 },
    { id: 'crate_sw_2', kind: 'weapon', x: 420, y: 2540 },
    { id: 'crate_se_1', kind: 'supply', x: 2940, y: 2540 },
    { id: 'crate_se_2', kind: 'weapon', x: 2770, y: 2540 },
    { id: 'crate_alley_w', kind: 'med', x: 410, y: 1120 },
    { id: 'crate_alley_e', kind: 'supply', x: 2790, y: 1680 },
  ];

  const playerSpawns = [
    { x: 1600, y: 1340 },
    { x: 1600, y: 1460 },
    { x: 1220, y: 1340 },
    { x: 1220, y: 1460 },
    { x: 1980, y: 1340 },
    { x: 1980, y: 1460 },
  ];

  const enemySpawns = [
    { x: 1540, y: 70 },
    { x: 1660, y: 70 },
    { x: 960, y: 70 },
    { x: 2240, y: 70 },
    { x: 1540, y: 2730 },
    { x: 1660, y: 2730 },
    { x: 960, y: 2730 },
    { x: 2240, y: 2730 },
    { x: 70, y: 1330 },
    { x: 70, y: 1470 },
    { x: 70, y: 800 },
    { x: 70, y: 2000 },
    { x: 3130, y: 1330 },
    { x: 3130, y: 1470 },
    { x: 3130, y: 800 },
    { x: 3130, y: 2000 },
  ];

  return {
    id: 'precinct',
    name: 'Precinct',
    width,
    height,
    compoundBounds,
    zones,
    walls,
    lowCover,
    decals,
    doorways,
    trapSlots,
    supplyStations,
    containerSpawns,
    playerSpawns,
    enemySpawns,
  };
}

export const MAPS: Record<MapId, MapDef> = {
  safehouse: createNeighborhoodMap(),
  precinct: createPrecinctMap(),
};

export function getMapById(mapId: MapId | undefined): MapDef {
  return mapId === 'precinct' ? MAPS.precinct : MAPS.safehouse;
}

export const DEFAULT_MAP: MapDef = MAPS.safehouse;

export function createInitialBarricades(map: MapDef): DoorwayBarricadeState[] {
  return map.doorways.map((d) => ({
    id: d.id,
    label: d.label,
    x: d.x,
    y: d.y,
    w: d.w,
    h: d.h,
    orientation: d.orientation,
    hp: 0,
    maxHp: BARRICADE_MAX_HP,
  }));
}

export function createInitialTraps(map: MapDef): TrapSlotState[] {
  return map.trapSlots.map((t) => ({
    id: t.id,
    kind: t.kind,
    x: t.x,
    y: t.y,
    radius: t.radius,
    hp: t.kind === 'barrel' ? 40 : 100,
    maxHp: t.kind === 'barrel' ? 40 : 100,
    built: false,
    cost: t.cost,
  }));
}

export function isInsideCompound(x: number, y: number, map: MapDef): boolean {
  const b = map.compoundBounds;
  return x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
}

export function clamp(val: number, min: number, max: number): number {
  return val < min ? min : val > max ? max : val;
}

export function distSq(ax: number, ay: number, bx: number, by: number): number {
  const dx = ax - bx;
  const dy = ay - by;
  return dx * dx + dy * dy;
}

export function dist(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(ax - bx, ay - by);
}

/**
 * Push a circle out of an axis-aligned rectangle if overlapping.
 */
export function resolveCircleRect(
  pos: { x: number; y: number },
  radius: number,
  rect: Rect
): boolean {
  const closestX = clamp(pos.x, rect.x, rect.x + rect.w);
  const closestY = clamp(pos.y, rect.y, rect.y + rect.h);
  const dx = pos.x - closestX;
  const dy = pos.y - closestY;
  const d2 = dx * dx + dy * dy;

  if (d2 >= radius * radius) return false;

  if (d2 > 1e-8) {
    const d = Math.sqrt(d2);
    const push = radius - d;
    pos.x += (dx / d) * push;
    pos.y += (dy / d) * push;
    return true;
  }

  const left = pos.x - rect.x;
  const right = rect.x + rect.w - pos.x;
  const top = pos.y - rect.y;
  const bottom = rect.y + rect.h - pos.y;
  const minEdge = Math.min(left, right, top, bottom);
  if (minEdge === left) pos.x = rect.x - radius;
  else if (minEdge === right) pos.x = rect.x + rect.w + radius;
  else if (minEdge === top) pos.y = rect.y - radius;
  else pos.y = rect.y + rect.h + radius;
  return true;
}

export function circleIntersectsRect(cx: number, cy: number, radius: number, rect: Rect): boolean {
  const closestX = clamp(cx, rect.x, rect.x + rect.w);
  const closestY = clamp(cy, rect.y, rect.y + rect.h);
  const dx = cx - closestX;
  const dy = cy - closestY;
  return dx * dx + dy * dy < radius * radius;
}

/**
 * Resolve circle movement against world bounds, walls, low cover, and active barricades (for enemies).
 */
export function resolveEntityCollisions(
  pos: { x: number; y: number },
  radius: number,
  map: MapDef,
  barricades: readonly DoorwayBarricadeState[],
  blockedByBarricades: boolean
): void {
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < map.walls.length; i++) {
      resolveCircleRect(pos, radius, map.walls[i]);
    }
    for (let i = 0; i < map.lowCover.length; i++) {
      resolveCircleRect(pos, radius, map.lowCover[i]);
    }
    if (blockedByBarricades) {
      for (let i = 0; i < barricades.length; i++) {
        const b = barricades[i];
        if (b.hp > 0) {
          resolveCircleRect(pos, radius, b);
        }
      }
    }
    pos.x = clamp(pos.x, radius + 4, map.width - radius - 4);
    pos.y = clamp(pos.y, radius + 4, map.height - radius - 4);
  }
}

export function rayRectT(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  rect: Rect
): number | null {
  const dx = x2 - x1;
  const dy = y2 - y1;
  let tmin = 0;
  let tmax = 1;

  if (Math.abs(dx) < 1e-8) {
    if (x1 < rect.x || x1 > rect.x + rect.w) return null;
  } else {
    const invD = 1 / dx;
    let t1 = (rect.x - x1) * invD;
    let t2 = (rect.x + rect.w - x1) * invD;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }

  if (Math.abs(dy) < 1e-8) {
    if (y1 < rect.y || y1 > rect.y + rect.h) return null;
  } else {
    const invD = 1 / dy;
    let t1 = (rect.y - y1) * invD;
    let t2 = (rect.y + rect.h - y1) * invD;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }

  return tmin >= 0 && tmin <= 1 ? tmin : null;
}

export function raycastWalls(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  map: MapDef
): { hit: boolean; x: number; y: number; t: number } {
  let bestT = 1;
  let hit = false;
  for (let i = 0; i < map.walls.length; i++) {
    const t = rayRectT(x1, y1, x2, y2, map.walls[i]);
    if (t !== null && t < bestT) {
      bestT = t;
      hit = true;
    }
  }
  return {
    hit,
    t: bestT,
    x: x1 + (x2 - x1) * bestT,
    y: y1 + (y2 - y1) * bestT,
  };
}

export function rayCircleT(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  cx: number,
  cy: number,
  r: number
): number | null {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const fx = x1 - cx;
  const fy = y1 - cy;
  const a = dx * dx + dy * dy;
  if (a < 1e-8) return null;
  const b = 2 * (fx * dx + fy * dy);
  const c = fx * fx + fy * fy - r * r;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;
  const sqrtD = Math.sqrt(disc);
  const t1 = (-b - sqrtD) / (2 * a);
  if (t1 >= 0 && t1 <= 1) return t1;
  const t2 = (-b + sqrtD) / (2 * a);
  if (t2 >= 0 && t2 <= 1) return t2;
  return null;
}
