import { expect, test, type Locator, type Page } from '@playwright/test';

interface DebugSnap {
  tick: number;
  mapId: string;
  tutorialStep?: number;
  mode: string;
  phase: string;
  wave: number;
  players: Array<{
    id: string;
    isBot?: true;
    name: string;
    status: string;
    x: number;
    y: number;
    ready: boolean;
    prevInteract: boolean;
    salvage: number;
    sidearm: { mag: number };
    reloadTimer: number;
    activeSlot: string;
    dashCooldown: number;
    primary: { weaponId: string; mag: number } | null;
  }>;
  barricades: Array<{ id: string; x: number; y: number; w: number; h: number; hp: number; tier: number; doorOpen?: boolean }>;
  traps: Array<{ id: string; kind: string; x: number; y: number; built: boolean }>;
  containers: Array<{ id: string; x: number; y: number; opened: boolean }>;
  interiorDoors?: Array<{ id: string; status: string; x: number; y: number; w: number; h: number }>;
  windows?: Array<{ id: string; x: number; y: number; w: number; h: number; glassIntact: boolean; tier: number; hp: number }>;
  worklamps?: Array<{ id: string; built: boolean }>;
  workbenchTier?: number;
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

async function assertHudNoOverlap(page: Page): Promise<void> {
  await expect.poll(async () => page.evaluate(() => {
    const debug = (window as unknown as { __chokepointDebug: {
      getMinimapBounds: () => { x: number; y: number; width: number; height: number };
    } }).__chokepointDebug;
    const minimap = debug.getMinimapBounds();
    const header = document.querySelector('[data-testid="hud-top"]')!.getBoundingClientRect();
    const selectors = [
      '.squad-pill', '[data-testid="phase-pill"]', '[data-testid="btn-ready"]',
      '[data-testid="hud-net-badge"]', '[data-testid="btn-mute"]', '[data-testid="btn-fx"]',
      '[data-testid="btn-exit"]', '[data-testid="interact-prompt"]', '[data-testid="loadout-bar"]',
      '[data-testid="touch-pads"]', '[data-testid="training-objective"]', '[data-testid="boss-bar"]',
    ];
    const parts = selectors.flatMap((selector) => [...document.querySelectorAll(selector)].flatMap((el) => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return width && height ? [{ label: selector, x, y, width, height }] : [];
    }));
    parts.push({ label: 'minimap', ...minimap });
    const overlaps: string[] = [];
    if (minimap.y - header.bottom < 8) overlaps.push('minimap lacks clearance below the header');
    for (let i = 0; i < parts.length; i++) {
      const a = parts[i];
      for (const b of parts.slice(i + 1)) {
        if (a.x < b.x + b.width && b.x < a.x + a.width &&
            a.y < b.y + b.height && b.y < a.y + a.height) {
          overlaps.push(`${a.label} overlaps ${b.label}`);
        }
      }
    }
    return overlaps;
  })).toEqual([]);
}

