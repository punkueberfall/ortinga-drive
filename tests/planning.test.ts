import { describe, expect, it, vi } from 'vitest';
import { createApiApp } from '../server/app';
import { DEFAULT_TRIP_OPTIONS } from '../src/lib/storage';
import { DEFAULT_VEHICLES } from '../shared/vehicles';
import { activeRoutePlanningContext } from '../shared/activeRoute';
import type {
  ActiveCarRoute,
  ActiveRoutePlanningContext,
  RoutePlanResponse,
} from '../shared/types';
import { routeStatus } from '../shared/journey';
import { calculateRawRoute } from '../server/services/routing';

const road = (lat: number) => ({
  provider: 'osrm' as const,
  warnings: [] as string[],
  trafficDelayMin: 0,
  totalDistanceKm: 330,
  travelTimeMin: 180,
  geometry: [
    [15, lat],
    [19, lat],
  ] as [number, number][],
  sampledPoints: Array.from({ length: 67 }, (_, i) => ({
    distanceKm: i * 5,
    speedKmh: 110,
    lat,
    lng: 15 + i / 15,
    elevationM: 300,
    tempC: 20,
    headwindKmh: 0,
    precipitationMm: 0,
  })),
});
vi.mock('../server/services/routing', () => ({
  calculateRouteAlternatives: async () => [road(47), road(48)],
  calculateRawRoute: vi.fn(async (points: { lat: number }[]) => road(points[1].lat)),
}));
vi.mock('../server/services/weatherElevation', () => ({
  enrichRouteWithElevationAndWeather: async (samples: unknown[]) => ({
    samples,
    warnings: [],
    weather: { source: 'manual', avgTempC: 20, avgHeadwindKmh: 0 },
  }),
}));
vi.mock('../server/services/amenities', () => ({ enrichStopsWithNearbyAmenities: async () => {} }));
vi.mock('../server/services/chargers', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../server/services/chargers')>();
  return {
    ...actual,
    enrichStopsWithTomTomAvailability: async () => {},
    supplementCorridorChargers: async () => ({
      provider: 'none',
      warnings: [],
      chargers: [],
      partial: false,
      uncoveredIntervals: [],
    }),
    findCorridorChargers: async ([point]: { lat: number }[]) => ({
      provider: 'tomtom',
      warnings: [],
      partial: false,
      uncoveredIntervals: [],
      chargers: ['excluded', 'chosen'].map((id, i) => ({
        id,
        name: id,
        lat: point.lat,
        lng: 17 + i / 15,
        routeKm: 150 + 5 * i,
        distanceFromRouteKm: 0,
        operator: 'IONITY',
        networkId: 'ionity',
        maxPowerKw: 350,
        stallCount: 8,
        connectorTypes: ['CCS'],
        source: 'tomtom',
      })),
    }),
  };
});

const app = createApiApp(() => ({}));
async function plan(lockedChargerIds: string[]) {
  const res = await app.request('/api/route/plan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      origin: { lat: 47, lng: 15 },
      destination: { lat: 47, lng: 19 },
      vehicle: DEFAULT_VEHICLES[0],
      options: DEFAULT_TRIP_OPTIONS,
      excludedChargerIds: ['excluded'],
      lockedChargerIds,
      includeAlternatives: true,
    }),
  });
  expect(res.status).toBe(200);
  return (await res.json()) as RoutePlanResponse;
}

describe('Route planning API with simulated providers', () => {
  it('reroutes every candidate and obeys the same charger rules', async () => {
    const result = await plan(['chosen']);
    expect(result.alternatives).toHaveLength(1);
    expect(calculateRawRoute).toHaveBeenCalledTimes(2);
    for (const [i, r] of [result, ...result.alternatives!].entries()) {
      expect(r.chargingStops.map((s) => s.station.id)).toEqual(['chosen']);
      expect(r.corridorChargers[0].lat).toBe(47 + i);
      expect(r.reroutedThroughChargers).toBe(true);
      expect(routeStatus(r, DEFAULT_TRIP_OPTIONS, ['chosen'])).toBe('ready');
    }
  });
  it('keeps an unverified route out of navigation when the detour service fails', async () => {
    vi.mocked(calculateRawRoute).mockRejectedValue(new Error('offline'));
    const result = await plan([]);
    expect(result.chargingStops.map((s) => s.station.id)).toEqual(['chosen']);
    expect(routeStatus(result, DEFAULT_TRIP_OPTIONS)).toBe('incomplete');
    expect(result.alternatives).toBeUndefined();
  });
});

const request = () =>
  new Request('http://localhost/api/route/plan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      origin: { lat: 47, lng: 15 },
      destination: { lat: 47, lng: 19 },
      vehicle: DEFAULT_VEHICLES[0],
      options: DEFAULT_TRIP_OPTIONS,
    }),
  });

