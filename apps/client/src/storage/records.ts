import type { GameMode, SurvivalMapId } from '@chokepoint/engine';

export const RECORDS_STORAGE_KEY = 'chokepoint_records_v1';

export interface RunRecords {
  version: 1;
  bestWave: Record<SurvivalMapId, Record<GameMode, number>>;
  totalKills: number;
  totalRevives: number;
  totalVictories: number;
}

export interface CompletedRunInput {
  mapId: SurvivalMapId;
  mode: GameMode;
  waveReached: number;
  targetWaves: number;
  victory: boolean;
  kills: number;
  revives: number;
}

export interface RecordRunOutcome {
  records: RunRecords;
  isNewBest: boolean;
  waveCleared: number;
  previousBest: number;
}

function createEmptyRecords(): RunRecords {
  return {
    version: 1,
    bestWave: {
      safehouse: { standard: 0, marathon: 0 },
      precinct: { standard: 0, marathon: 0 },
      clinic: { standard: 0, marathon: 0 },
    },
    totalKills: 0,
    totalRevives: 0,
    totalVictories: 0,
  };
}

function safeInt(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
}

export function loadRunRecords(): RunRecords {
  const base = createEmptyRecords();
  try {
    const raw = localStorage.getItem(RECORDS_STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<RunRecords> | null;
    if (!parsed || typeof parsed !== 'object') return base;

    const maps: readonly SurvivalMapId[] = ['safehouse', 'precinct', 'clinic'];
    const modes: readonly GameMode[] = ['standard', 'marathon'];
    for (const m of maps) {
      const entry = parsed.bestWave?.[m];
      for (const mode of modes) {
        base.bestWave[m][mode] = safeInt(entry?.[mode]);
      }
    }
    base.totalKills = safeInt(parsed.totalKills);
    base.totalRevives = safeInt(parsed.totalRevives);
    base.totalVictories = safeInt(parsed.totalVictories);
    return base;
  } catch {
    return base;
  }
}

export function saveRunRecords(records: RunRecords): void {
  try {
    localStorage.setItem(RECORDS_STORAGE_KEY, JSON.stringify(records));
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
}

export function recordCompletedRun(input: CompletedRunInput): RecordRunOutcome {
  const records = loadRunRecords();
  const waveCleared = input.victory
    ? Math.max(1, Math.floor(input.targetWaves))
    : Math.max(0, Math.floor(input.waveReached) - 1);
  const previousBest = records.bestWave[input.mapId]?.[input.mode] ?? 0;
  const isNewBest = waveCleared > previousBest;

  if (isNewBest) {
    records.bestWave[input.mapId][input.mode] = waveCleared;
  }
  records.totalKills += safeInt(input.kills);
  records.totalRevives += safeInt(input.revives);
  if (input.victory) {
    records.totalVictories += 1;
  }

  saveRunRecords(records);
  return { records, isNewBest, waveCleared, previousBest };
}