async function assertBottomHudSpacing(page: Page, touch: boolean): Promise<void> {
  const prompt = page.getByTestId('interact-prompt');
  const loadout = page.getByTestId('loadout-bar');
  const touchPads = page.getByTestId('touch-pads');
  await expect(prompt).toBeVisible();
  await expect(loadout).toBeVisible();
  await assertHudNoOverlap(page);
  const promptBox = (await prompt.boundingBox())!;
  const loadoutBox = (await loadout.boundingBox())!;
  const viewport = page.viewportSize()!;
  expect(Math.abs(loadoutBox.x + loadoutBox.width / 2 - viewport.width / 2)).toBeLessThan(1);
  expect(promptBox.y + promptBox.height + 12).toBeLessThanOrEqual(loadoutBox.y);
  if (touch) {
    await expect(touchPads).toBeVisible();
    const padsBox = (await touchPads.boundingBox())!;
    expect(promptBox.y + promptBox.height + 12).toBeLessThanOrEqual(padsBox.y);
    if (viewport.width <= 640) {
      expect(loadoutBox.y + loadoutBox.height + 10).toBeLessThanOrEqual(padsBox.y);
    } else {
      expect(loadoutBox.x + loadoutBox.width + 10).toBeLessThanOrEqual(padsBox.x);
    }
    expect(await page.evaluate(() =>
      document.elementFromPoint(48, window.innerHeight - 35)?.getAttribute('data-testid'),
    )).toBe('touch-move-zone');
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

const SURVIVAL_PILL = /^NIGHT \d+\/\d+ · (HOSTILES|QUIET\.\.\.)$|^DAWN BREAKING$/;

/** Survival nights show atmospheric status, never the exact remaining count. */
async function expectMysteryPill(page: Page): Promise<void> {
  const text = page.getByTestId('phase-pill').locator('.phase-text');
  await expect(text).toHaveText(SURVIVAL_PILL);
  await expect(page.getByTestId('phase-pill')).not.toContainText('LEFT');
}

async function startWave(page: Page, wave: number): Promise<void> {
  // Hold Ready across simulation ticks before checking the lighting transition.
  await page.keyboard.down('KeyG');
  try {
    await expect(page.getByTestId('phase-pill')).toContainText(`NIGHT ${wave}/`);
  } finally {
    await page.keyboard.up('KeyG');
  }
  await expectMysteryPill(page);
}

async function tapInteract(page: Page): Promise<void> {
  await expect.poll(async () => (await getSnap(page))?.players[0].prevInteract).toBe(false);
  await page.keyboard.down('KeyE');
  await page.waitForTimeout(100);
  await page.keyboard.up('KeyE');
}

async function runSoloSmokeFlow(
  page: Page,
  viewport: { width: number; height: number },
  mapId: 'safehouse' | 'precinct' | 'clinic'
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
  } else if (mapId === 'clinic') {
    await page.getByTestId('map-clinic').click();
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
  expect(startSnap.windows?.length ?? 0).toBeGreaterThanOrEqual(4);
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

  // 2c. Icon controls keep their accessible names and FX opens without introducing overflow.
  if (viewport.width === 1280) {
    await expect(page.getByRole('button', { name: 'Mute sound effects' })).toBeVisible();
    await page.getByTestId('btn-mute').click();
    await expect(page.getByRole('button', { name: 'Unmute sound effects' }).locator('svg[data-icon="muted"]')).toBeVisible();
    await page.getByTestId('btn-mute').click();
    await expect(page.getByRole('button', { name: 'Exit to lobby' }).locator('svg[data-icon="exit"]')).toBeVisible();
  }
  await page.getByTestId('btn-fx').click();
  await expect(page.getByTestId('fx-panel')).toBeVisible();
  await assertNoOverflow(page);
  await page.getByTestId('btn-fx').click();
  await expect(page.getByTestId('fx-panel')).toBeHidden();

  if (viewport.width === 1280) await assertPaintedFrame(page, 1);

  // 3. Aim & shoot with mouse click
  await page.mouse.move(viewport.width * 0.65, viewport.height * 0.4);
  await page.mouse.down();
  await page.waitForTimeout(160);
  await page.mouse.up();
  await expect
    .poll(async () => (await getSnap(page))?.players[0].sidearm.mag ?? startMag)
    .toBeLessThan(startMag);

  // 4. Move right past central counter (or through Clinic exam corridor interior door), then approach North Doorway
  const northDoor = startSnap.barricades.find((b) => b.id === 'door_n')!;
  const yardCase = startSnap.containers.find((c) => c.id === 'crate_yard_n')!;
  const doorX = northDoor.x + northDoor.w / 2;
  if (mapId === 'clinic') {
    await walkToward(page, doorX + 55, startY - 120, 28);
    const exam = startSnap.interiorDoors!.find((door) => door.id === 'exam_corridor')!;
    await walkToward(page, doorX + 55, exam.y + exam.h + 33, 22);
    await expect.poll(async () => (await getSnap(page))?.interiorDoors?.find((d) => d.id === exam.id)?.status)
      .toBe('closed');
    await tapInteract(page);
    await expect.poll(async () => (await getSnap(page))?.interiorDoors?.find((d) => d.id === exam.id)?.status)
      .toBe('open');
    await walkToward(page, doorX + 55, northDoor.y + 110, 28);
    await walkToward(page, doorX, northDoor.y + northDoor.h + 45, 22);
  } else {
    await walkToward(page, startX + 110, startY, 28);
    await walkToward(page, doorX + 110, northDoor.y + (mapId === 'precinct' ? 150 : 110), 28);
    await walkToward(page, doorX, northDoor.y + northDoor.h + 45, 22);
  }
  await assertBottomHudSpacing(page, viewport.width < 900);

  const movedSnap = (await getSnap(page))!;
  expect(Math.hypot(movedSnap.players[0].x - startX, movedSnap.players[0].y - startY)).toBeGreaterThan(
    80
  );

  // Tap E to close the unbarricaded door for free, tap again to reopen, then hold E (0.62s) to barricade
  await tapInteract(page);
  await expect
    .poll(async () => (await getSnap(page))?.barricades.find((b) => b.id === 'door_n')?.doorOpen)
    .toBe(false);
  expect((await getSnap(page))?.barricades.find((b) => b.id === 'door_n')?.hp).toBe(0);

  await tapInteract(page);
  await expect
    .poll(async () => (await getSnap(page))?.barricades.find((b) => b.id === 'door_n')?.doorOpen)
    .toBe(true);

  // Hold E until the fixed-step simulation confirms the barricade was built.
  await page.keyboard.down('KeyE');
  try {
    await expect
      .poll(async () => (await getSnap(page))?.barricades.find((b) => b.id === 'door_n')?.hp ?? 0)
      .toBeGreaterThan(0);
  } finally {
    await page.keyboard.up('KeyE');
  }

  // 5. Swing the reinforced leaf open before crossing to the yard crate.
  await tapInteract(page);
  await expect.poll(async () => (await getSnap(page))?.barricades.find((b) => b.id === northDoor.id)?.doorOpen).toBe(true);
  await walkToward(page, yardCase.x, yardCase.y + 25, 30);
  await expect(page.getByTestId('interact-prompt')).toContainText('Open Weapon Case');
  await assertBottomHudSpacing(page, viewport.width < 900);
  await page.keyboard.down('KeyE');
  try {
    await expect
      .poll(async () => (await getSnap(page))?.containers.find((c) => c.id === 'crate_yard_n')?.opened)
      .toBe(true);
  } finally {
    await page.keyboard.up('KeyE');
  }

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

test('Desktop 1280x720 Clinic solo smoke flow: select Clinic, open interior door, shoot, barricade, open crate', async ({
  page,
}) => {
  await runSoloSmokeFlow(page, { width: 1280, height: 720 }, 'clinic');
});

test('Mobile landscape 844x390 Safehouse solo smoke flow: boot, move, shoot, barricade, open crate', async ({
  page,
}) => {
  await runSoloSmokeFlow(page, { width: 844, height: 390 }, 'safehouse');
});

test('Mobile landscape 844x390 Clinic solo smoke flow: boot, move, shoot, barricade, open crate', async ({
  page,
}) => {
  await runSoloSmokeFlow(page, { width: 844, height: 390 }, 'clinic');
});

test.describe('Dual-stick controls', () => {
  test.use({ hasTouch: true });

  test('Touch movement follows, right stick overrides and pans, and the world prompt stays on its target', async ({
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

    const sendStick = async (
      side: 'move' | 'aim', event: 'pointerdown' | 'pointermove' | 'pointerup',
      dx = 0, dy = 0,
    ) => {
      await page.evaluate(({ side, event, dx, dy }) => {
        const zone = document.querySelector(`[data-testid="touch-${side}-zone"]`)!;
        const r = zone.getBoundingClientRect();
        zone.dispatchEvent(new PointerEvent(event, {
          pointerId: side === 'aim' ? 11 : 12,
          pointerType: 'touch',
          clientX: r.left + r.width / 2 + dx,
          clientY: r.top + r.height / 2 + dy,
          bubbles: true,
        }));
      }, { side, event, dx, dy });
    };
    const getScreen = () => page.evaluate(() => window.__chokepointDebug!.getLocalScreenPos()!);
    const angleError = async (expected: number) => {
      const delta = (await getAim()) - expected;
      return Math.abs(Math.atan2(Math.sin(delta), Math.cos(delta)));
    };

    await sendStick('move', 'pointerdown');
    await sendStick('move', 'pointermove', 17, 0);
    await expect.poll(() => angleError(0)).toBeLessThan(0.12);
    await expect.poll(async () => (await getScreen()).x).toBeLessThan(410);

    // Keep the movement stick held while testing the stronger right-stick camera lead.
    await sendStick('aim', 'pointerdown');
    await sendStick('aim', 'pointermove', 0, -25);
    await expect.poll(() => angleError(-Math.PI / 2)).toBeLessThan(0.06);
    await expect.poll(async () => (await getScreen()).y).toBeGreaterThan(214);
    const halfDeflectionY = (await getScreen()).y;
    await sendStick('aim', 'pointermove', 0, -52);
    await expect.poll(async () => (await getScreen()).y).toBeGreaterThan(Math.max(240, halfDeflectionY + 16));
    await sendStick('aim', 'pointermove', 0, 0);
    await expect.poll(async () => Math.abs((await getScreen()).y - 195)).toBeLessThan(15);
    expect(await angleError(-Math.PI / 2)).toBeLessThan(0.06);

    await sendStick('aim', 'pointerup');
    await page.waitForTimeout(150);
    expect(await angleError(-Math.PI / 2)).toBeLessThan(0.06);
    await sendStick('move', 'pointermove', -30, 0);
    await expect.poll(() => angleError(Math.PI)).toBeLessThan(0.12);
    await sendStick('move', 'pointerup');
    await page.waitForTimeout(150);
    expect(await angleError(Math.PI)).toBeLessThan(0.12);

    const northDoor = (await getSnap(page))!.barricades.find((b) => b.id === 'door_n')!;
    await walkToward(page, northDoor.x + northDoor.w / 2, northDoor.y + northDoor.h + 45, 20);
    const popup = page.getByTestId('interact-prompt');
    const projectedDoor = () => page.evaluate(({ x, y }) => window.__chokepointDebug!.projectWorld(x, y), {
      x: northDoor.x + northDoor.w / 2, y: northDoor.y + northDoor.h / 2,
    });
    await expect(popup.getByTestId('prompt-key')).toBeHidden();
    await expect(popup.locator('svg[data-icon="hammer"]')).toBeVisible();
    await expect(page.getByTestId('touch-use').locator('svg[data-icon="hammer"]')).toBeVisible();
    await expect(page.getByTestId('touch-util').locator('svg[data-icon="medkit"]')).toBeVisible();
    await expect(page.getByTestId('touch-util')).toContainText('×1');
    await sendStick('aim', 'pointerdown');
    await sendStick('aim', 'pointermove', 34, 0);
    await expect.poll(async () => (await projectedDoor()).x).toBeLessThan(365);
    await expect.poll(async () => {
      const box = await popup.boundingBox();
      const target = await projectedDoor();
      return box ? Math.abs(box.x + box.width / 2 - target.x) : Infinity;
    }).toBeLessThan(5);
    const popupBox = (await popup.boundingBox())!;
    const target = await projectedDoor();
    expect(popupBox.y + popupBox.height).toBeLessThan(target.y);
    expect(target.y - (popupBox.y + popupBox.height)).toBeLessThan(50);
    await assertBottomHudSpacing(page, true);
    await sendStick('aim', 'pointerup');

    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByTestId('btn-dismiss-rotate').tap();
    await expect(page.getByTestId('interact-prompt')).toContainText(/Barricade|Repair/);
    await assertBottomHudSpacing(page, true);
    await expect(popup.getByTestId('prompt-key')).toBeHidden();
    const portraitPopup = (await popup.boundingBox())!;
    const touch = await page.context().newCDPSession(page);
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: portraitPopup.x + portraitPopup.width / 2, y: portraitPopup.y + portraitPopup.height / 2 }],
    });
    try {
      await expect.poll(async () => (await getSnap(page))?.barricades.find((b) => b.id === northDoor.id)?.hp ?? 0)
        .toBeGreaterThan(0);
    } finally {
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await touch.detach();
    }
    await assertNoOverflow(page);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});


async function assertPaintedFrame(page: Page, dpr: number, night = false): Promise<void> {
  const frame = await page.evaluate(async () => {
    const canvas = document.querySelector<HTMLCanvasElement>('#game-canvas')!;
    const ctx = canvas.getContext('2d')!;
    const compact = canvas.clientHeight < 480 || canvas.clientWidth < 700;
    const expectedWorldScale = window.devicePixelRatio * 0.83 *
      (compact ? 1.2 : 1.6 * Math.max(0.9, Math.min(1.35, canvas.clientHeight / 720)));
    const samples = [[0.12, 0.12], [0.88, 0.12], [0.12, 0.88], [0.88, 0.88]];
    const samplePixels = () => samples.map(([x, y]) =>
      Array.from(ctx.getImageData(Math.floor(x * canvas.width), Math.floor(y * canvas.height), 1, 1).data)
    );

    // Simulate losing the context state between frames while previous pixels are still on screen.
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#ff00ff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.globalAlpha = 0.27;
    ctx.globalCompositeOperation = 'destination-out';

    let baselineClear = false;
    let worldScale = false;
    let terrainAtAllSamples = false;
    let lightAtAllSamples = false;
    let lightBufferRestored = false;
    let operatorPixelsChanged = false;
    let opaqueMask = 0;
    let operatorPatch: { x: number; y: number } | null = null;
    let stackDepth = 0;
    let extraRestore = false;
    const { fillRect, drawImage, save, restore } = ctx;
    ctx.save = () => { stackDepth++; save.call(ctx); };
    ctx.restore = () => { stackDepth--; extraRestore ||= stackDepth < 0; restore.call(ctx); };
    ctx.fillRect = (x, y, w, h) => {
      baselineClear ||= x === 0 && y === 0 && w === canvas.width && h === canvas.height &&
        ctx.getTransform().isIdentity && ctx.globalCompositeOperation === 'source-over' && ctx.globalAlpha === 1;
      fillRect.call(ctx, x, y, w, h);
    };
    ctx.drawImage = (source: CanvasImageSource, ...args: number[]) => {
      if (source instanceof HTMLCanvasElement && source.width === 516 && source.height === 516) {
        const scale = ctx.getTransform();
        worldScale ||= Math.abs(scale.a - expectedWorldScale) < 1e-6 && Math.abs(scale.d - expectedWorldScale) < 1e-6;
      }
      const isLight = source instanceof HTMLCanvasElement && args.length === 4 &&
        args[0] === 0 && args[1] === 0 && args[2] === canvas.clientWidth && args[3] === canvas.clientHeight;
      const beforeLight = isLight ? samplePixels() : null;
      const isOperator = source instanceof HTMLImageElement && source.src.includes('/survivor/handgun_');
      const transform = ctx.getTransform();
      const spritePixels = () => ctx.getImageData(Math.round(transform.e) - 10, Math.round(transform.f) - 10, 20, 20).data;
      const beforeOperator = isOperator ? spritePixels() : null;
      Reflect.apply(drawImage, ctx, [source, ...args]);

      if (beforeOperator) {
        operatorPixelsChanged ||= spritePixels().some((channel, i) => channel !== beforeOperator[i]);
        operatorPatch = { x: Math.round(transform.e) - 10, y: Math.round(transform.f) - 10 };
      }
      if (beforeLight) {
        terrainAtAllSamples = beforeLight.every(([r, g, b, a]) =>
          a === 255 && !(r === 255 && g === 0 && b === 255) && !(r === 12 && g === 14 && b === 12)
        );
        lightAtAllSamples = samplePixels().every((pixel, i) => pixel.some((channel, j) => channel !== beforeLight[i][j]));
        const buffer = (source as HTMLCanvasElement).getContext('2d')!;
        opaqueMask = Math.max(...samples.map(([x, y]) =>
          buffer.getImageData(Math.floor(x * buffer.canvas.width), Math.floor(y * buffer.canvas.height), 1, 1).data[3]
        ));
        lightBufferRestored = buffer.getTransform().isIdentity && buffer.globalCompositeOperation === 'source-over' &&
          transform.a === window.devicePixelRatio && transform.d === window.devicePixelRatio &&
          ctx.globalCompositeOperation === 'source-over';
      }
    };

    try {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const final = ctx.getTransform();
      const patch = operatorPatch as { x: number; y: number } | null;
      const visibleOperator = patch !== null &&
        ctx.getImageData(patch.x, patch.y, 20, 20).data.some((channel, i) => i % 4 !== 3 && channel > 22);
      return {
        dpr: window.devicePixelRatio,
        opaqueMask, visibleOperator,
        backingSize: [canvas.width, canvas.height],
        expectedSize: [canvas.clientWidth * window.devicePixelRatio, canvas.clientHeight * window.devicePixelRatio],
        baselineClear, worldScale, terrainAtAllSamples, lightAtAllSamples, lightBufferRestored, operatorPixelsChanged,
        frameStateRestored: stackDepth === 0 && !extraRestore && final.a === window.devicePixelRatio && final.d === window.devicePixelRatio &&
          final.e === 0 && final.f === 0 && ctx.globalCompositeOperation === 'source-over' && ctx.globalAlpha === 1,
      };
    } finally {
      Object.assign(ctx, { fillRect, drawImage, save, restore });
    }
  });

  expect(frame.dpr).toBe(dpr);
  if (night) expect(frame.opaqueMask).toBeGreaterThan(125);
  expect(frame.backingSize).toEqual(frame.expectedSize);
  expect(frame).toMatchObject({
    baselineClear: true,
    worldScale: true,
    terrainAtAllSamples: true,
    lightAtAllSamples: true,
    lightBufferRestored: true,
    operatorPixelsChanged: true,
    visibleOperator: true,
    frameStateRestored: true,
  });
}

for (const dpr of [1, 2, 3]) {
  test.describe(`Android DPR ${dpr}`, () => {
    test.use({ deviceScaleFactor: dpr, hasTouch: true, viewport: { width: 390, height: 844 } });

    test('renders and lights every quadrant through movement, Night Siege, and rotation', async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto('/');
      await page.getByTestId('map-safehouse').click();
      await expect(page.getByTestId('btn-solo')).not.toHaveClass(/is-loading/);
      await page.getByTestId('btn-solo').click();
      await page.getByTestId('btn-dismiss-rotate').click();
      await expect(page.getByTestId('phase-pill')).toContainText('PREP');
      await assertPaintedFrame(page, dpr);

      // Exercise the header moving as the device's safe area changes.
      await page.evaluate(() => document.documentElement.style.setProperty('--safe-t', '31px'));
      const start = (await getSnap(page))!;
      const north = start.barricades.find((b) => b.id === 'door_n')!;
      await walkToward(page, north.x + north.w / 2, north.y + 52, 22);
      expect(start.players[0].y - (await getSnap(page))!.players[0].y).toBeGreaterThan(100);
      await expect(page.getByTestId('interact-prompt')).toContainText('Barricade');
      await assertBottomHudSpacing(page, true);
      await startWave(page, 1);
      // Let the transition deepen so the mask-opacity assertion exercises Night Siege.
      await page.waitForTimeout(1500);
      await assertPaintedFrame(page, dpr, true);
      await assertHudNoOverlap(page);

      await page.setViewportSize({ width: 844, height: 390 });
      await assertPaintedFrame(page, dpr, true);
      await assertHudNoOverlap(page);
      expect(errors).toEqual([]);
    });
  });
}

test('Survival Night Siege pill hides the exact count on desktop 1280x720 and landscape 844x390', async ({ browser, baseURL }) => {
  for (const [width, height] of [[1280, 720], [844, 390]]) {
    const context = await browser.newContext({ baseURL, viewport: { width, height }, hasTouch: width < 1000 });
    try {
      const page = await context.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto('/');
      await page.getByTestId('map-safehouse').click();
      await expect(page.getByTestId('btn-solo')).not.toHaveClass(/is-loading/);
      await page.getByTestId('btn-solo').click();
      await expect(page.getByTestId('phase-pill')).toContainText('PREP');
      await startWave(page, 1);
      // Sample the pill through the opening pulse: the engine still tracks an exact count.
      for (let i = 0; i < 6; i++) {
        await expectMysteryPill(page);
        const remaining = await page.evaluate(() =>
          (window as unknown as { __chokepointDebug: { getSnapshot: () => { enemiesRemaining: number } } })
            .__chokepointDebug.getSnapshot().enemiesRemaining);
        expect(remaining).toBeGreaterThan(0);
        await page.waitForTimeout(400);
      }
      await assertHudNoOverlap(page);
      await assertNoOverflow(page);
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  }
});

for (const [width, height] of [[1280, 720], [844, 390]]) {
  test.describe(`Dawn HUD at ${width}×${height}`, () => {
    test.use({ viewport: { width, height }, hasTouch: width < 1000 });

    test('fits DAWN BREAKING on a single visible line inside the pill', async ({ page }) => {
      await page.goto('/');
      await page.getByTestId('map-safehouse').click();
      await expect(page.getByTestId('btn-solo')).not.toHaveClass(/is-loading/);
      await page.getByTestId('btn-solo').click();
      await expect(page.getByTestId('phase-pill')).toContainText('PREP');
      await startWave(page, 1);

      await page.evaluate(() => {
        // Substitute dawn only during rendering in this test page. Solo keeps ticking its own state.
        const requestFrame = window.requestAnimationFrame.bind(window);
        window.requestAnimationFrame = (callback) => requestFrame((now) => {
          const snap = window.__chokepointDebug?.getSnapshot();
          if (snap?.phase !== 'wave') {
            callback(now);
            return;
          }
          const { nightStatus, dawnTimer } = snap;
          snap.nightStatus = 'dawn';
          snap.dawnTimer = 3;
          try {
            callback(now);
          } finally {
            snap.nightStatus = nightStatus;
            snap.dawnTimer = dawnTimer;
          }
        });
      });

      const pill = page.getByTestId('phase-pill');
      const text = pill.locator('.phase-text');
      await expect(pill).toHaveClass(/\bis-dawn\b/);
      await expect(text).toBeVisible();
      await expect(text).toHaveText('DAWN BREAKING');
      expect(await text.evaluate((label) => {
        const pill = label.closest<HTMLElement>('.phase-pill')!;
        const bounds = pill.getBoundingClientRect();
        const labelBounds = label.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(label);
        const textBounds = range.getBoundingClientRect();
        return {
          lines: range.getClientRects().length,
          textFits: textBounds.width > 0 && textBounds.height > 0 &&
            textBounds.left >= Math.max(bounds.left, labelBounds.left) &&
            textBounds.right <= Math.min(bounds.right, labelBounds.right) &&
            textBounds.top >= Math.max(bounds.top, labelBounds.top) &&
            textBounds.bottom <= Math.min(bounds.bottom, labelBounds.bottom),
          pillFits: pill.scrollWidth <= pill.clientWidth && pill.scrollHeight <= pill.clientHeight &&
            bounds.left >= 0 && bounds.top >= 0 && bounds.right <= innerWidth && bounds.bottom <= innerHeight,
        };
      })).toEqual({ lines: 1, textFits: true, pillFits: true });
      await assertHudNoOverlap(page);
      await assertNoOverflow(page);
    });
  });
}

test('AI SQUAD persists and deploys two living squadmates in Solo', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const select = page.getByTestId('ai-squad');
  await select.selectOption('2');
  await page.reload();
  await expect(select).toHaveValue('2');

  for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 720 }, { width: 844, height: 390 }]) {
    await page.setViewportSize(viewport);
    await assertNoOverflow(page);
    for (const id of ['ai-squad', 'btn-solo', 'btn-host', 'btn-join']) {
      const box = (await page.getByTestId(id).boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 1);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 1);
    }
  }

  await expect(page.getByTestId('btn-solo')).not.toHaveClass(/is-loading/);
  await page.getByTestId('btn-solo').click();
  await expect.poll(async () => {
    const living = (await getSnap(page))?.players.filter((player) => player.status === 'alive') ?? [];
    return { humans: living.filter((player) => !player.isBot).length,
      bots: living.filter((player) => player.isBot).map((player) => player.name) };
  }).toEqual({ humans: 1, bots: ['Voss', 'Keller'] });
  await expect(page.getByTestId('squad-strip').locator('.squad-pill')).toHaveCount(3);
  await expect(page.getByTestId('squad-strip')).toContainText('Voss · AI');
  await expect(page.getByTestId('squad-strip')).toContainText('Keller · AI');
  await assertNoOverflow(page);
  expect(errors).toEqual([]);
});

