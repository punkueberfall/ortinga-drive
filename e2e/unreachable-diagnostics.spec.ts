import { expect, test, type Page } from '@playwright/test';
import type { RoutePlanResponse } from '../shared/types';
import { progressPlan } from './fixtures/progress-plan';

function buildUnreachablePlan(overrides: Partial<RoutePlanResponse> = {}): RoutePlanResponse {
  return {
    ...progressPlan,
    origin: { lat: 47.0707, lng: 15.4395, label: 'Graz' },
    destination: { lat: 48.1351, lng: 11.582, label: 'München' },
    reroutedThroughChargers: false,
    chargingStops: [],
    profile: [
      {
        lat: 47.0707,
        lng: 15.4395,
        distanceKm: 0,
        elevationM: 353,
        socPct: 85,
        speedKmh: 120,
        tempC: 12,
        headwindKmh: 0,
        consumptionKwhPer100: 19,
      },
      {
        lat: 47.6,
        lng: 13.5,
        distanceKm: 420,
        elevationM: 520,
        socPct: 12,
        speedKmh: 120,
        tempC: 10,
        headwindKmh: 2,
        consumptionKwhPer100: 19.4,
      },
      {
        lat: 48.1351,
        lng: 11.582,
        distanceKm: 610,
        elevationM: 520,
        socPct: -18,
        speedKmh: 120,
        tempC: 10,
        headwindKmh: 2,
        consumptionKwhPer100: 19.4,
      },
    ],
    summary: {
      totalDistanceKm: 610,
      drivingTimeMin: 330,
      trafficDelayMin: 0,
      chargingTimeMin: 0,
      totalTripTimeMin: 330,
      startSocPct: 85,
      arrivalSocPct: -18,
      avgConsumptionKwh100: 19.4,
      totalEnergyConsumedKwh: 118.3,
      totalEnergyChargedKwh: 0,
      estimatedChargingCostEur: 0,
      reachableWithoutCharging: false,
    },
    warnings: [],
    ...overrides,
  };
}

const VIEWPORTS = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'mobile', width: 390, height: 844 },
] as const;

async function setupBaseMocks(page: Page) {
  await page.route('**/api/profile', (route) =>
    route.fulfill({ json: { ok: true, profile: null, kvEnabled: false } }),
  );
  await page.route('https://tiles.openfreemap.org/**', (route) =>
    route.fulfill({ json: { version: 8, sources: {}, layers: [] } }),
  );
}

async function openPlannedRoute(page: Page, viewport: (typeof VIEWPORTS)[number], lang?: 'en') {
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  const query =
    '/?o=47.0707,15.4395,Graz&d=48.1351,11.582,M%C3%BCnchen&soc=85' + (lang ? `&lang=${lang}` : '');
  await page.goto(query);
  if (viewport.name === 'mobile') {
    const handle = page.getByRole('button', { name: /Ansicht ändern|Change view/ });
    await expect(handle).toBeVisible();
    await handle.click();
  }
}

