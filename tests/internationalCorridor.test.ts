import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { routeStatus } from '../shared/journey';
import { DEFAULT_VEHICLES } from '../shared/vehicles';
import { resetProviderBreakers } from '../server/lib/http';
import { planTrip } from '../server/planning/plan';
import { clearTomTomCellCache } from '../server/services/chargers';
import { planCorridorAnchors } from '../server/services/corridorCoverage';
import {
  CORRIDOR_2700KM,
  INTERNATIONAL_CORRIDOR_3250KM,
  SHORT_CONTROL_CORRIDOR,
  SYNTHETIC_DEPARTURE_MS,
  buildSyntheticStationCatalog,
  createMemoryPlanCache,
  createRealAdapterProviders,
  createSyntheticProviderFetch,
  makeSyntheticPlanRequest,
} from './fixtures/internationalCorridors';

describe('Issue #157: international > 3,000 km EV corridor planning in offline CI', () => {
  beforeEach(() => {
    resetProviderBreakers();
    clearTomTomCellCache();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(SYNTHETIC_DEPARTURE_MS - 60 * 60_000);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    resetProviderBreakers();
    clearTomTomCellCache();
  });

  it('keeps the ~180 km short-trip control efficient with bounded provider calls and zero stops', async () => {
    const stations = buildSyntheticStationCatalog(SHORT_CONTROL_CORRIDOR, {
      everyKm: 50,
      firstKm: 50,
      idPrefix: 'short',
    });
    const mockFetch = createSyntheticProviderFetch({
      corridor: SHORT_CONTROL_CORRIDOR,
      tomtomStations: stations,
      overpassStations: stations,
    });
    vi.stubGlobal('fetch', mockFetch.fetchImpl);

    const { providers, routingCalls } = createRealAdapterProviders(SHORT_CONTROL_CORRIDOR);
    const req = makeSyntheticPlanRequest(SHORT_CONTROL_CORRIDOR, {
      request: { tomtomApiKey: 'synthetic-tt-short' },
    });

    const plan = await planTrip(req, {}, providers);

    expect(plan.summary.totalDistanceKm).toBeGreaterThanOrEqual(178);
    expect(plan.summary.totalDistanceKm).toBeLessThanOrEqual(182);
    expect(routeStatus(plan, req.options)).toBe('ready');
    expect(plan.summary.reachableWithoutCharging).toBe(true);
    expect(plan.chargingStops).toHaveLength(0);
    expect(plan.summary.arrivalSocPct).toBeGreaterThanOrEqual(req.options.minDestinationSocPct);
    expect(plan.weather.source).toBe('open-meteo');
    expect(plan.warnings).toEqual([]);

    // Short-trip efficiency budget: <= 3 TomTom anchors, 0 supplementary Overpass calls, 1+1 Open-Meteo batches
    expect(mockFetch.counts.tomtomNearby).toBeLessThanOrEqual(3);
    expect(mockFetch.counts.overpassHttp).toBe(0);
    expect(mockFetch.counts.ocm).toBe(0);
    expect(mockFetch.counts.openMeteoElevation).toBe(1);
    expect(mockFetch.counts.openMeteoForecast).toBe(1);
    expect(routingCalls.alternatives).toBe(1);
    expect(routingCalls.rawRoute).toBe(0);
  });

  it('plans a feasible multi-stop charging chain across the 2,700 km synthetic corridor with ordered stops, reserves, and bounded requests', async () => {
    const stations = buildSyntheticStationCatalog(CORRIDOR_2700KM, {
      everyKm: 65,
      firstKm: 65,
      powerKw: 300,
      idPrefix: 'c2700',
    });
    const mockFetch = createSyntheticProviderFetch({
      corridor: CORRIDOR_2700KM,
      tomtomStations: stations,
      overpassStations: stations,
      ocmStations: stations,
    });
    vi.stubGlobal('fetch', mockFetch.fetchImpl);

    const { cache } = createMemoryPlanCache();
    const { providers } = createRealAdapterProviders(CORRIDOR_2700KM, { cache });
    const req = makeSyntheticPlanRequest(CORRIDOR_2700KM, {
      request: {
        tomtomApiKey: 'synthetic-tt-2700',
        ocmApiKey: 'synthetic-ocm-2700',
      },
    });

    const plan = await planTrip(req, {}, providers);

    expect(plan.summary.totalDistanceKm).toBeGreaterThanOrEqual(2695);
    expect(plan.summary.totalDistanceKm).toBeLessThanOrEqual(2705);
    expect(routeStatus(plan, req.options)).toBe('ready');
    expect(plan.reroutedThroughChargers).toBe(true);
    expect(plan.chargingStops.length).toBeGreaterThanOrEqual(8);

    let prevKm = 0;
    for (const stop of plan.chargingStops) {
      expect(stop.distanceFromStartKm).toBeGreaterThan(prevKm);
      expect(stop.distanceFromStartKm).toBeLessThan(plan.summary.totalDistanceKm);
      expect(stop.arrivalSocPct).toBeGreaterThanOrEqual(req.options.minChargerArrivalSocPct);
      expect(stop.departureSocPct).toBeGreaterThan(stop.arrivalSocPct);
      prevKm = stop.distanceFromStartKm;
    }
    expect(plan.summary.arrivalSocPct).toBeGreaterThanOrEqual(req.options.minDestinationSocPct);
    expect(plan.profile.every((p) => p.socPct >= 0)).toBe(true);

    // Bounded provider subrequests across 2,700 km: stays safely under Cloudflare Workers' 50-subrequest cap
    expect(mockFetch.counts.tomtomNearby).toBeLessThanOrEqual(18);
    expect(mockFetch.counts.tomtomAvailability).toBeLessThanOrEqual(4);
    expect(mockFetch.counts.ocm).toBe(0);
    expect(mockFetch.counts.overpassLogicalQueries).toBeLessThanOrEqual(2);
    expect(mockFetch.counts.overpassHttp).toBe(mockFetch.counts.overpassLogicalQueries);
    expect(mockFetch.counts.openMeteoElevation).toBeLessThanOrEqual(6);
    expect(mockFetch.counts.openMeteoForecast).toBeLessThanOrEqual(12);
    expect(mockFetch.counts.total).toBeLessThanOrEqual(42);
  }, 20_000);

  it('plans a feasible cross-border > 3,000 km (3,250 km DE-AT-IT-FR-ES) multi-stop chain through real provider adapters', async () => {
    const stations = buildSyntheticStationCatalog(INTERNATIONAL_CORRIDOR_3250KM, {
      everyKm: 65,
      firstKm: 65,
      powerKw: 300,
      idPrefix: 'intl',
    });
    const mockFetch = createSyntheticProviderFetch({
      corridor: INTERNATIONAL_CORRIDOR_3250KM,
      tomtomStations: stations,
      overpassStations: stations,
      ocmStations: stations,
    });
    vi.stubGlobal('fetch', mockFetch.fetchImpl);

    const { cache } = createMemoryPlanCache();
    const { providers } = createRealAdapterProviders(INTERNATIONAL_CORRIDOR_3250KM, { cache });
    const req = makeSyntheticPlanRequest(INTERNATIONAL_CORRIDOR_3250KM, {
      request: {
        tomtomApiKey: 'synthetic-tt-3250',
        ocmApiKey: 'synthetic-ocm-3250',
      },
    });

    const plan = await planTrip(req, {}, providers);

    expect(plan.summary.totalDistanceKm).toBeGreaterThan(3000);
    expect(plan.summary.totalDistanceKm).toBeCloseTo(3250, 0);
    expect(routeStatus(plan, req.options)).toBe('ready');
    expect(plan.reroutedThroughChargers).toBe(true);
    expect(plan.chargingStops.length).toBeGreaterThanOrEqual(10);
    expect(plan.weather.source).toBe('open-meteo');

    // Verify cross-border longitude span (eastern DE/AT > +10 deg E to western ES < -5 deg W)
    const firstCoord = plan.geometry[0];
    const lastCoord = plan.geometry[plan.geometry.length - 1];
    expect(firstCoord[0]).toBeGreaterThan(9.5);
    expect(lastCoord[0]).toBeLessThan(-5.0);

    let prevKm = 0;
    for (const stop of plan.chargingStops) {
      expect(stop.distanceFromStartKm).toBeGreaterThan(prevKm);
      expect(stop.distanceFromStartKm).toBeLessThan(plan.summary.totalDistanceKm);
      expect(stop.arrivalSocPct).toBeGreaterThanOrEqual(req.options.minChargerArrivalSocPct);
      expect(stop.departureSocPct).toBeGreaterThan(stop.arrivalSocPct);
      prevKm = stop.distanceFromStartKm;
    }
    expect(plan.summary.arrivalSocPct).toBeGreaterThanOrEqual(req.options.minDestinationSocPct);
    expect(plan.profile.every((p) => p.socPct >= 0)).toBe(true);

    // Bounded provider requests on > 3,000 km route: stays safely under Cloudflare Workers' 50-subrequest cap
    expect(mockFetch.counts.tomtomNearby).toBeLessThanOrEqual(18);
    expect(mockFetch.counts.tomtomAvailability).toBeLessThanOrEqual(4);
    expect(mockFetch.counts.ocm).toBe(0);
    expect(mockFetch.counts.overpassLogicalQueries).toBeLessThanOrEqual(2);
    expect(mockFetch.counts.overpassHttp).toBe(mockFetch.counts.overpassLogicalQueries);
    expect(mockFetch.counts.openMeteoElevation).toBeLessThanOrEqual(6);
    expect(mockFetch.counts.openMeteoForecast).toBeLessThanOrEqual(12);
    expect(mockFetch.counts.total).toBeLessThanOrEqual(42);
  }, 20_000);

  it('repairs a sparse HTTP 200 primary response and uncovered long-route sections via cross-provider fallback and targeted section retry (#153 + #154)', async () => {
    // Sub-scenario A (#153): TomTom returns HTTP 200 across all 18 anchors but omits all stations
    // between km 1,050 and km 2,250 (1,200 km cross-border hole); Overpass supplements the gap.
    const fullCatalog = buildSyntheticStationCatalog(INTERNATIONAL_CORRIDOR_3250KM, {
      everyKm: 70,
      firstKm: 70,
      powerKw: 300,
      idPrefix: 'sparse-a',
    });
    const sparseTomTom = fullCatalog.filter((s) => s.routeKm < 1050 || s.routeKm > 2250);

    const mockFetchA = createSyntheticProviderFetch({
      corridor: INTERNATIONAL_CORRIDOR_3250KM,
      tomtomStations: sparseTomTom,
      overpassStations: fullCatalog,
    });
    vi.stubGlobal('fetch', mockFetchA.fetchImpl);

    const { providers: providersA } = createRealAdapterProviders(INTERNATIONAL_CORRIDOR_3250KM);
    const reqA = makeSyntheticPlanRequest(INTERNATIONAL_CORRIDOR_3250KM, {
      request: { tomtomApiKey: 'synthetic-tt-sparse-200' },
    });

    const repairedByCrossProvider = await planTrip(reqA, {}, providersA);

    expect(routeStatus(repairedByCrossProvider, reqA.options)).toBe('ready');
    expect(repairedByCrossProvider.chargerProvider).toBe('mixed');
    expect(
      repairedByCrossProvider.chargingStops.some(
        (s) =>
          s.distanceFromStartKm > 1100 &&
          s.distanceFromStartKm < 2200 &&
          s.station.source === 'overpass',
      ),
    ).toBe(true);
    expect(mockFetchA.counts.tomtomNearby).toBeLessThanOrEqual(18);
    expect(mockFetchA.counts.overpassLogicalQueries).toBe(1);

    // Sub-scenario B (#154): Planner-level reachability gap & targeted section retry.
    // Find a real geometric uncovered interval left between the 18 initial TomTom circles on 3,250 km.
    clearTomTomCellCache();
    resetProviderBreakers();
    const initialAnchorPlan = planCorridorAnchors(
      INTERNATIONAL_CORRIDOR_3250KM.rawRoute.sampledPoints,
      { radiusM: 50_000, maxAnchors: 18, snapStepDeg: 0.1 },
    );
    const midUncovered = initialAnchorPlan.uncoveredIntervals.find(
      (iv) => iv.startKm > 1300 && iv.endKm < 2000 && iv.endKm - iv.startKm >= 40,
    )!;
    expect(midUncovered).toBeDefined();
    const bridgeKm = Number(((midUncovered.startKm + midUncovered.endKm) / 2).toFixed(1));
    const gapWindowStart = bridgeKm - 185;
    const gapWindowEnd = bridgeKm + 185;

    // Overpass lacks stations in [gapWindowStart, gapWindowEnd] (~440 km span between surviving
    // stations, impossible on 77 kWh without a stop), while TomTom has a 350 kW station right at
    // `bridgeKm` (between the 18 coarse initial circles!). Initial findCorridorChargers misses
    // `bridgeKm`; evaluateRoute detects the reachability gap and triggers supplementCorridorChargers
    // targeted ONLY at that gap, discovering `bridgeKm` (~220 km sub-legs -> 'ready')!
    const baseWithoutGap = fullCatalog.filter(
      (s) => s.routeKm < gapWindowStart || s.routeKm > gapWindowEnd,
    );
    const bridgePt = INTERNATIONAL_CORRIDOR_3250KM.pointAtKm(bridgeKm);
    const bridgeStation = {
      key: 'tt-targeted-bridge',
      numericId: 99_435,
      name: `IONITY Targeted Bridge km ${Math.round(bridgeKm)}`,
      operator: 'IONITY',
      lat: Number((bridgePt.lat + 0.0018).toFixed(6)),
      lng: bridgePt.lng,
      routeKm: bridgeKm,
      powerKw: 350,
      stallCount: 8,
    };

    const mockFetchB = createSyntheticProviderFetch({
      corridor: INTERNATIONAL_CORRIDOR_3250KM,
      tomtomStations: [...baseWithoutGap, bridgeStation],
      overpassStations: baseWithoutGap,
    });
    vi.stubGlobal('fetch', mockFetchB.fetchImpl);

    const { providers: providersB } = createRealAdapterProviders(INTERNATIONAL_CORRIDOR_3250KM);
    const reqB = makeSyntheticPlanRequest(INTERNATIONAL_CORRIDOR_3250KM, {
      request: { tomtomApiKey: 'synthetic-tt-gap-retry' },
    });

    const repairedByGapRetry = await planTrip(reqB, {}, providersB);

    expect(routeStatus(repairedByGapRetry, reqB.options)).toBe('ready');
    expect(
      repairedByGapRetry.chargingStops.some((s) => s.station.id === 'tt-tt-targeted-bridge'),
    ).toBe(true);
    expect(repairedByGapRetry.diagnostics?.reason).toBeUndefined();
    expect(repairedByGapRetry.diagnostics?.supplementRetries).toBe(1);
    expect(repairedByGapRetry.diagnostics?.providersTried).toEqual(
      expect.arrayContaining(['tomtom', 'overpass']),
    );
    // 18 initial TomTom calls + <= 6 targeted supplement TomTom calls = <= 24 total
    expect(mockFetchB.counts.tomtomNearby).toBeGreaterThan(18);
    expect(mockFetchB.counts.tomtomNearby).toBeLessThanOrEqual(24);
    expect(mockFetchB.counts.overpassLogicalQueries).toBeLessThanOrEqual(2);

    for (const stop of repairedByGapRetry.chargingStops) {
      expect(stop.arrivalSocPct).toBeGreaterThanOrEqual(reqB.options.minChargerArrivalSocPct);
    }
    expect(repairedByGapRetry.summary.arrivalSocPct).toBeGreaterThanOrEqual(
      reqB.options.minDestinationSocPct,
    );
  }, 25_000);

  it('survives missing weather and elevation on a > 3,000 km trip without poisoning cache and recovers cleanly (#156)', async () => {
    const stations = buildSyntheticStationCatalog(INTERNATIONAL_CORRIDOR_3250KM, {
      everyKm: 65,
      firstKm: 65,
      powerKw: 300,
      idPrefix: 'wx3250',
    });
    const mockFetch = createSyntheticProviderFetch({
      corridor: INTERNATIONAL_CORRIDOR_3250KM,
      overpassStations: stations,
      elevationMode: 'http_500',
      forecastMode: 'http_500',
    });
    vi.stubGlobal('fetch', mockFetch.fetchImpl);

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { store, cache } = createMemoryPlanCache();
    const { providers } = createRealAdapterProviders(INTERNATIONAL_CORRIDOR_3250KM, { cache });
    const req = makeSyntheticPlanRequest(INTERNATIONAL_CORRIDOR_3250KM);

    // 1. Outage run: Open-Meteo elevation & forecast both down
    const degradedPlan = await planTrip(req, {}, providers);

    expect(routeStatus(degradedPlan, req.options)).toBe('ready');
    expect(degradedPlan.summary.totalDistanceKm).toBeGreaterThan(3000);
    expect(degradedPlan.weather.source).toBe('manual');
    expect(degradedPlan.warnings.some((w) => w.includes('Höhenprofil nicht verfügbar'))).toBe(true);
    expect(
      degradedPlan.warnings.some((w) =>
        w.includes('Open-Meteo Live-Wetter war kurzzeitig nicht erreichbar'),
      ),
    ).toBe(true);

    // Degraded weather/elevation must NEVER be cached (`wx:` keys absent; `chg:` key allowed)
    const cachedWxAfterOutage = [...store.keys()].filter((k) => k.startsWith('wx:'));
    expect(cachedWxAfterOutage).toEqual([]);

    // 2. Partial outage run: 1 of 3 elevation batches + 1 of 2 forecast chunks fail -> interpolated & still uncached
    mockFetch.resetCounts();
    mockFetch.state.elevationMode = 'partial_http_503';
    mockFetch.state.forecastMode = 'partial_http_503';

    const partialPlan = await planTrip(req, {}, providers);
    expect(routeStatus(partialPlan, req.options)).toBe('ready');
    expect(partialPlan.warnings.some((w) => w.includes('Höhendaten für'))).toBe(true);
    expect(partialPlan.warnings.some((w) => w.includes('Live-Wetter war nur für'))).toBe(true);
    expect([...store.keys()].filter((k) => k.startsWith('wx:'))).toEqual([]);

    // 3. Recovery run: Open-Meteo recovers -> fresh live elevation & forecast fetched and now cached
    mockFetch.resetCounts();
    mockFetch.state.elevationMode = 'normal';
    mockFetch.state.forecastMode = 'normal';

    const recoveredPlan = await planTrip(req, {}, providers);

    expect(routeStatus(recoveredPlan, req.options)).toBe('ready');
    expect(recoveredPlan.weather.source).toBe('open-meteo');
    expect(recoveredPlan.warnings.some((w) => w.includes('Höhenprofil'))).toBe(false);
    expect(recoveredPlan.warnings.some((w) => w.includes('Höhendaten'))).toBe(false);
    expect(recoveredPlan.warnings.some((w) => w.includes('Live-Wetter'))).toBe(false);
    expect(mockFetch.counts.openMeteoElevation).toBeGreaterThanOrEqual(3);
    expect(mockFetch.counts.openMeteoElevation).toBeLessThanOrEqual(18);
    expect(mockFetch.counts.openMeteoForecast).toBeGreaterThanOrEqual(2);
    expect(mockFetch.counts.openMeteoForecast).toBeLessThanOrEqual(12);

    const cachedWxAfterRecovery = [...store.keys()].filter((k) => k.startsWith('wx:'));
    expect(cachedWxAfterRecovery.length).toBeGreaterThan(0);
    expect(warnSpy).toHaveBeenCalled();
  });

  it('reports excluded_or_filtered_stations under restrictive charger filters without silently relaxing constraints', async () => {
    // Across km 1,220..2,100 (880 km span), only 3 stations exist:
    // - km 1,440: 45 kW regional non-wallet station (below minChargerPowerKw=250 & non-IONITY)
    // - km 1,660: 150 kW EnBW non-wallet station explicitly excluded by user (`excludedChargerIds`)
    // - km 1,880: 45 kW regional non-wallet station (below minChargerPowerKw=250 & non-IONITY)
    // With km 1,660 excluded, the remaining 440 km sub-gap (1,440 -> 1,880) cannot be crossed even at 120 km/h,
    // and all 3 stations in (1,200..2,120) are counted as filtered/excluded under the user's rules.
    const stations = buildSyntheticStationCatalog(INTERNATIONAL_CORRIDOR_3250KM, {
      everyKm: 80,
      firstKm: 80,
      powerKw: 350,
      idPrefix: 'flt',
      transform: (s) => {
        if (s.routeKm > 1200 && s.routeKm < 2120) return null;
        return { ...s, operator: 'IONITY', name: `IONITY Corridor km ${Math.round(s.routeKm)}` };
      },
    });

    const makeGapStation = (km: number, numericId: number, operator: string, powerKw: number) => {
      const pt = INTERNATIONAL_CORRIDOR_3250KM.pointAtKm(km);
      return {
        key: `filtered-${km}`,
        numericId,
        name: `${operator} Filtered km ${km}`,
        operator,
        lat: Number((pt.lat + 0.0018).toFixed(6)),
        lng: pt.lng,
        routeKm: km,
        powerKw,
        stallCount: 2,
      };
    };

    const filteredMidStations = [
      makeGapStation(1440, 81_440, 'RegionalStadtwerke', 45),
      makeGapStation(1660, 81_660, 'EnBW', 150),
      makeGapStation(1880, 81_880, 'RegionalStadtwerke', 45),
    ];
    const allStations = [...stations, ...filteredMidStations];

    const mockFetch = createSyntheticProviderFetch({
      corridor: INTERNATIONAL_CORRIDOR_3250KM,
      overpassStations: allStations,
      ocmStations: allStations,
    });
    vi.stubGlobal('fetch', mockFetch.fetchImpl);

    const { providers } = createRealAdapterProviders(INTERNATIONAL_CORRIDOR_3250KM);
    const req = makeSyntheticPlanRequest(INTERNATIONAL_CORRIDOR_3250KM, {
      options: {
        maxHighwaySpeedKmh: 125,
        minChargerPowerKw: 250,
        preferWalletNetworksOnly: true,
        chargingCards: [
          {
            id: 'ionity-passport',
            name: 'IONITY Passport',
            enabled: true,
            color: '#2563eb',
            partnerNetworkIds: ['ionity'],
            billingMode: 'kwh',
            ownRateEur: 0.39,
          },
        ],
      },
      request: {
        ocmApiKey: 'synthetic-ocm-filter',
        excludedChargerIds: ['osm-81660', 'ocm-81660'],
      },
    });

    const plan = await planTrip(req, {}, providers);

    // Never silently relaxes constraints into a 'ready' plan or sneaks excluded stations in
    expect(routeStatus(plan, req.options)).not.toBe('ready');
    expect(routeStatus(plan, req.options)).toBe('unreachable');
    expect(plan.chargingStops.some((s) => ['osm-81660', 'ocm-81660'].includes(s.station.id))).toBe(
      false,
    );

    expect(plan.diagnostics?.reason).toBe('excluded_or_filtered_stations');
    expect(plan.diagnostics?.filteredOutCount).toBe(3);
    expect(plan.diagnostics?.gapIntervalKm).toBeDefined();
    expect(plan.diagnostics!.gapIntervalKm!.startKm).toBeGreaterThanOrEqual(1150);
    expect(plan.diagnostics!.gapIntervalKm!.startKm).toBeLessThanOrEqual(1250);
    expect(plan.diagnostics!.gapIntervalKm!.endKm).toBeGreaterThanOrEqual(2100);
    expect(plan.diagnostics!.gapIntervalKm!.endKm).toBeLessThanOrEqual(2200);
    expect(plan.diagnostics?.supplementRetries).toBeLessThanOrEqual(2);
    expect(mockFetch.counts.overpassLogicalQueries).toBeLessThanOrEqual(3);
    expect(mockFetch.counts.ocm).toBeLessThanOrEqual(26);
  });

  it('diagnoses genuinely unreachable legs as infeasible_leg (complete coverage) vs incomplete_charger_data (provider outage) with bounded retries', async () => {
    // 700 km charger-free desert/corridor void between km 1,260 and km 1,960 (impossible for 50 kWh LFP & 77 kWh NMC)
    const stationsWithVoid = buildSyntheticStationCatalog(INTERNATIONAL_CORRIDOR_3250KM, {
      everyKm: 70,
      firstKm: 70,
      powerKw: 300,
      idPrefix: 'void',
      transform: (s) => (s.routeKm > 1260 && s.routeKm < 1960 ? null : s),
    });

    // Case A: All providers healthy & complete (Overpass returns valid HTTP 200 `{ elements: [] }` in the void)
    const mockFetchComplete = createSyntheticProviderFetch({
      corridor: INTERNATIONAL_CORRIDOR_3250KM,
      overpassStations: stationsWithVoid,
      ocmStations: stationsWithVoid,
    });
    vi.stubGlobal('fetch', mockFetchComplete.fetchImpl);

    const { providers: providersComplete } = createRealAdapterProviders(
      INTERNATIONAL_CORRIDOR_3250KM,
    );
    const reqComplete = makeSyntheticPlanRequest(INTERNATIONAL_CORRIDOR_3250KM, {
      vehicle: DEFAULT_VEHICLES[0], // 50 kWh LFP
      request: { ocmApiKey: 'synthetic-ocm-void' },
    });

    const infeasiblePlan = await planTrip(reqComplete, {}, providersComplete);

    expect(routeStatus(infeasiblePlan, reqComplete.options)).toBe('unreachable');
    expect(infeasiblePlan.summary.arrivalSocPct).toBeLessThan(0);
    expect(infeasiblePlan.diagnostics?.reason).toBe('infeasible_leg');
    expect(infeasiblePlan.diagnostics?.incompleteChargerData).toBeUndefined();
    expect(infeasiblePlan.diagnostics?.gapIntervalKm).toBeDefined();
    expect(infeasiblePlan.diagnostics!.gapIntervalKm!.startKm).toBeGreaterThanOrEqual(1240);
    expect(infeasiblePlan.diagnostics!.gapIntervalKm!.startKm).toBeLessThanOrEqual(1280);
    expect(infeasiblePlan.diagnostics!.gapIntervalKm!.endKm).toBeGreaterThanOrEqual(1940);
    expect(infeasiblePlan.diagnostics!.gapIntervalKm!.endKm).toBeLessThanOrEqual(1980);
    expect(infeasiblePlan.diagnostics?.supplementRetries).toBe(1);
    expect(infeasiblePlan.diagnostics?.supplementRetries).toBeLessThanOrEqual(2);
    expect(mockFetchComplete.counts.overpassLogicalQueries).toBe(2);
    expect(mockFetchComplete.counts.ocm).toBeLessThanOrEqual(20);

    // Case B: Incomplete provider coverage (18-anchor TomTom cap on 3,250 km + Overpass HTTP 504 outage)
    clearTomTomCellCache();
    resetProviderBreakers();
    const mockFetchIncomplete = createSyntheticProviderFetch({
      corridor: INTERNATIONAL_CORRIDOR_3250KM,
      tomtomStations: stationsWithVoid,
      overpassStations: [],
      overpassMode: 'http_504',
    });
    vi.stubGlobal('fetch', mockFetchIncomplete.fetchImpl);

    const { providers: providersIncomplete } = createRealAdapterProviders(
      INTERNATIONAL_CORRIDOR_3250KM,
    );
    const reqIncomplete = makeSyntheticPlanRequest(INTERNATIONAL_CORRIDOR_3250KM, {
      vehicle: DEFAULT_VEHICLES[0],
      request: { tomtomApiKey: 'synthetic-tt-incomplete' },
    });

    const incompletePlan = await planTrip(reqIncomplete, {}, providersIncomplete);

    expect(routeStatus(incompletePlan, reqIncomplete.options)).toBe('unreachable');
    expect(incompletePlan.diagnostics?.reason).toBe('incomplete_charger_data');
    expect(incompletePlan.diagnostics?.incompleteChargerData).toBe(true);
    expect(incompletePlan.diagnostics?.uncoveredIntervalsKm?.length ?? 0).toBeGreaterThan(0);
    expect(incompletePlan.diagnostics?.gapIntervalKm).toBeDefined();
    expect(incompletePlan.diagnostics?.supplementRetries).toBeLessThanOrEqual(2);
    expect(incompletePlan.diagnostics?.providersTried).toEqual(
      expect.arrayContaining(['tomtom', 'overpass']),
    );
    // 18 initial TomTom anchors + <= 2 supplement retries * 6 anchors = <= 30 total
    expect(mockFetchIncomplete.counts.tomtomNearby).toBeLessThanOrEqual(30);
  }, 25_000);
});