it('distinguishes no route from unexpected provider failures', async () => {
  const missing = createApiApp(() => ({}), { calculateRouteAlternatives: async () => [] });
  expect((await missing.request(request())).status).toBe(422);
  const failure = createApiApp(() => ({}), {
    calculateRouteAlternatives: async () => {
      throw new Error('simulated internal error');
    },
  });
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const response = await failure.request(request());
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain('simulated internal error');
    expect(log).toHaveBeenCalledOnce();
  } finally {
    log.mockRestore();
  }
});

it('isolates custom providers from warmed caches and tolerates missing amenities', async () => {
  const weather = vi.fn(async () => {
    throw new Error('weather unavailable');
  });
  const offline = createApiApp(() => ({}), { enrichRouteWithElevationAndWeather: weather });
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    expect((await offline.request(request())).status).toBe(500);
    expect(weather).toHaveBeenCalled();
  } finally {
    log.mockRestore();
  }
  const partial = createApiApp(() => ({}), {
    enrichStopsWithNearbyAmenities: async () => {
      throw new Error('offline');
    },
  });
  const response = await partial.request(request());
  expect(response.status).toBe(200);
  expect(((await response.json()) as RoutePlanResponse).warnings).toContain(
    'Ausstattung der Ladestationen konnte nicht geladen werden.',
  );
});

