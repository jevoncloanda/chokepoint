import {
  BARREL_COST,
  BARRICADE_MAX_HP,
  BENCH_AMMO_COST,
  BENCH_FRAG_COST,
  BENCH_MEDKIT_COST,
  BENCH_T2_WEAPON_COST,
  CoverRect,
  DoorwayBarricadeState,
  GameState,
  GENERATOR_MAX_HP,
  GeneratorState,
  INTERIOR_DOOR_MAX_HP,
  InteriorDoorState,
  MapDef,
  MapId,
  MapWindow,
  Rect,
  TrapSlotState,
  WindowState,
  WIRE_COST,
  WORKBENCH_T2_COST,
  WORKLAMP_COST,
  WORKLAMP_MAX_HP,
  WorklampState,
  WorkbenchTier,
} from './types.js';

const WALL_T = 24;
const WIDTH = 5600;
const HEIGHT = 4800;

type Doorway = MapDef['doorways'][number];
type Wall = MapDef['walls'][number];
type WallOpening = Rect & { orientation: 'h' | 'v' };

function doorway(
  id: string,
  label: string,
  x: number,
  y: number,
  span: number,
  orientation: Doorway['orientation'] = 'h',
  interiorDoor = false,
  doubleDoor = false,
): Doorway {
  return {
    id,
    label,
    x,
    y,
    w: orientation === 'h' ? span : WALL_T,
    h: orientation === 'v' ? span : WALL_T,
    orientation,
    ...(interiorDoor ? { interiorDoor: true } : {}),
    ...(doubleDoor ? { doubleDoor: true as const } : {}),
  };
}

function windowOpening(
  id: string,
  label: string,
  x: number,
  y: number,
  span: number,
  orientation: 'h' | 'v' = 'h',
): MapWindow {
  return {
    id,
    label,
    x,
    y,
    w: orientation === 'h' ? span : WALL_T,
    h: orientation === 'v' ? span : WALL_T,
    orientation,
  };
}

/** Construct a wall and its jambs from one or more doorway/window openings. */
function wall(
  x: number,
  y: number,
  w: number,
  h: number,
  openings?: WallOpening | WallOpening[],
  kind?: Wall['kind'],
): Wall[] {
  if (!openings) return [{ x, y, w, h, kind }];
  const list = (Array.isArray(openings) ? openings : [openings]).slice();
  if (list.length === 0) return [{ x, y, w, h, kind }];
  const horizontal = w >= h;
  list.sort((a, b) => (horizontal ? a.x - b.x : a.y - b.y));
  const segments: Wall[] = [];
  let cursor = horizontal ? x : y;
  const end = horizontal ? x + w : y + h;
  for (const op of list) {
    const start = horizontal ? op.x : op.y;
    const opEnd = horizontal ? op.x + op.w : op.y + op.h;
    if (start > cursor) {
      segments.push(horizontal
        ? { x: cursor, y, w: start - cursor, h, kind }
        : { x, y: cursor, w, h: start - cursor, kind });
    }
    if (opEnd > cursor) cursor = opEnd;
  }
  if (end > cursor) {
    segments.push(horizontal
      ? { x: cursor, y, w: end - cursor, h, kind }
      : { x, y: cursor, w, h: end - cursor, kind });
  }
  return segments;
}

function enclosure(x: number, y: number, w: number, h: number, entry: Doorway, kind?: Wall['kind']): Wall[] {
  return [
    ...wall(x, y, w, WALL_T, entry.y === y && entry.orientation === 'h' ? entry : undefined, kind),
    ...wall(x, y + h - WALL_T, w, WALL_T, entry.y === y + h - WALL_T ? entry : undefined, kind),
    ...wall(x, y, WALL_T, h, entry.x === x && entry.orientation === 'v' ? entry : undefined, kind),
    ...wall(x + w - WALL_T, y, WALL_T, h, entry.x === x + w - WALL_T ? entry : undefined, kind),
  ];
}

const grass: MapDef['zones'][number] = { x: 0, y: 0, w: WIDTH, h: HEIGHT, kind: 'grass' };

