import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApiApp } from '../server/app';
import { resetProviderBreakers } from '../server/lib/http';
import { DEFAULT_VEHICLES } from '../shared/vehicles';
import { DEFAULT_TRIP_OPTIONS } from '../src/lib/storage';
import type { ChargerStation, RoutePlanResponse } from '../shared/types';
import { offlineProviders } from './support/offlineProviders';

afterEach(() => {
  vi.unstubAllGlobals();
  resetProviderBreakers();
});

/** Minimal OSRM answer: a straight line through the requested points at ~100 km/h. */
function osrmResponse(url: string) {
  const via = new URL(url).pathname
    .split('/driving/')[1]
    .split(';')
    .map((p) => p.split(',').map(Number));
  const coordinates: number[][] = [via[0]];
  for (let i = 1; i < via.length; i++) {
    for (let step = 1; step <= 40; step++) {
      coordinates.push(via[i - 1].map((v, axis) => v + ((via[i][axis] - v) * step) / 40));
    }
  }
  const distance = (via.at(-1)![0] - via[0][0]) * 75_800;
  return Response.json({
    code: 'Ok',
    routes: [
      {
        distance,
        duration: distance / 27.8,
        geometry: { coordinates },
        legs: [{ annotation: { speed: coordinates.slice(1).map(() => 27.8) } }],
      },
    ],
  });
}

const charger: ChargerStation = {
  id: 'mid',
  name: 'Mid',
  operator: 'IONITY',
  networkId: 'ionity',
  lat: 47,
  lng: 17.5,
  maxPowerKw: 350,
  stallCount: 8,
  connectorTypes: ['CCS'],
  distanceFromRouteKm: 0,
  routeKm: 190,
  source: 'tomtom',
};

async function plan(options: Partial<typeof DEFAULT_TRIP_OPTIONS>) {
  const app = createApiApp(() => ({}), offlineProviders([charger]));
  const res = await app.request('/api/route/plan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      origin: { lat: 47, lng: 15 },
      destination: { lat: 47, lng: 20 },
      vehicle: DEFAULT_VEHICLES[0],
      options: { ...DEFAULT_TRIP_OPTIONS, ...options },
    }),
  });
  return { status: res.status, body: (await res.json()) as RoutePlanResponse };
}

describe('places without a road between them', () => {
  const planWith = async (response: () => Response) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response()),
    );
    const app = createApiApp(() => ({}), offlineProviders([charger]));
    return app.request('/api/route/plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: { lat: 47, lng: 15 },
        destination: { lat: 64.1, lng: -21.9 },
        vehicle: DEFAULT_VEHICLES[0],
        options: DEFAULT_TRIP_OPTIONS,
      }),
    });
  };

  it('answers 422 with a clear message instead of a server error', async () => {
    const res = await planWith(() => Response.json({ code: 'NoRoute' }, { status: 400 }));
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: 'Keine befahrbare Route gefunden.' });
  });

  it('still reports other routing errors as errors', async () => {
    const res = await planWith(() => Response.json({ code: 'InvalidQuery' }, { status: 400 }));
    expect(res.status).toBeGreaterThanOrEqual(500);
  });
});

describe('OSRM server without exclude support', () => {
  const stubPublicOsrm = () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (input: string) => {
      urls.push(input);
      return input.includes('exclude=')
        ? Response.json(
            { code: 'InvalidValue', message: 'Exclude flag combination is not supported' },
            { status: 400 },
          )
        : osrmResponse(input);
    });
    return urls;
  };

  it('plans without exclude and warns once, also after rerouting through chargers', async () => {
    const urls = stubPublicOsrm();
    const { status, body } = await plan({
      avoid: { tolls: true, highways: false, ferriesAndCarTrains: true, borders: false },
    });
    expect(status).toBe(200);
    expect(body.reroutedThroughChargers).toBe(true);
    const warnings = body.warnings.filter((w) => w.includes('OSRM'));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('Mautstraßen');
    expect(warnings[0]).toContain('Fähren');
    expect(warnings[0]).not.toContain('Autobahnen');
    // Tolls were not avoided, so the driver still needs to hear about the vignette.
    expect(body.tollAdvisories?.map((a) => a.id)).toContain('at-vignette');
    expect(urls.filter((u) => u.includes('exclude=toll,ferry'))).toHaveLength(2);
  });

  it('names the scenic wish', async () => {
    stubPublicOsrm();
    const { status, body } = await plan({ routeOptimizationGoal: 'scenic' });
    expect(status).toBe(200);
    expect(body.warnings.join()).toContain('Scenic');
  });

  it('keeps exclude on a server that supports it', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (input: string) => {
      urls.push(input);
      return osrmResponse(input);
    });
    const { body } = await plan({
      avoid: { tolls: true, highways: false, ferriesAndCarTrains: false, borders: false },
    });
    expect(urls.every((u) => u.includes('exclude=toll'))).toBe(true);
    expect(body.warnings.join()).not.toContain('OSRM');
  });
});

