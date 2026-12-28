import { expect, test, type Page } from '@playwright/test';
import type { RoutePlanResponse } from '../shared/types';
import { DEFAULT_VEHICLES } from '../shared/vehicles';
import { resetProviderBreakers } from '../server/lib/http';
import { planTrip } from '../server/planning/plan';
import { clearTomTomCellCache } from '../server/services/chargers';
import { DEFAULT_TRIP_OPTIONS } from '../src/lib/storage';
import {
  INTERNATIONAL_CORRIDOR_3250KM,
  buildSyntheticStationCatalog,
  createRealAdapterProviders,
  createSyntheticProviderFetch,
  makeSyntheticPlanRequest,
} from '../tests/fixtures/internationalCorridors';

let feasibleInternationalPlan: RoutePlanResponse;
let unreachableInternationalPlan: RoutePlanResponse;

test.beforeAll(async () => {
  const originalFetch = globalThis.fetch;
  try {
    resetProviderBreakers();
    clearTomTomCellCache();

    // 1. Build a genuine > 3,000 km (3,250 km) feasible multi-stop international RoutePlanResponse
    // through the real provider adapters + real planner using the browser's default reserve targets.
    const fullStations = buildSyntheticStationCatalog(INTERNATIONAL_CORRIDOR_3250KM, {
      everyKm: 65,
      firstKm: 65,
      powerKw: 300,
      idPrefix: 'e2e-intl',
    });
    const feasibleFetch = createSyntheticProviderFetch({
      corridor: INTERNATIONAL_CORRIDOR_3250KM,
      overpassStations: fullStations,
      forecastMode: 'partial_http_503',
    });
    globalThis.fetch = feasibleFetch.fetchImpl;
    const { providers: feasibleProviders } = createRealAdapterProviders(
      INTERNATIONAL_CORRIDOR_3250KM,
    );
    feasibleInternationalPlan = await planTrip(
      makeSyntheticPlanRequest(INTERNATIONAL_CORRIDOR_3250KM, {
        options: {
          startSocPct: DEFAULT_TRIP_OPTIONS.startSocPct,
          minChargerArrivalSocPct: DEFAULT_TRIP_OPTIONS.minChargerArrivalSocPct,
          minDestinationSocPct: DEFAULT_TRIP_OPTIONS.minDestinationSocPct,
        },
      }),
      {},
      feasibleProviders,
    );

    // 2. Build a genuine > 3,000 km (3,250 km) unreachable / incomplete international RoutePlanResponse
    resetProviderBreakers();
    clearTomTomCellCache();
    const stationsWithVoid = buildSyntheticStationCatalog(INTERNATIONAL_CORRIDOR_3250KM, {
      everyKm: 70,
      firstKm: 70,
      powerKw: 300,
      idPrefix: 'e2e-void',
      transform: (s) => (s.routeKm > 1260 && s.routeKm < 1960 ? null : s),
    });
    const unreachableFetch = createSyntheticProviderFetch({
      corridor: INTERNATIONAL_CORRIDOR_3250KM,
      overpassStations: stationsWithVoid,
    });
    globalThis.fetch = unreachableFetch.fetchImpl;
    const { providers: unreachableProviders } = createRealAdapterProviders(
      INTERNATIONAL_CORRIDOR_3250KM,
    );
    unreachableInternationalPlan = await planTrip(
      makeSyntheticPlanRequest(INTERNATIONAL_CORRIDOR_3250KM, {
        vehicle: DEFAULT_VEHICLES[0],
      }),
      {},
      unreachableProviders,
    );
  } finally {
    globalThis.fetch = originalFetch;
    resetProviderBreakers();
    clearTomTomCellCache();
  }
});

async function stubOfflineBrowserRoutes(page: Page, planResponse: RoutePlanResponse) {
  await page.route('https://tiles.openfreemap.org/**', (route) =>
    route.fulfill({ json: { version: 8, sources: {}, layers: [] } }),
  );
  await page.route('**/api/profile', (route) =>
    route.fulfill({ json: { ok: true, profile: null, kvEnabled: false } }),
  );
  await page.route('**/api/chargers/**', (route) => route.fulfill({ json: { chargers: [] } }));
  await page.route('**/api/route/plan', (route) => route.fulfill({ json: planResponse }));
}

