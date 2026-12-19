# CHOKEPOINT — v0.1 Technical & Game Specification

## Concept
**Chokepoint** is a 1–6 player top-down co-op **Hold-the-Line** tactical survival shooter set in a roofless cutaway suburban neighborhood block (`3200×2800` world units). Squads defend a central multi-room **Compound (Suburban Safehouse)** while venturing into surrounding streets and side outbuildings between waves to scavenge firearms, ammunition, medkits, and Salvage.

## Core Loop
1. **Prep & Scavenge (`45s`):**
   - Loot containers (Weapon Crates, Supply Crates, Med Cabinets) spawn in outer buildings and alleys. Holding `Interact` (`1.0s`) opens a container and drops 1–3 items.
   - Salvage and Ammo auto-pickup on walk-over; Weapons and Utilities require explicit `Interact` swap.
   - Fortify compound doorways with barricades (`15 Salvage`), place `Barbed Wire` (`20 Salvage`), place shootable `Explosive Barrels` (`25 Salvage`), or buy Ammo / Medkits at the `Supply Bench`.
   - Wave starts early when all living players toggle `Ready` inside the compound.
2. **Wave Siege:**
   - Enemies spawn around the outer block perimeter and push toward compound barricades and players.
   - Starter archetypes: **Swarmer** (fast rusher), **Brute** (heavy barricade breaker), **Spitter** (mid-range ranged threat).
   - Dynamic 1–6 player scaling with a hard simultaneous active enemy cap (`<= 70`) to protect host CPU and WebRTC bandwidth.
3. **Wave Clear & Checkpoint:**
   - Downed players stand back up; dead players respawn at 50% HP inside the compound.
   - A deterministic wave-start JSON checkpoint (`serializeCheckpoint` / `restoreCheckpoint`) is produced and auto-saved by the host to `localStorage`.

## Combat & 4-Slot Simple Inventory
- **Primary:** Scavenged weapon (`M870` shotgun, `MP5` SMG, `AK-47` rifle).
- **Sidearm:** Starter `Glock 17` with unlimited reserve ammo (usable while downed).
- **Utility:** `Field Medkit` or `Frag Grenade` (max 2 charges).
- **Personal Resources:** `Ammo` (reserve rounds for Primary) & `Salvage` (currency for barricades, traps, and Supply Bench).
- **Downed & Revive:** At `0 HP`, players enter `downed` (`30s` bleed-out, slow crawl, sidearm enabled). Teammates holding `Interact` for `3.0s` revive to `40% HP`. Friendly fire is OFF by default.

## Architecture
- **`packages/engine`:** 100% pure TypeScript fixed-timestep (`20 Hz`, `dt = 1/20`) deterministic simulation (`mulberry32` PRNG). Zero browser, DOM, Canvas, Audio, or network dependencies. Ready for host-browser execution today and Colyseus 0.18 Node servers later.
- **`apps/client`:** Vite + Canvas 2D client (*Door Kickers*-inspired muted daylight cutaway look, baked `512×512` static chunks, 60 FPS snapshot interpolation + local movement prediction, procedural Web Audio limiter synth, full Desktop + Mobile Landscape controls).
- **Netcode:** Thin `NetTransport` abstraction (`local-solo`, `trystero-host`, `trystero-peer`) using `trystero/nostr` with 4-letter room codes (`?room=XXXX`), optional room password, max 6 players, and short-lived Cloudflare Realtime TURN credentials via `./api/turn`.
- **`apps/worker`:** Cloudflare Worker serving `apps/client/dist` static assets and implementing `GET /api/turn`.
