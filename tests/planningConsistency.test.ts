import { beforeEach, describe, expect, it, vi } from 'vitest';
import { planTrip } from '../server/planning/plan';
import { defaultProviders, type PlanningProviders } from '../server/planning/providers';
import type { RawRouteResult } from '../server/services/routing';
import { routeStatus } from '../shared/journey';
import { optimizeChargingStops } from '../shared/optimizer';
import { computeSpeedTradeoffs } from '../shared/speedAdvisor';
import type { ChargerStation, RoutePlanRequest } from '../shared/types';
import { DEFAULT_VEHICLES } from '../shared/vehicles';
import { DEFAULT_TRIP_OPTIONS } from '../src/lib/storage';
import { offlineProviders } from './support/offlineProviders';

vi.mock('../shared/speedAdvisor', { spy: true });
beforeEach(() => vi.clearAllMocks());

const departureTimeIso = '2026-07-14T12:00:00.000Z';
const vehicle = DEFAULT_VEHICLES[0];

function road(
  distanceKm: number,
  speedKmh: number,
  lat = 47,
  via: Array<[number, number]> = [],
): RawRouteResult {
  const shape: Array<[number, number]> = [[0, 15], ...via, [distanceKm, 19]];
  const sampledPoints = shape.slice(1).flatMap(([endKm, endLng], i) => {
    const [startKm, startLng] = shape[i];
    const count = Math.ceil((endKm - startKm) / 5);
    return Array.from({ length: count }, (_, step) => {
      const t = (step + 1) / count;
      return {
        distanceKm: startKm + (endKm - startKm) * t,
        speedKmh,
        lat,
        lng: startLng + (endLng - startLng) * t,
      };
    });
  });
  sampledPoints.unshift({ distanceKm: 0, speedKmh, lat, lng: 15 });
  return {
    provider: 'osrm',
    warnings: [],
    trafficDelayMin: 0,
    totalDistanceKm: distanceKm,
    travelTimeMin: (60 * distanceKm) / speedKmh,
    geometry: shape.map(([, lng]) => [lng, lat]),
    sampledPoints,
  };
}

function station(
  id: string,
  routeKm: number,
  lng: number,
  distanceFromRouteKm = 0,
): ChargerStation {
  return {
    id,
    name: id,
    lat: 47,
    lng,
    routeKm,
    distanceFromRouteKm,
    operator: 'IONITY',
    networkId: 'ionity',
    maxPowerKw: 350,
    stallCount: 8,
    connectorTypes: ['CCS'],
    source: 'tomtom',
  };
}

function providers(routes: RawRouteResult[], overrides: Partial<PlanningProviders> = {}) {
  return {
    ...defaultProviders(),
    ...offlineProviders(),
    cache: undefined,
    calculateRouteAlternatives: async () => routes,
    ...overrides,
  };
}

function request(options: Partial<RoutePlanRequest['options']> = {}): RoutePlanRequest {
  return {
    origin: { lat: 47, lng: 15 },
    destination: { lat: 47, lng: 19 },
    vehicle,
    options: { ...DEFAULT_TRIP_OPTIONS, departureTimeIso, startSocPct: 60, ...options },
  };
}

function forecast(points: RawRouteResult['sampledPoints'], adverse = false) {
  const tempC = adverse ? 0 : 22;
  const headwindKmh = adverse ? 35 : 0;
  const precipitationMm = adverse ? 5 : 0;
  return {
    samples: points.map((point) => ({
      ...point,
      elevationM: 300,
      tempC,
      headwindKmh,
      precipitationMm,
    })),
    weather: {
      source: 'open-meteo' as const,
      avgTempC: tempC,
      minTempC: tempC,
      maxTempC: tempC,
      avgHeadwindKmh: headwindKmh,
      maxWindKmh: headwindKmh,
      precipitationMm,
    },
    warnings: [],
  };
}

