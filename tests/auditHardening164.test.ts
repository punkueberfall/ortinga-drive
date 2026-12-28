import { afterEach, describe, expect, it, vi } from 'vitest';
import { planTrip } from '../server/planning/plan.js';
import type { PlanningProviders } from '../server/planning/providers.js';
import {
  clearTomTomCellCache,
  findCorridorChargers,
  mergeCorridorStations,
} from '../server/services/chargers.js';
import type { RawRoutePoint, RawRouteResult } from '../server/services/routing.js';
import { routeStatus } from '../shared/journey.js';
import type { ChargerStation, RoutePlanRequest, TripOptions } from '../shared/types.js';
import { DEFAULT_VEHICLES } from '../shared/vehicles.js';
import { DEFAULT_TRIP_OPTIONS } from '../src/lib/storage.js';
import { resetProviderBreakers } from '../server/lib/http.js';

const TEST_VEHICLE = DEFAULT_VEHICLES[0];

function makeStraightRoute(totalKm: number, stepKm = 10, latOffset = 0): RawRouteResult {
  const count = Math.max(2, Math.floor(totalKm / stepKm) + 1);
  const points: RawRoutePoint[] = [];
  const geometry: [number, number][] = [];
  for (let i = 0; i < count; i++) {
    const distanceKm = i === count - 1 ? totalKm : i * stepKm;
    const lat = 47.0 + latOffset;
    const lng = 10.0 + distanceKm / (111.32 * Math.cos((lat * Math.PI) / 180));
    points.push({ lat, lng, distanceKm, speedKmh: 110 });
    geometry.push([lng, lat]);
  }
  return {
    provider: 'osrm',
    geometry,
    sampledPoints: points,
    totalDistanceKm: totalKm,
    travelTimeMin: (totalKm / 110) * 60,
    trafficDelayMin: 0,
    warnings: [],
  };
}

function makeStation(
  id: string,
  route: RawRouteResult,
  routeKm: number,
  overrides: Partial<ChargerStation> = {},
): ChargerStation {
  const pt =
    route.sampledPoints.find((p) => p.distanceKm >= routeKm) ?? route.sampledPoints.at(-1)!;
  return {
    id,
    name: `Station ${id}`,
    operator: 'IONITY',
    networkId: 'ionity',
    lat: pt.lat,
    lng: pt.lng,
    maxPowerKw: 300,
    connectorTypes: ['CCS'],
    stallCount: 6,
    distanceFromRouteKm: 0.2,
    routeKm,
    source: 'tomtom',
    ...overrides,
  };
}

function makeBaseOptions(overrides: Partial<TripOptions> = {}): TripOptions {
  return {
    ...DEFAULT_TRIP_OPTIONS,
    startSocPct: 80,
    minChargerArrivalSocPct: 12,
    minDestinationSocPct: 15,
    maxChargeTargetSocPct: 85,
    maxHighwaySpeedKmh: 115,
    minChargerPowerKw: 50,
    minChargerStalls: 0,
    extraWeightKg: 80,
    bikeRackMounted: false,
    cargoMode: 'none',
    preferWalletNetworksOnly: false,
    routeOptimizationGoal: 'fastest',
    useLiveWeather: false,
    weatherMode: 'manual',
    manualTempC: 18,
    manualHeadwindMode: 'calm',
    manualWindKmh: 0,
    ...overrides,
  };
}