export function createNeighborhoodMap(): MapDef {
  // Single doors (112-116) for rooms/side entrances; Double door (210) for Garage Bay
  const north = doorway('door_n', 'Living Room Door', 1544, 1000, 112);
  const porch = doorway('door_s', 'Front Porch Door', 1552, 1956, 116);
  const west = doorway('door_w', 'Dining Side Door', 1060, 1674, 112, 'v');
  const garage = doorway('door_e', 'Garage Bay', 2336, 1065, 210, 'v', false, true);
  const kitchen = doorway('kitchen_entry', 'Kitchen Door', 1474, 1526, 112, 'h', true);
  const hall = doorway('hall_entry', 'Hall Door', 1796, 1418, 112, 'v', true);
  const garageEntry = doorway('garage_entry', 'Garage Hall Door', 2004, 1316, 112, 'h', true);
  const shed = doorway('shed_entry', 'Woodshed', 429, 576, 112);
  const mart = doorway('mart_entry', 'Corner Mart', 2610, 1274, 112, 'v');
  const shack = doorway('shack_entry', 'Shack', 548, 2164, 112, 'v');

  const winNW = windowOpening('win_nw', 'Living Room Window', 1220, 1000, 100, 'h');
  const winW = windowOpening('win_w', 'West Parlor Window', 1060, 1240, 100, 'v');
  const winSW = windowOpening('win_sw', 'Kitchen Window', 1200, 2076, 100, 'h');
  const winSE = windowOpening('win_se', 'Hallway Window', 2020, 1576, 100, 'h');

  return expandMap({
    id: 'safehouse',
    name: 'Safehouse',
    width: WIDTH,
    height: HEIGHT,
    compoundBounds: { x: 1060, y: 1000, w: 1300, h: 1100 },
    zones: [
      grass,
      { kind: 'road', x: 0, y: 2440, w: 2560, h: 320 },
      { kind: 'road', x: 2240, y: 1770, w: 320, h: 990 },
      { kind: 'road', x: 2240, y: 1610, w: 960, h: 320 },
      { kind: 'road', x: 2380, y: 0, w: 210, h: 1610 },
      { kind: 'parking_lot', x: 1840, y: 2440, w: 380, h: 115, label: 'DELIVERY VAN ROADBLOCK', poi: true },
      { kind: 'sidewalk', x: 1390, y: 1956, w: 430, h: 484, label: 'FRONT WALK' },
      { kind: 'compound_floor', x: 1060, y: 1000, w: 760, h: 550, floor: 'wood', lampRadius: 245, label: 'LIVING ROOM' },
      { kind: 'compound_floor', x: 1060, y: 1550, w: 760, h: 430, floor: 'tile', lampRadius: 195, label: 'KITCHEN / DINING' },
      { kind: 'compound_floor', x: 1820, y: 1000, w: 540, h: 340, floor: 'concrete', lampRadius: 158, label: 'GARAGE' },
      { kind: 'compound_floor', x: 1820, y: 1340, w: 540, h: 260, floor: 'wood', lampRadius: 116, label: 'HALL' },
      { kind: 'compound_floor', x: 1060, y: 1980, w: 390, h: 120, floor: 'tile' },
      { kind: 'sidewalk', x: 1450, y: 1980, w: 370, h: 120, label: 'FRONT PORCH' },
      { poi: true, kind: 'outbuilding_floor', x: 320, y: 340, w: 340, h: 260, floor: 'wood', label: 'ABANDONED TOOL SHED' },
      { poi: true, kind: 'outbuilding_floor', x: 2610, y: 1060, w: 450, h: 440, floor: 'tile', label: 'CORNER MART' },
      { poi: true, kind: 'outbuilding_floor', x: 210, y: 1960, w: 362, h: 390, floor: 'wood', label: 'NEIGHBOR SHACK' },
    ],
    walls: [
      ...wall(1060, 1000, 1300, WALL_T, [winNW, north]),
      ...wall(1060, 1000, WALL_T, 1100, [winW, west]),
      ...wall(1060, 2076, 414, WALL_T, winSW),
      ...wall(1450, 1970, WALL_T, 130),
      ...wall(1450, 1956, 370, WALL_T, porch),
      ...wall(1796, 1600, WALL_T, 380),
      ...wall(1796, 1576, 564, WALL_T, winSE),
      ...wall(2336, 1000, WALL_T, 600, garage),
      ...wall(1060, 1526, 736, WALL_T, kitchen),
      ...wall(1796, 1000, WALL_T, 600, hall),
      ...wall(1820, 1316, 540, WALL_T, garageEntry),
      ...enclosure(320, 340, 340, 260, shed),
      ...enclosure(2610, 1060, 450, 440, mart),
      ...enclosure(210, 1960, 362, 390, shack),
    ],
    lowCover: [
      { x: 1225, y: 1190, w: 134, h: 64, kind: 'counter' },
      { x: 1245, y: 1770, w: 162, h: 70, kind: 'counter' },
      { x: 1930, y: 1130, w: 144, h: 60, kind: 'car', color: '#596453' },
      { x: 2820, y: 1285, w: 102, h: 54, kind: 'counter' },
      { x: 1910, y: 2444, w: 176, h: 80, kind: 'van', color: '#9a805f' },
      { x: 2300, y: 1620, w: 140, h: 64, kind: 'car', color: '#713f37' },
      { x: 2300, y: 652, w: 64, h: 143, kind: 'car', color: '#526674' },
    ],
    doorways: [north, porch, west, garage, kitchen, hall, garageEntry, shed, mart, shack],
    windows: [winNW, winW, winSW, winSE],
    trapSlots: [
      { id: 'wire_n', kind: 'wire', x: 1600, y: 910, radius: 52, cost: WIRE_COST },
      { id: 'wire_s', kind: 'wire', x: 1610, y: 2055, radius: 52, cost: WIRE_COST },
      { id: 'wire_w', kind: 'wire', x: 980, y: 1730, radius: 52, cost: WIRE_COST },
      { id: 'wire_e', kind: 'wire', x: 2460, y: 1160, radius: 52, cost: WIRE_COST },
      { id: 'barrel_nw', kind: 'barrel', x: 1400, y: 910, radius: 22, cost: BARREL_COST },
      { id: 'barrel_se', kind: 'barrel', x: 1790, y: 2160, radius: 22, cost: BARREL_COST },
      { id: 'barrel_sw', kind: 'barrel', x: 952, y: 1880, radius: 22, cost: BARREL_COST },
      { id: 'barrel_ne', kind: 'barrel', x: 2510, y: 1320, radius: 22, cost: BARREL_COST },
    ],
    worklampSlots: [
      { id: 'lamp_n', x: 1455, y: 1085, angle: -Math.PI / 2, cost: WORKLAMP_COST },
      { id: 'lamp_s', x: 1495, y: 1890, angle: Math.PI / 2, cost: WORKLAMP_COST },
      { id: 'lamp_w', x: 1135, y: 1615, angle: Math.PI, cost: WORKLAMP_COST },
      { id: 'lamp_e', x: 2260, y: 1085, angle: 0, cost: WORKLAMP_COST },
    ],
    supplyStations: [
      { id: 'bench_ammo', kind: 'ammo', x: 2200, y: 1185, cost: BENCH_AMMO_COST, label: 'Garage Ammo Bench' },
      { id: 'bench_medkit', kind: 'medkit', x: 1230, y: 1655, cost: BENCH_MEDKIT_COST, label: 'Kitchen Med Bench' },
      { id: 'bench_workbench', kind: 'workbench', x: 1685, y: 1115, cost: WORKBENCH_T2_COST, label: 'Compound Workbench' },
      { id: 'bench_armory', kind: 'armory', x: 1430, y: 1115, cost: BENCH_T2_WEAPON_COST, label: 'Weapon Rack' },
      { id: 'bench_ordnance', kind: 'ordnance', x: 2080, y: 1465, cost: BENCH_FRAG_COST, label: 'Ordnance Box' },
    ],
    containerSpawns: [
      { id: 'crate_yard_n', kind: 'weapon_case', x: 1600, y: 830 },
      { id: 'crate_shed', kind: 'tool_cache', x: 454, y: 440 },
      { id: 'crate_mart_stock', kind: 'supply_crate', x: 2910, y: 1170 },
      { id: 'crate_mart_meds', kind: 'med_cabinet', x: 2840, y: 1410 },
      { id: 'crate_van', kind: 'patrol_trunk', x: 2095, y: 2570 },
      { id: 'crate_shack', kind: 'med_cabinet', x: 350, y: 2100 },
      { id: 'crate_garage', kind: 'tool_cache', x: 2000, y: 1255 },
    ],
    playerSpawns: [
      { x: 1600, y: 1340 }, { x: 1500, y: 1275 }, { x: 1155, y: 1350 },
      { x: 1530, y: 1700 }, { x: 1660, y: 1800 }, { x: 2025, y: 1470 },
    ],
    enemySpawns: [],
  });
}