test('Wave 3 checkpoints restore all night twists with readable DPR 2 lighting', async ({ browser, baseURL }) => {
  const { createGameState, rollNightTwist, serializeCheckpoint } = await import('../../../packages/engine/dist/index.js');
  const context = await browser.newContext({ baseURL, viewport: { width: 844, height: 390 }, deviceScaleFactor: 2, hasTouch: true });
  try {
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('/');
    for (const [kind, label] of [
      ['power_outage', 'POWER OUTAGE'], ['heavy_fog', 'HEAVY FOG'], ['storm_rain', 'STORM RAIN'],
    ]) {
      const seed = Array.from({ length: 80 }, (_, i) => i + 1).find((value) => rollNightTwist(value, 3) === kind)!;
      const state = createGameState({ seed, players: [{ id: 'lead', name: 'Lead' }] });
      state.wave = 3;
      state.nightTwist = rollNightTwist(seed, 3);
      await page.evaluate((checkpoint) => localStorage.setItem('chokepoint_wave_checkpoint_v1', checkpoint),
        serializeCheckpoint(state));
      await page.reload();
      await page.getByTestId('btn-resume-solo').click();
      await expect(page.getByTestId('phase-pill')).toContainText('PREP W3');
      await startWave(page, 3);
      await expect(page.getByTestId('night-twist')).toHaveText(label);
      await expect(page.getByTestId('night-banner')).toBeVisible();
      const match = (await getSnap(page))!;
      const north = match.barricades.find((b) => b.id === 'door_n')!;
      await walkToward(page, north.x + north.w / 2, north.y - 70, 24);
      expect((await getSnap(page))!.players[0].y).toBeLessThan(north.y - 24);
      await assertPaintedFrame(page, 2, true);
      await assertHudNoOverlap(page);
    }
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test('PWA assets are served and the production worker registers without errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', (error) => errors.push(error.message));

  await page.goto('/');
  await expect(page.getByTestId('btn-solo')).toBeVisible();
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', './manifest.webmanifest');
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute('href', './apple-touch-icon.png');

  const manifestUrl = new URL('./manifest.webmanifest', page.url());
  const manifestRes = await page.request.get(manifestUrl.href);
  expect(manifestRes.status()).toBe(200);
  expect(manifestRes.headers()['content-type']).toMatch(/application\/(?:manifest\+json|json)/);
  const manifest = await manifestRes.json();
  expect(manifest).toMatchObject({
    start_url: './',
    scope: './',
    display: 'standalone',
    theme_color: '#141716',
    background_color: '#141716',
  });
  expect(manifest.icons).toEqual(expect.arrayContaining([
    expect.objectContaining({ src: './icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' }),
    expect.objectContaining({ src: './icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' }),
    expect.objectContaining({ src: './icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }),
  ]));
  for (const { src, type } of [...manifest.icons, { src: './apple-touch-icon.png', type: 'image/png' }]) {
    const res = await page.request.get(new URL(src, manifestUrl).href);
    expect(res.status(), src).toBe(200);
    expect(res.headers()['content-type']?.split(';')[0], src).toBe(type);
  }

  const workerUrl = new URL('./sw.js', page.url());
  const workerRes = await page.request.get(workerUrl.href);
  expect(workerRes.status()).toBe(200);
  expect(workerRes.headers()['content-type']).toMatch(/javascript/);
  await expect.poll(() => page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    return registration?.active?.scriptURL;
  })).toBe(workerUrl.href);
  await page.reload();
  await expect(page.getByTestId('btn-solo')).toBeVisible();
  expect(await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL)).toBe(workerUrl.href);
  expect(errors).toEqual([]);

  // Only the shell is available offline; gameplay resources may still need the network.
  await page.context().setOffline(true);
  try {
    await page.goto('/?offline=1');
    await expect(page.getByTestId('btn-solo')).toBeVisible();
  } finally {
    await page.context().setOffline(false);
  }
});