test('renders a > 3,000 km international multi-stop plan with ordered charging stops, reserves, warnings, and start enabled', async ({
  page,
}) => {
  expect(feasibleInternationalPlan.summary.totalDistanceKm).toBeGreaterThan(3000);
  expect(feasibleInternationalPlan.chargingStops.length).toBeGreaterThanOrEqual(10);

  await stubOfflineBrowserRoutes(page, feasibleInternationalPlan);
  await page.goto('/');
  await page.getByRole('button', { name: /Graz → München/ }).click();

  const expectedKmBadge = `${feasibleInternationalPlan.summary.totalDistanceKm.toFixed(0)} km`;
  await expect(page.getByText(expectedKmBadge, { exact: true })).toBeVisible();
  await expect(
    page.getByText(
      new RegExp(`${feasibleInternationalPlan.chargingStops.length}×\\s*(Laden|Charging)`),
    ),
  ).toBeVisible();

  // Feasible plan must not display a blocking reachability alert and must allow starting the drive
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Fahrt starten|Start drive/i })).toBeVisible();

  // Route notes / partial-forecast warning rendered transparently
  expect(feasibleInternationalPlan.warnings.length).toBeGreaterThan(0);
  await expect(page.getByText(/Hinweise zur Route|Route notes/i)).toBeVisible();

  // Destination arrival reserve badge rendered (>= configured 15% reserve)
  const expectedDestSoc = `${Math.round(feasibleInternationalPlan.summary.arrivalSocPct)} %`;
  await expect(page.getByText(expectedDestSoc).first()).toBeVisible();

  // Every planned charging stop is visible in strictly monotonic DOM order along the timeline
  const stopNames = feasibleInternationalPlan.chargingStops.map((s) => s.station.name);
  for (const name of stopNames) {
    await expect(page.getByText(name, { exact: true })).toBeVisible();
  }

  const orderedInDom = await page.evaluate((names: string[]) => {
    const elements = names.map((name) =>
      Array.from(document.querySelectorAll('span')).find((el) => el.textContent?.trim() === name),
    );
    if (elements.some((el) => !el)) return false;
    for (let i = 1; i < elements.length; i++) {
      const rel = elements[i - 1]!.compareDocumentPosition(elements[i]!);
      if ((rel & Node.DOCUMENT_POSITION_FOLLOWING) === 0) return false;
    }
    return true;
  }, stopNames);
  expect(orderedInDom).toBe(true);
});

test('blocks starting an unreachable > 3,000 km international plan and surfaces alert diagnostics and recovery actions', async ({
  page,
}) => {
  expect(unreachableInternationalPlan.summary.totalDistanceKm).toBeGreaterThan(3000);
  expect(unreachableInternationalPlan.diagnostics?.reason).toBe('infeasible_leg');

  await stubOfflineBrowserRoutes(page, unreachableInternationalPlan);
  await page.goto('/');
  await page.getByRole('button', { name: /Graz → München/ }).click();

  const expectedKmBadge = `${unreachableInternationalPlan.summary.totalDistanceKm.toFixed(0)} km`;
  await expect(page.getByText(expectedKmBadge, { exact: true })).toBeVisible();

  // Resilient to #155's enhanced diagnostic headings: assert alert landmark is rendered and non-empty
  const alert = page.getByRole('alert').first();
  await expect(alert).toBeVisible();
  await expect(alert.locator('h2')).not.toBeEmpty();

  // Unsafe / unreachable plan must never allow starting live navigation
  await expect(page.getByRole('button', { name: /Fahrt starten|Start drive/i })).toHaveCount(0);

  // User recovery controls remain accessible and open the charging filter dialog
  const adjustFiltersBtn = page.getByRole('button', {
    name: /Ladefilter ändern|Change charger filters/i,
  });
  await expect(adjustFiltersBtn).toBeVisible();
  await adjustFiltersBtn.click();
  await expect(page.getByRole('dialog')).toBeVisible();
});