export function createPrecinctMap(): MapDef {
  // Double doors for Lobby, Inner/Outer Sally Port, Impound Gate; Single doors (112) for service & interior wings
  const north = doorway('door_n', 'Lobby Entrance', 1502, 960, 196, 'h', false, true);
  const sally = doorway('door_s', 'Inner Sally Port', 1527, 1406, 216, 'h', false, true);
  const west = doorway('door_w', 'Cellblock Service Door', 940, 1554, 112, 'v');
  const east = doorway('door_e', 'Armory Service Door', 2336, 1264, 112, 'v');
  const westHall = doorway('cell_corridor', 'Cellblock Corridor', 1336, 1244, 112, 'v');
  const eastHall = doorway('armory_entry', 'Armory Entry', 1906, 1139, 112, 'v', true);
  const cellNorth = doorway('holding_north', 'Holding A', 1074, 1170, 112, 'h', true);
  const cellSouth = doorway('holding_south', 'Holding B', 1084, 1720, 112, 'h', true);
  const evidence = doorway('evidence_entry', 'Evidence Room', 2084, 1470, 112, 'h', true);
  const gate = doorway('courtyard_gate', 'Outer Sally-Port Gate', 1520, 2020, 220, 'h', false, true);
  const impound = doorway('impound_gate', 'Impound Lot Gate', 674, 1505, 210, 'v', false, true);
  const annex = doorway('generator_entry', 'Generator Annex', 1184, 486, 112);
  const diner = doorway('diner_entry', 'Roadside Diner', 2774, 2310, 112);
  const checkpoint = doorway('checkpoint_entry', 'Emergency Checkpoint', 2800, 508, 200, 'h', false, true);

  const winNW = windowOpening('win_nw', 'Holding A Window', 1090, 960, 100, 'h');
  const winNE = windowOpening('win_ne', 'Armory Window', 2080, 960, 100, 'h');
  const winE = windowOpening('win_e', 'Evidence Window', 2336, 1700, 100, 'v');
  const winSW = windowOpening('win_sw', 'Holding B Window', 1090, 2116, 100, 'h');

  return expandMap({
    id: 'precinct',
    name: 'Precinct',
    width: WIDTH,
    height: HEIGHT,
    compoundBounds: { x: 940, y: 960, w: 1420, h: 1180 },
    zones: [
      grass,
      { kind: 'road', x: 0, y: 2190, w: 2570, h: 390 },
      { kind: 'road', x: 2370, y: 1950, w: 830, h: 330 },
      { kind: 'road', x: 2380, y: 0, w: 230, h: 1950 },
      { kind: 'road', x: 660, y: 520, w: 1950, h: 216 },
      { kind: 'parking_lot', x: 150, y: 1150, w: 548, h: 722, label: 'IMPOUND LOT', poi: true },
      { kind: 'sidewalk', x: 1380, y: 1430, w: 526, h: 614, label: 'SALLY PORT' },
      { kind: 'sidewalk', x: 2690, y: 300, w: 390, h: 232, label: 'NATIONAL GUARD CHECKPOINT', poi: true },
      { kind: 'compound_floor', x: 1360, y: 960, w: 546, h: 470, floor: 'tile', lampRadius: 208, label: 'LOBBY' },
      { kind: 'compound_floor', x: 940, y: 960, w: 420, h: 234, floor: 'concrete', lampRadius: 100, label: 'HOLDING A' },
      { kind: 'compound_floor', x: 940, y: 1194, w: 420, h: 526, floor: 'tile', lampRadius: 178, label: 'CELLBLOCK CORRIDOR' },
      { kind: 'compound_floor', x: 940, y: 1720, w: 420, h: 420, floor: 'concrete', lampRadius: 169, label: 'HOLDING B' },
      { kind: 'compound_floor', x: 1906, y: 960, w: 454, h: 534, floor: 'concrete', lampRadius: 190, label: 'ARMORY' },
      { kind: 'compound_floor', x: 1906, y: 1494, w: 454, h: 550, floor: 'tile', lampRadius: 192, label: 'EVIDENCE' },
      { poi: true, kind: 'outbuilding_floor', x: 980, y: 210, w: 452, h: 300, floor: 'concrete', label: 'GENERATOR ANNEX' },
      { poi: true, kind: 'outbuilding_floor', x: 2590, y: 2310, w: 480, h: 340, floor: 'tile', label: 'ROADSIDE DINER' },
    ],
    walls: [
      ...wall(940, 960, 1420, WALL_T, [winNW, north, winNE]),
      ...wall(940, 960, WALL_T, 1180, west),
      ...wall(1336, 960, WALL_T, 1180, westHall),
      ...wall(940, 2116, 420, WALL_T, winSW),
      ...wall(940, 1170, 420, WALL_T, cellNorth),
      ...wall(940, 1720, 420, WALL_T, cellSouth),
      ...wall(1360, 1406, 546, WALL_T, sally),
      ...wall(1906, 960, WALL_T, 1084, eastHall),
      ...wall(2336, 960, WALL_T, 1084, [east, winE]),
      ...wall(1906, 1470, 454, WALL_T, evidence),
      ...wall(1906, 2020, 454, WALL_T),
      ...wall(1360, 2020, 546, WALL_T, gate, 'fence'),
      ...enclosure(150, 1150, 548, 722, impound, 'fence'),
      ...enclosure(980, 210, 452, 300, annex),
      ...enclosure(2590, 2310, 480, 340, diner),
      ...wall(2690, 508, 390, WALL_T, checkpoint),
      ...wall(3056, 300, WALL_T, 232),
    ],
    lowCover: [
      { x: 1485, y: 1155, w: 146, h: 44, kind: 'counter' },
      { x: 1080, y: 1484, w: 86, h: 42, kind: 'counter' },
      { x: 2060, y: 1650, w: 132, h: 48, kind: 'counter' },
      { x: 1440, y: 1670, w: 62, h: 142, kind: 'cruiser', color: '#273344' },
      { x: 273, y: 1310, w: 149, h: 100, kind: 'cruiser', color: '#263448', angle: -0.28 },
      { x: 306, y: 1710, w: 149, h: 100, kind: 'cruiser', color: '#313746', angle: 0.29 },
      { x: 2640, y: 1825, w: 142, h: 60, kind: 'cruiser', color: '#283341' },
      { x: 2790, y: 2485, w: 140, h: 48, kind: 'counter' },
    ],
    decals: [
      { kind: 'cell_bars', x: 964, y: 1000, w: 345, h: 124 },
      { kind: 'cell_bars', x: 964, y: 1940, w: 345, h: 152 },
      { kind: 'tactical_stripe', x: 1948, y: 990, w: 360, h: 108 },
      { kind: 'parking_lines', x: 205, y: 1260, w: 368, h: 170 },
      { kind: 'parking_lines', x: 205, y: 1670, w: 368, h: 170 },
      { kind: 'tactical_stripe', x: 1538, y: 1530, w: 315, h: 395 },
    ],
    doorways: [north, sally, west, east, westHall, eastHall, cellNorth, cellSouth, evidence, gate, impound, annex, diner, checkpoint],
    windows: [winNW, winNE, winE, winSW],
    trapSlots: [
      { id: 'wire_n', kind: 'wire', x: 1600, y: 875, radius: 52, cost: WIRE_COST },
      { id: 'wire_s', kind: 'wire', x: 1635, y: 1506, radius: 52, cost: WIRE_COST },
      { id: 'wire_w', kind: 'wire', x: 854, y: 1605, radius: 52, cost: WIRE_COST },
      { id: 'wire_e', kind: 'wire', x: 2450, y: 1320, radius: 52, cost: WIRE_COST },
      { id: 'barrel_nw', kind: 'barrel', x: 1290, y: 870, radius: 22, cost: BARREL_COST },
      { id: 'barrel_se', kind: 'barrel', x: 1820, y: 2100, radius: 22, cost: BARREL_COST },
      { id: 'barrel_sw', kind: 'barrel', x: 820, y: 1815, radius: 22, cost: BARREL_COST },
      { id: 'barrel_ne', kind: 'barrel', x: 2490, y: 1100, radius: 22, cost: BARREL_COST },
      { id: 'wire_gate', kind: 'wire', x: 1630, y: 2090, radius: 52, cost: WIRE_COST },
    ],
    worklampSlots: [
      { id: 'lamp_n', x: 1455, y: 1045, angle: -Math.PI / 2, cost: WORKLAMP_COST },
      { id: 'lamp_s', x: 1465, y: 1355, angle: Math.PI / 2, cost: WORKLAMP_COST },
      { id: 'lamp_w', x: 1015, y: 1465, angle: Math.PI, cost: WORKLAMP_COST },
      { id: 'lamp_e', x: 2265, y: 1175, angle: 0, cost: WORKLAMP_COST },
    ],
    supplyStations: [
      { id: 'bench_ammo', kind: 'ammo', x: 2180, y: 1370, cost: BENCH_AMMO_COST, label: 'Armory Bench' },
      { id: 'bench_medkit', kind: 'medkit', x: 1820, y: 1285, cost: BENCH_MEDKIT_COST, label: 'Lobby Trauma Bench' },
      { id: 'bench_workbench', kind: 'workbench', x: 1760, y: 1080, cost: WORKBENCH_T2_COST, label: 'Precinct Workbench' },
      { id: 'bench_armory', kind: 'armory', x: 2120, y: 1080, cost: BENCH_T2_WEAPON_COST, label: 'Armory Rack' },
      { id: 'bench_ordnance', kind: 'ordnance', x: 2010, y: 1820, cost: BENCH_FRAG_COST, label: 'Evidence Ordnance' },
    ],
    containerSpawns: [
      { id: 'crate_yard_n', kind: 'weapon_case', x: 1600, y: 790 },
      { id: 'crate_courtyard', kind: 'supply_crate', x: 1810, y: 1920 },
      { id: 'crate_impound', kind: 'patrol_trunk', x: 525, y: 1745 },
      { id: 'crate_generator', kind: 'weapon_case', x: 1160, y: 350 },
      { id: 'crate_diner', kind: 'med_cabinet', x: 2670, y: 2450 },
      { id: 'crate_checkpoint', kind: 'weapon_case', x: 2920, y: 400 },
      { id: 'crate_evidence', kind: 'supply_crate', x: 2150, y: 1860 },
      { id: 'crate_cells', kind: 'med_cabinet', x: 1190, y: 1860 },
    ],
    playerSpawns: [
      { x: 1600, y: 1340 }, { x: 1750, y: 1330 }, { x: 1200, y: 1260 },
      { x: 1180, y: 1580 }, { x: 2140, y: 1240 }, { x: 2220, y: 1550 },
    ],
    enemySpawns: [],
  });
}