function makeProviders(
  routes: RawRouteResult[],
  overrides: Partial<PlanningProviders> = {},
): PlanningProviders {
  return {
    calculateRouteAlternatives: vi.fn(async () => routes),
    calculateRawRoute: vi.fn(async () => routes[0]),
    findCorridorChargers: vi.fn(async () => ({
      chargers: [],
      provider: 'tomtom' as const,
      warnings: [],
      partial: false,
      uncoveredIntervals: [],
      providersTried: ['tomtom' as const],
    })),
    enrichStopsWithTomTomAvailability: vi.fn(async () => {}),
    enrichStopsWithOcpdbAvailability: vi.fn(async () => {}),
    enrichChargersWithEControl: vi.fn(async () => ({ enrichedCount: 0 })),
    enrichRouteWithElevationAndWeather: vi.fn(async (points: RawRoutePoint[]) => ({
      samples: points.map((p) => ({
        lat: p.lat,
        lng: p.lng,
        distanceKm: p.distanceKm,
        elevationM: 300,
        speedKmh: p.speedKmh,
        tempC: 18,
        headwindKmh: 0,
        precipitationMm: 0,
      })),
      weather: {
        source: 'manual' as const,
        avgTempC: 18,
        minTempC: 18,
        maxTempC: 18,
        avgHeadwindKmh: 0,
        maxWindKmh: 0,
        precipitationMm: 0,
      },
      warnings: [],
      degraded: false,
    })),
    enrichStopsWithNearbyAmenities: vi.fn(async () => {}),
    ...overrides,
  };
}