describe('forecast replay', () => {
  const route = road(180, 130);

  it('updates the profile and feasibility when capped speed changes an anchor hour', async () => {
    const trip = request({ maxHighwaySpeedKmh: 80 });
    const load = vi.fn<PlanningProviders['enrichRouteWithElevationAndWeather']>(
      async (points, _options, _pauses, timing) =>
        forecast(points, timing!.pointArrivalTimesMs.at(-1)! >= Date.parse('2026-07-14T13:30:00Z')),
    );
    const plan = await planTrip(
      trip,
      {},
      providers([route], { enrichRouteWithElevationAndWeather: load }),
    );
    expect(load).toHaveBeenCalledTimes(2);
    expect(plan.weather.avgHeadwindKmh).toBe(35);
    const replay = optimizeChargingStops(
      forecast(route.sampledPoints, true).samples,
      [],
      vehicle,
      trip.options,
    );
    expect(plan.profile).toEqual(replay.profile);
    expect(plan.summary.arrivalSocPct).toBe(replay.arrivalSocPct);
    expect(plan.energyBreakdown).toEqual(replay.energyBreakdown);
    expect(routeStatus(plan, trip.options)).toBe('unreachable');
  });

  it('reuses the forecast when all anchor hours still match', async () => {
    const trip = request({ maxHighwaySpeedKmh: 127, startSocPct: 100 });
    const load = vi.fn<PlanningProviders['enrichRouteWithElevationAndWeather']>(async (points) =>
      forecast(points),
    );
    const plan = await planTrip(
      trip,
      {},
      providers([route], { enrichRouteWithElevationAndWeather: load }),
    );
    expect(load).toHaveBeenCalledOnce();
    expect(plan.weather.source).toBe('open-meteo');
    expect(routeStatus(plan, trip.options)).toBe('ready');
  });

  it('recalculates the plan with the published manual weather when the refresh fails', async () => {
    const trip = request({
      maxHighwaySpeedKmh: 80,
      manualTempC: 5,
      manualHeadwindMode: 'headwind',
      manualWindKmh: 15,
    });
    const load = vi
      .fn<PlanningProviders['enrichRouteWithElevationAndWeather']>()
      .mockImplementationOnce(async (points) => forecast(points))
      .mockRejectedValueOnce(new Error('offline'));
    const plan = await planTrip(
      trip,
      {},
      providers([route], { enrichRouteWithElevationAndWeather: load }),
    );
    const samples = forecast(route.sampledPoints).samples.map((sample) => ({
      ...sample,
      tempC: 5,
      headwindKmh: 15,
    }));
    expect(load).toHaveBeenCalledTimes(2);
    expect(plan.weather).toMatchObject({ source: 'manual', avgTempC: 5, avgHeadwindKmh: 15 });
    expect(plan.profile).toEqual(optimizeChargingStops(samples, [], vehicle, trip.options).profile);
    expect(plan.warnings.join(' ')).toContain('Manuelle Wetterwerte wurden genutzt');
  });

  it('uses a bounded manual replay when the weather and automatic speed oscillate', async () => {
    const trip = request({
      allowSpeedAdjustment: true,
      startSocPct: 79,
      manualTempC: 22,
      minDestinationSocPct: 15,
    });
    const load = vi.fn<PlanningProviders['enrichRouteWithElevationAndWeather']>(
      async (points, _options, _pauses, timing) =>
        forecast(points, timing!.pointArrivalTimesMs.at(-1)! >= Date.parse('2026-07-14T13:30:00Z')),
    );
    const plan = await planTrip(
      trip,
      {},
      providers([route], { enrichRouteWithElevationAndWeather: load }),
    );
    expect(load).toHaveBeenCalledTimes(2);
    expect(plan.weather.source).toBe('manual');
    expect(plan.profile).toEqual(
      optimizeChargingStops(forecast(route.sampledPoints).samples, [], vehicle, trip.options)
        .profile,
    );
  });
});