export function createClinicMap(): MapDef {
  // Double door for Ambulance Bay (220); Single doors (112-116) for corridors, triage, and pharmacy
  const north = doorway('door_n', 'North Operating Exit', 1594, 880, 112);
  const south = doorway('door_s', 'Main Triage Entrance', 1592, 1916, 116);
  const west = doorway('door_w', 'Ambulance Bay Doors', 900, 1490, 220, 'v', false, true);
  const east = doorway('door_e', 'Pharmacy Loading Door', 2376, 1484, 112, 'v');
  const examDoor = doorway('exam_corridor', 'Exam Corridor Door', 1594, 1276, 112, 'h', true);
  const pharmacyDoor = doorway('pharmacy_door', 'Pharmacy Vault Door', 1916, 1484, 112, 'v', true);
  const morgueDoor = doorway('morgue_door', 'Morgue Bay Door', 1360, 1539, 112, 'v', true);

  const winNW = windowOpening('win_n_w', 'West Operating Window', 1420, 1030, 100, 'v');
  const winNE = windowOpening('win_n_e', 'East Operating Window', 1856, 1030, 100, 'v');
  const winWS = windowOpening('win_w_s', 'Morgue Bay Window', 1080, 1836, 100, 'h');
  const winEN = windowOpening('win_e_n', 'Pharmacy Window', 2090, 1340, 100, 'h');

  return expandMap({
    id: 'clinic',
    name: 'Clinic',
    width: WIDTH,
    height: HEIGHT,
    compoundBounds: { x: 900, y: 880, w: 1500, h: 1060 },
    zones: [
      grass,
      { kind: 'sidewalk', x: 380, y: 1400, w: 520, h: 400, label: 'AMBULANCE APRON' },
      { kind: 'sidewalk', x: 1360, y: 1940, w: 580, h: 320, label: 'TRIAGE WALK' },
      { kind: 'sidewalk', x: 1440, y: 540, w: 420, h: 340 },
      { kind: 'compound_floor', x: 1360, y: 1300, w: 580, h: 640, floor: 'tile', lampRadius: 235, lampTint: 'warm', label: 'TRIAGE ATRIUM' },
      { kind: 'compound_floor', x: 1420, y: 880, w: 460, h: 420, floor: 'tile', lampRadius: 195, lampTint: 'cold', label: 'OPERATING CORRIDOR' },
      { kind: 'compound_floor', x: 1940, y: 1340, w: 460, h: 420, floor: 'tile', lampRadius: 185, lampTint: 'warm', label: 'PHARMACY VAULT' },
      { kind: 'compound_floor', x: 900, y: 1340, w: 460, h: 520, floor: 'concrete', lampRadius: 205, lampTint: 'cold', label: 'MORGUE & AMBULANCE BAY' },
    ],
    walls: [
      // North Exam & Operating Corridor
      ...wall(1420, 880, 460, WALL_T, north),
      ...wall(1420, 880, WALL_T, 444, winNW),
      ...wall(1856, 880, WALL_T, 444, winNE),
      ...wall(1420, 1276, 460, WALL_T, examDoor),
      // Central Reception & Triage Atrium
      ...wall(1360, 1300, 84, WALL_T),
      ...wall(1856, 1300, 84, WALL_T),
      ...wall(1360, 1916, 580, WALL_T, south),
      ...wall(1360, 1300, WALL_T, 640, morgueDoor),
      ...wall(1916, 1300, WALL_T, 640, pharmacyDoor),
      // West Morgue & Ambulance Bay
      ...wall(900, 1340, 484, WALL_T),
      ...wall(900, 1836, 484, WALL_T, winWS),
      ...wall(900, 1340, WALL_T, 520, west),
      // East Pharmacy & Supply Vault
      ...wall(1916, 1340, 484, WALL_T, winEN),
      ...wall(1916, 1736, 484, WALL_T),
      ...wall(2376, 1340, WALL_T, 420, east),
    ],
    lowCover: [
      { x: 1580, y: 1680, w: 140, h: 48, kind: 'counter' },
      { x: 1536, y: 1040, w: 72, h: 48, kind: 'counter' },
      { x: 1090, y: 1560, w: 104, h: 52, kind: 'counter' },
      { x: 2100, y: 1520, w: 110, h: 48, kind: 'counter' },
    ],
    decals: [
      { kind: 'tactical_stripe', x: 940, y: 1455, w: 390, h: 290 },
      { kind: 'tactical_stripe', x: 1465, y: 1965, w: 370, h: 110 },
    ],
    doorways: [north, south, west, east, examDoor, pharmacyDoor, morgueDoor],
    windows: [winNW, winNE, winWS, winEN],
    trapSlots: [
      { id: 'wire_n', kind: 'wire', x: 1650, y: 800, radius: 52, cost: WIRE_COST },
      { id: 'wire_s', kind: 'wire', x: 1650, y: 2015, radius: 52, cost: WIRE_COST },
      { id: 'wire_w', kind: 'wire', x: 810, y: 1600, radius: 52, cost: WIRE_COST },
      { id: 'wire_e', kind: 'wire', x: 2480, y: 1540, radius: 52, cost: WIRE_COST },
      { id: 'barrel_nw', kind: 'barrel', x: 1480, y: 800, radius: 22, cost: BARREL_COST },
      { id: 'barrel_se', kind: 'barrel', x: 1830, y: 2060, radius: 22, cost: BARREL_COST },
      { id: 'barrel_sw', kind: 'barrel', x: 800, y: 1775, radius: 22, cost: BARREL_COST },
      { id: 'barrel_ne', kind: 'barrel', x: 2510, y: 1690, radius: 22, cost: BARREL_COST },
    ],
    worklampSlots: [
      { id: 'lamp_n', x: 1495, y: 1005, angle: -Math.PI / 2, cost: WORKLAMP_COST },
      { id: 'lamp_s', x: 1495, y: 1825, angle: Math.PI / 2, cost: WORKLAMP_COST },
      { id: 'lamp_w', x: 1025, y: 1415, angle: Math.PI, cost: WORKLAMP_COST },
      { id: 'lamp_e', x: 2275, y: 1665, angle: 0, cost: WORKLAMP_COST },
    ],
    supplyStations: [
      { id: 'bench_ammo', kind: 'ammo', x: 2240, y: 1420, cost: BENCH_AMMO_COST, label: 'Pharmacy Ammo Bench' },
      { id: 'bench_medkit', kind: 'medkit', x: 1820, y: 1800, cost: BENCH_MEDKIT_COST, label: 'Triage Med Station' },
      { id: 'bench_workbench', kind: 'workbench', x: 1470, y: 1410, cost: WORKBENCH_T2_COST, label: 'Clinic Workbench' },
      { id: 'bench_armory', kind: 'armory', x: 1820, y: 1410, cost: BENCH_T2_WEAPON_COST, label: 'Trauma Weapon Rack' },
      { id: 'bench_ordnance', kind: 'ordnance', x: 1260, y: 1760, cost: BENCH_FRAG_COST, label: 'Morgue Ordnance Box' },
    ],
    containerSpawns: [
      { id: 'crate_yard_n', kind: 'weapon_case', x: 1650, y: 720 },
      { id: 'crate_pharmacy_vault', kind: 'med_cabinet', x: 2070, y: 1650 },
      { id: 'crate_morgue_bay', kind: 'tool_cache', x: 1040, y: 1740 },
    ],
    playerSpawns: [
      { x: 1650, y: 1560 }, { x: 1550, y: 1540 }, { x: 1750, y: 1540 },
      { x: 1650, y: 1180 }, { x: 1210, y: 1680 }, { x: 2070, y: 1640 },
    ],
    enemySpawns: [],
  });
}