test('Best Wave lobby badges and zero-scroll 3-map layout across viewports', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', (error) => errors.push(error.message));

  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/');

  // Seed localStorage records and verify compact Best Wave badges appear on Lobby map buttons.
  await page.evaluate(() => {
    localStorage.setItem(
      'chokepoint_records_v1',
      JSON.stringify({
        version: 1,
        bestWave: {
          safehouse: { standard: 4, marathon: 0 },
          precinct: { standard: 7, marathon: 2 },
          clinic: { standard: 5, marathon: 0 },
        },
        totalKills: 142,
        totalRevives: 3,
        totalVictories: 1,
      }),
    );
  });
  await page.reload();
  await expect(page.getByTestId('map-safehouse')).toContainText('W4');
  await expect(page.getByTestId('map-precinct')).toContainText('W7');
  await expect(page.getByTestId('map-clinic')).toContainText('W5');
  await page.getByTestId('mode-marathon').click();
  await expect(page.getByTestId('map-precinct')).toContainText('W2');
  await expect(page.getByTestId('map-safehouse')).not.toContainText('W4');
  await page.getByTestId('mode-standard').click();
  await expect(page.getByTestId('map-safehouse')).toContainText('W4');

  // Verify all three map buttons and controls stay in bounds across viewports.
  for (const viewport of [
    { width: 1280, height: 720 },
    { width: 844, height: 390 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport);
    await assertNoOverflow(page);
    for (const id of ['map-safehouse', 'map-precinct', 'map-clinic', 'mode-standard', 'mode-marathon', 'btn-solo']) {
      const box = (await page.getByTestId(id).boundingBox())!;
      expect(box.x, `${id} at ${viewport.width}x${viewport.height}`).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, `${id} at ${viewport.width}x${viewport.height}`).toBeLessThanOrEqual(viewport.width + 1);
      expect(box.y, `${id} at ${viewport.width}x${viewport.height}`).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height, `${id} at ${viewport.width}x${viewport.height}`).toBeLessThanOrEqual(viewport.height + 1);
    }
  }

  expect(errors).toEqual([]);
});

