export const PING_LABELS = ['HOLD HERE', 'BREACH', 'NEED AMMO', 'HELP'] as const;
export type PingKind = typeof PING_LABELS[number];
export interface PingRequest { kind: PingKind; x: number; y: number }
export interface TacticalPing extends PingRequest { playerId: string }
export const PING_DURATION_MS = 4000;
export const PING_COOLDOWN_MS = 1000;

/** Host validates raw wire values; never trust a request's claimed sender. */
export function parsePingRequest(value: unknown, width: number, height: number): PingRequest | null {
  if (!value || typeof value !== 'object') return null;
  const { kind, x, y } = value as Partial<PingRequest>;
  if (!PING_LABELS.includes(kind as PingKind) || typeof x !== 'number' || typeof y !== 'number' ||
      !Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x >= width || y >= height) return null;
  return { kind: kind as PingKind, x, y };
}

/** Rate-limit accepted callouts per authenticated room member. */
export class PingGate {
  private readonly last = new Map<string, number>();

  accept(playerId: string, value: unknown, now: number, width: number, height: number): TacticalPing | null {
    if (now - (this.last.get(playerId) ?? -Infinity) < PING_COOLDOWN_MS) return null;
    const request = parsePingRequest(value, width, height);
    if (!request) return null;
    this.last.set(playerId, now);
    return { ...request, playerId };
  }

  forget(playerId: string): void { this.last.delete(playerId); }
  clear(): void { this.last.clear(); }
}