export const COMPOUND_OFFSET = { x: 1200, y: 1000 } as const;

const RING_MIN = 1100;
const RING_MAX = 1750;

export function distanceFromCompound(x: number, y: number, bounds: Rect): number {
  return Math.hypot(x - clamp(x, bounds.x, bounds.x + bounds.w), y - clamp(y, bounds.y, bounds.y + bounds.h));
}

/** World-space top-left of each survival map's Compound Generator (64x44). */
const GENERATOR_SITES: Partial<Record<MapId, { x: number; y: number }>> = {
  safehouse: { x: 2484, y: 2360 },
  precinct: { x: 2920, y: 2160 },
  clinic: { x: 2816, y: 2396 },
};

function addOuterBuilding(
  map: MapDef, id: string, label: string, footprint: Rect, floor: MapDef['zones'][number]['floor'],
  kind: MapDef['containerSpawns'][number]['kind'],
  entrySide: 's' | 'n' = 's',
  doubleDoor = false,
): void {
  const { x, y, w, h } = footprint;
  const doorY = entrySide === 'n' ? y : y + h - WALL_T;
  const span = doubleDoor ? 196 : 112;
  const entry = doorway(`${id}_entry`, label, x + (w - span) / 2, doorY, span, 'h', false, doubleDoor);
  map.zones.push({ ...footprint, kind: 'outbuilding_floor', floor, label, poi: true });
  map.walls.push(...enclosure(x, y, w, h, entry));
  map.doorways.push(entry);
  map.containerSpawns.push({ id: `crate_${id}`, kind, x: x + w / 2, y: y + h / 2 });
}

