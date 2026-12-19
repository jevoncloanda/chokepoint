import { expect, test, type Page } from '@playwright/test';

interface DebugSnap {
  phase: string;
  wave: number;
  players: Array<{
    id: string;
    x: number;
    y: number;
    salvage: number;
    sidearm: { mag: number };
    primary: { weaponId: string; mag: number } | null;
  }>;
  barricades: Array<{ id: string; x: number; y: number; w: number; h: number; hp: number }>;
  containers: Array<{ id: string; x: number; y: number; opened: boolean }>;
}

async function getSnap(page: Page): Promise<DebugSnap | null> {
  return page.evaluate(() => {
    const dbg = (window as unknown as { __chokepointDebug?: { getSnapshot: () => DebugSnap | null } })
      .__chokepointDebug;
    return dbg ? dbg.getSnapshot() : null;
  });
}

async function assertNoOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    iw: window.innerWidth,
    sh: document.documentElement.scrollHeight,
    ih: window.innerHeight,
  }));
  expect(overflow.sw).toBeLessThanOrEqual(overflow.iw + 1);
  expect(overflow.sh).toBeLessThanOrEqual(overflow.ih + 1);
}

async function walkToward(page: Page, targetX: number, targetY: number, tolerance = 48): Promise<void> {
  for (let step = 0; step < 65; step++) {
    const snap = await getSnap(page);
    const p = snap?.players[0];
    if (!p) break;
    const dx = targetX - p.x;
    const dy = targetY - p.y;
    if (Math.hypot(dx, dy) <= tolerance) break;

    const keys: string[] = [];
    if (dx > 16) keys.push('KeyD');
    else if (dx < -16) keys.push('KeyA');
    if (dy > 16) keys.push('KeyS');
    else if (dy < -16) keys.push('KeyW');

    for (const k of keys) await page.keyboard.down(k);
    await page.waitForTimeout(85);
    for (const k of keys) await page.keyboard.up(k);
  }
}

async function runSoloSmokeFlow(page: Page, viewport: { width: number; height: number }): Promise<void> {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(String(err)));

  await page.setViewportSize(viewport);
  await page.goto('/');

  // 1. Lobby renders with zero overflow
  await expect(page.getByTestId('lobby-screen')).toBeVisible();
  await assertNoOverflow(page);

  // 2. Start Solo mode
  await page.getByTestId('btn-solo').click();
  await expect(page.getByTestId('hud-layer')).toBeVisible();
  await expect(page.getByTestId('phase-pill')).toContainText('PREP');
  await assertNoOverflow(page);

  // Wait for first authoritative snapshot
  await expect.poll(async () => (await getSnap(page))?.players.length ?? 0).toBe(1);
  const startSnap = (await getSnap(page))!;
  const startX = startSnap.players[0].x;
  const startY = startSnap.players[0].y;
  const startMag = startSnap.players[0].sidearm.mag;

  // 3. Aim & shoot with mouse click
  await page.mouse.move(viewport.width * 0.65, viewport.height * 0.4);
  await page.mouse.down();
  await page.waitForTimeout(160);
  await page.mouse.up();
  await expect
    .poll(async () => (await getSnap(page))?.players[0].sidearm.mag ?? startMag)
    .toBeLessThan(startMag);

  // 4. Move right past central counter (y: 1185..1227), clear north of it, then approach North Doorway
  await walkToward(page, 1705, 1340, 28);
  await walkToward(page, 1705, 1120, 28);
  await walkToward(page, 1600, 1048, 32);

  const movedSnap = (await getSnap(page))!;
  expect(Math.hypot(movedSnap.players[0].x - startX, movedSnap.players[0].y - startY)).toBeGreaterThan(
    80
  );

  // Press E to build barricade on North Door
  await page.keyboard.down('KeyE');
  await page.waitForTimeout(160);
  await page.keyboard.up('KeyE');

  await expect
    .poll(async () => (await getSnap(page))?.barricades.find((b) => b.id === 'door_n')?.hp ?? 0)
    .toBeGreaterThan(0);

  // 5. Pass north through barricaded doorway to yard weapon crate (1600, 830) and hold E to open it
  await walkToward(page, 1600, 860, 36);
  await page.keyboard.down('KeyE');
  await page.waitForTimeout(1300);
  await page.keyboard.up('KeyE');

  await expect
    .poll(async () => (await getSnap(page))?.containers.find((c) => c.id === 'crate_yard_n')?.opened)
    .toBe(true);

  await assertNoOverflow(page);
  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
}

test('Desktop 1280x720 solo smoke flow: boot, move, shoot, barricade, open crate', async ({ page }) => {
  await runSoloSmokeFlow(page, { width: 1280, height: 720 });
});

test('Mobile landscape 844x390 solo smoke flow: boot, move, shoot, barricade, open crate', async ({
  page,
}) => {
  await runSoloSmokeFlow(page, { width: 844, height: 390 });
});
