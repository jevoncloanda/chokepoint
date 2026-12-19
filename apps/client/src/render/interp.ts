import {
  clamp,
  DEFAULT_MAP,
  DT,
  PLAYER_DOWNED_SPEED,
  PLAYER_RADIUS,
  PLAYER_SPEED,
  resolveEntityCollisions,
  type MapDef,
  type PlayerInput,
  type PlayerState,
  type Snapshot,
} from '@chokepoint/engine';

interface PendingInput {
  seq: number;
  moveX: number;
  moveY: number;
}

/**
 * Smooth 60 FPS snapshot interpolator + local movement prediction reconciled
 * against authoritative `lastProcessedSeq`.
 */
export class SnapshotInterpolator {
  private prevSnap: Snapshot | null = null;
  private currSnap: Snapshot | null = null;
  private snapReceivedMs = 0;

  private pendingInputs: PendingInput[] = [];
  private predX = 1600;
  private predY = 1400;
  private initializedPred = false;

  pushSnapshot(snap: Snapshot, localPlayerId: string, nowMs: number, map: MapDef = DEFAULT_MAP): void {
    this.prevSnap = this.currSnap ?? snap;
    this.currSnap = snap;
    this.snapReceivedMs = nowMs;

    const local = snap.players.find((p) => p.id === localPlayerId);
    if (!local) return;

    // Drop inputs already processed by authoritative host
    while (this.pendingInputs.length > 0 && this.pendingInputs[0].seq <= local.lastProcessedSeq) {
      this.pendingInputs.shift();
    }

    // Re-simulate unacknowledged movement inputs from authoritative position
    const pos = { x: local.x, y: local.y };
    if (local.status !== 'dead') {
      const speed = local.status === 'downed' ? PLAYER_DOWNED_SPEED : PLAYER_SPEED;
      for (const inp of this.pendingInputs) {
        let mx = clamp(inp.moveX, -1, 1);
        let my = clamp(inp.moveY, -1, 1);
        const mag = Math.hypot(mx, my);
        if (mag > 1) {
          mx /= mag;
          my /= mag;
        }
        pos.x += mx * speed * DT;
        pos.y += my * speed * DT;
        resolveEntityCollisions(pos, PLAYER_RADIUS, map, snap.barricades, false);
      }
    }

    if (!this.initializedPred) {
      this.predX = pos.x;
      this.predY = pos.y;
      this.initializedPred = true;
    } else {
      const err = Math.hypot(pos.x - this.predX, pos.y - this.predY);
      if (err > 110) {
        this.predX = pos.x;
        this.predY = pos.y;
      } else {
        this.predX += (pos.x - this.predX) * 0.45;
        this.predY += (pos.y - this.predY) * 0.45;
      }
    }
  }

  recordLocalInput(input: PlayerInput, localPlayer: PlayerState | undefined, map: MapDef = DEFAULT_MAP): void {
    this.pendingInputs.push({
      seq: input.seq,
      moveX: input.moveX,
      moveY: input.moveY,
    });
    if (this.pendingInputs.length > 32) {
      this.pendingInputs.shift();
    }

    if (!localPlayer || localPlayer.status === 'dead' || !this.initializedPred) return;
    let mx = clamp(input.moveX, -1, 1);
    let my = clamp(input.moveY, -1, 1);
    const mag = Math.hypot(mx, my);
    if (mag > 1) {
      mx /= mag;
      my /= mag;
    }
    const speed = localPlayer.status === 'downed' ? PLAYER_DOWNED_SPEED : PLAYER_SPEED;
    const pos = {
      x: this.predX + mx * speed * DT,
      y: this.predY + my * speed * DT,
    };
    resolveEntityCollisions(pos, PLAYER_RADIUS, map, this.currSnap?.barricades ?? [], false);
    this.predX = pos.x;
    this.predY = pos.y;
  }

  getLatestSnapshot(): Snapshot | null {
    return this.currSnap;
  }

  getRenderAlpha(nowMs: number): number {
    return clamp((nowMs - this.snapReceivedMs) / (DT * 1000), 0, 1);
  }

  getInterpolatedPlayerPos(
    player: PlayerState,
    localPlayerId: string,
    alpha: number
  ): { x: number; y: number } {
    if (player.id === localPlayerId && this.initializedPred && player.status !== 'dead') {
      return { x: this.predX, y: this.predY };
    }
    const prev = this.prevSnap?.players.find((p) => p.id === player.id);
    if (!prev) return { x: player.x, y: player.y };
    return {
      x: prev.x + (player.x - prev.x) * alpha,
      y: prev.y + (player.y - prev.y) * alpha,
    };
  }

  getInterpolatedEnemyPos(
    enemyId: string,
    currX: number,
    currY: number,
    alpha: number
  ): { x: number; y: number } {
    const prev = this.prevSnap?.enemies.find((e) => e.id === enemyId);
    if (!prev) return { x: currX, y: currY };
    return {
      x: prev.x + (currX - prev.x) * alpha,
      y: prev.y + (currY - prev.y) * alpha,
    };
  }

  reset(): void {
    this.prevSnap = null;
    this.currSnap = null;
    this.pendingInputs = [];
    this.initializedPred = false;
  }
}
