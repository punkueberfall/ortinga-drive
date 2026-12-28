import { describe, expect, it, vi } from 'vitest';
import {
  evaluateRouteSegments,
  findFirstReachabilityGap,
  optimizeChargingStops,
} from '../shared/optimizer';
import { energyStatus, routeStatus } from '../shared/journey';
import type { ChargerStation, RoutePlanRequest, TripOptions } from '../shared/types';
import { DEFAULT_VEHICLES } from '../shared/vehicles';
import { DEFAULT_TRIP_OPTIONS } from '../src/lib/storage';
import { planTrip } from '../server/planning/plan';
import type { PlanningProviders } from '../server/planning/providers';
import type { RawRoutePoint, RawRouteResult } from '../server/services/routing';
import { syntheticSamples } from './support/syntheticRoute';

const vehicle = DEFAULT_VEHICLES[0];
const baseOptions: TripOptions = {
  ...DEFAULT_TRIP_OPTIONS,
  startSocPct: 85,
  minChargerArrivalSocPct: 10,
  minDestinationSocPct: 15,
  maxChargeTargetSocPct: 85,
  minChargerPowerKw: 150,
  allowSpeedAdjustment: false,
  useLiveWeather: false,
  weatherMode: 'manual',
};

function makeStation(
  id: string,
  routeKm: number,
  overrides: Partial<ChargerStation> = {},
): ChargerStation {
  return {
    id,
    name: `Station ${id}`,
    operator: 'IONITY',
    networkId: 'ionity',
    lat: 47.001,
    lng: 15 + routeKm / 76,
    maxPowerKw: 300,
    connectorTypes: ['CCS'],
    stallCount: 6,
    distanceFromRouteKm: 0.2,
    routeKm,
    source: 'tomtom',
    ...overrides,
  };
}

function makeRawRoute(totalKm: number, stepKm = 5): RawRouteResult {
  const count = Math.floor(totalKm / stepKm) + 1;
  const sampledPoints: RawRoutePoint[] = Array.from({ length: count }, (_, i) => ({
    lat: 47,
    lng: 15 + (i * stepKm) / 76,
    distanceKm: i * stepKm,
    speedKmh: 115,
  }));
  return {
    provider: 'osrm',
    warnings: [],
    trafficDelayMin: 0,
    totalDistanceKm: totalKm,
    travelTimeMin: (totalKm / 110) * 60,
    geometry: [
      [sampledPoints[0].lng, sampledPoints[0].lat],
      [sampledPoints[sampledPoints.length - 1].lng, sampledPoints[sampledPoints.length - 1].lat],
    ],
    sampledPoints,
  };
}

function makePlanRequest(
  totalKm: number,
  overrides: Partial<RoutePlanRequest> = {},
): RoutePlanRequest {
  return {
    origin: { lat: 47, lng: 15, label: 'Start' },
    destination: { lat: 47, lng: 15 + totalKm / 76, label: 'Ziel' },
    vehicle,
    options: baseOptions,
    includeAlternatives: false,
    ...overrides,
  };
}

function makeMockProviders(
  rawRoute: RawRouteResult,
  overrides: Partial<PlanningProviders> = {},
): PlanningProviders {
  return {
    calculateRouteAlternatives: vi.fn(async () => [rawRoute]),
    calculateRawRoute: vi.fn(async () => rawRoute),
    findCorridorChargers: vi.fn(async () => ({
      chargers: [],
      provider: 'none' as const,
      warnings: [],
      partial: false,
      uncoveredIntervals: [],
      providersTried: ['tomtom' as const],
    })),
    supplementCorridorChargers: vi.fn(async (_pts, _intervals, opts) => ({
      chargers: opts?.existingChargers ?? [],
      provider: 'none' as const,
      warnings: [],
      partial: false,
      uncoveredIntervals: [],
      providersTried: ['overpass' as const],
    })),
    enrichStopsWithTomTomAvailability: vi.fn(async () => {}),
    enrichStopsWithOcpdbAvailability: vi.fn(async () => {}),
    enrichChargersWithEControl: vi.fn(async () => ({ enrichedCount: 0 })),
    enrichRouteWithElevationAndWeather: vi.fn(async (points: RawRoutePoint[]) => ({
      samples: points.map((p) => ({
        ...p,
        elevationM: 300,
        tempC: 15,
        headwindKmh: 0,
        precipitationMm: 0,
      })),
      warnings: [],
      weather: {
        source: 'manual' as const,
        avgTempC: 15,
        minTempC: 15,
        maxTempC: 15,
        avgHeadwindKmh: 0,
        maxWindKmh: 0,
        precipitationMm: 0,
      },
    })),
    enrichStopsWithNearbyAmenities: vi.fn(async () => {}),
    ...overrides,
  };
}