function expandMap(map: MapDef): MapDef {
  const shift = <T extends { x: number; y: number }>(item: T): T => ({
    ...item, x: item.x + COMPOUND_OFFSET.x, y: item.y + COMPOUND_OFFSET.y,
  });
  map.compoundBounds = shift(map.compoundBounds);
  map.zones = map.zones.map((z) => z.kind === 'grass' ? z : shift(z));
  map.walls = map.walls.map(shift);
  map.lowCover = map.lowCover.map(shift);
  map.decals = map.decals?.map(shift);
  map.doorways = map.doorways.map(shift);
  map.windows = map.windows.map(shift);
  map.trapSlots = map.trapSlots.map(shift);
  map.worklampSlots = map.worklampSlots.map(shift);
  map.supplyStations = map.supplyStations.map(shift);
  map.containerSpawns = map.containerSpawns.map(shift);
  map.playerSpawns = map.playerSpawns.map(shift);

  if (map.id === 'safehouse') {
    map.zones.splice(1, 0,
      { kind: 'road', x: 0, y: 3440, w: 1200, h: 320 },
      { kind: 'road', x: 3440, y: 3760, w: 320, h: 800 },
      { kind: 'road', x: 3440, y: 3860, w: 2160, h: 320 },
      { kind: 'road', x: 4400, y: 2610, w: 1200, h: 320 },
      { kind: 'road', x: 3580, y: 0, w: 210, h: 1000 },
      { kind: 'road', x: 3580, y: 1250, w: 2020, h: 250 },
      { kind: 'road', surface: 'dirt', x: 0, y: 1050, w: 1500, h: 220 },
      { kind: 'road', surface: 'dirt', x: 610, y: 1050, w: 240, h: 2390 },
      { kind: 'road', surface: 'dirt', x: 610, y: 2620, w: 1460, h: 230 },
      { kind: 'road', surface: 'dirt', x: 0, y: 4280, w: 3760, h: 224 },
    );
    addOuterBuilding(map, 'clinic', 'RURAL CLINIC', { x: 4570, y: 815, w: 530, h: 400 }, 'tile', 'med_cabinet');
    addOuterBuilding(map, 'cabin', "HUNTER'S CABIN", { x: 455, y: 630, w: 344, h: 292 }, 'wood', 'weapon_case');
    addOuterBuilding(map, 'neighbor_garage', "NEIGHBOR'S GARAGE", { x: 700, y: 3825, w: 500, h: 336 }, 'concrete', 'tool_cache', 's', true);
    map.zones.push({ kind: 'parking_lot', x: 4540, y: 3420, w: 635, h: 425, label: 'GAS STATION CANOPY', poi: true });
    map.lowCover.push(
      { kind: 'counter', x: 4700, y: 3530, w: 124, h: 34 },
      { kind: 'counter', x: 4920, y: 3530, w: 124, h: 34 },
      { kind: 'car', x: 4720, y: 3730, w: 138, h: 60, color: '#65554a' },
    );
    map.decals = [
      { kind: 'parking_lines', x: 4580, y: 3700, w: 548, h: 105 },
      { kind: 'tactical_stripe', x: 4645, y: 3494, w: 464, h: 120 },
    ];
    map.containerSpawns.push({ id: 'crate_gas_station', kind: 'patrol_trunk', x: 4910, y: 3755 });
  } else if (map.id === 'precinct') {
    map.zones.splice(1, 0,
      { kind: 'road', x: 0, y: 3190, w: 1200, h: 390 },
      { kind: 'road', x: 3470, y: 3580, w: 300, h: 995 },
      { kind: 'road', x: 3470, y: 3770, w: 2130, h: 360 },
      { kind: 'road', x: 4400, y: 2950, w: 1200, h: 330 },
      { kind: 'road', x: 3580, y: 0, w: 230, h: 1000 },
      { kind: 'road', x: 0, y: 980, w: 4080, h: 250 },
      { kind: 'road', x: 940, y: 980, w: 265, h: 2410 },
      { kind: 'road', x: 3780, y: 1610, w: 1820, h: 260 },
      { kind: 'road', x: 0, y: 3980, w: 3240, h: 320 },
    );
    addOuterBuilding(map, 'urgent_care', 'URGENT CARE', { x: 4620, y: 800, w: 518, h: 396 }, 'tile', 'med_cabinet');
    addOuterBuilding(map, 'subway', 'SUBWAY UTILITY ANNEX', { x: 280, y: 1570, w: 404, h: 470 }, 'concrete', 'weapon_case');
    const hardware = { x: 520, y: 3620, w: 650, h: 340 };
    const gate = doorway('hardware_gate', 'Construction Yard Gate', 747, 3620, 210, 'h', false, true);
    map.zones.push({ ...hardware, kind: 'parking_lot', label: 'HARDWARE CONSTRUCTION YARD', poi: true });
    map.walls.push(...enclosure(hardware.x, hardware.y, hardware.w, hardware.h, gate, 'fence'));
    map.doorways.push(gate);
    map.lowCover.push({ kind: 'crate', x: 615, y: 3800, w: 86, h: 64 });
    map.containerSpawns.push({ id: 'crate_hardware', kind: 'tool_cache', x: 964, y: 3810 });

    map.zones.push({ kind: 'parking_lot', x: 4250, y: 3770, w: 630, h: 178, label: 'ARMORED BANK VAN CRASH', poi: true });
    map.lowCover.push(
      { kind: 'van', x: 4390, y: 3795, w: 194, h: 80, color: '#68756e' },
      { kind: 'car', x: 4660, y: 3780, w: 142, h: 59, color: '#55474c' },
    );
    map.decals?.push(
      { kind: 'tactical_stripe', x: 4310, y: 3760, w: 570, h: 178 },
      { kind: 'tactical_stripe', x: 425, y: 1650, w: 180, h: 320 },
    );
    map.containerSpawns.push({ id: 'crate_bank_van', kind: 'weapon_case', x: 4625, y: 3920 });
  } else {
    // Abandoned Clinic quarantine roads & 8 asymmetric outer POIs (5600 x 4800)
    map.zones.splice(1, 0,
      { kind: 'road', x: 0, y: 3260, w: 5600, h: 300 },
      { kind: 'road', x: 1320, y: 0, w: 260, h: 4800 },
      { kind: 'road', x: 3960, y: 820, w: 250, h: 3980 },
      { kind: 'road', x: 0, y: 940, w: 4210, h: 240 },
      { kind: 'road', surface: 'dirt', x: 4210, y: 1580, w: 1390, h: 230 },
      { kind: 'road', surface: 'dirt', x: 0, y: 2200, w: 1320, h: 220 },
    );
    // 1. Ambulance Quarantine Tent (NW)
    addOuterBuilding(map, 'quarantine_tent', 'AMBULANCE QUARANTINE TENT', { x: 420, y: 1360, w: 520, h: 350 }, 'concrete', 'med_cabinet');
    // 2. Biohazard Containment Trailer (NE)
    addOuterBuilding(map, 'biohazard_trailer', 'BIOHAZARD CONTAINMENT TRAILER', { x: 4460, y: 1040, w: 560, h: 340 }, 'tile', 'weapon_case');
    // 3. Pharmacy Delivery Van Wreck (East)
    map.zones.push({ kind: 'parking_lot', x: 4320, y: 2420, w: 620, h: 260, label: 'PHARMACY DELIVERY VAN WRECK', poi: true });
    map.lowCover.push({ kind: 'van', x: 4470, y: 2490, w: 190, h: 80, color: '#7f8c84' });
    map.containerSpawns.push({ id: 'crate_pharmacy_van', kind: 'supply_crate', x: 4790, y: 2550 });
    // 4. Parking Garage Deck (SE fenced lot)
    const deck = { x: 4420, y: 3720, w: 720, h: 460 };
    const deckGate = doorway('garage_deck_gate', 'Parking Deck Gate', 4672, 3720, 216, 'h', false, true);
    map.zones.push({ ...deck, kind: 'parking_lot', label: 'PARKING GARAGE DECK', poi: true });
    map.walls.push(...enclosure(deck.x, deck.y, deck.w, deck.h, deckGate, 'fence'));
    map.doorways.push(deckGate);
    map.lowCover.push({ kind: 'car', x: 4540, y: 3940, w: 140, h: 62, color: '#58626b' });
    map.decals?.push({ kind: 'parking_lines', x: 4490, y: 3820, w: 560, h: 170 });
    map.containerSpawns.push({ id: 'crate_garage_deck', kind: 'patrol_trunk', x: 4960, y: 3960 });
    // 5. Morgue Overflow Shed (WSW)
    addOuterBuilding(map, 'morgue_shed', 'MORGUE OVERFLOW SHED', { x: 440, y: 2620, w: 410, h: 310 }, 'concrete', 'tool_cache');
    // 6. Security Guardhouse (South)
    addOuterBuilding(map, 'guardhouse', 'SECURITY GUARDHOUSE', { x: 2040, y: 3760, w: 360, h: 280 }, 'tile', 'weapon_case', 'n');
    // 7. Blood Bank Annex (North)
    addOuterBuilding(map, 'blood_bank', 'BLOOD BANK ANNEX', { x: 2680, y: 420, w: 490, h: 370 }, 'tile', 'med_cabinet');
    // 8. Perimeter Roadblock (SW)
    map.zones.push({ kind: 'parking_lot', x: 460, y: 3760, w: 610, h: 320, label: 'PERIMETER ROADBLOCK', poi: true });
    map.lowCover.push(
      { kind: 'cruiser', x: 580, y: 3880, w: 148, h: 64, color: '#2b3947' },
      { kind: 'crate', x: 840, y: 3940, w: 76, h: 56 },
    );
    map.decals?.push({ kind: 'tactical_stripe', x: 510, y: 3800, w: 510, h: 220 });
    map.containerSpawns.push({ id: 'crate_roadblock', kind: 'patrol_trunk', x: 960, y: 3860 });
  }

  // Compound Generator: solid low cover in the main room, clear of doors, lanes, stations and spawns.
  const site = GENERATOR_SITES[map.id];
  if (site) {
    const generator: CoverRect = { kind: 'generator', x: site.x, y: site.y, w: 64, h: 44 };
    map.lowCover.push(generator);
    map.generator = generator;
  }

  // Wide exterior band, excluding compounds, POIs and solids at Breacher clearance.
  for (let y = 112; y < map.height - 100; y += 173) {
    for (let x = 112 + (Math.floor(y / 173) % 2) * 83; x < map.width - 100; x += 167) {
      const distance = distanceFromCompound(x, y, map.compoundBounds);
      if (distance < RING_MIN || distance > RING_MAX) continue;
      if (map.zones.some((z) => (z.poi || z.kind === 'outbuilding_floor') && circleIntersectsRect(x, y, 34, z))) continue;
      if (map.walls.some((w) => circleIntersectsRect(x, y, 34, w)) ||
          map.lowCover.some((c) => circleIntersectsRect(x, y, 34, c))) continue;
      map.enemySpawns.push({ x, y });
    }
  }
  return map;
}

