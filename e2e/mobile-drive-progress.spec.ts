import { expect, test, type Page } from '@playwright/test';
import type { LiveSocReading } from '../shared/types';
import { progressPlan as plan } from './fixtures/progress-plan';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

const startedAt = Date.parse(plan.computedAt);

async function openDrive(page: Page, reading: Partial<LiveSocReading>) {
  await page.clock.install({ time: startedAt });
  await page.addInitScript((fixture) => {
    localStorage.setItem('sbrp_live_soc_v1', JSON.stringify({ provider: 'webhook' }));
    localStorage.setItem(
      'sbrp_trip_session_v1',
      JSON.stringify({
        plan: fixture,
        plannedInputs: '',
        adjustment: 0,
        origin: fixture.origin,
        destination: fixture.destination,
        waypoints: [],
        cardView: 'drive',
        savedAt: Date.now(),
      }),
    );
    let onFix: PositionCallback | undefined;
    navigator.geolocation.watchPosition = (callback) => {
      onFix = callback;
      return 1;
    };
    navigator.geolocation.clearWatch = () => {
      onFix = undefined;
    };
    let vibrations = 0;
    navigator.vibrate = () => {
      vibrations++;
      return true;
    };
    Object.assign(window, {
      vibrations: () => vibrations,
      sendFix(km: number, speed: number) {
        onFix?.({
          timestamp: Date.now(),
          coords: { latitude: 0, longitude: km / 100, accuracy: 10, speed },
        } as GeolocationPosition);
      },
    });
  }, plan);
  await page.route('**/api/profile', (route) =>
    route.fulfill({ json: { ok: true, profile: null, kvEnabled: false } }),
  );
  await page.route('**/api/live-soc/fetch', (route) =>
    route.fulfill({
      json: {
        ok: true,
        reading: {
          socPct: 27,
          updatedAt: new Date(startedAt).toISOString(),
          source: 'test',
          ...reading,
        },
      },
    }),
  );
  await page.route('**/api/chargers/availability', (route) =>
    route.fulfill({ json: { ok: false } }),
  );
  await page.route('https://tiles.openfreemap.org/**', (route) =>
    route.fulfill({ json: { version: 8, sources: {}, layers: [] } }),
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Auto', exact: true }).tap();
  return (km: number, speed = 25) =>
    page.evaluate(
      ([km, speed]) =>
        (window as unknown as { sendFix: (km: number, speed: number) => void }).sendFix(km, speed),
      [km, speed],
    );
}

test('compact and expanded drive agree across two stops, telemetry expiry, and arrival', async ({
  page,
}) => {
  const fix = await openDrive(page, {});
  const handle = page.getByRole('button', { name: /Ansicht ändern/ });
  await fix(190);
  await expect(page.getByText('Nächster Ladestopp (in 20 km)')).toBeVisible();
  await handle.tap();
  await handle.tap();
  await expect(handle).toHaveAttribute('aria-expanded', 'false');
  await expect(handle).toContainText('27%');
  await expect(handle).toContainText('2 Std 56 Min');
  await expect(handle).toContainText('⚡ 20 km');

  await page.clock.fastForward(181_000);
  await expect(handle).toContainText('≈27%');
  await expect(handle).toContainText('⚡ 20 km');

  await page.clock.setSystemTime(startedAt + 20 * 60_000);
  await fix(230);
  await expect(handle).toContainText('⚡ 80 km');
  await expect(handle).toContainText('≈60%');
  await expect(handle).toContainText('2 Std 07 Min');
  await handle.tap();
  await expect(page.getByText('Nächster Ladestopp (in 80 km)')).toBeVisible();
  await expect(page.getByText('≈60%', { exact: true })).toBeVisible();
  await handle.tap();
  await handle.tap();

  await page.clock.setSystemTime(startedAt + 80 * 60_000);
  await fix(330);
  await expect(handle).toContainText('Ziel 70 km');
  await expect(handle).toContainText('42 Min');
  await page.clock.setSystemTime(startedAt + 140 * 60_000);
  await fix(400, 0);
  await expect(handle).toContainText('Ziel in der Nähe');
  await expect(handle).toContainText('0 Min');
  await handle.tap();
  await expect(page.getByText('Ziel in der Nähe', { exact: true })).toBeVisible();
});

test('departure haptics require a matching planned charging stop', async ({ page }) => {
  const fix = await openDrive(page, { socPct: 75, isCharging: true });
  const unknown = page.getByText('Bereitschaft zur Weiterfahrt unbekannt');
  const ready = page.getByText('Genug geladen — Weiterfahren!');
  const vibrations = () =>
    page.evaluate(() => (window as unknown as { vibrations: () => number }).vibrations());

  await expect(unknown).toBeVisible();
  expect(await vibrations()).toBe(0);
  await fix(208, 0);
  await expect(unknown).toBeVisible();
  expect(await vibrations()).toBe(0);

  await page.clock.setSystemTime(startedAt + 35_000);
  await fix(210, 0);
  await expect(ready).toBeVisible();
  await expect.poll(vibrations).toBe(1);

  await page.clock.fastForward(35_000);
  await expect(unknown).toBeVisible();
  await expect(ready).toHaveCount(0);
  expect(await vibrations()).toBe(1);
});
