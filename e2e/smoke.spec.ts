import { expect, test, type Page } from '@playwright/test';
import { mergeProfiles } from '../server/services/profileSync';
import type { RoutePlanResponse, SyncedUserProfile } from '../shared/types';

const GRAZ_MUNICH_PLAN_FIXTURE: RoutePlanResponse = {
  routingProvider: 'osrm',
  chargerProvider: 'overpass',
  origin: { lat: 47.0707, lng: 15.4395, label: 'Graz' },
  destination: { lat: 48.1351, lng: 11.582, label: 'München' },
  waypoints: [],
  roundTrip: false,
  reroutedThroughChargers: true,
  geometry: [
    [15.4395, 47.0707],
    [14.3, 47.55],
    [13.46, 47.38],
    [12.14, 47.85],
    [11.582, 48.1351],
  ],
  profile: [
    {
      lat: 47.0707,
      lng: 15.4395,
      distanceKm: 0,
      elevationM: 353,
      socPct: 90,
      speedKmh: 115,
      tempC: 7,
      headwindKmh: 4,
      consumptionKwhPer100: 19.2,
    },
    {
      lat: 14.3,
      lng: 47.55,
      distanceKm: 110,
      elevationM: 740,
      socPct: 54,
      speedKmh: 125,
      tempC: 5,
      headwindKmh: 6,
      consumptionKwhPer100: 20.1,
    },
    {
      lat: 47.38,
      lng: 13.46,
      distanceKm: 210,
      elevationM: 856,
      socPct: 18,
      speedKmh: 120,
      tempC: 4,
      headwindKmh: 5,
      consumptionKwhPer100: 19.8,
      isChargingStop: true,
      stopName: 'IONITY Radstadt / Ennstal',
    },
    {
      lat: 47.38,
      lng: 13.46,
      distanceKm: 210,
      elevationM: 856,
      socPct: 76,
      speedKmh: 0,
      tempC: 4,
      headwindKmh: 0,
      consumptionKwhPer100: 0,
      isChargingStop: true,
      stopName: 'IONITY Radstadt / Ennstal',
    },
    {
      lat: 47.29,
      lng: 13.4,
      distanceKm: 290,
      elevationM: 1341,
      socPct: 38,
      speedKmh: 105,
      tempC: 2,
      headwindKmh: 8,
      consumptionKwhPer100: 22.4,
    },
    {
      lat: 47.85,
      lng: 12.14,
      distanceKm: 340,
      elevationM: 640,
      socPct: 43,
      speedKmh: 120,
      tempC: 6,
      headwindKmh: 3,
      consumptionKwhPer100: 14.2,
    },
    {
      lat: 48.1351,
      lng: 11.582,
      distanceKm: 402,
      elevationM: 520,
      socPct: 24,
      speedKmh: 125,
      tempC: 7,
      headwindKmh: 2,
      consumptionKwhPer100: 18.8,
    },
  ],
  chargingStops: [
    {
      station: {
        id: 'chg-ionity-radstadt',
        name: 'IONITY Radstadt / Ennstal',
        operator: 'IONITY',
        networkId: 'ionity',
        lat: 47.38,
        lng: 13.46,
        maxPowerKw: 350,
        connectorTypes: ['CCS'],
        stallCount: 6,
        distanceFromRouteKm: 0.4,
        routeKm: 210,
        source: 'overpass',
      },
      arrivalSocPct: 18,
      departureSocPct: 76,
      energyAddedKwh: 29.0,
      chargeTimeMin: 24,
      overheadTimeMin: 4,
      avgChargePowerKw: 72,
      peakChargePowerKw: 100,
      distanceFromStartKm: 210,
      detourKm: 0.4,
      estimatedCostEur: 15.95,
      priceEurPerKwh: 0.55,
      alternatives: [],
    },
  ],
  corridorChargers: [],
  speedOptions: [
    {
      maxHighwaySpeedKmh: 110,
      drivingTimeMin: 264,
      chargingTimeMin: 20,
      totalTripTimeMin: 284,
      stopCount: 1,
      estimatedChargingCostEur: 13.2,
      avgConsumptionKwh100: 17.1,
      arrivalSocPct: 28,
      status: 'ready',
      reachable: true,
    },
    {
      maxHighwaySpeedKmh: 120,
      drivingTimeMin: 252,
      chargingTimeMin: 22,
      totalTripTimeMin: 274,
      stopCount: 1,
      estimatedChargingCostEur: 14.6,
      avgConsumptionKwh100: 18.3,
      arrivalSocPct: 26,
      status: 'ready',
      reachable: true,
    },
    {
      maxHighwaySpeedKmh: 130,
      drivingTimeMin: 246,
      chargingTimeMin: 24,
      totalTripTimeMin: 270,
      stopCount: 1,
      estimatedChargingCostEur: 15.95,
      avgConsumptionKwh100: 19.4,
      arrivalSocPct: 24,
      status: 'ready',
      reachable: true,
    },
  ],
  tollAdvisories: [
    {
      id: 'at-pyhrn-section',
      country: 'AT',
      label: 'Streckenmaut Bosruck- & Gleinalmtunnel',
      detail: 'A9 Pyhrn-Autobahn Sondermaut: ca. 18,00 € (Einzelfahrt PKW).',
      kind: 'section-toll',
    },
    {
      id: 'at-igl-exception',
      country: 'AT',
      label: 'IG-L E-Auto Ausnahme',
      detail: 'E-Autos mit grünem Kennzeichen dürfen im IG-L 100er-Bereich 130 km/h fahren.',
      kind: 'igl',
    },
  ],
  summary: {
    totalDistanceKm: 402,
    drivingTimeMin: 246,
    trafficDelayMin: 6,
    chargingTimeMin: 24,
    totalTripTimeMin: 270,
    startSocPct: 90,
    arrivalSocPct: 24,
    avgConsumptionKwh100: 19.4,
    totalEnergyConsumedKwh: 78.0,
    totalEnergyChargedKwh: 29.0,
    estimatedChargingCostEur: 15.95,
    reachableWithoutCharging: false,
  },
  energyBreakdown: {
    totalKwh: 78.0,
    aerodynamicKwh: 42.5,
    rollingKwh: 19.2,
    elevationNetKwh: 2.1,
    elevationClimbKwh: 11.4,
    regenRecoveredKwh: 9.3,
    hvacAndAuxKwh: 14.2,
    windImpactKwh: 2.4,
  },
  weather: {
    source: 'open-meteo',
    avgTempC: 5,
    minTempC: 2,
    maxTempC: 7,
    avgHeadwindKmh: 5,
    maxWindKmh: 14,
    precipitationMm: 0,
  },
  warnings: [],
  computedAt: '2026-12-26T10:00:00.000Z',
};

