import { expect, test } from '@playwright/test';
import { progressPlan } from './fixtures/progress-plan';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
for (const night of [true, false]) {
  test(
    'expanded and collapsed trip time agree ' + (night ? 'overnight' : 'without a schedule'),
    async ({ page }) => {
      const plan = {
        ...progressPlan,
        ...(night && {
          waypoints: [{ label: 'Hotel', lat: 0, lng: 2, departureSocPct: 90 }],
          schedule: {
            departureTimeIso: progressPlan.computedAt,
            arrivalTimeIso: '2026-12-27T02:50:00Z',
            elapsedTimeMin: 1010,
            overnightTimeMin: 720,
            stops: [
              {
                kind: 'overnight',
                index: 0,
                arrivalTimeIso: '2026-12-26T12:00:00Z',
                departureTimeIso: '2026-12-27T00:00:00Z',
              },
            ],
          },
        }),
      };
      await page.addInitScript(
        (fixture) =>
          localStorage.setItem(
            'sbrp_trip_session_v1',
            JSON.stringify({
              plan: fixture,
              plannedInputs: '',
              adjustment: 0,
              origin: fixture.origin,
              destination: fixture.destination,
              waypoints: fixture.waypoints,
              cardView: 'result',
              savedAt: Date.now(),
            }),
          ),
        plan,
      );
      await page.route('**/api/profile', (r) =>
        r.fulfill({ json: { ok: true, profile: null, kvEnabled: false } }),
      );
      await page.route('**/api/route/plan', (r) => r.fulfill({ json: plan }));
      await page.goto('/');
      const label = night ? '16 Std 50 Min' : '4 Std 50 Min';
      await expect(page.getByText(label, { exact: true }).first()).toBeVisible();
      const handle = page.getByRole('button', { name: /Ansicht ändern/ });
      await handle.press('Enter');
      await handle.press('Enter');
      await expect(handle).toHaveAttribute('aria-expanded', 'false');
      await expect(handle).toContainText(label);
    },
  );
}
