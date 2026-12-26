import { describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import { optimizeChargingStops, replanStopsOnRoute } from '../shared/optimizer.js';
import { DEFAULT_VEHICLES } from '../shared/vehicles.js';
import { DEFAULT_TRIP_OPTIONS } from '../src/lib/storage.js';
import type { ChargerStation, PlannedChargingStop } from '../shared/types.js';
import { validateRoutePlanRequest } from '../server/validation.js';
import { clearRateLimitBuckets, rateLimitByIp } from '../server/middleware/rateLimit.js';
import { recordAndEnrichStationHealth } from '../server/services/stationHealth.js';
import { buildEffectivePlanRequest } from '../src/lib/planning.js';
import type { TelemetryKVLike } from '../server/services/liveSoc.js';
import { syntheticSamples } from './support/syntheticRoute.js';

function makeCharger(
  overrides: Partial<ChargerStation> & { id: string; routeKm: number },
): ChargerStation {
  return {
    name: overrides.id,
    operator: 'TestOp',
    networkId: 'ionity',
    lat: 47.0 + overrides.routeKm * 0.009,
    lng: 15.4,
    maxPowerKw: 150,
    connectorTypes: ['CCS'],
    stallCount: 6,
    distanceFromRouteKm: 0.3,
    source: 'tomtom',
    ...overrides,
  };
}

function makeMemoryKv(): TelemetryKVLike {
  const store = new Map<string, string>();
  return {
    async get(key) {
      return store.get(key) ?? null;
    },
    async put(key, value) {
      store.set(key, value);
    },
  };
}

describe('Roadmap v2 features (#43-#46)', () => {
  const vehicle = DEFAULT_VEHICLES[0]; // VW ID.3 Neo Life (50 kWh)

  it('#43: resets SoC at overnight waypoints so multi-day legs succeed without unnecessary fast stops', () => {
    const samples = syntheticSamples(360, { speedKmh: 110, tempC: 15 });
    const options = {
      ...DEFAULT_TRIP_OPTIONS,
      startSocPct: 90,
      minDestinationSocPct: 15,
      minChargerArrivalSocPct: 10,
      allowSpeedAdjustment: false,
      maxHighwaySpeedKmh: 110,
    };

    // Without overnight reset and without fast chargers, 360 km exceeds 50 kWh ID.3 range
    const withoutReset = optimizeChargingStops(samples, [], vehicle, options);
    expect(withoutReset.reachableWithoutCharging).toBe(false);
    expect(withoutReset.arrivalSocPct).toBeLessThan(0);

    // With an overnight hotel charge to 100% at km 180, both 180 km legs are easily reachable!
    const withOvernight = optimizeChargingStops(
      samples,
      [],
      vehicle,
      options,
      [],
      [],
      [],
      [{ km: 180, label: 'Hotel Salzburg', departureSocPct: 100 }],
    );
    expect(withOvernight.reachableWithoutCharging).toBe(true);
    expect(withOvernight.chargingStops).toHaveLength(0);
    expect(withOvernight.arrivalSocPct).toBeGreaterThanOrEqual(options.minDestinationSocPct);
    const overnightMarkers = withOvernight.profile.filter(
      (pt) => pt.isChargingStop && pt.stopName === '🌙 Hotel Salzburg',
    );
    expect(overnightMarkers).toHaveLength(2);
    expect(overnightMarkers[1].socPct).toBe(100);

    // replanStopsOnRoute also preserves the overnight reset on re-routed geometry
    const replanned = replanStopsOnRoute(
      samples,
      [],
      vehicle,
      options,
      [],
      [{ km: 180, label: 'Hotel Salzburg', departureSocPct: 100 }],
    );
    expect(replanned.arrivalSocPct).toBeGreaterThanOrEqual(options.minDestinationSocPct);
  });

  it('#43: validates waypoint departureSocPct bounds strictly', () => {
    const base = {
      origin: { lat: 47.07, lng: 15.43 },
      destination: { lat: 48.2, lng: 16.37 },
      vehicle,
      options: DEFAULT_TRIP_OPTIONS,
    };
    expect(
      validateRoutePlanRequest({
        ...base,
        waypoints: [{ lat: 47.5, lng: 15.8, departureSocPct: 90 }],
      }),
    ).toBeNull();
    expect(
      validateRoutePlanRequest({
        ...base,
        waypoints: [{ lat: 47.5, lng: 15.8, departureSocPct: 5 }],
      }),
    ).toContain('Abfahrts-SoC');
    expect(
      validateRoutePlanRequest({
        ...base,
        waypoints: [{ lat: 47.5, lng: 15.8, departureSocPct: 120 }],
      }),
    ).toContain('Abfahrts-SoC');
  });

  it('#44: strictly prefers enabled wallet partner networks when preferWalletNetworksOnly is on, with safe fallback', () => {
    const samples = syntheticSamples(360, { speedKmh: 120, tempC: 15 });
    const options = {
      ...DEFAULT_TRIP_OPTIONS,
      startSocPct: 80,
      minDestinationSocPct: 15,
      minChargerArrivalSocPct: 10,
      allowSpeedAdjustment: false,
      preferWalletNetworksOnly: true,
      chargingCards: [
        {
          id: 'my-ionity',
          name: 'IONITY Pass',
          enabled: true,
          color: '#2563eb',
          partnerNetworkIds: ['ionity'],
          billingMode: 'kwh' as const,
          ownRateEur: 0.39,
        },
      ],
    };

    const chargers: ChargerStation[] = [
      makeCharger({ id: 'fast-other', networkId: 'enbw', routeKm: 155, maxPowerKw: 300 }),
      makeCharger({ id: 'wallet-ionity', networkId: 'ionity', routeKm: 162, maxPowerKw: 150 }),
    ];

    const strictPlan = optimizeChargingStops(samples, chargers, vehicle, options);
    expect(strictPlan.chargingStops.length).toBeGreaterThanOrEqual(1);
    expect(strictPlan.chargingStops.every((s) => s.station.networkId === 'ionity')).toBe(true);

    // Fallback when no wallet-partner charger exists on the route
    const fallbackPlan = optimizeChargingStops(samples, [chargers[0]], vehicle, options);
    expect(fallbackPlan.chargingStops.length).toBeGreaterThanOrEqual(1);
    expect(fallbackPlan.chargingStops[0].station.id).toBe('fast-other');
    expect(fallbackPlan.warnings.some((w) => w.includes('Nur meine Ladekarten'))).toBe(true);
  });

  it('#44: prefers pull-through trailer stalls when towing a caravan', () => {
    const samples = syntheticSamples(260, { speedKmh: 90, tempC: 15 });
    const options = {
      ...DEFAULT_TRIP_OPTIONS,
      startSocPct: 80,
      minDestinationSocPct: 15,
      minChargerArrivalSocPct: 10,
      allowSpeedAdjustment: false,
      cargoMode: 'caravan' as const,
      bikeRackMounted: false,
    };

    const chargers: ChargerStation[] = [
      makeCharger({
        id: 'standard-bay',
        networkId: 'ionity',
        routeKm: 130,
        maxPowerKw: 200,
        pullThrough: false,
      }),
      makeCharger({
        id: 'pull-through-hub',
        networkId: 'ionity',
        routeKm: 136,
        maxPowerKw: 200,
        pullThrough: true,
      }),
    ];

    const plan = optimizeChargingStops(samples, chargers, vehicle, options);
    expect(plan.chargingStops.length).toBeGreaterThanOrEqual(1);
    expect(plan.chargingStops[0].station.id).toBe('pull-through-hub');
  });

  it('#45: records anonymous KV occupancy snapshots and excludes broken-tagged stations', async () => {
    const kv = makeMemoryKv();
    const stop: PlannedChargingStop = {
      station: makeCharger({
        id: 'busy-hub-1',
        routeKm: 120,
        availability: { total: 4, available: 1, occupied: 3, outOfService: 0, unknown: 0 },
      }),
      arrivalSocPct: 20,
      departureSocPct: 80,
      energyAddedKwh: 30,
      chargeTimeMin: 22,
      overheadTimeMin: 3,
      avgChargePowerKw: 82,
      peakChargePowerKw: 120,
      distanceFromStartKm: 120,
      detourKm: 0.6,
      estimatedCostEur: 15,
      priceEurPerKwh: 0.5,
      alternatives: [],
    };

    // First snapshot stores history without yet flagging congestionRisk (< 2 samples)
    await recordAndEnrichStationHealth([stop], kv);
    expect(stop.station.congestionRisk).toBeUndefined();

    // Second snapshot (4/4 busy) surfaces rolling congestionRisk >= 75%
    stop.station.availability = {
      total: 4,
      available: 0,
      occupied: 3,
      outOfService: 1,
      unknown: 0,
    };
    await recordAndEnrichStationHealth([stop], kv);
    expect(stop.station.congestionRisk).toBeDefined();
    expect(stop.station.congestionRisk!.sampleCount).toBe(2);
    expect(stop.station.congestionRisk!.busyPct).toBeGreaterThanOrEqual(80);

    // User-reported broken station is automatically excluded in buildEffectivePlanRequest
    const built = buildEffectivePlanRequest({
      origin: { label: 'Graz', lat: 47.07, lng: 15.43 },
      destination: { label: 'Wien', lat: 48.2, lng: 16.37 },
      waypoints: [],
      vehicle,
      options: DEFAULT_TRIP_OPTIONS,
      calibrationHistory: [],
      stationNotes: [
        {
          stationId: 'broken-charger-99',
          name: 'Broken HPC',
          rating: 'note',
          healthStatus: 'broken',
          note: 'CCS plug offline',
          updatedAt: new Date().toISOString(),
        },
      ],
      lockedChargerIds: [],
      excludedChargerIds: [],
    });
    expect(built.payload?.excludedChargerIds).toContain('broken-charger-99');
  });

  it('#46: enforces per-IP token-bucket rate limiting when RATE_LIMIT_RPM is configured', async () => {
    clearRateLimitBuckets();
    let now = 1_000_000;
    const app = new Hono();
    app.use(
      '/api/route/*',
      rateLimitByIp(
        () => ({ RATE_LIMIT_RPM: '2' }),
        () => now,
      ),
    );
    app.get('/api/route/test', (c) => c.json({ ok: true }));

    // Burst for RPM=2 is 2 tokens: first 2 succeed, 3rd returns 429 with Retry-After
    const r1 = await app.request('/api/route/test', { headers: { 'cf-connecting-ip': '1.2.3.4' } });
    const r2 = await app.request('/api/route/test', { headers: { 'cf-connecting-ip': '1.2.3.4' } });
    const r3 = await app.request('/api/route/test', { headers: { 'cf-connecting-ip': '1.2.3.4' } });
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r3.status).toBe(429);
    expect(Number(r3.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);

    // Separate client IP has its own independent bucket
    const otherIp = await app.request('/api/route/test', {
      headers: { 'cf-connecting-ip': '5.6.7.8' },
    });
    expect(otherIp.status).toBe(200);

    // After 31 seconds at 2 RPM (>1 token refilled), original IP succeeds again
    now += 31_000;
    const r4 = await app.request('/api/route/test', { headers: { 'cf-connecting-ip': '1.2.3.4' } });
    expect(r4.status).toBe(200);

    // Unset RATE_LIMIT_RPM disables throttling completely
    const openApp = new Hono();
    openApp.use(
      '/api/route/*',
      rateLimitByIp(() => ({})),
    );
    openApp.get('/api/route/test', (c) => c.json({ ok: true }));
    for (let i = 0; i < 5; i++) {
      const res = await openApp.request('/api/route/test');
      expect(res.status).toBe(200);
    }
  });
});
