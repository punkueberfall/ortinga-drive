import { expect, test } from '@playwright/test';
import type { SyncedUserProfile } from '../shared/types';
import { DEFAULT_VEHICLES } from '../shared/vehicles';

test.use({ serviceWorkers: 'block' });

for (const initialGet of ['profile', 'empty', 'error'] as const) {
  test(`persists an early favorite when the startup GET returns ${initialGet}`, async ({
    page,
  }) => {
    await page.addInitScript(() => {
      if (localStorage.getItem('sbrp_profile_dirty_v1') === null) {
        localStorage.setItem('sbrp_profile_dirty_v1', '0');
        localStorage.setItem('sbrp_profile_revision_v1', '1');
      }
    });
    let remote: Partial<SyncedUserProfile> | null =
      initialGet === 'profile'
        ? {
            vehicles: DEFAULT_VEHICLES,
            favorites: [
              { id: 'existing', label: 'Server favorite', lat: 48, lng: 14, tag: 'favorite' },
            ],
            revision: 2,
          }
        : null;
    let firstGet = true;
    let rejectUpload = initialGet === 'error';
    let releaseGet!: () => void;
    const getGate = new Promise<void>((resolve) => (releaseGet = resolve));
    let payload: SyncedUserProfile | undefined;
    await page.route('**/api/profile', async (route) => {
      if (route.request().method() === 'GET') {
        if (firstGet) {
          firstGet = false;
          await getGate;
          if (initialGet === 'error') {
            return route.fulfill({ status: 503, json: { error: 'Offline' } });
          }
        }
        return route.fulfill({ json: { profile: remote, kvEnabled: true } });
      }
      payload = route.request().postDataJSON() as SyncedUserProfile;
      if (rejectUpload) return route.fulfill({ status: 503, json: { error: 'Offline' } });
      remote = {
        ...payload,
        favorites: [...(remote?.favorites ?? []), ...payload.favorites],
        revision: 3,
      };
      return route.fulfill({
        json: { profile: remote, kvEnabled: true, persistedToKv: true, savedAt: payload.updatedAt },
      });
    });
    await page.route('https://tiles.openfreemap.org/**', (route) =>
      route.fulfill({ json: { version: 8, sources: {}, layers: [] } }),
    );
    await page.route('**/api/geocode?*', (route) =>
      route.fulfill({
        json: { results: [{ id: 'graz', label: 'Graz Zentrum', lat: 47, lng: 15 }] },
      }),
    );

    const favorite = 'Favorite saved while loading';
    const dirty = () => page.evaluate(() => localStorage.getItem('sbrp_profile_dirty_v1'));
    const openFavorites = () =>
      page.getByRole('button', { name: /Favoriten (Verwalten|\d+ Ort)/ }).click();
    await page.goto('/');
    await openFavorites();
    await page.getByRole('button', { name: 'Neuer Favorit' }).click();
    const editor = page.getByRole('dialog', { name: 'Ort bearbeiten' });
    await editor.getByRole('textbox', { name: 'Name' }).fill(favorite);
    await editor.getByRole('combobox').fill('Graz');
    await editor.getByRole('option', { name: 'Graz Zentrum' }).click();
    await editor.getByText('Speichern', { exact: true }).click();
    await expect(page.getByText(favorite, { exact: true })).toBeVisible();
    await expect.poll(dirty).toBe('1');
    expect(payload).toBeUndefined();

    releaseGet();
    await expect.poll(() => payload?.favorites.map(({ label }) => label)).toEqual([favorite]);
    expect(payload?.changedFields).toEqual([]);
    if (initialGet === 'profile') {
      await expect(page.getByText('Server favorite', { exact: true })).toBeVisible();
    }
    await expect(page.getByText(favorite, { exact: true })).toBeVisible();
    await expect.poll(dirty).toBe(initialGet === 'error' ? '1' : '0');

    rejectUpload = false;
    await page.reload();
    await openFavorites();
    await expect(page.getByText(favorite, { exact: true })).toBeVisible();
    await expect.poll(dirty).toBe('0');
  });
}
