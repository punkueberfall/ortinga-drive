import { expect, test } from '@playwright/test';

for (const width of [390, 1280]) {
  test('settings drafts and simulator reset at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.route('https://tiles.openfreemap.org/**', (r) =>
      r.fulfill({ json: { version: 8, sources: {}, layers: [] } }),
    );
    await page.route('**/api/profile', (r) =>
      r.fulfill({ json: { ok: true, profile: null, kvEnabled: false } }),
    );
    await page.goto('/');
    const demo = page.getByTitle(/Android Auto & AAPS/);
    const settings = page.getByTitle(/Sprache, API-Keys/);
    await settings.click();
    await expect(demo).toHaveCount(0);
    const dialog = page.getByRole('dialog', { name: 'Einstellungen', exact: true });
    const key = dialog.getByPlaceholder('TomTom API-Key...');
    await key.fill('unsaved-example');
    await dialog.getByRole('button', { name: 'Ladekarten & Netze' }).click();
    await dialog.getByRole('button', { name: /Live-APIs/ }).click();
    await expect(key).toHaveValue('unsaved-example');
    await page.keyboard.press('Escape');
    await expect(settings).toBeFocused();
    await settings.click();
    await expect(key).toHaveValue('');
    await page.keyboard.press('Escape');
    const open = page.getByTitle('Planungsoptionen (Routing & Laden)');
    const toggle = page.getByRole('switch', { name: 'Garage / an Wallbox vorgeheizt' });
    await open.click();
    await toggle.click();
    await page.keyboard.press('Escape');
    await open.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await toggle.click();
    await page.getByRole('button', { name: 'Einstellungen übernehmen' }).click();
    await open.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('Escape');
    await page.goto('/?dev=1');
    await demo.click();
    const simulator = page.getByRole('dialog', { name: 'Android-Auto-Vorschau' });
    await simulator.getByRole('button', { name: 'Pause', exact: true }).click();
    await simulator.getByRole('button', { name: 'Simulation zurücksetzen' }).click();
    await expect(simulator.getByRole('slider', { name: 'Routenfortschritt' })).toHaveValue('0');
    await page.keyboard.press('Escape');
    await expect(demo).toBeFocused();
    await demo.click();
    await expect(simulator.getByRole('slider', { name: 'Routenfortschritt' })).not.toHaveValue('0');
  });
}
