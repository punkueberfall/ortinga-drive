import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

test('destination suggestions follow the current text even when an older search finishes last', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'sbrp_favorites_v1',
      JSON.stringify([{ id: 'favorite-wien', label: 'Wien Zuhause', lat: 48.21, lng: 16.37 }]),
    );
    // Let the mock provider finish requests even after the client calls abort.
    const fetchImpl = window.fetch;
    window.fetch = (input, init) =>
      fetchImpl(
        input,
        String(input).includes('/api/geocode') ? { ...init, signal: undefined } : init,
      );
  });
  await page.route('**/api/profile', (route) =>
    route.fulfill({ json: { ok: true, profile: null, kvEnabled: false } }),
  );
  await page.route('https://tiles.openfreemap.org/**', (route) =>
    route.fulfill({ json: { version: 8, sources: {}, layers: [] } }),
  );
  let grazRequests = 0;
  let releaseGraz!: () => void;
  let releaseWien!: () => void;
  const grazGate = new Promise<void>((resolve) => (releaseGraz = resolve));
  const wienGate = new Promise<void>((resolve) => (releaseWien = resolve));
  await page.route('**/api/geocode?*', async (route) => {
    const query = new URL(route.request().url()).searchParams.get('q');
    if (query === 'Graz' && ++grazRequests === 2) await grazGate;
    if (query === 'Wien') await wienGate;
    await route.fulfill({
      json: { results: [{ id: query, label: `${query} Zentrum`, lat: 48, lng: 16 }] },
    });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Wohin möchtest du fahren?' }).tap();
  const destination = page.getByRole('combobox', { name: /Zielort oder Favorit/ });
  const graz = page.getByRole('option', { name: 'Graz Zentrum' });
  const wien = page.getByRole('option', { name: 'Wien Zentrum' });
  const favorite = page.getByRole('option', { name: /Wien Zuhause/ });

  await destination.fill('Graz');
  await expect(graz).toBeVisible();
  await destination.press('ArrowDown');
  await destination.fill('Wien');
  await destination.press('Enter');
  await expect(destination).toHaveValue('Wien Zuhause');
  await expect(graz).toHaveCount(0);

  const oldRequest = page.waitForRequest('**/api/geocode?q=Graz');
  await destination.fill('Graz');
  await oldRequest;
  await destination.fill('Wien');
  await expect(favorite).toBeVisible();
  await expect(wien).toHaveCount(0);
  releaseWien();
  await expect(wien).toBeVisible();
  const oldResponse = page.waitForResponse('**/api/geocode?q=Graz');
  releaseGraz();
  await (await oldResponse).finished();
  await expect(graz).toHaveCount(0);
  await wien.tap();
  await expect(destination).toHaveValue('Wien Zentrum');
});
