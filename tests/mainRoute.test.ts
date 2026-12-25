import { describe, expect, it } from 'vitest';
import { planTrip } from '../server/planning/plan';
import { defaultProviders, type PlanningProviders } from '../server/planning/providers';
import type { RawRouteResult } from '../server/services/routing';
import { DEFAULT_VEHICLES } from '../shared/vehicles';
import { DEFAULT_TRIP_OPTIONS } from '../src/lib/storage';
import type { ChargerStation, TripOptions } from '../shared/types';
import { offlineProviders } from './support/offlineProviders';

/** A flat route of `km` at a constant speed. */
function road(km: number, speedKmh: number, warnings: string[] = []): RawRouteResult {
  return {
    provider: 'osrm',
    geometry: [
      [15, 47],
      [15 + km / 76, 47],
    ],
    sampledPoints: Array.from({ length: 11 }, (_, i) => ({
      lat: 47,
      lng: 15 + (i * km) / 760,
      distanceKm: (i * km) / 10,
      speedKmh,
    })),
    totalDistanceKm: km,
    travelTimeMin: (km / speedKmh) * 60,
    trafficDelayMin: 0,
    warnings,
  };
}

function plan(
  routes: RawRouteResult[],
  options: Partial<TripOptions> = {},
  chargers: ChargerStation[] = [],
) {
  const providers = {
    ...defaultProviders(),
    ...offlineProviders(chargers),
    cache: undefined,
    calculateRouteAlternatives: async () => routes,
  } as PlanningProviders;
  return planTrip(
    {
      origin: { lat: 47, lng: 15 },
      destination: { lat: 47, lng: 16 },
      vehicle: DEFAULT_VEHICLES[0],
      options: { ...DEFAULT_TRIP_OPTIONS, startSocPct: 90, ...options },
    },
    {},
    providers,
  );
}

it('lists chargers along the whole route when there are more than fit', async () => {
  const chargers = Array.from({ length: 200 }, (_, i): ChargerStation => ({
    id: `c${i}`,
    name: 'Lader',
    operator: 'IONITY',
    networkId: 'ionity',
    lat: 47,
    lng: 15 + i / 760,
    routeKm: i / 10,
    distanceFromRouteKm: 0,
    source: 'tomtom',
    maxPowerKw: 150,
    connectorTypes: ['CCS'],
  }));
  const listed = (await plan([road(20, 100)], {}, chargers)).corridorChargers ?? [];
  expect(listed).toHaveLength(80);
  expect(listed[0].routeKm).toBeLessThan(1);
  expect(listed.at(-1)!.routeKm).toBeGreaterThan(19);
});

describe('main route selection', () => {
  const slow = () => road(60, 60, ['TomTom-Fallback']);
  const fast = () => road(70, 110);

  it('takes the faster alternative and keeps the provider warning on the main result', async () => {
    const res = await plan([slow(), fast()]);
    expect(res.summary.totalDistanceKm).toBe(70);
    expect(res.warnings).toContain('TomTom-Fallback');
    expect(res.alternatives).toHaveLength(1);
    expect(res.alternatives![0]).toMatchObject({ id: 'alt-1', label: 'Alternative 1' });
    expect(res.alternatives![0].summary.totalDistanceKm).toBe(60);
  });

  it('keeps provider order for scenic and for equal cost prefers the quicker route', async () => {
    const scenic = await plan([slow(), fast()], { routeOptimizationGoal: 'scenic' });
    expect(scenic.summary.totalDistanceKm).toBe(60);
    const cheapest = await plan([slow(), fast()], { routeOptimizationGoal: 'cheapest' });
    expect(cheapest.summary.totalDistanceKm).toBe(70);
  });

  it('prefers a route within the reserves over a faster one below them', async () => {
    // The long fast route arrives below the reserve, the short slow one above it.
    const options = { startSocPct: 45, minDestinationSocPct: 20 };
    const res = await plan([road(150, 130), road(60, 40)], options);
    expect(res.summary.totalDistanceKm).toBe(60);
    expect(res.summary.arrivalSocPct).toBeGreaterThanOrEqual(20);
  });

  it('drops an unreachable first route and keeps its provider warning', async () => {
    const res = await plan([road(600, 130, ['TomTom-Fallback']), road(60, 80)]);
    expect(res.summary.totalDistanceKm).toBe(60);
    expect(res.alternatives).toBeUndefined();
    expect(res.warnings).toContain('TomTom-Fallback');
  });
});