test('Tutorial opens directly and fits the first objective on desktop and touch', async ({ browser, baseURL }) => {
  for (const [width, height] of [[1280, 720], [844, 390], [390, 844]]) {
    const touch = width < 1000;
    const context = await browser.newContext({ baseURL, viewport: { width, height }, hasTouch: touch });
    try {
      const page = await context.newPage();
      const errors: string[] = [];
      const missing: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
      page.on('response', (response) => { if (response.status() === 404) missing.push(response.url()); });
      await page.goto('/');
      const tutorial = page.getByRole('button', { name: /^training$/i });
      await expect(tutorial).toBeInViewport({ ratio: 1 });
      await assertNoOverflow(page);
      if (touch) await tutorial.tap();
      else await tutorial.click();
      if (height > width) await page.getByTestId('btn-dismiss-rotate').tap();

      await expect.poll(async () => {
        const snap = await getSnap(page);
        return [snap?.mapId, snap?.tutorialStep, snap?.players.length];
      }).toEqual(['tutorial', 0, 1]);
      const objective = page.getByTestId('training-objective');
      await expect(objective).toContainText('MOVE & AIM');
      await expect(objective).toContainText(touch ? 'Left Stick' : 'WASD');
      await expect(objective).toBeInViewport({ ratio: 1 });
      await expect(page.getByTestId('phase-pill')).toContainText('TRAINING YARD');
      await expect(page.getByTestId('btn-ready')).toBeHidden();
      await assertHudNoOverlap(page);
      await assertNoOverflow(page);
      expect(missing).toEqual([]);
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  }
});

test('Touch builds a tripwire and holds for steel and spiked doorway upgrades', async ({ browser, baseURL }) => {
  const { createGameState, serializeCheckpoint } = await import('../../../packages/engine/dist/index.js');
  const state = createGameState({ seed: 19, players: [{ id: 'lead', name: 'Lead' }] });
  const north = state.barricades.find((door) => door.id === 'door_n')!;
  const x = north.x + north.w / 2;
  const mine = state.traps.find((trap) => trap.kind === 'tripwire' && trap.x === x && trap.y > north.y)!;
  expect(mine).toBeDefined();
  state.players.lead.salvage = 150;
  state.workbenchTier = 3;
  north.hp = 150;
  const context = await browser.newContext({ baseURL, viewport: { width: 844, height: 390 }, hasTouch: true });
  try {
    const page = await context.newPage();
    const errors: string[] = [];
    const missing: string[] = [];
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('response', (response) => { if (response.status() === 404) missing.push(response.url()); });
    await page.goto('/');
    await page.evaluate((checkpoint) => localStorage.setItem('chokepoint_wave_checkpoint_v1', checkpoint),
      serializeCheckpoint(state));
    await page.reload();
    await page.getByTestId('btn-resume-solo').tap();
    await expect(page.getByTestId('hud-layer')).toBeVisible();

    const use = page.getByTestId('touch-use');
    const prompt = page.getByTestId('interact-prompt');
    const touch = await context.newCDPSession(page);
    async function holdUse(ms: number): Promise<void> {
      const box = (await use.boundingBox())!;
      await touch.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
      });
      await page.waitForTimeout(ms);
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    }
    const iconVisible = async (name: string) => {
      await expect(prompt.locator(`svg[data-icon="${name}"]`)).toBeVisible();
      await expect(use.locator(`svg[data-icon="${name}"]`)).toBeVisible();
      await expect(prompt.getByTestId('prompt-key')).toBeHidden();
      await assertBottomHudSpacing(page, true);
    };

    await walkToward(page, mine.x, mine.y, 23);
    await expect(prompt).toContainText('Place Tripwire Mine');
    await iconVisible('tripwire');
    await holdUse(170);
    await expect.poll(async () => (await getSnap(page))?.traps.find((trap) => trap.id === mine.id)?.built).toBe(true);

    await walkToward(page, x, north.y + north.h + 35, 22);
    await expect(prompt).toContainText('Steel Plating');
    await iconVisible('steel');
    await holdUse(900);
    await expect.poll(async () => (await getSnap(page))?.barricades.find((door) => door.id === north.id)?.tier).toBe(2);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByTestId('btn-dismiss-rotate').tap();
    await expect(prompt).toContainText('Spiked Bulkhead');
    await iconVisible('spiked');
    await holdUse(900);
    await expect.poll(async () => (await getSnap(page))?.barricades.find((door) => door.id === north.id)?.tier).toBe(3);
    await assertHudNoOverlap(page);
    await assertNoOverflow(page);
    expect(errors).toEqual([]);
    expect(missing).toEqual([]);
  } finally {
    await context.close();
  }
});

