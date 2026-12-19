# AGENTS.md — Repository Guardrails for CHOKEPOINT

Follow these strict architectural rules on every change:

1. **100% Pure Engine (`packages/engine/`):**
   - ZERO DOM, Canvas, Web Audio, `window`, `document`, `localStorage`, `Date.now()`, `performance.now()`, `Math.random()`, or network imports.
   - All randomness must flow through the deterministic `mulberry32` PRNG in `packages/engine/src/rng.ts`.
   - Fixed timestep `DT = 1 / 20` (`20 Hz`). Must run identically in browser host and Node server.
2. **Thin Network Boundary (`apps/client/src/net/transport.ts`):**
   - All WebRTC / Trystero code stays strictly inside `apps/client/src/net/`.
   - Never import networking into `packages/engine/` or `apps/client/src/render/`.
   - Route the host's own inputs through the exact same `inputsByPlayer` queue as remote peers.
3. **Relative Paths & Static Assets:**
   - Always keep `base: './'` in `apps/client/vite.config.ts` and use relative URLs (`./api/turn`) so builds work on Cloudflare Workers Static Assets and preview URLs.
4. **Performance Budget (`< 16 ms` frame budget):**
   - Bake static map geometry to offscreen `512×512` tiles; never redraw static walls/floors from scratch every frame.
   - Never use `ctx.shadowBlur` in hot render loops.
   - Enforce simultaneous active enemy cap (`<= 70`) in the engine.
5. **Day 1 PC + Mobile Landscape:**
   - Every UI screen and HUD must fit cleanly with zero page scrolling at both `1280×720` (Desktop) and `844×390` (Mobile Landscape), respecting `env(safe-area-inset-*)`.
6. **Testing & Reporters:**
   - Run Vitest with `--reporter=dot` for concise output.
   - Always verify `npm run typecheck`, `npm test`, and `npm run build` before committing.