for (const viewport of VIEWPORTS) {
  test.describe(`Unreachable & incomplete-data diagnostics (${viewport.name})`, () => {
    test('1. incomplete_charger_data shows incomplete-data heading, gap interval, provisional marker, Retry Search CTA, and NO Start Drive button', async ({
      page,
    }) => {
      const pageErrors: Error[] = [];
      page.on('pageerror', (err) => pageErrors.push(err));
      await setupBaseMocks(page);

      let planCalls = 0;
      const incompletePlan = buildUnreachablePlan({
        warnings: [
          'Die Ladesuche konnte keine vollständigen Daten abrufen. Bitte erneut versuchen.',
        ],
        diagnostics: {
          reason: 'incomplete_charger_data',
          incompleteChargerData: true,
          gapIntervalKm: { startKm: 420, endKm: 610 },
          uncoveredIntervalsKm: [{ startKm: 420, endKm: 610 }],
        },
        speedOptions: [
          {
            maxHighwaySpeedKmh: 100,
            drivingTimeMin: 375,
            chargingTimeMin: 30,
            totalTripTimeMin: 405,
            stopCount: 1,
            estimatedChargingCostEur: 16.5,
            avgConsumptionKwh100: 16.8,
            arrivalSocPct: 18,
            status: 'incomplete',
            reachable: false,
          },
          {
            maxHighwaySpeedKmh: 130,
            drivingTimeMin: 330,
            chargingTimeMin: 0,
            totalTripTimeMin: 330,
            stopCount: 0,
            estimatedChargingCostEur: 0,
            avgConsumptionKwh100: 19.4,
            arrivalSocPct: -18,
            status: 'incomplete',
            reachable: false,
          },
        ],
      });

      await page.route('**/api/route/plan', (route) => {
        planCalls += 1;
        return route.fulfill({ json: planCalls === 1 ? incompletePlan : progressPlan });
      });

      await openPlannedRoute(page, viewport);

      const alert = page.getByRole('alert');
      await expect(alert).toContainText('Ladedaten unvollständig');
      await expect(alert).toContainText('km 420–610');
      await expect(page.getByText('Vorläufig', { exact: true }).first()).toBeVisible();

      // Speed comparison never claims 'Top' or 'Nicht erreichbar' on incomplete charger data
      const speedRegion = page.getByRole('region', { name: 'Tempo-Vergleich' });
      await expect(speedRegion).toContainText('Ladedaten fehlen');
      await expect(speedRegion.getByText('Top', { exact: true })).toHaveCount(0);

      // Strictly ineligible for departure
      await expect(page.getByRole('button', { name: 'Fahrt starten' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'An Auto' })).toHaveCount(0);

      // Retry Search CTA triggers a fresh route plan and recovers when stations load
      const retryBtn = page.getByRole('button', { name: 'Ladesuche wiederholen' });
      await expect(retryBtn).toBeVisible();
      await retryBtn.click();
      await expect.poll(() => planCalls).toBe(2);
      await expect(page.getByRole('button', { name: 'Fahrt starten' })).toBeVisible();
      expect(pageErrors).toEqual([]);
    });

    test('2. excluded_or_filtered_stations shows filtered guidance, count, Change Filters CTA, and NO Start Drive button', async ({
      page,
    }) => {
      await setupBaseMocks(page);
      const filteredPlan = buildUnreachablePlan({
        diagnostics: {
          reason: 'excluded_or_filtered_stations',
          gapIntervalKm: { startKm: 180, endKm: 410 },
          filteredOutCount: 3,
        },
      });
      await page.route('**/api/route/plan', (route) => route.fulfill({ json: filteredPlan }));

      await openPlannedRoute(page, viewport);

      const alert = page.getByRole('alert');
      await expect(alert).toContainText('Ladestationen durch Filter ausgeschlossen');
      await expect(alert).toContainText('km 180–410');
      await expect(alert).toContainText('3 vorhandene Ladestationen');
      await expect(page.getByText('Vorläufig', { exact: true }).first()).toBeVisible();

      await expect(page.getByRole('button', { name: 'Fahrt starten' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'An Auto' })).toHaveCount(0);

      const filtersBtn = page.getByRole('button', { name: 'Ladefilter ändern' });
      await expect(filtersBtn).toBeVisible();
      await filtersBtn.click();
      await expect(page.getByRole('dialog', { name: 'Routenoptionen' })).toBeVisible();
    });

    test('3. infeasible_leg shows infeasible guidance, speed comparison handling, and NO Start Drive button (EN + DE)', async ({
      page,
    }) => {
      await setupBaseMocks(page);
      const infeasiblePlan = buildUnreachablePlan({
        diagnostics: {
          reason: 'infeasible_leg',
          gapIntervalKm: { startKm: 290, endKm: 610 },
        },
        speedOptions: [
          {
            maxHighwaySpeedKmh: 100,
            drivingTimeMin: 380,
            chargingTimeMin: 35,
            totalTripTimeMin: 415,
            stopCount: 1,
            estimatedChargingCostEur: 17.4,
            avgConsumptionKwh100: 16.2,
            arrivalSocPct: 19,
            status: 'ready',
            reachable: true,
          },
          {
            maxHighwaySpeedKmh: 115,
            drivingTimeMin: 350,
            chargingTimeMin: 35,
            totalTripTimeMin: 385,
            stopCount: 1,
            estimatedChargingCostEur: 18.9,
            avgConsumptionKwh100: 17.9,
            arrivalSocPct: 11,
            status: 'reserve',
            reachable: true,
          },
          {
            maxHighwaySpeedKmh: 130,
            drivingTimeMin: 330,
            chargingTimeMin: 0,
            totalTripTimeMin: 330,
            stopCount: 0,
            estimatedChargingCostEur: 0,
            avgConsumptionKwh100: 19.4,
            arrivalSocPct: -18,
            status: 'unreachable',
            reachable: false,
          },
        ],
      });
      await page.route('**/api/route/plan', (route) => route.fulfill({ json: infeasiblePlan }));

      await openPlannedRoute(page, viewport, 'en');

      const alert = page.getByRole('alert');
      await expect(alert).toContainText('Leg infeasible under current settings');
      await expect(alert).toContainText('km 290–610');
      await expect(alert).toContainText('Lower highway speed');
      await expect(page.getByText('Provisional', { exact: true }).first()).toBeVisible();

      const speedRegion = page.getByRole('region', { name: 'Speed comparison' });
      await expect(speedRegion).toBeVisible();
      const speed100 = speedRegion.getByRole('button', { name: /100 km\/h/ });
      const speed130 = speedRegion.getByRole('button', { name: /130 km\/h/ });
      await expect(speed100).toContainText('Best');
      await expect(speed100).toBeEnabled();
      await expect(speed130).toContainText('Unreachable');
      await expect(speed130).toContainText('Provisional');
      await expect(speed130).toBeDisabled();

      await expect(page.getByRole('button', { name: 'Start drive' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Send to car' })).toHaveCount(0);
    });

    test('4. legacy response without diagnostics falls back cleanly without crash and hides Start Drive', async ({
      page,
    }) => {
      const pageErrors: Error[] = [];
      page.on('pageerror', (err) => pageErrors.push(err));
      await setupBaseMocks(page);

      const legacyPlan = buildUnreachablePlan({
        chargerProvider: 'overpass',
        diagnostics: undefined,
      });
      delete legacyPlan.diagnostics;
      await page.route('**/api/route/plan', (route) => route.fulfill({ json: legacyPlan }));

      await openPlannedRoute(page, viewport);

      const alert = page.getByRole('alert');
      await expect(alert).toContainText('Ziel nicht erreichbar');
      await expect(page.getByText('Vorläufig', { exact: true }).first()).toBeVisible();
      await expect(page.getByRole('button', { name: 'Ladefilter ändern' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Neu berechnen' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Fahrt starten' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'An Auto' })).toHaveCount(0);
      expect(pageErrors).toEqual([]);
    });
  });
}
