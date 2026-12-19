import { expect, test, type Page } from '@playwright/test';

interface DebugSnap {
  mapId: string;
  mode: string;
  phase: string;
  wave: number;
  players: Array<{
    id: string;
    x: number;
    y: number;
    ready: boolean;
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
  for (let step = 0; step < 75; step++) {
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

async function runSoloSmokeFlow(
  page: Page,
  viewport: { width: number; height: number },
  mapId: 'safehouse' | 'precinct'
): Promise<void> {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const notFoundUrls: string[] = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(String(err)));
  const spriteResponses: Array<{ url: string; status: number }> = [];
  page.on('response', (res) => {
    if (res.status() === 404) notFoundUrls.push(res.url());
    if (res.url().includes('/assets/pack/')) spriteResponses.push({ url: res.url(), status: res.status() });
  });

  await page.setViewportSize(viewport);
  await page.goto('/');

  // 1. Lobby renders with zero overflow and map/mode selectors
  await expect(page.getByTestId('lobby-screen')).toBeVisible();
  await assertNoOverflow(page);

  // 1b. Riley Gombart sprite strips preload via relative ./assets/pack/ paths, all 200, none failed
  await expect
    .poll(async () =>
      page.evaluate(
        () =>
          (window as unknown as { __chokepointDebug?: { getSpriteStatus: () => { ready: boolean } } })
            .__chokepointDebug?.getSpriteStatus().ready ?? false
      )
    )
    .toBe(true);
  const spriteStatus = await page.evaluate(
    () =>
      (window as unknown as { __chokepointDebug: { getSpriteStatus: () => { failed: number; total: number } } })
        .__chokepointDebug.getSpriteStatus()
  );
  expect(spriteStatus.failed).toBe(0);
  expect(spriteResponses.length).toBeGreaterThanOrEqual(spriteStatus.total);
  expect(spriteResponses.every((r) => r.status === 200)).toBe(true);
  await expect(page.getByTestId('btn-solo')).not.toHaveClass(/is-loading/);

  if (mapId === 'precinct') {
    await page.getByTestId('map-precinct').click();
  } else {
    await page.getByTestId('map-safehouse').click();
  }

  // 2. Start Solo mode
  await page.getByTestId('btn-solo').click();
  await expect(page.getByTestId('hud-layer')).toBeVisible();
  await expect(page.getByTestId('phase-pill')).toContainText('PREP');
  await expect(page.getByTestId('hud-net-badge')).toBeVisible();
  await assertNoOverflow(page);

  await expect.poll(async () => (await getSnap(page))?.players.length ?? 0).toBe(1);
  const startSnap = (await getSnap(page))!;
  expect(startSnap.mapId).toBe(mapId);
  const startX = startSnap.players[0].x;
  const startY = startSnap.players[0].y;
  const startMag = startSnap.players[0].sidearm.mag;

  // 2b. Aim is 1:1 with the cursor under camera zoom + look-ahead: cursor straight right of the
  //     drawn player => aim angle ~0; straight below => ~PI/2.
  const screenPos = async () =>
    page.evaluate(
      () =>
        (window as unknown as { __chokepointDebug: { getLocalScreenPos: () => { x: number; y: number } | null } })
          .__chokepointDebug.getLocalScreenPos()
    );
  const aimAngle = async () =>
    page.evaluate(
      () => (window as unknown as { __chokepointDebug: { getAimAngle: () => number } }).__chokepointDebug.getAimAngle()
    );
  for (const [dx, dy, expected] of [
    [160, 0, 0],
    [0, 120, Math.PI / 2],
  ] as const) {
    for (let i = 0; i < 4; i++) {
      const sp = (await screenPos())!;
      await page.mouse.move(sp.x + dx, sp.y + dy);
      await page.waitForTimeout(120);
    }
    expect(Math.abs((await aimAngle()) - expected)).toBeLessThan(0.06);
  }

  // 2c. FX popover opens without introducing overflow
  await page.getByTestId('btn-fx').click();
  await expect(page.getByTestId('fx-panel')).toBeVisible();
  await assertNoOverflow(page);
  await page.getByTestId('btn-fx').click();
  await expect(page.getByTestId('fx-panel')).toBeHidden();

  // 3. Aim & shoot with mouse click
  await page.mouse.move(viewport.width * 0.65, viewport.height * 0.4);
  await page.mouse.down();
  await page.waitForTimeout(160);
  await page.mouse.up();
  await expect
    .poll(async () => (await getSnap(page))?.players[0].sidearm.mag ?? startMag)
    .toBeLessThan(startMag);

  // 4. Move right past central counter, clear north of it, then approach North Doorway
  const doorTargetY = mapId === 'precinct' ? 1012 : 1048;
  const crateTargetY = mapId === 'precinct' ? 820 : 860;
  await walkToward(page, 1710, 1340, 28);
  await walkToward(page, 1710, 1110, 28);
  await walkToward(page, 1600, doorTargetY, 32);

  const movedSnap = (await getSnap(page))!;
  expect(Math.hypot(movedSnap.players[0].x - startX, movedSnap.players[0].y - startY)).toBeGreaterThan(
    80
  );

  // Build barricade on North Door
  await page.keyboard.down('KeyE');
  await page.waitForTimeout(160);
  await page.keyboard.up('KeyE');

  await expect
    .poll(async () => (await getSnap(page))?.barricades.find((b) => b.id === 'door_n')?.hp ?? 0)
    .toBeGreaterThan(0);

  // 5. Pass north through barricaded doorway to yard weapon crate and hold E to open it
  await walkToward(page, 1600, crateTargetY, 36);
  await page.keyboard.down('KeyE');
  await page.waitForTimeout(1300);
  await page.keyboard.up('KeyE');

  await expect
    .poll(async () => (await getSnap(page))?.containers.find((c) => c.id === 'crate_yard_n')?.opened)
    .toBe(true);

  await assertNoOverflow(page);
  expect(notFoundUrls).toEqual([]);
  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
}

test('Desktop 1280x720 Precinct solo smoke flow: select Precinct, move, shoot, barricade, open crate', async ({
  page,
}) => {
  await runSoloSmokeFlow(page, { width: 1280, height: 720 }, 'precinct');
});

test('Mobile landscape 844x390 Safehouse solo smoke flow: boot, move, shoot, barricade, open crate', async ({
  page,
}) => {
  await runSoloSmokeFlow(page, { width: 844, height: 390 }, 'safehouse');
});
