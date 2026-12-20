import type { InteractPrompt, MapDef, Snapshot } from '@chokepoint/engine';

export function interactTarget(prompt: InteractPrompt, snap: Snapshot, map: MapDef): { x: number; y: number } | undefined {
  const { targetId } = prompt;
  switch (prompt.kind) {
    case 'revive': return snap.players.find((p) => p.id === targetId);
    case 'container': return snap.containers.find((p) => p.id === targetId);
    case 'drop': return snap.drops.find((p) => p.id === targetId);
    case 'trap': return snap.traps.find((p) => p.id === targetId);
    case 'worklamp': return snap.worklamps.find((p) => p.id === targetId);
    case 'bench': return map.supplyStations.find((p) => p.id === targetId);
    case 'barricade':
    case 'interior_door': {
      const doors = prompt.kind === 'barricade' ? snap.barricades : snap.interiorDoors;
      const door = doors.find((p) => p.id === targetId);
      return door && { x: door.x + door.w / 2, y: door.y + door.h / 2 };
    }
    case 'window': {
      const win = (snap.windows ?? []).find((w) => w.id === targetId);
      return win && { x: win.x + win.w / 2, y: win.y + win.h / 2 };
    }
    case 'generator': {
      const gen = snap.generator;
      return gen ? { x: gen.x + gen.w / 2, y: gen.y + gen.h / 2 } : undefined;
    }
  }
}