describe('Issue #154: findFirstReachabilityGap', () => {
  it('identifies a broken first leg from origin when start SoC cannot reach the first charger', () => {
    const samples = syntheticSamples(500, { speedKmh: 115 });
    const opts = { ...baseOptions, startSocPct: 25 };
    const { evaluated } = evaluateRouteSegments(samples, vehicle, opts);
    const chargers = [makeStation('c-180', 180), makeStation('c-340', 340)];

    const gap = findFirstReachabilityGap({
      evaluated,
      corridorChargers: chargers,
      vehicle,
      options: opts,
    });

    expect(gap).not.toBeNull();
    expect(gap?.legIndex).toBe(0);
    expect(gap?.startKm).toBe(0);
    expect(gap?.endKm).toBe(180);
    expect(gap?.filteredOutCount).toBe(0);
  });

  it('identifies a broken middle leg between two reachable chargers', () => {
    const samples = syntheticSamples(700, { speedKmh: 115 });
    const { evaluated } = evaluateRouteSegments(samples, vehicle, baseOptions);
    const chargers = [
      makeStation('c-120', 120),
      makeStation('c-480', 480),
      makeStation('c-600', 600),
    ];

    const gap = findFirstReachabilityGap({
      evaluated,
      corridorChargers: chargers,
      vehicle,
      options: baseOptions,
    });

    expect(gap).not.toBeNull();
    expect(gap?.legIndex).toBe(0);
    expect(gap?.startKm).toBe(120);
    expect(gap?.endKm).toBe(480);
  });

  it('identifies a broken final leg from the last reachable charger to destination', () => {
    const samples = syntheticSamples(550, { speedKmh: 115 });
    const { evaluated } = evaluateRouteSegments(samples, vehicle, baseOptions);
    const chargers = [makeStation('c-120', 120)];

    const gap = findFirstReachabilityGap({
      evaluated,
      corridorChargers: chargers,
      vehicle,
      options: baseOptions,
    });

    expect(gap).not.toBeNull();
    expect(gap?.legIndex).toBe(0);
    expect(gap?.startKm).toBe(120);
    expect(gap?.endKm).toBe(550);
  });

  it('reports Day 2 gap on a multi-day trip with overnight waypointResets when Day 1 succeeds', () => {
    const samples = syntheticSamples(700, { speedKmh: 115 });
    const { evaluated } = evaluateRouteSegments(samples, vehicle, baseOptions);
    const chargers = [makeStation('day1-120', 120)];
    const waypointResets = [{ km: 240, label: 'Hotel', departureSocPct: 85 }];

    const gap = findFirstReachabilityGap({
      evaluated,
      corridorChargers: chargers,
      waypointResets,
      vehicle,
      options: baseOptions,
    });

    expect(gap).not.toBeNull();
    expect(gap?.legIndex).toBe(1);
    expect(gap?.startKm).toBe(240);
    expect(gap?.endKm).toBe(700);
    expect(gap?.legStartKm).toBe(240);
    expect(gap?.legEndKm).toBe(700);
  });

  it('counts filtered-out stations inside the broken gap without relaxing constraints', () => {
    const samples = syntheticSamples(500, { speedKmh: 115 });
    const opts: TripOptions = {
      ...baseOptions,
      minChargerPowerKw: 150,
      preferWalletNetworksOnly: true,
      chargingCards: [
        {
          id: 'ionity-card',
          name: 'IONITY Pass',
          enabled: true,
          color: '#2563eb',
          partnerNetworkIds: ['ionity'],
          billingMode: 'kwh',
          ownRateEur: 0.39,
        },
      ],
    };
    const { evaluated } = evaluateRouteSegments(samples, vehicle, opts);
    const chargers = [
      makeStation('slow-120', 120, { maxPowerKw: 50 }),
      makeStation('nonwallet-220', 220, { networkId: 'enbw', operator: 'EnBW', maxPowerKw: 300 }),
      makeStation('excluded-320', 320, { maxPowerKw: 300 }),
    ];

    const gap = findFirstReachabilityGap({
      evaluated,
      corridorChargers: chargers,
      vehicle,
      options: opts,
      excludedIds: ['excluded-320'],
    });

    expect(gap).not.toBeNull();
    expect(gap?.startKm).toBe(0);
    expect(gap?.endKm).toBe(500);
    expect(gap?.filteredOutCount).toBe(3);
  });

  it('returns null when every leg is strictly reachable', () => {
    const samples = syntheticSamples(400, { speedKmh: 115 });
    const { evaluated } = evaluateRouteSegments(samples, vehicle, baseOptions);
    const chargers = [makeStation('c-120', 120), makeStation('c-260', 260)];

    const gap = findFirstReachabilityGap({
      evaluated,
      corridorChargers: chargers,
      vehicle,
      options: baseOptions,
    });

    expect(gap).toBeNull();
  });

  it('attaches unresolvedGap on optimizeChargingStops when a leg fails', () => {
    const samples = syntheticSamples(550, { speedKmh: 115 });
    const result = optimizeChargingStops(
      samples,
      [makeStation('c-120', 120)],
      vehicle,
      baseOptions,
    );

    expect(result.unresolvedGap).toEqual({
      legIndex: 0,
      startKm: 120,
      endKm: 550,
      legStartKm: 0,
      legEndKm: 550,
      filteredOutCount: 0,
    });
  });
});