export function createTrainingMap(): MapDef {
  const width = 2000;
  const height = 1600;
  const compoundBounds = { x: 620, y: 580, w: 760, h: 540 };
  const north = doorway('training_north', 'Yard Entrance', 944, 580, 112);
  const east = doorway('training_east', 'Service Exit', 1356, 936, 112, 'v');
  const interior = doorway('training_interior', 'Workshop Door', 944, 850, 112, 'h', true);
  return {
    id: 'tutorial',
    name: 'Training Yard',
    width,
    height,
    compoundBounds,
    training: {
      moveZone: { x: 1000, y: 480, radius: 62 },
      weaponCaseId: 'training_weapon',
      toolCacheId: 'training_tools',
      barricadeId: north.id,
    },
    zones: [
      { kind: 'grass', x: 0, y: 0, w: width, h: height },
      { kind: 'road', x: 250, y: 140, w: 1500, h: 220 },
      { kind: 'road', x: 250, y: 360, w: 220, h: 950 },
      { kind: 'road', x: 250, y: 1310, w: 1500, h: 220 },
      { kind: 'road', x: 1530, y: 360, w: 220, h: 950 },
      { kind: 'parking_lot', x: 640, y: 360, w: 720, h: 220 },
      { kind: 'compound_floor', x: 620, y: 580, w: 760, h: 270, floor: 'wood', lampRadius: 250 },
      { kind: 'compound_floor', x: 620, y: 850, w: 760, h: 270, floor: 'concrete', lampRadius: 235 },
    ],
    walls: [
      ...wall(620, 580, 760, WALL_T, north),
      ...wall(620, 1096, 760, WALL_T),
      ...wall(620, 580, WALL_T, 540),
      ...wall(1356, 580, WALL_T, 540, east),
      ...wall(644, 850, 712, WALL_T, interior),
    ],
    lowCover: [
      { kind: 'counter', x: 768, y: 710, w: 68, h: 32 },
      { kind: 'crate', x: 1155, y: 710, w: 57, h: 36 },
    ],
    doorways: [north, east, interior],
    windows: [],
    trapSlots: [{ id: 'training_wire', kind: 'wire', x: 1000, y: 292, radius: 64, cost: WIRE_COST }],
    worklampSlots: [],
    supplyStations: [
      { id: 'training_bench', kind: 'workbench', label: 'Workbench', x: 820, y: 980, cost: WORKBENCH_T2_COST },
      { id: 'training_ammo', kind: 'ammo', label: 'Ammo Bench', x: 1190, y: 970, cost: BENCH_AMMO_COST },
    ],
    containerSpawns: [
      { id: 'training_weapon', kind: 'weapon_case', x: 845, y: 415 },
      { id: 'training_tools', kind: 'tool_cache', x: 1155, y: 415 },
    ],
    playerSpawns: [{ x: 1000, y: 701 }],
    enemySpawns: [
      { x: 905, y: 190 }, { x: 1000, y: 190 }, { x: 1095, y: 190 },
      { x: 1635, y: 930 }, { x: 1635, y: 1040 },
    ],
  };
}

