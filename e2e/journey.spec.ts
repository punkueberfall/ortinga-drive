import { test, expect } from '@playwright/test';
import { createApiApp } from '../server/app';
import { offlineProviders } from '../tests/support/offlineProviders';
import { syntheticSamples, syntheticChargers } from '../tests/support/syntheticRoute';
import type { RoutePlanResponse } from '../shared/types';

test.beforeEach(async ({ page }) => {
  await page.route('https://tiles.openfreemap.org/**', (route) =>
    route.fulfill({ json: { version: 8, sources: {}, layers: [] } }),
  );
  await page.route('**/api/profile', (route) =>
    route.fulfill({ json: { ok: true, profile: null, kvEnabled: false } }),
  );
});

for (const viewport of [
  { width: 390, height: 844 },
  { width: 844, height: 390 },
]) {
  test('keyboard, draft cancellation and apply at ' + viewport.width, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/');
    const open = page.getByTitle('Planungsoptionen (Routing & Laden)');
    const modal = page.getByRole('dialog', { name: 'Routenoptionen' });
    const toggle = modal.getByRole('switch', { name: 'Garage / an Wallbox vorgeheizt' });
    await open.focus();
    await page.keyboard.press('Enter');
    await expect(modal.getByRole('button', { name: 'Zurück', exact: true })).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(modal.getByRole('button', { name: 'Einstellungen übernehmen' })).toBeFocused();
    await toggle.click();
    await page.keyboard.press('Escape');
    await expect(open).toBeFocused();
    await open.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await toggle.click();
    await modal.getByRole('button', { name: 'Einstellungen übernehmen' }).click();
    await open.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
  });
}

test('map on boot, service worker controls offline reload and network returns', async ({
  page,
  context,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'Offline control is verified in Chromium');
  const scripts: string[] = [];
  page.on('request', (req) => {
    if (req.resourceType() === 'script' && !req.serviceWorker())
      scripts.push(new URL(req.url()).pathname);
  });
  await page.goto('/');
  await expect(page.locator('canvas.maplibregl-canvas')).toBeVisible();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  expect(scripts.some((s) => s.includes('vendor-maplibre'))).toBe(true);
  expect(scripts.some((s) => s.includes('ResultPanel-'))).toBe(false);
  await context.setOffline(true);
  try {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('.planner')).toBeVisible();
    expect(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
    await page.getByTitle('Planungsoptionen (Routing & Laden)').click();
    await expect(page.getByRole('dialog', { name: 'Routenoptionen' })).toBeVisible();
  } finally {
    await context.setOffline(false);
  }
  await expect.poll(() => page.evaluate(async () => (await fetch('/api/health')).ok)).toBe(true);
});

test('real multi-stop plan survives missing telemetry, provider failure and recovery', async ({
  page,
  context,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'GPS simulation run on Chromium');
  const samples = syntheticSamples(560, { speedKmh: 110 });
  const road = {
    provider: 'osrm' as const,
    geometry: samples.map((p) => [p.lng, p.lat] as [number, number]),
    sampledPoints: samples,
    totalDistanceKm: 560,
    travelTimeMin: 306,
    trafficDelayMin: 0,
    warnings: [],
  };
  let fail = false;
  const app = createApiApp(() => ({}), {
    ...offlineProviders(syntheticChargers(560)),
    calculateRouteAlternatives: async () => {
      if (fail) throw Error('offline');
      return [road];
    },
    calculateRawRoute: async () => road,
  });
  let result: RoutePlanResponse | undefined;
  await page.route('**/api/route/plan', async (route) => {
    const res = await app.request('/api/route/plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: route.request().postData(),
    });
    const json = await res.json();
    if (res.ok) result = json as RoutePlanResponse;
    await route.fulfill({ status: res.status, json });
  });
  await page.route('**/api/chargers/**', (route) => route.fulfill({ json: { ok: false } }));
  await page.route('**/api/active-route', (route) =>
    route.fulfill({ json: { ok: true, kvEnabled: false } }),
  );
  let online = true;
  await page.route('**/api/live-soc/fetch', (route) =>
    route.fulfill({
      json: online
        ? { ok: true, reading: { source: 'test', socPct: 89, updatedAt: new Date().toISOString() } }
        : { ok: false },
    }),
  );
  await page.addInitScript(() =>
    localStorage.setItem('sbrp_live_soc_v1', JSON.stringify({ provider: 'webhook' })),
  );
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 47, longitude: 15 });
  await page.goto('/');
  await page.getByRole('button', { name: /Graz → München/ }).click();
  await page.getByRole('button', { name: 'Fahrt starten' }).click({ timeout: 8000 });
  expect(result!.chargingStops.length).toBeGreaterThanOrEqual(2);
  const refresh = page.getByRole('button', { name: 'Live-SoC aktualisieren' });
  const manual = page.getByRole('button', { name: 'Ab hier neu planen' });
  const actual = page.getByText('Ist / Soll', { exact: true }).locator('..');
  await expect(actual).toContainText('89%');
  online = false;
  await refresh.click();
  await expect(page.getByText(/Kein aktueller Akkustand verfügbar/)).toBeVisible();
  const session = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('sbrp_trip_session_v1')!));
  const previous = await session();
  fail = true;
  await manual.click();
  await expect(page.getByText('Der bisherige Plan bleibt aktiv.')).toBeVisible();
  expect((await session()).plan).toEqual(previous.plan);
  online = true;
  fail = false;
  await refresh.click();
  await expect(page.getByText(/Kein aktueller Akkustand verfügbar/)).toHaveCount(0);
  await manual.click();
  await expect.poll(async () => (await session()).origin.label).toBe('Aktuelle Position');
  expect((await session()).plan.chargingStops.length).toBeGreaterThanOrEqual(2);
});

test('keyboard navigation remains available without WebGL', async ({ page }) => {
  await page.addInitScript(() => {
    const canvas = HTMLCanvasElement.prototype;
    const original = canvas.getContext;
    Object.defineProperty(canvas, 'getContext', {
      value: function (this: HTMLCanvasElement, ...args: unknown[]) {
        return String(args[0]).includes('webgl') ? null : Reflect.apply(original, this, args);
      },
    });
  });
  await page.goto('/');
  await expect(page.getByText(/Karte nicht verfügbar/)).toBeVisible();
  const options = page.getByTitle('Planungsoptionen (Routing & Laden)');
  await options.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Routenoptionen' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(options).toBeFocused();
});
