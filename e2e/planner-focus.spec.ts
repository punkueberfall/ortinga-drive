import { expect, test } from '@playwright/test';

test('desktop planner restores keyboard focus and the mobile sheet remains usable on resize', async ({
  page,
}) => {
  await page.route('**/api/profile', (route) =>
    route.fulfill({ json: { ok: true, profile: null, kvEnabled: false } }),
  );
  await page.route('https://tiles.openfreemap.org/**', (route) =>
    route.fulfill({ json: { version: 8, sources: {}, layers: [] } }),
  );
  await page.goto('/');
  const panel = page.locator('#planner-panel');
  const opener = page.getByRole('button', { name: 'Ortinga Drive', exact: true });
  const close = page.getByRole('button', { name: 'Karte im Vollbild anzeigen' });
  const destination = page.getByRole('button', { name: 'Wohin möchtest du fahren?' });
  const handle = page.getByRole('button', { name: /Ansicht ändern/ });
  const assertFocusOutside = async () => {
    expect(await panel.evaluate((element) => element.contains(document.activeElement))).toBe(false);
  };

  await close.focus();
  await page.keyboard.press('Enter');
  await expect(opener).toBeFocused();
  await expect(panel).toHaveAttribute('inert', '');
  await expect(destination).toHaveCount(0);
  await page.keyboard.press('Tab');
  await assertFocusOutside();
  await page.keyboard.press('Shift+Tab');
  await assertFocusOutside();
  // Starting at the opener, traverse both wraparound directions while the card is hidden.
  for (const key of ['Tab', 'Shift+Tab']) {
    await opener.focus();
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press(key);
      await assertFocusOutside();
    }
  }

  await opener.focus();
  await page.keyboard.press('Enter');
  await expect(panel).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(destination).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(opener).toBeFocused();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(panel).not.toHaveAttribute('inert');
  await expect(opener).toBeHidden();
  await handle.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(handle).toHaveAttribute('aria-expanded', 'false');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await expect(destination).toBeFocused();

  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(opener).toBeFocused();
  await expect(panel).toHaveAttribute('inert', '');
  await page.keyboard.press('Enter');
  await expect(panel).toBeFocused();
});
