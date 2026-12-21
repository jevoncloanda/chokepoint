import { expect, test } from '@playwright/test';

test('host opens tactical calls by button, G and middle click and draws a temporary world tag', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.addInitScript(() => {
    const drawText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text, x, y, maxWidth) {
      if (text === 'HOLD HERE') document.documentElement.dataset.lastWorldPing = String(performance.now());
      if (maxWidth === undefined) drawText.call(this, text, x, y);
      else drawText.call(this, text, x, y, maxWidth);
    };
  });
  await page.goto('/');
  await page.getByTestId('btn-host').click();
  await page.getByTestId('btn-start-match').click();
  const button = page.getByRole('button', { name: 'PING', exact: true });
  const choices = page.getByRole('group', { name: 'Tactical callouts' });
  await expect(button).toBeVisible();
  await button.click();
  for (const name of ['HOLD HERE', 'BREACH', 'NEED AMMO', 'HELP']) {
    await expect(choices.getByRole('button', { name })).toBeVisible();
  }
  await page.keyboard.press('Escape');
  await expect(choices).toBeHidden();
  await page.keyboard.press('g');
  await expect(choices).toBeVisible();
  await page.keyboard.press('Escape');
  await page.mouse.click(550, 320, { button: 'middle' });
  await choices.getByRole('button', { name: 'HOLD HERE' }).click();
  await expect(choices).toBeHidden();
  const pingAge = () => page.evaluate(() => performance.now() - Number(document.documentElement.dataset.lastWorldPing ?? -Infinity));
  await expect.poll(pingAge).toBeLessThan(400);
  // A canvas tag drawn on every frame stays fresh until the four-second expiry.
  await expect.poll(pingAge, { timeout: 6500 }).toBeGreaterThan(600);
});

test('ping validation rejects invalid targets and limits each sender independently', async () => {
  const { PingGate } = await import('../src/tactical-ping');
  const gate = new PingGate();
  const request = { kind: 'HELP', x: 10, y: 25, playerId: 'spoofed' };
  expect(gate.accept('a', { ...request, kind: 'INVALID' }, 0, 100, 100)).toBeNull();
  expect(gate.accept('a', { ...request, x: NaN }, 0, 100, 100)).toBeNull();
  expect(gate.accept('a', { ...request, x: 100 }, 0, 100, 100)).toBeNull();
  expect(gate.accept('a', request, 0, 100, 100)).toEqual({ ...request, playerId: 'a' });
  expect(gate.accept('a', request, 999, 100, 100)).toBeNull();
  expect(gate.accept('b', request, 1, 100, 100)?.playerId).toBe('b');
  expect(gate.accept('a', request, 1000, 100, 100)?.playerId).toBe('a');
});

test('edge chevrons reserve space for landscape HUD and the minimap', async () => {
  const { edgeIndicator } = await import('../src/render/edge-indicator');
  const insets = { top: 52, left: 24, right: 24, bottom: 92 };
  const minimap = { x: 708, y: 64, width: 110, height: 80 };
  expect(edgeIndicator(400, 200, 844, 390, insets, minimap)).toBeNull();
  for (const [x, y] of [[-40, 180], [450, 510], [520, -20], [1000, -10], [1020, 180]]) {
    const point = edgeIndicator(x, y, 844, 390, insets, minimap)!;
    expect(point.x).toBeGreaterThanOrEqual(45.99);
    expect(point.x).toBeLessThanOrEqual(798.01);
    expect(point.y).toBeGreaterThanOrEqual(73.99);
    expect(point.y).toBeLessThanOrEqual(276.01);
    expect(point.x <= 686.01 || point.y >= 165.99).toBeTruthy();
  }
});