describe('weather along a trip with stops', () => {
  it('asks for the forecast after charging and overnight stops', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => osrmResponse(String(url))),
    );
    const providers = offlineProviders([charger]);
    const weather = vi.fn<NonNullable<typeof providers.enrichRouteWithElevationAndWeather>>(
      async (points, options, pauses, timing) => {
        const enriched = await providers.enrichRouteWithElevationAndWeather!(
          points,
          options,
          pauses,
          timing,
        );
        return { ...enriched, weather: { ...enriched.weather, source: 'open-meteo' } };
      },
    );
    const app = createApiApp(() => ({}), {
      ...providers,
      enrichRouteWithElevationAndWeather: weather,
    });
    const res = await app.request('/api/route/plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        origin: { lat: 47, lng: 15 },
        waypoints: [{ lat: 47, lng: 16, label: 'Hotel', departureSocPct: 80 }],
        destination: { lat: 47, lng: 20 },
        vehicle: DEFAULT_VEHICLES[0],
        options: { ...DEFAULT_TRIP_OPTIONS, departureTimeIso: '2026-12-26T18:00:00.000Z' },
      }),
    });
    const plan = (await res.json()) as RoutePlanResponse;
    expect(plan.chargingStops).toHaveLength(1);
    expect(weather.mock.calls[0][2]).toEqual([
      { km: expect.any(Number), minutes: 'overnight', lng: 16 },
    ]);
    const [overnight, charging] = weather.mock.calls.at(-1)![2]!;
    expect(overnight.minutes).toBe('overnight');
    expect(charging.minutes).toBeGreaterThan(5);
    expect(charging.km).toBeGreaterThan(overnight.km);
    expect(plan.schedule?.stops.map(({ kind, index }) => [kind, index])).toEqual([
      ['overnight', 0],
      ['charging', 0],
    ]);
    const [hotel, station] = plan.schedule!.stops;
    expect(hotel.arrivalTimeIso).toMatch(/^2026-12-26T/);
    expect(hotel.departureTimeIso).toMatch(/^2026-12-27T06:56:00/); // 08:00 solar time at 16°E
    expect(station.arrivalTimeIso).toMatch(/^2026-12-27T/);
    expect(Date.parse(station.departureTimeIso) - Date.parse(station.arrivalTimeIso)).toBeCloseTo(
      (plan.chargingStops[0].chargeTimeMin + plan.chargingStops[0].overheadTimeMin) * 60_000,
    );
    expect(plan.schedule?.arrivalTimeIso).toMatch(/^2026-12-27T/);
    expect(plan.schedule!.elapsedTimeMin).toBeCloseTo(
      plan.summary.totalTripTimeMin + plan.schedule!.overnightTimeMin,
      0,
    );
    const forecastTiming = weather.mock.calls.at(-1)![3]!;
    expect(new Date(forecastTiming.departureTimeMs).toISOString()).toBe(
      plan.schedule?.departureTimeIso,
    );
    const hour = (timeMs: number) => Math.round(timeMs / 3_600_000);
    expect(hour(forecastTiming.pointArrivalTimesMs.at(-1)!)).toBe(
      hour(Date.parse(plan.schedule!.arrivalTimeIso)),
    );
  });
});