test('Full vertical touch aim keeps the Operator inside the 844×390 HUD-safe band', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, viewport: { width: 844, height: 390 }, hasTouch: true, deviceScaleFactor: 2 });
  try {
    const page = await context.newPage();
    await page.goto('/');
    await page.getByTestId('btn-solo').tap();
    await expect(page.getByTestId('hud-layer')).toBeVisible();
    await expect.poll(async () => (await getSnap(page))?.players.length).toBe(1);
    const stick = page.getByTestId('touch-aim-zone');
    const send = (event: string, dy = 0) => stick.evaluate((zone, { event, dy }) => {
      const box = zone.getBoundingClientRect();
      zone.dispatchEvent(new PointerEvent(event, {
        pointerId: 42, pointerType: 'touch', bubbles: true,
        clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 + dy,
      }));
    }, { event, dy });
    await send('pointerdown');
    for (const dy of [-60, 60]) {
      await send('pointermove', dy);
      const positions = await page.evaluate(async () => {
        const debug = window.__chokepointDebug!;
        const header = document.querySelector('[data-testid="hud-top"]')!.getBoundingClientRect();
        const loadout = document.querySelector('[data-testid="loadout-bar"]')!.getBoundingClientRect();
        const p = debug.getSnapshot()!.players[0];
        const samples: number[] = [];
        await new Promise<void>((resolve) => {
          const sample = () => {
            samples.push(debug.projectWorld(p.x, p.y).y);
            if (samples.length < 34) requestAnimationFrame(sample);
            else resolve();
          };
          requestAnimationFrame(sample);
        });
        return { samples, top: Math.max(98, header.bottom + 23), bottom: Math.min(272, loadout.top - 23) };
      });
      expect(Math.min(...positions.samples)).toBeGreaterThan(positions.top);
      expect(Math.max(...positions.samples)).toBeLessThan(positions.bottom);
      if (dy < 0) expect(positions.samples.at(-1)).toBeGreaterThan(230);
      else expect(positions.samples.at(-1)).toBeLessThan(160);
    }
    await send('pointerup');
    await assertNoOverflow(page);
  } finally {
    await context.close();
  }
});

test('Painted furniture props: every manifest PNG loads 200 and map chunks rebake with them', async ({ page }) => {
  const { readFileSync } = await import('node:fs');
  const manifest = [...readFileSync(new URL('../src/render/prop-sprites.ts', import.meta.url), 'utf8')
    .matchAll(/'\.\/assets\/props\/([a-z_]+\.png)'/g)].map((m) => m[1]);
  expect(manifest.length).toBeGreaterThanOrEqual(20);
  const errors: string[] = [];
  const missing: string[] = [];
  const props = new Map<string, number>();
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('response', (response) => {
    if (response.status() >= 400) missing.push(response.url());
    const hit = /\/assets\/props\/([a-z_]+\.png)$/.exec(response.url());
    if (hit) props.set(hit[1], response.status());
  });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/');

  type PropStatus = { loaded: number; failed: number; total: number; version: number };
  const status = (): Promise<PropStatus> => page.evaluate(() =>
    (window as unknown as { __chokepointDebug: { getPropSpriteStatus: () => PropStatus } })
      .__chokepointDebug.getPropSpriteStatus());
  await expect.poll(async () => (await status()).version).toBe(1);
  const final = await status();
  expect(final).toMatchObject({ loaded: manifest.length, failed: 0, total: manifest.length });
  expect([...props.keys()].sort()).toEqual([...manifest].sort());
  expect([...props.values()].every((code) => code === 200)).toBe(true);

  await page.getByTestId('map-safehouse').click();
  await page.getByTestId('btn-solo').click();
  await expect.poll(async () => (await getSnap(page))?.players.length ?? 0).toBe(1);
  await expect.poll(async () => page.evaluate(() =>
    (window as unknown as { __chokepointDebug: { getChunkCacheStats: () => { propVersion: number; bakes: number } } })
      .__chokepointDebug.getChunkCacheStats())).toMatchObject({ propVersion: 1 });
  expect(missing).toEqual([]);
  expect(errors).toEqual([]);
});