describe('avoiding charger detours on multi-day routes', () => {
  const first = station('day-one', 60, 15.65);
  const replacement = station('day-one-short', 75, 15.85, 2.5);
  const second = station('day-two', 250, 17.8);
  const waypoint = { lat: 47, lng: 17, label: 'Overnight', departureSocPct: 65 };
  const base = road(360, 130, 47, [
    [60, first.lng],
    [75, replacement.lng],
    [180, waypoint.lng],
    [250, second.lng],
  ]);
  const long = road(385, 130, 47, [
    [60, first.lng],
    [205, waypoint.lng],
    [275, second.lng],
  ]);
  const short = road(363, 130, 47, [
    [75, replacement.lng],
    [183, waypoint.lng],
    [253, second.lng],
  ]);

  it.each(['missing charger', 'unreachable charger', 'reachable charger'])(
    'compares the real overnight routes with a %s',
    async (replacementType) => {
      const lateCharger = road(373, 130, 47, [
        [160, replacement.lng],
        [193, waypoint.lng],
        [263, second.lng],
      ]);
      const viable = replacementType === 'reachable charger';
      const stations = [
        first,
        ...(replacementType === 'missing charger' ? [] : [replacement]),
        second,
      ];
      const routeStops = vi.fn<PlanningProviders['calculateRawRoute']>(async (points) =>
        points.some((point) => point.lng === first.lng)
          ? long
          : replacementType === 'unreachable charger'
            ? lateCharger
            : short,
      );
      const trip = {
        ...request({ startSocPct: 50, minDestinationSocPct: 10, minChargerArrivalSocPct: 10 }),
        waypoints: [waypoint],
        lockedChargerTargets: { [second.id]: 65 },
      };
      const plan = await planTrip(
        trip,
        {},
        providers([base], {
          ...offlineProviders(stations),
          calculateRawRoute: routeStops,
        }),
      );
      expect(routeStops).toHaveBeenCalledTimes(2);
      expect(routeStops.mock.calls[0][0].map((point) => point.lng)).toContain(first.lng);
      expect(routeStatus(plan, trip.options, [second.id])).toBe('ready');
      expect(plan.chargingStops.map((stop) => stop.station.id)).toEqual([
        viable ? replacement.id : first.id,
        second.id,
      ]);
      expect(plan.chargingStops[1].departureSocPct).toBeGreaterThanOrEqual(65);
      expect(plan.summary.totalDistanceKm).toBe(
        viable ? short.totalDistanceKm : long.totalDistanceKm,
      );
    },
  );
});

describe('speed comparisons for ranked routes', () => {
  it('still offers a reachable slower option when the requested speed is unreachable', async () => {
    const trip = request({ startSocPct: 90 });
    const plan = await planTrip(trip, {}, providers([road(250, 130)]));
    expect(routeStatus(plan, trip.options)).toBe('unreachable');
    expect(plan.speedOptions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ maxHighwaySpeedKmh: 100, status: 'ready' }),
      ]),
    );
    expect(computeSpeedTradeoffs).toHaveBeenCalledOnce();
  });

  it.each([
    {
      promotion: 'time',
      tripOptions: { routeOptimizationGoal: 'fastest' as const },
      primary: road(180, 95),
      alternate: road(190, 130, 48),
      chargers: [],
    },
    {
      promotion: 'cost',
      tripOptions: { routeOptimizationGoal: 'cheapest' as const },
      primary: road(280, 130),
      alternate: road(290, 95, 48),
      chargers: [station('paid', 140, 17)],
    },
    {
      promotion: 'feasibility',
      tripOptions: { routeOptimizationGoal: 'fastest' as const },
      primary: road(280, 130),
      alternate: road(190, 95, 48),
      chargers: [],
    },
  ])(
    'compares speeds once for an alternative promoted by $promotion',
    async ({ promotion, tripOptions, primary, alternate, chargers }) => {
      const trip = request({ ...tripOptions, startSocPct: 100 });
      const options = providers([primary, alternate], {
        calculateRawRoute: async () => primary,
        findCorridorChargers: async ([point]) => ({
          chargers: point.lat === 47 ? chargers : [],
          provider: 'tomtom',
          warnings: [],
          partial: false,
          uncoveredIntervals: [],
        }),
      });
      const plan = await planTrip(trip, {}, options);
      expect(plan.geometry).toEqual(alternate.geometry);
      expect(plan.speedOptions?.length).toBeGreaterThanOrEqual(2);
      expect(computeSpeedTradeoffs).toHaveBeenCalledOnce();
      expect(vi.mocked(computeSpeedTradeoffs).mock.calls[0][0].samples[0].lat).toBe(48);
      const loser = plan.alternatives?.[0];
      if (promotion === 'feasibility') {
        expect(loser).toBeUndefined();
      } else {
        expect(loser?.speedOptions).toBeUndefined();
        expect(loser?.geometry).toEqual(primary.geometry);
        if (promotion === 'cost') {
          expect(loser!.summary.totalTripTimeMin).toBeLessThan(plan.summary.totalTripTimeMin);
          expect(loser!.summary.estimatedChargingCostEur).toBeGreaterThan(
            plan.summary.estimatedChargingCostEur,
          );
        }
      }
    },
  );
});