describe('POST /api/active-route/replan for Android Auto', () => {
  const defaultContext = activeRoutePlanningContext({
    vehicle: DEFAULT_VEHICLES[0],
    options: DEFAULT_TRIP_OPTIONS,
  });
  async function seedCar(planningContext: ActiveRoutePlanningContext | null = defaultContext) {
    vi.mocked(calculateRawRoute).mockImplementation(async (points: { lat: number }[]) =>
      road(points[1].lat),
    );
    const kvStore = new Map<string, string>();
    const kv = {
      get: async (key: string) => kvStore.get(key) ?? null,
      put: async (key: string, value: string) => {
        kvStore.set(key, value);
      },
      delete: async (key: string) => {
        kvStore.delete(key);
      },
    };
    const kvApp = createApiApp(() => ({ TELEMETRY_KV: kv }));

    // Seed an active route in KV with destination coordinates
    const seedRes = await kvApp.request('/api/active-route', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        planningContext: planningContext ?? undefined,
        originLabel: 'Graz',
        destinationLabel: 'Wien',
        destinationLat: 47,
        destinationLng: 19,
        totalDistanceKm: 330,
        etaMinutes: 200,
        startSocPct: 80,
        arrivalSocPct: 20,
        currentRoad: 'A2',
      }),
    });
    expect(seedRes.status).toBe(200);

    const readBack = async () => {
      const res = await kvApp.request('/api/active-route');
      expect(res.status).toBe(200);
      return ((await res.json()) as { route: ActiveCarRoute }).route;
    };
    const replan = (currentSocPct: number, signal?: AbortSignal) =>
      kvApp.request('/api/active-route/replan', {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lat: 47, lng: 15, currentSocPct, batteryTempC: 12 }),
      });
    return { kvApp, kv, readBack, replan };
  }

  it.each([
    [5, 'unreachable'],
    [55, 'reserve'],
    [70, 'incomplete'],
  ] as const)(
    'rejects a %s%% start when the result is %s and preserves the stored route',
    async (soc, status) => {
      const { readBack, replan } = await seedCar();
      const previous = await readBack();
      if (status === 'incomplete')
        vi.mocked(calculateRawRoute).mockRejectedValue(new Error('offline'));
      const res = await replan(soc);
      expect(res.status).toBe(422);
      const data = await res.json();
      expect(data).toMatchObject({ ok: false, status, persistedToKv: false });
      expect(data).not.toHaveProperty('route');
      expect(await readBack()).toEqual(previous);
    },
  );

  it.each(['changed selection', 'unreadable profile'])(
    'replans with the original non-default EV and its settings after a %s',
    async (profileState) => {
      const context = activeRoutePlanningContext({
        vehicle: { ...DEFAULT_VEHICLES[2], imageUrl: 'data:image/webp;base64,private' },
        options: {
          ...DEFAULT_TRIP_OPTIONS,
          avoid: { ...DEFAULT_TRIP_OPTIONS.avoid, tolls: true },
          cargoMode: 'roof_box',
          extraWeightKg: 155,
          batteryPreconditioning: false,
        },
        excludedChargerIds: ['excluded'],
      });
      const { kv, readBack, replan } = await seedCar(context);
      const originalGet = kv.get;
      vi.spyOn(kv, 'get').mockImplementation(async (key) => {
        if (key !== 'user_profile_sync_v1') return originalGet(key);
        if (profileState === 'unreadable profile') throw new Error('KV down');
        return JSON.stringify({
          activeVehicleId: DEFAULT_VEHICLES[0].id,
          vehicles: DEFAULT_VEHICLES,
          options: DEFAULT_TRIP_OPTIONS,
        });
      });
      const response = await replan(70);
      expect(response.status).toBe(200);
      const { route } = await response.json();
      expect(route.planningContext).toMatchObject({
        vehicle: {
          id: DEFAULT_VEHICLES[2].id,
          batteryUsableKwh: 77,
          chargingCurve: DEFAULT_VEHICLES[2].chargingCurve,
        },
        options: {
          startSocPct: 70,
          avoid: { tolls: true },
          cargoMode: 'roof_box',
          extraWeightKg: 155,
          batteryPreconditioning: false,
        },
        excludedChargerIds: ['excluded'],
      });
      expect(route.planningContext.vehicle).not.toHaveProperty('imageUrl');
      expect(await readBack()).toEqual(route);
    },
  );

  it('preserves an unidentified legacy route even if the current profile has a valid vehicle', async () => {
    const { kv, readBack, replan } = await seedCar(null);
    await kv.put(
      'user_profile_sync_v1',
      JSON.stringify({ activeVehicleId: DEFAULT_VEHICLES[0].id, vehicles: DEFAULT_VEHICLES }),
    );
    const previous = await readBack();
    const response = await replan(70);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      ok: false,
      status: 'vehicle_unavailable',
      persistedToKv: false,
    });
    expect(await readBack()).toEqual(previous);
  });

  it('rejects a replan completed after a newer handoff (#135)', async () => {
    const { kvApp, readBack, replan } = await seedCar();
    const before = await readBack();
    let release!: () => void;
    let entered!: () => void;
    const waiting = new Promise<void>((r) => {
      entered = r;
    });
    const pause = new Promise<void>((r) => {
      release = r;
    });
    vi.mocked(calculateRawRoute).mockImplementationOnce(async () => {
      entered();
      await pause;
      return road(47);
    });
    const slow = replan(70);
    await waiting;
    const newer = await kvApp.request('/api/active-route', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...before, destinationLabel: 'New trip' }),
    });
    release();
    expect(newer.status).toBe(200);
    const result = await slow;
    expect(result.status).toBe(409);
    expect(await result.json()).toMatchObject({ status: 'route_changed', persistedToKv: false });
    expect((await readBack()).destinationLabel).toBe('New trip');
  });

  it('discards a late ready route after a request timeout', async () => {
    const { readBack, replan } = await seedCar();
    const previous = await readBack();
    const controller = new AbortController();
    vi.mocked(calculateRawRoute).mockImplementationOnce(async () => {
      controller.abort(new DOMException('timeout', 'TimeoutError'));
      return road(47);
    });
    const res = await replan(70, controller.signal);
    expect(res.status).toBe(504);
    expect(await res.json()).toMatchObject({ ok: false, persistedToKv: false });
    expect(await readBack()).toEqual(previous);
  });

  it('does not report success when the active route cannot be saved', async () => {
    const { kv, readBack, replan } = await seedCar();
    const previous = await readBack();
    vi.spyOn(kv, 'put').mockRejectedValue(new Error('KV down'));
    const res = await replan(70);
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ ok: false, persistedToKv: false });
    expect(await readBack()).toEqual(previous);
  });

  it('validates input and replans from live GPS + SoC using stored KV destination', async () => {
    const { kvApp, readBack, replan } = await seedCar();
    // Rejects invalid coordinates / missing destination
    const bad = await kvApp.request('/api/active-route/replan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lat: 999, lng: 15, currentSocPct: 50 }),
    });
    expect(bad.status).toBe(400);

    const res = await replan(70);
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      ok: boolean;
      status: string;
      persistedToKv: boolean;
      route: {
        destinationLabel: string;
        destinationLat?: number;
        destinationLng?: number;
        startSocPct: number;
        nextChargerName: string | null;
        nextChargerDepartureSocPct?: number | null;
        expectedSocProfile?: Array<{ km: number; socPct: number }>;
      };
    };
    expect(data.ok).toBe(true);
    expect(data.status).toBe('ready');
    expect(data.persistedToKv).toBe(true);
    expect(data.route.destinationLabel).toBe('Wien');
    expect(data.route.destinationLat).toBe(47);
    expect(data.route.destinationLng).toBe(19);
    expect(data.route.startSocPct).toBe(70);
    expect(data.route.nextChargerName).toBeTruthy();
    expect(data.route.nextChargerDepartureSocPct).toBeGreaterThan(20);
    expect(data.route.expectedSocProfile?.length).toBeGreaterThan(1);

    // Persisted back to KV so GET /api/active-route sees the replanned route
    expect((await readBack()).startSocPct).toBe(70);
  });
});
