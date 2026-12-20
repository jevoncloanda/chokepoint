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

async function assertBottomHudSpacing(page: Page, touch: boolean): Promise<void> {
  const prompt = page.getByTestId('interact-prompt');
  const loadout = page.getByTestId('loadout-bar');
  const touchPads = page.getByTestId('touch-pads');
  await expect(prompt).toBeVisible();
  await expect(loadout).toBeVisible();
  const topBar = (await page.getByTestId('hud-top').boundingBox())!;
  await expect.poll(async () => page.evaluate(() => {
    const debug = (window as unknown as { __chokepointDebug: {
      getMinimapBounds: () => { y: number };
    } }).__chokepointDebug;
    return debug.getMinimapBounds().y;
  })).toBeGreaterThanOrEqual(topBar.y + topBar.height + 8);
  const promptBox = (await prompt.boundingBox())!;
  const loadoutBox = (await loadout.boundingBox())!;
  expect(promptBox.y + promptBox.height + 12).toBeLessThanOrEqual(loadoutBox.y);
  if (touch) {
    await expect(touchPads).toBeVisible();
    const padsBox = (await touchPads.boundingBox())!;
    expect(promptBox.y + promptBox.height + 12).toBeLessThanOrEqual(padsBox.y);
    expect(loadoutBox.x + loadoutBox.width + 10).toBeLessThanOrEqual(padsBox.x);
    const dash = (await page.getByTestId('touch-dash').boundingBox())!;
    const use = (await page.getByTestId('touch-use').boundingBox())!;
    const reload = (await page.getByTestId('touch-reload').boundingBox())!;
    const utility = (await page.getByTestId('touch-util').boundingBox())!;
    expect(dash.x + dash.width + 10).toBeLessThanOrEqual(use.x);
    expect(reload.x + reload.width + 10).toBeLessThanOrEqual(utility.x);
    expect(Math.max(reload.y + reload.height, utility.y + utility.height) + 10).toBeLessThanOrEqual(use.y);
  } else {
    await expect(touchPads).toBeHidden();
  }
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
  const northDoor = startSnap.barricades.find((b) => b.id === 'door_n')!;
  const yardCase = startSnap.containers.find((c) => c.id === 'crate_yard_n')!;
  const doorX = northDoor.x + northDoor.w / 2;
  await walkToward(page, startX + 110, startY, 28);
  await walkToward(page, doorX + 110, northDoor.y + (mapId === 'precinct' ? 150 : 110), 28);
  await walkToward(page, doorX, northDoor.y + 50, 24);
  await assertBottomHudSpacing(page, viewport.width < 900);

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
  await walkToward(page, yardCase.x, yardCase.y + 25, 30);
  await expect(page.getByTestId('interact-prompt')).toContainText('Open Weapon Case');
  await assertBottomHudSpacing(page, viewport.width < 900);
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

test('Mobile touch aim lock: left-stick touch never snaps aimAngle to bottom-left and release preserves last aim', async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(String(err)));

  // Also verify narrow portrait lobby fits without horizontal clipping
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.getByTestId('lobby-screen')).toBeVisible();
  const portraitLobbyOverflow = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    iw: window.innerWidth,
  }));
  expect(portraitLobbyOverflow.sw).toBeLessThanOrEqual(portraitLobbyOverflow.iw + 1);

  // Switch to mobile landscape for dual-stick play
  await page.setViewportSize({ width: 844, height: 390 });
  await page.getByTestId('btn-solo').click();
  await expect(page.getByTestId('hud-layer')).toBeVisible();
  await expect(page.getByTestId('touch-layer')).toBeVisible();
  await expect(page.getByTestId('screen-vignette')).toBeVisible();
  await expect.poll(async () => (await getSnap(page))?.players.length ?? 0).toBe(1);

  const getAim = () =>
    page.evaluate(
      () => (window as unknown as { __chokepointDebug: { getAimAngle: () => number } }).__chokepointDebug.getAimAngle()
    );

  // Simulate a stale mouse move to bottom-left first (mimicking Android tap/hover)
  await page.mouse.move(40, 350);
  await page.waitForTimeout(80);

  // Aim straight right (~0 rad) with right touch stick, then release
  await page.evaluate(() => {
    const aimZone = document.querySelector('[data-testid="touch-aim-zone"]') as HTMLElement;
    const r = aimZone.getBoundingClientRect();
    const ox = r.left + r.width * 0.5;
    const oy = r.top + r.height * 0.5;
    aimZone.dispatchEvent(
      new PointerEvent('pointerdown', {
        pointerId: 11,
        pointerType: 'touch',
        clientX: ox,
        clientY: oy,
        bubbles: true,
      })
    );
    aimZone.dispatchEvent(
      new PointerEvent('pointermove', {
        pointerId: 11,
        pointerType: 'touch',
        clientX: ox + 45,
        clientY: oy,
        bubbles: true,
      })
    );
  });
  await page.waitForTimeout(120);
  expect(Math.abs(await getAim())).toBeLessThan(0.12);

  // Release right aim stick: aimAngle must hold ~0 (never snap to bottom-left)
  await page.evaluate(() => {
    const aimZone = document.querySelector('[data-testid="touch-aim-zone"]') as HTMLElement;
    const r = aimZone.getBoundingClientRect();
    aimZone.dispatchEvent(
      new PointerEvent('pointerup', {
        pointerId: 11,
        pointerType: 'touch',
        clientX: r.left + r.width * 0.5 + 45,
        clientY: r.top + r.height * 0.5,
        bubbles: true,
      })
    );
  });
  await page.waitForTimeout(120);
  expect(Math.abs(await getAim())).toBeLessThan(0.12);

  // Touch and drag left move stick toward bottom-left: aimAngle must STILL remain ~0
  await page.evaluate(() => {
    const moveZone = document.querySelector('[data-testid="touch-move-zone"]') as HTMLElement;
    const r = moveZone.getBoundingClientRect();
    const ox = r.left + r.width * 0.4;
    const oy = r.top + r.height * 0.6;
    moveZone.dispatchEvent(
      new PointerEvent('pointerdown', {
        pointerId: 12,
        pointerType: 'touch',
        clientX: ox,
        clientY: oy,
        bubbles: true,
      })
    );
    moveZone.dispatchEvent(
      new PointerEvent('pointermove', {
        pointerId: 12,
        pointerType: 'touch',
        clientX: ox - 36,
        clientY: oy + 36,
        bubbles: true,
      })
    );
  });
  await page.waitForTimeout(150);
  expect(Math.abs(await getAim())).toBeLessThan(0.12);

  // Release left move stick: aimAngle still preserved
  await page.evaluate(() => {
    const moveZone = document.querySelector('[data-testid="touch-move-zone"]') as HTMLElement;
    const r = moveZone.getBoundingClientRect();
    moveZone.dispatchEvent(
      new PointerEvent('pointerup', {
        pointerId: 12,
        pointerType: 'touch',
        clientX: r.left + r.width * 0.4 - 36,
        clientY: r.top + r.height * 0.6 + 36,
        bubbles: true,
      })
    );
  });
  await page.waitForTimeout(120);
  expect(Math.abs(await getAim())).toBeLessThan(0.12);

  const northDoor = (await getSnap(page))!.barricades.find((b) => b.id === 'door_n')!;
  await walkToward(page, northDoor.x + northDoor.w / 2, northDoor.y + 48, 20);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId('btn-dismiss-rotate').click();
  await expect(page.getByTestId('interact-prompt')).toContainText(/Barricade|Repair/);
  await assertBottomHudSpacing(page, true);
  await assertNoOverflow(page);
  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});