test.describe('Ortinga Drive E2E Smoke Suite', () => {
  test.beforeEach(async ({ page }) => {
    // Keep saved destinations from hiding quick-start routes in subsequent tests.
    // Profile-specific tests register their own handler after this default.
    await page.route('**/api/profile', (route) =>
      route.fulfill({ json: { ok: true, profile: null, kvEnabled: false } }),
    );
    await page.route('https://tiles.openfreemap.org/**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ version: 8, sources: {}, layers: [] }),
      }),
    );
  });

  test('1. App boot, security headers & studio vehicle render', async ({ page, request }) => {
    const healthRes = await request.get('/api/health');
    expect(healthRes.status()).toBe(200);
    expect(healthRes.headers()['x-content-type-options']).toBe('nosniff');
    expect(healthRes.headers()['x-frame-options']).toBe('DENY');
    const health = (await healthRes.json()) as { status: string };
    expect(health.status).toBe('ok');

    const pageErrors: Error[] = [];
    page.on('pageerror', (err) => pageErrors.push(err));

    await page.goto('/');
    await expect(page.locator('.planner')).toBeVisible();

    await page.locator('details summary', { hasText: 'VW ID.3 Neo Life' }).click();

    const vehicleImg = page.locator('img[src*=".webp"]').first();
    await expect(vehicleImg).toBeVisible();
    await expect(async () => {
      const rendered = await vehicleImg.evaluate(
        (img: HTMLImageElement) => img.complete && img.naturalWidth > 0,
      );
      expect(rendered).toBe(true);
    }).toPass();

    expect(pageErrors).toEqual([]);
  });

  test('2. Dark/light mode toggle & EV catalog modal search', async ({ page }) => {
    await page.goto('/');
    const planner = page.locator('.planner');
    await expect(planner).toHaveAttribute('data-theme', 'dark');

    const themeToggle = page.getByRole('button', { name: 'Darstellung wechseln' });
    await themeToggle.click();
    await expect(planner).toHaveAttribute('data-theme', 'light');
    await themeToggle.click();
    await expect(planner).toHaveAttribute('data-theme', 'dark');

    await page.locator('details summary', { hasText: 'VW ID.3 Neo Life' }).click();
    await page.getByRole('button', { name: 'Fahrzeug & Ladekurve konfigurieren' }).click();

    const dialog = page.getByRole('dialog', { name: 'Fahrzeuge' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: /EV-Katalog/ }).click();
    await dialog.getByRole('searchbox').fill('IONIQ');
    await expect(dialog.getByText(/Hyundai IONIQ 5/)).toBeVisible();
  });

  test('3. Plan options modal: tires & wheels, wallbox preheat, apply pill', async ({ page }) => {
    await page.goto('/');

    await page.getByTitle('Planungsoptionen (Routing & Laden)').click();
    const dialog = page.getByRole('dialog', { name: 'Routenoptionen' });
    await expect(dialog).toBeVisible();

    await expect(dialog.getByText('Reifen & Felgen')).toBeVisible();
    for (const cls of ['A', 'B', 'C', 'D', 'E']) {
      await expect(dialog.getByRole('button', { name: `EU-Label Klasse ${cls}` })).toBeVisible();
    }

    const preheatSwitch = dialog.getByRole('switch', { name: 'Garage / an Wallbox vorgeheizt' });
    await expect(preheatSwitch).toHaveAttribute('aria-checked', 'false');
    await preheatSwitch.click();
    await expect(preheatSwitch).toHaveAttribute('aria-checked', 'true');

    await dialog.getByRole('button', { name: '❄️ Winter', exact: true }).click();
    const classCButton = dialog.getByRole('button', { name: 'EU-Label Klasse C' });
    await classCButton.click();
    await expect(classCButton).toHaveAttribute('aria-pressed', 'true');

    await dialog.getByRole('button', { name: 'Einstellungen übernehmen' }).click();
    await expect(dialog).toBeHidden();

    await page.locator('details summary', { hasText: 'VW ID.3 Neo Life' }).click();
    await expect(page.getByText('❄️ Winter · C')).toBeVisible();
  });

  test('4. Route planning result UI: KPIs, pass dip, cost breakdown, stop overrides & physics chart', async ({
    page,
  }) => {
    await page.route('**/api/route/plan', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(GRAZ_MUNICH_PLAN_FIXTURE),
      }),
    );

    await page.goto('/');
    await page.getByRole('button', { name: /Graz → München/ }).click();

    await expect(page.getByText('402 km')).toBeVisible();
    const speedAdvisor = page.getByRole('region', { name: 'Tempo-Vergleich' });
    await expect(speedAdvisor).toBeVisible();
    await expect(speedAdvisor.getByRole('button')).toHaveCount(3);

    await expect(page.getByText(/Pass-Tiefpunkt/)).toBeVisible();
    await expect(page.getByText(/Bosruck/)).toBeVisible();
    await expect(page.getByText(/IG-L/)).toBeVisible();

    const costPill = page.getByTitle('Gesamtkosten-Aufschlüsselung anzeigen');
    await expect(costPill).toBeVisible();
    await costPill.click();
    const costBreakdown = page.getByText(/Zuhause \(Start-Akku\)/);
    await expect(costBreakdown).toBeVisible();
    await expect(costBreakdown).toContainText(/Unterwegs \(DC\)/);
    await expect(costBreakdown).toContainText(/Streckenmaut/);

    await expect(page.getByRole('button', { name: 'Auf 90 %' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Voll (100 %)' })).toBeVisible();

    await page.getByRole('button', { name: 'Physik & Wetter' }).click();
    const chartSvg = page.locator('svg[viewBox="0 0 680 165"]');
    await expect(chartSvg).toBeVisible();
    await expect(chartSvg.locator('path')).toHaveCount(2);
  });

  test('5. Reload keeps the trip inputs and does not plan again (#75)', async ({ page }) => {
    const planRequests: Array<{ lockedChargerTargets?: Record<string, number> }> = [];
    await page.route('**/api/route/plan', (route) => {
      planRequests.push(route.request().postDataJSON());
      return route.fulfill({ json: GRAZ_MUNICH_PLAN_FIXTURE });
    });
    let profile: Record<string, unknown> | null = null;
    await page.route('**/api/profile', (route) => {
      if (route.request().method() === 'PUT') {
        profile = { ...route.request().postDataJSON(), revision: 1 };
      }
      return route.fulfill({
        json: { ok: true, kvEnabled: true, persistedToKv: true, savedAt: '', profile },
      });
    });

    await page.goto('/');
    await page.getByRole('button', { name: /Graz → München/ }).click();
    await page.getByRole('button', { name: 'Auf 90 %' }).click();
    await expect.poll(() => planRequests.length).toBe(2);
    expect(Object.values(planRequests[1].lockedChargerTargets ?? {})).toEqual([90]);
    await expect.poll(() => profile).not.toBeNull();
    // Let the debounced upload finish, or the reload treats local edits as unsynced.
    await page.waitForTimeout(1500);

    profile = {
      ...(profile as unknown as Record<string, unknown>),
      homePlace: { id: 'home', label: 'Wien', lat: 48.2082, lng: 16.3738, tag: 'home' },
    };
    const reloadedProfile = page.waitForResponse('**/api/profile');
    await page.reload();
    await reloadedProfile;
    await expect(page.getByText('402 km')).toBeVisible();
    // The auto-replan would start after 650 ms.
    await page.waitForTimeout(1500);
    expect(planRequests).toHaveLength(2);
    await expect(page.getByText(/Graz → München/).first()).toBeVisible();
  });

  test('saved routes keep target overrides through sync and reopening (#141)', async ({ page }) => {
    let stored: SyncedUserProfile | null = null;
    const plans: Array<{ lockedChargerTargets?: Record<string, number> }> = [];
    await page.route('**/api/profile', (route) => {
      if (route.request().method() === 'PUT')
        stored = mergeProfiles(route.request().postDataJSON(), stored);
      return route.fulfill({
        json: { ok: true, kvEnabled: true, persistedToKv: true, savedAt: '', profile: stored },
      });
    });
    await page.route('**/api/route/plan', (route) => {
      plans.push(route.request().postDataJSON());
      return route.fulfill({ json: GRAZ_MUNICH_PLAN_FIXTURE });
    });
    await page.goto('/');
    const button = (name: string | RegExp) => page.getByRole('button', { name });
    await button(/Graz → München/).click();
    await button('Auf 90 %').click();
    await expect.poll(() => plans.length).toBe(2);
    await button('Route als Favorit speichern').click();
    await expect
      .poll(() => stored?.savedPlans?.[0]?.lockedChargerTargets)
      .toEqual({ 'chg-ionity-radstadt': 90 });
    await button('Zur Startseite').click();
    await button(/Gespeicherte Routen/).click();
    await button(/^Graz → München/).click();
    await expect.poll(() => plans[2]?.lockedChargerTargets).toEqual({ 'chg-ionity-radstadt': 90 });
  });

  test('6. A change on one device keeps what another device added (#70)', async ({ browser }) => {
    let stored: SyncedUserProfile | null = null;
    const openDevice = async () => {
      const page = await (await browser.newContext()).newPage();
      await page.route('https://tiles.openfreemap.org/**', (route) =>
        route.fulfill({ json: { version: 8, sources: {}, layers: [] } }),
      );
      await page.route('**/api/route/plan', (route) =>
        route.fulfill({ json: GRAZ_MUNICH_PLAN_FIXTURE }),
      );
      // The server's real merge on a profile shared by both devices.
      await page.route('**/api/profile', (route) => {
        if (route.request().method() === 'PUT') {
          stored = mergeProfiles(route.request().postDataJSON() as SyncedUserProfile, stored);
        }
        return route.fulfill({
          json: { ok: true, kvEnabled: true, persistedToKv: true, savedAt: '', profile: stored },
        });
      });
      const loaded = page.waitForResponse('**/api/profile');
      await page.goto('/');
      await loaded;
      return page;
    };
    const planTrip = async (page: Page) => {
      await page.getByRole('button', { name: /Graz → München/ }).click();
      await page
        .locator('summary', { hasText: /Tarife/ })
        .first()
        .click();
    };

    const phone = await openDevice();
    const laptop = await openDevice();

    await planTrip(laptop);
    await laptop.getByRole('button', { name: 'Merken' }).click();
    await expect.poll(() => stored?.stationNotes?.length).toBe(1);

    // The phone has not seen the note yet and saves its own change.
    const saved = phone.waitForRequest(
      (r) => r.url().endsWith('/api/profile') && r.method() === 'PUT',
    );
    await planTrip(phone);
    expect(((await saved).postDataJSON() as SyncedUserProfile).stationNotes).toEqual([]);
    await expect(phone.getByRole('button', { name: 'Lieblingslader' })).toBeVisible();
    expect((stored as SyncedUserProfile | null)?.stationNotes).toHaveLength(1);

    await laptop.reload();
    await laptop
      .locator('summary', { hasText: /Tarife/ })
      .first()
      .click();
    await expect(laptop.getByRole('button', { name: 'Lieblingslader' })).toBeVisible();
    await phone.context().close();
    await laptop.context().close();
  });

  test('7. An avoided charger can be allowed again in the settings', async ({ page }) => {
    const excluded: string[][] = [];
    await page.route('**/api/route/plan', (route) => {
      excluded.push(route.request().postDataJSON().excludedChargerIds);
      return route.fulfill({ json: GRAZ_MUNICH_PLAN_FIXTURE });
    });
    await page.goto('/');
    await page.getByRole('button', { name: /Graz → München/ }).click();
    await page
      .locator('summary', { hasText: /Tarife/ })
      .first()
      .click();
    await page.getByRole('button', { name: 'Nie wieder' }).click();
    await expect.poll(() => excluded.length).toBe(2);
    expect(excluded[1]).toHaveLength(1);

    await page.getByRole('button', { name: /API-Keys/ }).click();
    await page.getByRole('button', { name: 'Ladekarten & Netze' }).click();
    const section = page.locator('section', { hasText: 'Gemiedene Lader' });
    await section.getByRole('button', { name: /wieder erlauben/ }).click();
    await expect(section).toContainText('Keine.');

    await page.getByRole('button', { name: 'Schließen', exact: true }).click();
    await expect.poll(() => excluded.length).toBe(3);
    expect(excluded[2]).toEqual([]);
  });

  test('8. Drive keeps the last route and charger locks on rejected replans (#100)', async ({
    page,
  }) => {
    const plan = GRAZ_MUNICH_PLAN_FIXTURE;
    const stationId = plan.chargingStops[0].station.id;
    let candidate = plan;
    let saveFails = false;
    const handoffs: number[] = [];
    await page.route('**/api/route/plan', (route) => route.fulfill({ json: candidate }));
    await page.route('**/api/chargers/availability', (route) =>
      route.fulfill({ json: { ok: false } }),
    );
    await page.route('**/api/active-route', (route) => {
      handoffs.push(route.request().postDataJSON().arrivalSocPct);
      return route.fulfill({ json: { ok: true, kvEnabled: true, persistedToKv: !saveFails } });
    });
    const session = () =>
      page.evaluate(() => JSON.parse(localStorage.getItem('sbrp_trip_session_v1')!));
    await page.goto('/');
    await page.getByRole('button', { name: /Graz → München/ }).click();
    await page.getByRole('button', { name: 'Auf 90 %' }).click();
    await page.context().grantPermissions(['geolocation']);
    await page.context().setGeolocation({ latitude: plan.origin.lat, longitude: plan.origin.lng });
    await page.getByRole('button', { name: 'Fahrt starten' }).click();
    const replan = page.getByRole('button', { name: 'Ab hier neu planen' });
    const skip = page.getByRole('button', { name: 'Diesen Lader überspringen' });
    await expect(replan).toBeEnabled();
    const previous = await session();
    expect(previous.lockedChargerTargets).toEqual({ [stationId]: 90 });
    const warning = page.getByRole('alert').filter({ hasText: 'Der bisherige Plan bleibt aktiv.' });
    const expectKept = async (reason: RegExp) => {
      await expect(warning).toContainText(reason);
      await expect(warning).toBeInViewport();
      await expect(page.getByText(/^Neu geplant/)).toHaveCount(0);
      expect(await session()).toEqual(previous);
      expect(handoffs).toEqual([]);
    };

    // Drift triggers a background replan. Only a manual attempt can offer acknowledgement.
    const prompts: string[] = [];
    let accept = false;
    page.on('dialog', async (dialog) => {
      prompts.push(dialog.message());
      if (accept) await dialog.accept();
      else await dialog.dismiss();
    });
    const reserve = { ...plan, summary: { ...plan.summary, arrivalSocPct: 10 } };
    candidate = reserve;
    const battery = page.getByLabel('Aktueller Akku (%)');
    await battery.fill('70');
    await battery.press('Enter');
    await expectKept(/Reserve unterschritten/);
    expect(prompts).toEqual([]);
    await replan.click();
    await expect.poll(() => prompts.length).toBe(1);
    await expectKept(/Reserve unterschritten/);

    candidate = { ...plan, chargingStops: [] };
    await replan.click(); // The response omits the locked charger.
    await expectKept(/unvollständig/);
    candidate = { ...candidate, summary: { ...plan.summary, arrivalSocPct: -55 } };
    await skip.click();
    await expectKept(/nicht erreichbar/);

    // Expire the next planning request without waiting 90 seconds.
    await page.evaluate(() => {
      const timeout = AbortSignal.timeout;
      AbortSignal.timeout = (ms) => {
        if (ms !== 90_000) return timeout(ms);
        AbortSignal.timeout = timeout;
        return AbortSignal.abort(new DOMException('timeout', 'TimeoutError'));
      };
    });
    await skip.click();
    await expectKept(/Zeitüberschreitung/);

    await page.setViewportSize({ width: 390, height: 844 });
    const handle = page.getByRole('button', { name: /Ansicht ändern/ });
    await handle.click();
    await handle.click();
    await expect(handle).toHaveAttribute('aria-expanded', 'false');
    await expect(handle).toContainText('Umplanung fehlgeschlagen');
    await handle.click();

    candidate = reserve;
    accept = true;
    await replan.click();
    await expect.poll(async () => (await session()).plan.summary.arrivalSocPct).toBe(10);
    expect(prompts).toHaveLength(2);
    expect(handoffs).toEqual([10]);

    candidate = { ...plan, chargingStops: [] };
    saveFails = true;
    await skip.click();
    await expect(warning).toContainText(/nicht bestätigt/);
    await expect(warning).toBeInViewport();
    expect((await session()).lockedChargerTargets).toEqual({ [stationId]: 90 });
    expect((await session()).plan.summary.arrivalSocPct).toBe(10);
    saveFails = false;
    await skip.click();
    await expect.poll(async () => (await session()).excludedChargerIds).toEqual([stationId]);
    expect(await session()).toMatchObject({
      cardView: 'drive',
      lockedChargerIds: [],
      lockedChargerTargets: {},
      origin: { label: 'Aktuelle Position' },
      plan: { summary: { arrivalSocPct: 24 } },
    });
    expect(handoffs).toEqual([10, 24, 24]);
    await expect(warning).toHaveCount(0);
  });
});
