import { expect, test } from '@playwright/test';
import { progressPlan } from './fixtures/progress-plan';

test('a late charger lookup cannot replace the chargers for a new trip destination', async ({
  page,
}) => {
  const alternate = {
    ...progressPlan,
    id: 'alternate',
    label: 'New destination route',
    destination: { ...progressPlan.destination, label: 'New destination', lng: 4.1 },
  };
  await page.addInitScript(() => {
    // The old request still responds at the network layer after the UI changes routes.
    const fetchImpl = window.fetch;
    window.fetch = (input, init) =>
      fetchImpl(
        input,
        String(input).includes('/api/chargers/nearby') ? { ...init, signal: undefined } : init,
      );
  });
  await page.route('**/api/profile', (route) =>
    route.fulfill({ json: { ok: true, profile: null, kvEnabled: false } }),
  );
  await page.route('https://tiles.openfreemap.org/**', (route) =>
    route.fulfill({ json: { version: 8, sources: {}, layers: [] } }),
  );
  await page.route('**/api/route/plan', (route) =>
    route.fulfill({ json: { ...progressPlan, alternatives: [alternate] } }),
  );
  let releaseOld!: () => void;
  const oldGate = new Promise<void>((resolve) => (releaseOld = resolve));
  await page.route('**/api/chargers/nearby', async (route) => {
    const old = route.request().postDataJSON().lng === progressPlan.destination.lng;
    if (old) await oldGate;
    await route.fulfill({
      json: {
        chargers: [
          {
            ...progressPlan.chargingStops[0].station,
            name: old ? 'Old destination charger' : 'New destination charger',
          },
        ],
      },
    });
  });

  await page.goto('/');
  await page.getByRole('button', { name: /Graz → München/ }).click();
  const search = page.getByRole('button', { name: /Lader am Ziel suchen/ });
  const firstRequest = page.waitForRequest('**/api/chargers/nearby');
  await search.click();
  expect((await firstRequest).postDataJSON().lng).toBe(progressPlan.destination.lng);
  await expect(search).toBeDisabled();

  await page.getByRole('button', { name: /New destination route/ }).click();
  await expect(search).toBeEnabled();
  const secondRequest = page.waitForRequest('**/api/chargers/nearby');
  await search.click();
  expect((await secondRequest).postDataJSON().lng).toBe(alternate.destination.lng);
  await expect(page.getByText('New destination charger', { exact: true })).toBeVisible();

  const lateResponse = page.waitForResponse('**/api/chargers/nearby');
  releaseOld();
  await (await lateResponse).finished();
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  await expect(page.getByText('Old destination charger', { exact: true })).toHaveCount(0);
  await expect(page.getByText('New destination charger', { exact: true })).toBeVisible();
});