export const MAPS: Record<MapId, MapDef> = {
  safehouse: createNeighborhoodMap(),
  precinct: createPrecinctMap(),
  clinic: createClinicMap(),
  tutorial: createTrainingMap(),
};

export function parseMapId(mapId: string | undefined): MapId {
  if (mapId === 'precinct' || mapId === 'clinic' || mapId === 'tutorial') return mapId;
  return 'safehouse';
}

export function getMapById(mapId: MapId | undefined): MapDef {
  return MAPS[parseMapId(mapId)];
}

export const DEFAULT_MAP: MapDef = MAPS.safehouse;

export function createInitialBarricades(map: MapDef): DoorwayBarricadeState[] {
  return map.doorways
    .filter((d) => !d.interiorDoor || (!map.training &&
      isInsideCompound(d.x + d.w / 2, d.y + d.h / 2, map)))
    .map((d) => ({
      id: d.id,
      label: d.label,
      x: d.x,
      y: d.y,
      w: d.w,
      h: d.h,
      orientation: d.orientation,
      tier: 1,
      ...(d.interiorDoor ? { interior: true as const } : {}),
      ...(d.doubleDoor ? { doubleDoor: true as const } : {}),
      doorOpen: !d.interiorDoor,
      leafHp: INTERIOR_DOOR_MAX_HP,
      hp: 0,
      maxHp: BARRICADE_MAX_HP,
    }));
}

export function createInitialWindows(map: MapDef): WindowState[] {
  return map.windows.map((w) => ({
    ...w,
    glassIntact: true,
    tier: 0,
    hp: 0,
    maxHp: 0,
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

export function createInitialWorklamps(map: MapDef): WorklampState[] {
  return map.worklampSlots.map((w) => ({
    id: w.id,
    x: w.x,
    y: w.y,
    angle: w.angle,
    hp: WORKLAMP_MAX_HP,
    maxHp: WORKLAMP_MAX_HP,
    built: false,
    cost: w.cost,
  }));
}

export function getGeneratorMaxHp(workbenchTier: WorkbenchTier, squadSize: number): number {
  const baseHp = GENERATOR_MAX_HP + (workbenchTier - 1) * 200;
  return Math.round(baseHp * (1 + (clamp(squadSize, 1, 6) - 1) * 0.05));
}

export function createInitialGenerator(map: MapDef): GeneratorState | null {
  const g = map.generator;
  if (!g || map.training) return null;
  return { x: g.x, y: g.y, w: g.w, h: g.h, hp: GENERATOR_MAX_HP, maxHp: GENERATOR_MAX_HP, online: true, intact: true };
}

export function createInitialInteriorDoors(map: MapDef): InteriorDoorState[] {
  return map.doorways
    .filter((d) => d.interiorDoor)
    .map((d) => ({
      id: d.id,
      label: d.label,
      x: d.x,
      y: d.y,
      w: d.w,
      h: d.h,
      orientation: d.orientation,
      status: 'closed',
      hp: INTERIOR_DOOR_MAX_HP,
      maxHp: INTERIOR_DOOR_MAX_HP,
      swingDir: 1,
    }));
}

export function isInsideCompound(x: number, y: number, map: MapDef): boolean {
  return map.zones.some((z) =>
    z.kind === 'compound_floor' && x >= z.x && x < z.x + z.w && y >= z.y && y < z.y + z.h
  );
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

export function isInteriorDoorClosed(door: InteriorDoorState, barricades: readonly DoorwayBarricadeState[]): boolean {
  for (const b of barricades) {
    if (b.interior && b.id === door.id) return b.doorOpen === false;
  }
  return door.status === 'closed' && door.hp > 0;
}

/**
 * Resolve circle movement against the map and closed doors. Sandbags block only enemies.
 */
export function resolveEntityCollisions(
  pos: { x: number; y: number },
  radius: number,
  map: MapDef,
  barricades: readonly DoorwayBarricadeState[],
  blockedBySandbags: boolean,
  interiorDoors?: readonly InteriorDoorState[],
  traps?: readonly TrapSlotState[],
  ignoreWindowId?: string,
): void {
  // A push off one leg of a corner can overlap the other leg.
  for (let pass = 0; pass < 8; pass++) {
    const startX = pos.x;
    const startY = pos.y;
    for (let i = 0; i < map.walls.length; i++) {
      resolveCircleRect(pos, radius, map.walls[i]);
    }
    for (let i = 0; i < map.windows.length; i++) {
      const win = map.windows[i];
      if (ignoreWindowId && win.id === ignoreWindowId) continue;
      resolveCircleRect(pos, radius, win);
    }
    for (let i = 0; i < map.lowCover.length; i++) {
      resolveCircleRect(pos, radius, map.lowCover[i]);
    }
    for (const b of barricades) {
      if (!b.interior && b.doorOpen === false) resolveCircleRect(pos, radius, b);
    }
    if (interiorDoors) {
      for (const door of interiorDoors) {
        if (isInteriorDoorClosed(door, barricades)) resolveCircleRect(pos, radius, door);
      }
    }
    if (blockedBySandbags && traps) {
      for (const trap of traps) {
        if (trap.kind === 'sandbag' && trap.built && trap.bounds) resolveCircleRect(pos, radius, trap.bounds);
      }
    }
    pos.x = clamp(pos.x, radius + 4, map.width - radius - 4);
    pos.y = clamp(pos.y, radius + 4, map.height - radius - 4);
    if (Math.abs(pos.x - startX) + Math.abs(pos.y - startY) < 0.01) break;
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
  map: MapDef,
  doors?: Pick<GameState, 'barricades' | 'interiorDoors'>,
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
  if (doors) {
    const t = closedDoorHitT(doors, x1, y1, x2, y2);
    if (t < bestT) {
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

/** Closed leaves stop enemy attacks. Reinforced leaves have squad firing gaps. */
export function closedDoorHitT(
  doors: Pick<GameState, 'barricades' | 'interiorDoors'>,
  x1: number, y1: number, x2: number, y2: number, squadShot = false,
): number {
  let best = 1;
  for (const door of doors.barricades) {
    if (door.doorOpen !== false || (squadShot && door.hp > 0)) continue;
    const t = rayRectT(x1, y1, x2, y2, door);
    if (t !== null && t < best) best = t;
  }
  for (const door of doors.interiorDoors) {
    if (door.status !== 'closed' || door.hp <= 0) continue;
    // Linked doors already contributed their leaf or firing gap above.
    let linked = false;
    for (const b of doors.barricades) {
      if (b.interior && b.id === door.id) {
        linked = true;
        break;
      }
    }
    if (linked) continue;
    const t = rayRectT(x1, y1, x2, y2, door);
    if (t !== null && t < best) best = t;
  }
  return best;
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
