/**
 * Deterministic 32-bit PRNG (Mulberry32).
 * Pure integer arithmetic with zero non-deterministic global calls.
 */
export interface Rng {
  /** Next float in [0, 1). */
  next(): number;
  /** Next float in [min, max). */
  range(min: number, max: number): number;
  /** Next integer in [min, max] inclusive. */
  int(min: number, max: number): number;
  /** Pick a deterministic element from a non-empty array. */
  pick<T>(items: readonly T[]): T;
  /** Current internal 32-bit unsigned seed state for checkpoint serialization. */
  getState(): number;
}

export function createRng(seed: number): Rng {
  let state = seed >>> 0;

  function next(): number {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  return {
    next,
    range(min: number, max: number): number {
      return min + next() * (max - min);
    },
    int(min: number, max: number): number {
      return min + Math.floor(next() * (max - min + 1));
    },
    pick<T>(items: readonly T[]): T {
      const idx = Math.floor(next() * items.length);
      return items[idx < items.length ? idx : items.length - 1];
    },
    getState(): number {
      return state >>> 0;
    },
  };
}