describe('Issue #164: High-tier audit hardening fixes', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    clearTomTomCellCache();
    resetProviderBreakers();
  });

  it('P0 #1: skips evaluating alternative corridor on long routes (> 900 km) to protect Workers subrequest budget', async () => {
    const primary = makeStraightRoute(1200);
    const alt = makeStraightRoute(1240, 10, 0.4);
    const findChargers = vi.fn(async (points: RawRoutePoint[]) => {
      const r = points[0].lat > 47.2 ? alt : primary;
      return {
        chargers: [200, 400, 600, 800, 1000].map((km) => makeStation(`s-${km}`, r, km)),
        provider: 'tomtom' as const,
        warnings: [],
        partial: false,
        uncoveredIntervals: [],
        providersTried: ['tomtom' as const],
      };
    });
    const providers = makeProviders([primary, alt], { findCorridorChargers: findChargers });
    const req: RoutePlanRequest = {
      origin: { lat: primary.sampledPoints[0].lat, lng: primary.sampledPoints[0].lng },
      destination: {
        lat: primary.sampledPoints.at(-1)!.lat,
        lng: primary.sampledPoints.at(-1)!.lng,
      },
      vehicle: TEST_VEHICLE,
      options: makeBaseOptions(),
      includeAlternatives: true,
    };

    const plan = await planTrip(req, {}, providers);
    expect(routeStatus(plan, req.options)).toBe('ready');
    expect(findChargers).toHaveBeenCalledTimes(1);
    expect(plan.alternatives).toBeUndefined();
  });

  it('P1 #2: stratifies TomTom station retention across routeKm so dense high-power hubs cannot evict sparser regions', async () => {
    const route = makeStraightRoute(1400, 10);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        const url = new URL(String(input));
        if (url.hostname === 'api.tomtom.com') {
          const lat = Number(url.searchParams.get('lat'));
          const lon = Number(url.searchParams.get('lon'));
          const anchorKm = (lon - 10.0) * 111.32 * Math.cos((lat * Math.PI) / 180);
          const results = [];
          if (anchorKm < 600) {
            // Flood the first 600 km with 300+ ultra-fast 350 kW hubs
            for (let i = 0; i < 45; i++) {
              const km = Math.max(5, Math.min(595, anchorKm - 20 + i));
              const pt = route.sampledPoints.find((p) => p.distanceKm >= km)!;
              results.push({
                id: `dense-${Math.round(anchorKm)}-${i}`,
                poi: { name: `Hub ${i}`, brands: [{ name: 'IONITY' }] },
                position: { lat: pt.lat, lon: pt.lng + i * 0.004 },
                chargingPark: {
                  connectors: [{ connectorType: 'CCS', ratedPowerKW: 350, currentType: 'DC' }],
                },
              });
            }
          } else {
            // Sparser 60 kW stations in the back half (km 600..1400)
            const km = Math.max(620, Math.min(1380, anchorKm));
            const pt = route.sampledPoints.find((p) => p.distanceKm >= km)!;
            results.push({
              id: `sparse-${Math.round(km)}`,
              poi: { name: `Regional ${Math.round(km)}`, brands: [{ name: 'RegionalDC' }] },
              position: { lat: pt.lat, lon: pt.lng },
              chargingPark: {
                connectors: [{ connectorType: 'CCS', ratedPowerKW: 60, currentType: 'DC' }],
              },
            });
          }
          return new Response(JSON.stringify({ results }), { status: 200 });
        }
        return new Response(JSON.stringify({ elements: [] }), { status: 200 });
      }),
    );

    const res = await findCorridorChargers(route.sampledPoints, 50, 'tt-test-key');
    const farStations = res.chargers.filter((c) => c.routeKm >= 700);
    expect(farStations.length).toBeGreaterThanOrEqual(5);
  });

  it('P1 #3a: clears incompleteChargerData and stale warning after a successful targeted gap retry', async () => {
    const route = makeStraightRoute(500);
    const s1 = makeStation('s-150', route, 150);
    const sBridge = makeStation('s-310', route, 310);

    const providers = makeProviders([route], {
      findCorridorChargers: vi.fn(async () => ({
        chargers: [s1],
        provider: 'tomtom' as const,
        warnings: [
          'Die Ladesuche konnte keine vollständigen Daten abrufen. Bitte erneut versuchen.',
        ],
        partial: true,
        uncoveredIntervals: [],
        providersTried: ['tomtom' as const],
      })),
      supplementCorridorChargers: vi.fn(async () => ({
        chargers: [s1, sBridge],
        provider: 'mixed' as const,
        warnings: [],
        partial: false,
        uncoveredIntervals: [],
        providersTried: ['overpass' as const],
      })),
    });

    const req: RoutePlanRequest = {
      origin: { lat: route.sampledPoints[0].lat, lng: route.sampledPoints[0].lng },
      destination: {
        lat: route.sampledPoints.at(-1)!.lat,
        lng: route.sampledPoints.at(-1)!.lng,
      },
      vehicle: TEST_VEHICLE,
      options: makeBaseOptions(),
      includeAlternatives: false,
    };

    const plan = await planTrip(req, {}, providers);
    expect(routeStatus(plan, req.options)).toBe('ready');
    expect(plan.diagnostics?.incompleteChargerData).toBeUndefined();
    expect(plan.warnings).not.toContain(
      'Die Ladesuche konnte keine vollständigen Daten abrufen. Bitte erneut versuchen.',
    );
  });

  it('P1 #3b: classifies a local filter gap as excluded_or_filtered_stations even if a distant uncovered interval exists', async () => {
    const route = makeStraightRoute(800);
    const filteredLocal = makeStation('slow-120', route, 120, { maxPowerKw: 50 });
    const fastBeyondReach = makeStation('fast-350', route, 350, { maxPowerKw: 300 });

    const providers = makeProviders([route], {
      findCorridorChargers: vi.fn(async () => ({
        chargers: [filteredLocal, fastBeyondReach],
        provider: 'tomtom' as const,
        warnings: [
          'Die Ladesuche konnte keine vollständigen Daten abrufen. Bitte erneut versuchen.',
        ],
        partial: true,
        uncoveredIntervals: [{ startKm: 650, endKm: 750 }],
        providersTried: ['tomtom' as const],
      })),
      supplementCorridorChargers: vi.fn(async () => ({
        chargers: [filteredLocal, fastBeyondReach],
        provider: 'tomtom' as const,
        warnings: [],
        partial: false,
        uncoveredIntervals: [],
        providersTried: ['overpass' as const],
      })),
    });

    const req: RoutePlanRequest = {
      origin: { lat: route.sampledPoints[0].lat, lng: route.sampledPoints[0].lng },
      destination: {
        lat: route.sampledPoints.at(-1)!.lat,
        lng: route.sampledPoints.at(-1)!.lng,
      },
      vehicle: TEST_VEHICLE,
      options: makeBaseOptions({ minChargerPowerKw: 150 }),
      includeAlternatives: false,
    };

    const plan = await planTrip(req, {}, providers);
    expect(routeStatus(plan, req.options)).toBe('unreachable');
    expect(plan.diagnostics?.reason).toBe('excluded_or_filtered_stations');
    expect(plan.diagnostics?.filteredOutCount).toBe(1);
    expect(plan.diagnostics?.incompleteChargerData).toBe(true);
    expect(plan.diagnostics?.uncoveredIntervalsKm).toEqual([{ startKm: 650, endKm: 750 }]);
  });

  it('P1 #4: mergeCorridorStations checks exact ID before proximity so two nearby locked stations are never duplicated', () => {
    const route = makeStraightRoute(200);
    const lock1 = makeStation('lock-1', route, 100, {
      lat: 47.0,
      lng: 11.315,
      networkId: undefined,
      maxPowerKw: 150,
    });
    const lock2 = makeStation('lock-2', route, 100.1, {
      lat: 47.0005,
      lng: 11.3155,
      networkId: undefined,
      maxPowerKw: 150,
    });
    const incomingLock2 = { ...lock2, maxPowerKw: 300, stallCount: 12 };

    const merged = mergeCorridorStations([lock1, lock2], [incomingLock2], {
      lockedIds: ['lock-1', 'lock-2'],
    });
    expect(merged.map((s) => s.id)).toEqual(['lock-1', 'lock-2']);
    expect(merged.find((s) => s.id === 'lock-2')?.maxPowerKw).toBe(300);
    expect(merged.find((s) => s.id === 'lock-2')?.stallCount).toBe(12);
  });

  it('P1 #5: planTrip ranks a complete-data ready route ahead of a faster provisional incomplete-data ready route', async () => {
    const provisionalRoute = makeStraightRoute(420, 10, 0);
    const completeRoute = makeStraightRoute(440, 10, 0.5);

    const providers = makeProviders([provisionalRoute, completeRoute], {
      calculateRawRoute: vi.fn(async (pts) =>
        pts[1]?.lat > 47.2 ? completeRoute : provisionalRoute,
      ),
      findCorridorChargers: vi.fn(async (points) => {
        const isComplete = points[0].lat > 47.2;
        const r = isComplete ? completeRoute : provisionalRoute;
        const prefix = isComplete ? 'comp' : 'prov';
        return {
          chargers: [makeStation(`${prefix}-150`, r, 150), makeStation(`${prefix}-300`, r, 300)],
          provider: 'tomtom' as const,
          warnings: isComplete
            ? []
            : ['Die Ladesuche konnte keine vollständigen Daten abrufen. Bitte erneut versuchen.'],
          partial: !isComplete,
          uncoveredIntervals: isComplete ? [] : [{ startKm: 340, endKm: 390 }],
          providersTried: ['tomtom' as const],
        };
      }),
    });

    const req: RoutePlanRequest = {
      origin: {
        lat: provisionalRoute.sampledPoints[0].lat,
        lng: provisionalRoute.sampledPoints[0].lng,
      },
      destination: {
        lat: provisionalRoute.sampledPoints.at(-1)!.lat,
        lng: provisionalRoute.sampledPoints.at(-1)!.lng,
      },
      vehicle: TEST_VEHICLE,
      options: makeBaseOptions(),
      includeAlternatives: true,
    };

    const plan = await planTrip(req, {}, providers);
    expect(routeStatus(plan, req.options)).toBe('ready');
    expect(plan.diagnostics?.incompleteChargerData).toBeUndefined();
    expect(plan.chargingStops[0]?.station.id).toBe('comp-150');
    expect(plan.alternatives?.[0]?.diagnostics?.incompleteChargerData).toBe(true);
  });
});