test('Utility pockets: three chips in the centered dock switch the active pocket on desktop and touch', async ({ browser, baseURL }) => {
  const { createGameState, serializeCheckpoint } = await import('../../../packages/engine/dist/index.js');
  const state = createGameState({ seed: 23, players: [{ id: 'lead', name: 'Lead' }] });
  state.players.lead.utilities = { medkit: 2, frag: 3, stim: 1 };
  state.players.lead.activeUtility = 'medkit';
  const checkpoint = serializeCheckpoint(state);

  for (const [width, height] of [[1280, 720], [844, 390], [390, 844]]) {
    const touch = width < 1000;
    const context = await browser.newContext({ baseURL, viewport: { width, height }, hasTouch: touch });
    try {
      const page = await context.newPage();
      const errors: string[] = [];
      const missing: string[] = [];
      page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('response', (response) => { if (response.status() >= 400) missing.push(response.url()); });
      await page.goto('/');
      await page.evaluate((saved) => localStorage.setItem('chokepoint_wave_checkpoint_v1', saved), checkpoint);
      await page.reload();
      const resume = page.getByTestId('btn-resume-solo');
      if (touch) await resume.tap();
      else await resume.click();
      await expect(page.getByTestId('hud-layer')).toBeVisible();
      if (height > width) await page.getByTestId('btn-dismiss-rotate').tap();

      const dock = page.getByTestId('util-dock');
      const loadout = page.getByTestId('loadout-bar');
      await expect(dock).toBeVisible();
      const bar = (await loadout.boundingBox())!;
      const util = (await dock.boundingBox())!;
      const resources = (await loadout.locator('.resource-chip').boundingBox())!;
      const sidearm = (await loadout.getByRole('button', { name: /^SIDE/ }).boundingBox())!;
      expect(Math.abs(bar.x + bar.width / 2 - width / 2)).toBeLessThan(1);
      const chip = (type: string) => page.getByTestId(`util-${type}`);
      for (const [type, count] of [['medkit', '2'], ['frag', '3'], ['stim', '1']] as const) {
        await expect(chip(type)).toBeVisible();
        await expect(chip(type)).toHaveText(count);
        await expect(chip(type).locator(`svg[data-icon="${type}"]`)).toBeVisible();
        const box = (await chip(type).boundingBox())!;
        expect(box.x, `${type} clears the left UTIL border`).toBeGreaterThan(util.x);
        expect(box.x + box.width, `${type} clears the right UTIL border`).toBeLessThan(util.x + util.width);
        expect(box.y, `${type} clears the top UTIL border`).toBeGreaterThan(util.y);
        expect(box.y + box.height, `${type} clears the bottom UTIL border`).toBeLessThan(util.y + util.height);
        expect(box.x, `${type} clears SIDE`).toBeGreaterThan(sidearm.x + sidearm.width);
        expect(box.x + box.width, `${type} clears RES`).toBeLessThan(resources.x);
      }
      await expect(chip('medkit')).toHaveClass(/is-active/);
      await assertHudNoOverlap(page);
      await assertNoOverflow(page);

      const activeInSnapshot = async () => (await page.evaluate(() =>
        (window as unknown as { __chokepointDebug: { getSnapshot: () => { players: Array<{ activeUtility: string }> } } })
          .__chokepointDebug.getSnapshot().players[0].activeUtility));
      if (touch) {
        const pads = (await page.getByTestId('touch-pads').boundingBox())!;
        if (width > height) {
          expect(bar.x).toBeGreaterThan(108);
          expect(bar.x + bar.width + 10).toBeLessThanOrEqual(pads.x);
        } else {
          expect(bar.y + bar.height + 10).toBeLessThanOrEqual(pads.y);
        }
        await chip('frag').tap();
        await expect(chip('frag')).toHaveClass(/is-active/);
        await expect(chip('medkit')).not.toHaveClass(/is-active/);
        await expect(page.getByTestId('touch-util').locator('svg[data-icon="frag"]')).toBeVisible();
        await expect(page.getByTestId('touch-util')).toContainText('×3');
        await expect.poll(activeInSnapshot).toBe('frag');
        expect(await page.evaluate(() =>
          document.elementFromPoint(48, window.innerHeight - 35)?.getAttribute('data-testid'),
        )).toBe('touch-move-zone');
      } else {
        await page.keyboard.press('Digit4');
        await expect(chip('frag')).toHaveClass(/is-active/);
        await expect.poll(activeInSnapshot).toBe('frag');
        await chip('stim').click();
        await expect(chip('stim')).toHaveClass(/is-active/);
        await expect(chip('frag')).not.toHaveClass(/is-active/);
        await expect.poll(activeInSnapshot).toBe('stim');
      }
      await assertHudNoOverlap(page);
      expect(missing).toEqual([]);
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  }
});

test('Quick mobile door taps and single-action presses work in both orientations', async ({ browser, baseURL }) => {
  const { createGameState, createWeaponSlot, serializeCheckpoint, WEAPONS } =
    await import('../../../packages/engine/dist/index.js');
  const state = createGameState({ seed: 29, players: [{ id: 'lead', name: 'Lead' }] });
  state.wave = 10;
  state.players.lead.sidearm.mag = 3;
  state.players.lead.primary = createWeaponSlot('mp5');
  state.players.lead.activeSlot = 'sidearm';
  state.players.lead.utilities.stim = 3;
  state.players.lead.activeUtility = 'stim';

  for (const viewport of [{ width: 844, height: 390 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ baseURL, viewport, hasTouch: true });
    try {
      const page = await context.newPage();
      await page.goto('/');
      await page.evaluate((checkpoint) => localStorage.setItem('chokepoint_wave_checkpoint_v1', checkpoint),
        serializeCheckpoint(state));
      await page.reload();
      await page.getByTestId('btn-resume-solo').tap();
      if (viewport.height > viewport.width) await page.getByTestId('btn-dismiss-rotate').tap();

      const player = async () => (await getSnap(page))!.players[0];
      const north = state.barricades.find((door) => door.id === 'door_n')!;
      const door = async () => (await getSnap(page))!.barricades.find((entry) => entry.id === north.id)!;
      await walkToward(page, north.x + north.w / 2, north.y + north.h + 35, 23);
      const prompt = page.getByTestId('interact-prompt');
      await expect(prompt).toContainText('Tap: Close');
      const use = page.getByTestId('touch-use');
      const utility = page.getByTestId('touch-util');
      const reload = page.getByTestId('touch-reload');
      const dash = page.getByTestId('touch-dash');
      const ready = page.getByTestId('btn-ready');
      const mute = page.getByTestId('btn-mute');
      const effects = page.getByTestId('btn-fx');
      const weapon = page.locator('button[data-swap]').last();
      for (const button of [prompt, use, utility, reload, dash, ready, mute, effects, weapon,
        page.getByTestId('util-stim')]) {
        const box = (await button.boundingBox())!;
        expect(box.width).toBeGreaterThanOrEqual(48);
        expect(box.height).toBeGreaterThanOrEqual(48);
      }
      const touch = await context.newCDPSession(page);
      async function startPress(button: Locator) {
        const box = (await button.boundingBox())!;
        const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
        return point;
      }
      const endPress = () => touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      const waitForTicks = async () => {
        const tick = (await getSnap(page))!.tick;
        await expect.poll(async () => (await getSnap(page))!.tick).toBeGreaterThanOrEqual(tick + 3);
      };

      await startPress(prompt);
      await touch.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
      await waitForTicks();
      expect((await door()).doorOpen).toBe(true);
      expect((await player()).prevInteract).toBe(false);

      const point = await startPress(prompt);
      await touch.send('Input.dispatchTouchEvent', {
        type: 'touchMove', touchPoints: [{ x: point.x + 12, y: point.y }],
      });
      await endPress();
      await expect.poll(async () => (await door()).doorOpen).toBe(false);
      await waitForTicks();
      expect((await door()).doorOpen).toBe(false);
      await use.tap();
      await expect.poll(async () => (await door()).doorOpen).toBe(true);
      await waitForTicks();
      expect((await door()).doorOpen).toBe(true);
      expect((await door()).hp).toBe(0);
      expect((await player()).prevInteract).toBe(false);

      await expect(utility).toContainText('×3');
      await startPress(utility);
      await expect(utility).toContainText('×2');
      await endPress();
      await waitForTicks();
      await expect(utility).toContainText('×2');
      await startPress(weapon);
      await expect.poll(async () => (await player()).activeSlot).toBe('sidearm');
      await endPress();
      await startPress(reload);
      await expect.poll(async () => (await player()).reloadTimer).toBeGreaterThan(0);
      await endPress();
      await expect.poll(async () => (await player()).sidearm.mag).toBe(WEAPONS.glock17.magSize);

      await startPress(dash);
      await expect.poll(async () => (await player()).dashCooldown).toBeGreaterThan(0);
      await endPress();
      await waitForTicks();
      expect((await player()).activeSlot).toBe('sidearm');

      await startPress(effects);
      await expect(effects).toHaveAttribute('aria-expanded', 'true');
      await endPress();
      await expect(effects).toHaveAttribute('aria-expanded', 'true');
      await effects.tap();
      await expect(effects).toHaveAttribute('aria-expanded', 'false');
      await startPress(mute);
      await expect(mute).toHaveAttribute('aria-label', 'Unmute sound effects');
      await endPress();
      await expect(mute).toHaveAttribute('aria-label', 'Unmute sound effects');
      await walkToward(page, north.x + north.w / 2, north.y + north.h + 95, 23);
      await startPress(ready);
      await expect.poll(async () => (await getSnap(page))!.phase).toBe('wave');
      await endPress();
      await expect(page.getByTestId('boss-bar')).toBeVisible();
      await assertHudNoOverlap(page);
      await assertNoOverflow(page);
    } finally {
      await context.close();
    }
  }
});

test('Callsigns stay consistent across Solo runs and saved custom names survive refresh', async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('callsign-test-initialized')) {
      localStorage.setItem('chokepoint_callsign', 'Operator');
      sessionStorage.setItem('callsign-test-initialized', 'true');
    }
  });
  await page.goto('/');

  const callsign = page.getByTestId('player-name');
  const squadName = page.locator('.squad-pill.is-local .sq-name');
  const startSolo = async (name: string) => {
    await page.getByTestId('btn-solo').click();
    await expect(squadName).toHaveText(name);
    await expect.poll(async () => (await getSnap(page))?.players[0].name).toBe(name);
  };
  const exitSolo = () => page.getByTestId('btn-exit').click();

  const generated = await callsign.inputValue();
  expect(generated).toMatch(/^[A-Za-z][A-Za-z0-9-]{0,11}$/);
  expect(['Operator', 'Voss', 'Keller', 'Marek']).not.toContain(generated);
  for (let run = 0; run < 2; run++) {
    await startSolo(generated);
    await exitSolo();
    await expect(callsign).toHaveValue(generated);
  }

  await page.reload();
  await expect(callsign).not.toHaveValue(generated);
  const refreshed = await callsign.inputValue();
  expect(refreshed).toMatch(/^[A-Za-z][A-Za-z0-9-]{0,11}$/);
  expect(['Operator', 'Voss', 'Keller', 'Marek']).not.toContain(refreshed);

  const custom = 'Night Watch';
  await callsign.fill(custom);
  await startSolo(custom);
  await exitSolo();
  await expect(callsign).toHaveValue(custom);
  await page.reload();
  await expect(callsign).toHaveValue(custom);
});

