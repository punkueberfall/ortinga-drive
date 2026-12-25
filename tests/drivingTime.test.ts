import { afterEach, describe, expect, it, vi } from 'vitest';
import { planTrip } from '../server/planning/plan';
import { defaultProviders, type PlanningProviders } from '../server/planning/providers';
import { resetProviderBreakers } from '../server/lib/http';
import { calculateRouteAlternatives } from '../server/services/routing';
import { haversineDistanceM } from '../shared/physics';
import { DEFAULT_VEHICLES } from '../shared/vehicles';
import { DEFAULT_TRIP_OPTIONS } from '../src/lib/storage';
import type { TripOptions } from '../shared/types';
import { offlineProviders } from './support/offlineProviders';

afterEach(() => {
  vi.unstubAllGlobals();
  resetProviderBreakers();
});

/** `count` points heading east at 47°N that are `km` long by the app's own distance formula. */
function line(km: number, count = 401) {
  const perDegree = haversineDistanceM({ lat: 47, lng: 15 }, { lat: 47, lng: 15.01 }) / 1000 / 0.01;
  return Array.from({ length: count }, (_, i) => ({
    latitude: 47,
    longitude: 15 + (km / perDegree) * (i / (count - 1)),
  }));
}

interface TomTomCase {
  km: number;
  totalMin: number;
  delayMin: number;
  /** Point index range on the motorway (of 0..400). */
  motorway?: [number, number];
}

function stubTomTom({ km, totalMin, delayMin, motorway }: TomTomCase) {
  vi.stubGlobal('fetch', async () =>
    Response.json({
      routes: [
        {
          summary: {
            lengthInMeters: km * 1000,
            travelTimeInSeconds: totalMin * 60,
            trafficDelayInSeconds: delayMin * 60,
          },
          legs: [{ points: line(km) }],
          sections: motorway
            ? [
                {
                  sectionType: 'MOTORWAY',
                  startPointIndex: motorway[0],
                  endPointIndex: motorway[1],
                },
              ]
            : [],
        },
      ],
    }),
  );
}

async function plan(km: number, options: Partial<TripOptions> = {}, key = 'k') {
  const providers = {
    ...defaultProviders(),
    ...offlineProviders(),
    cache: undefined,
    calculateRouteAlternatives,
  } as PlanningProviders;
  return planTrip(
    {
      origin: { lat: 47, lng: 15 },
      destination: { lat: 47, lng: line(km)[400].longitude },
      vehicle: DEFAULT_VEHICLES[0],
      options: { ...DEFAULT_TRIP_OPTIONS, startSocPct: 100, ...options },
      tomtomApiKey: key,
    },
    {},
    providers,
  );
}

const cases: Array<[string, TomTomCase]> = [
  ['motorway', { km: 200, totalMin: 110, delayMin: 0, motorway: [0, 400] }],
  ['motorway with a jam', { km: 200, totalMin: 160, delayMin: 50, motorway: [0, 400] }],
  ['city', { km: 12, totalMin: 30, delayMin: 5 }],
  ['country road', { km: 60, totalMin: 55, delayMin: 0 }],
  ['mixed', { km: 200, totalMin: 120, delayMin: 0, motorway: [40, 360] }],
];

describe('driving time matches the routing provider', () => {
  it.each(cases)('TomTom %s', async (name, route) => {
    stubTomTom(route);
    const res = await plan(route.km);
    console.log(name, res.summary.drivingTimeMin, 'of', route.totalMin);
    expect(res.summary.drivingTimeMin / route.totalMin).toBeGreaterThan(0.98);
    expect(res.summary.drivingTimeMin / route.totalMin).toBeLessThan(1.02);
    const speeds = res.profile.map((p) => p.speedKmh);
    expect(Math.min(...speeds)).toBeGreaterThanOrEqual(25);
    expect(Math.max(...speeds)).toBeLessThanOrEqual(130);
  });

  it('keeps motorway points faster than the rest', async () => {
    stubTomTom(cases[4][1]);
    const { profile } = await plan(200);
    const at = (km: number) => profile.find((p) => p.distanceKm >= km)!.speedKmh;
    expect(at(100)).toBeGreaterThan(at(10) * 1.3);
  });

  it('takes longer with a user speed limit below the route speed', async () => {
    stubTomTom(cases[1][1]);
    const res = await plan(200, { maxHighwaySpeedKmh: 100 });
    // 200 km at 100 km/h plus the 50 minutes of delay.
    expect(res.summary.drivingTimeMin).toBeCloseTo(170, 0);
  });

  it('matches the OSRM duration, which includes turns the segment speeds leave out', async () => {
    const points = line(100).map((p) => [p.longitude, p.latitude]);
    vi.stubGlobal('fetch', async () =>
      Response.json({
        code: 'Ok',
        routes: [
          {
            distance: 100_000,
            duration: 80 * 60,
            geometry: { coordinates: points },
            legs: [
              { annotation: { speed: points.slice(1).map((_, i) => (i % 50 < 10 ? 8 : 33)) } },
            ],
          },
        ],
      }),
    );
    const res = await plan(100, {}, '');
    console.log('osrm', res.summary.drivingTimeMin, 'of 80');
    expect(res.summary.drivingTimeMin / 80).toBeGreaterThan(0.98);
    expect(res.summary.drivingTimeMin / 80).toBeLessThan(1.02);
  });
});