describe('Issue #154: targeted gap retry & diagnostics in planTrip', () => {
  it('repairs a sparse initial response with one additional station queried ONLY for the broken section', async () => {
    const rawRoute = makeRawRoute(540);
    const initialChargers = [
      makeStation('c-120', 120, { source: 'tomtom' }),
      makeStation('c-420', 420, { source: 'tomtom' }),
    ];
    const repairStation = makeStation('osm-270', 270, { source: 'overpass' });

    const supplementSpy = vi.fn(async (_points, _intervals, opts) => ({
      chargers: [...(opts?.existingChargers ?? []), repairStation],
      provider: 'overpass' as const,
      warnings: [],
      partial: false,
      uncoveredIntervals: [],
      providersTried: ['overpass' as const],
    }));

    const providers = makeMockProviders(rawRoute, {
      findCorridorChargers: vi.fn(async () => ({
        chargers: initialChargers,
        provider: 'tomtom' as const,
        warnings: [],
        partial: false,
        uncoveredIntervals: [],
        providersTried: ['tomtom' as const],
      })),
      supplementCorridorChargers: supplementSpy,
    });

    const plan = await planTrip(makePlanRequest(540), {}, providers);

    expect(routeStatus(plan, baseOptions)).toBe('ready');
    expect(plan.chargingStops.some((s) => s.station.id === 'osm-270')).toBe(true);
    expect(plan.chargerProvider).toBe('mixed');
    expect(supplementSpy).toHaveBeenCalledTimes(1);

    // Must request ONLY the broken middle section (~[120, 420] ± 15 km), NOT the whole 540 km corridor!
    const [, requestedIntervals] = supplementSpy.mock.calls[0];
    expect(requestedIntervals).toHaveLength(1);
    expect(requestedIntervals[0].startKm).toBeGreaterThanOrEqual(90);
    expect(requestedIntervals[0].startKm).toBeLessThanOrEqual(120);
    expect(requestedIntervals[0].endKm).toBeGreaterThanOrEqual(420);
    expect(requestedIntervals[0].endKm).toBeLessThanOrEqual(450);

    expect(plan.diagnostics?.reason).toBeUndefined();
    expect(plan.diagnostics?.supplementRetries).toBe(1);
    expect(plan.diagnostics?.providersTried).toEqual(
      expect.arrayContaining(['tomtom', 'overpass']),
    );
  });

  it('reports infeasible_leg with approximate gap interval and bounded retries without relaxing constraints', async () => {
    const rawRoute = makeRawRoute(600);
    const initialChargers = [makeStation('c-120', 120)];

    // Even if supplement returns unhelpful stations that do not bridge the gap, retry budget caps at <= 2.
    let callNum = 0;
    const supplementSpy = vi.fn(async (_points, _intervals, opts) => {
      callNum += 1;
      return {
        chargers: [
          ...(opts?.existingChargers ?? []),
          makeStation(`unhelpful-${callNum}`, 122 + callNum, { source: 'overpass' }),
        ],
        provider: 'overpass' as const,
        warnings: [],
        partial: false,
        uncoveredIntervals: [],
        providersTried: ['overpass' as const],
      };
    });

    const providers = makeMockProviders(rawRoute, {
      findCorridorChargers: vi.fn(async () => ({
        chargers: initialChargers,
        provider: 'tomtom' as const,
        warnings: [],
        partial: false,
        uncoveredIntervals: [],
        providersTried: ['tomtom' as const],
      })),
      supplementCorridorChargers: supplementSpy,
    });

    const plan = await planTrip(makePlanRequest(600), {}, providers);

    expect(
      energyStatus({ ...plan, arrivalSocPct: plan.summary.arrivalSocPct }, baseOptions),
    ).not.toBe('ready');
    expect(supplementSpy.mock.calls.length).toBeLessThanOrEqual(2);
    expect(plan.diagnostics?.reason).toBe('infeasible_leg');
    expect(plan.diagnostics?.gapIntervalKm).toBeDefined();
    expect(plan.diagnostics!.gapIntervalKm!.startKm).toBeGreaterThanOrEqual(120);
    expect(plan.diagnostics!.gapIntervalKm!.endKm).toBe(600);
    expect(plan.diagnostics?.supplementRetries).toBeLessThanOrEqual(2);
  });

  it('reports excluded_or_filtered_stations and never relaxes excludedChargerIds', async () => {
    const rawRoute = makeRawRoute(450);
    const onlyStation = makeStation('avoid-220', 220, { maxPowerKw: 300 });

    const providers = makeMockProviders(rawRoute, {
      findCorridorChargers: vi.fn(async () => ({
        chargers: [onlyStation],
        provider: 'tomtom' as const,
        warnings: [],
        partial: false,
        uncoveredIntervals: [],
        providersTried: ['tomtom' as const],
      })),
    });

    const plan = await planTrip(
      makePlanRequest(450, { excludedChargerIds: ['avoid-220'] }),
      {},
      providers,
    );

    expect(plan.chargingStops.some((s) => s.station.id === 'avoid-220')).toBe(false);
    expect(plan.diagnostics?.reason).toBe('excluded_or_filtered_stations');
    expect(plan.diagnostics?.filteredOutCount).toBe(1);
    expect(plan.diagnostics?.gapIntervalKm).toEqual({ startKm: 0, endKm: 450 });
  });

  it('reports incomplete_charger_data and uncoveredIntervalsKm when providers fail partially', async () => {
    const rawRoute = makeRawRoute(550);
    const initialChargers = [makeStation('c-120', 120)];
    const uncovered = [{ startKm: 200, endKm: 480 }];

    const providers = makeMockProviders(rawRoute, {
      findCorridorChargers: vi.fn(async () => ({
        chargers: initialChargers,
        provider: 'tomtom' as const,
        warnings: [
          'Die Ladesuche konnte keine vollständigen Daten abrufen. Bitte erneut versuchen.',
        ],
        partial: true,
        uncoveredIntervals: uncovered,
        providersTried: ['tomtom' as const],
      })),
      supplementCorridorChargers: vi.fn(async (_pts, _intervals, opts) => ({
        chargers: opts?.existingChargers ?? [],
        provider: 'none' as const,
        warnings: [
          'Die Ladesuche konnte keine vollständigen Daten abrufen. Bitte erneut versuchen.',
        ],
        partial: true,
        uncoveredIntervals: uncovered,
        providersTried: ['overpass' as const],
      })),
    });

    const plan = await planTrip(makePlanRequest(550), {}, providers);

    expect(plan.diagnostics?.reason).toBe('incomplete_charger_data');
    expect(plan.diagnostics?.incompleteChargerData).toBe(true);
    expect(plan.diagnostics?.uncoveredIntervalsKm).toEqual(uncovered);
    expect(plan.diagnostics?.gapIntervalKm).toEqual({ startKm: 120, endKm: 550 });
  });

  it('reports no_chargers_found when providers succeed completely with zero stations', async () => {
    const rawRoute = makeRawRoute(450);
    const providers = makeMockProviders(rawRoute, {
      findCorridorChargers: vi.fn(async () => ({
        chargers: [],
        provider: 'none' as const,
        warnings: ['Entlang der Strecke wurden keine passenden CCS-Schnelllader gefunden.'],
        partial: false,
        uncoveredIntervals: [],
        providersTried: ['tomtom' as const, 'overpass' as const],
      })),
    });

    const plan = await planTrip(makePlanRequest(450), {}, providers);

    expect(plan.diagnostics?.reason).toBe('no_chargers_found');
    expect(plan.diagnostics?.incompleteChargerData).toBeUndefined();
    expect(plan.diagnostics?.gapIntervalKm).toEqual({ startKm: 0, endKm: 450 });
  });
});