test('Polished HUD and Post-Run Breakdown keep tabular-nums and zero overflow across viewports', async ({ browser, baseURL }) => {
  const { createGameState, createWeaponSlot, serializeCheckpoint } = await import('../../../packages/engine/dist/index.js');
  const state = createGameState({ seed: 31, players: [{ id: 'lead', name: 'Lead' }] });
  state.players.lead.primary = createWeaponSlot('m4a1', 2);
  state.players.lead.sidearm.mag = 3;
  const checkpoint = serializeCheckpoint(state);

  for (const [width, height] of [[1280, 720], [844, 390], [390, 844]]) {
    const touch = width < 1000;
    const context = await browser.newContext({ baseURL, viewport: { width, height }, hasTouch: touch });
    try {
      const page = await context.newPage();
      const errors: string[] = [];
      page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
      page.on('pageerror', (error) => errors.push(error.message));

      await page.goto('/');
      await page.evaluate((saved) => localStorage.setItem('chokepoint_wave_checkpoint_v1', saved), checkpoint);
      await page.reload();
      const resume = page.getByTestId('btn-resume-solo');
      if (touch) await resume.tap();
      else await resume.click();
      await expect(page.getByTestId('hud-layer')).toBeVisible();
      if (height > width) await page.getByTestId('btn-dismiss-rotate').tap();

      const hudMetrics = await page.evaluate(() => {
        const numeric = (sel: string) => getComputedStyle(document.querySelector(sel)!).fontVariantNumeric;
        const svgNonEmpty = (sel: string) => {
          const el = document.querySelector(sel);
          if (!el) return false;
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        };
        return {
          phase: numeric('[data-testid="phase-pill"]'),
          slotVal: numeric('[data-testid="loadout-bar"] .resource-chip .slot-val'),
          sideAmmo: numeric('[data-testid="loadout-bar"] button[data-swap]:nth-child(2) .slot-val small'),
          ready: numeric('[data-testid="btn-ready"]'),
          sideLow: document.querySelector('[data-testid="loadout-bar"] button[data-swap]:nth-child(2) .slot-val small')!
            .classList.contains('is-low-ammo'),
          priIcon: svgNonEmpty('[data-testid="loadout-bar"] svg[data-weapon-icon="m4a1"]'),
          sideIcon: svgNonEmpty('[data-testid="loadout-bar"] svg[data-weapon-icon="glock17"]'),
          ammoIcon: svgNonEmpty('[data-testid="loadout-bar"] svg[data-icon="ammo"]'),
          salvageIcon: svgNonEmpty('[data-testid="loadout-bar"] svg[data-icon="salvage"]'),
          utilIcons: ['medkit', 'frag', 'stim'].every((u) => svgNonEmpty(`[data-testid="util-${u}"] svg[data-icon="${u}"]`)),
        };
      });
      expect(hudMetrics.phase).toContain('tabular-nums');
      expect(hudMetrics.slotVal).toContain('tabular-nums');
      expect(hudMetrics.sideAmmo).toContain('tabular-nums');
      expect(hudMetrics.ready).toContain('tabular-nums');
      expect(hudMetrics.sideLow).toBe(true);
      expect(hudMetrics.priIcon).toBe(true);
      expect(hudMetrics.sideIcon).toBe(true);
      expect(hudMetrics.ammoIcon).toBe(true);
      expect(hudMetrics.salvageIcon).toBe(true);
      expect(hudMetrics.utilIcons).toBe(true);
      await assertHudNoOverlap(page);
      await assertNoOverflow(page);

      // Present the real Post-Run Breakdown card on the next animation frame and verify fit + tabular-nums.
      await page.evaluate(() => {
        const requestFrame = window.requestAnimationFrame.bind(window);
        window.requestAnimationFrame = (callback) => requestFrame((now) => {
          const snap = window.__chokepointDebug?.getSnapshot();
          if (!snap) { callback(now); return; }
          const prevPhase = snap.phase;
          snap.phase = 'gameover';
          try {
            callback(now);
          } finally {
            snap.phase = prevPhase;
          }
        });
      });

      const card = page.getByTestId('postrun-card');
      await expect(card).toBeVisible();
      const box = (await card.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
      expect(box.y + box.height).toBeLessThanOrEqual(height + 1);
      const statNumeric = await page.evaluate(() => ({
        wave: getComputedStyle(document.querySelector('[data-testid="stat-wave"]')!).fontVariantNumeric,
        kills: getComputedStyle(document.querySelector('[data-testid="stat-kills"]')!).fontVariantNumeric,
      }));
      expect(statNumeric.wave).toContain('tabular-nums');
      expect(statNumeric.kills).toContain('tabular-nums');
      await assertNoOverflow(page);
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  }
});
