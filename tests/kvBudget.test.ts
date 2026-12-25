import { afterEach, describe, expect, it, vi } from 'vitest';
import { planTrip } from '../server/planning/plan';
import { defaultProviders, type PlanningProviders } from '../server/planning/providers';
import { findCorridorChargers } from '../server/services/chargers';
import { getLatestWebhookTelemetry, saveWebhookTelemetry } from '../server/services/liveSoc';
import { DEFAULT_VEHICLES } from '../shared/vehicles';
import { DEFAULT_TRIP_OPTIONS } from '../src/lib/storage';
import { offlineProviders } from './support/offlineProviders';

function fakeKv() {
  const store = new Map<string, string>();
  return {
    store,
    get: vi.fn(async (key: string) => store.get(key) ?? null),
    put: vi.fn(async (key: string, value: string) => void store.set(key, value)),
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('Cloudflare KV write budget', () => {
  it('writes telemetry once a minute, but at once on a charging or clear SoC change', async () => {
    const kv = fakeKv();
    const push = (second: number, socPct: number, isCharging = false) =>
      saveWebhookTelemetry(
        {
          socPct,
          isCharging,
          updatedAt: new Date(Date.UTC(2030, 0, 1, 0, 0, second)).toISOString(),
          source: 'test',
        },
        kv,
      );
    const writes = () => kv.put.mock.calls.length;

    await push(0, 80);
    await push(20, 79);
    await push(40, 79);
    expect(writes()).toBe(1);
    // Not written yet, but served from memory in this isolate.
    expect((await getLatestWebhookTelemetry(kv))?.socPct).toBe(79);
    await push(41, 78);
    expect(writes()).toBe(2);
    await push(42, 78, true);
    expect(writes()).toBe(3);
    await push(101, 78, true);
    expect(writes()).toBe(3);
    await push(102, 78, true);
    expect(writes()).toBe(4);

    // Another isolate wrote something newer: that one counts.
    kv.store.set(
      'latest_vehicle_telemetry_v1',
      JSON.stringify({ socPct: 55, updatedAt: '2030-01-01T01:00:00.000Z', source: 'other' }),
    );
    expect((await getLatestWebhookTelemetry(kv))?.socPct).toBe(55);
  });

  it('keeps the short-lived route caches out of KV', async () => {
    const kv = fakeKv();
    vi.stubGlobal('fetch', async () =>
      Response.json({
        results: [
          {
            id: 'x',
            poi: { name: 'IONITY Test' },
            position: { lat: 47, lon: 15.2 },
            chargingPark: {
              connectors: [{ connectorType: 'IEC62196Type2CCS', ratedPowerKW: 350 }],
            },
          },
        ],
      }),
    );
    const providers = {
      ...defaultProviders(),
      ...offlineProviders(),
      findCorridorChargers,
      calculateRouteAlternatives: async () => [
        {
          provider: 'osrm' as const,
          geometry: [
            [15, 47],
            [15.5, 47],
          ] as Array<[number, number]>,
          sampledPoints: [
            { lat: 47, lng: 15, distanceKm: 0, speedKmh: 90 },
            { lat: 47, lng: 15.5, distanceKm: 38, speedKmh: 90 },
          ],
          totalDistanceKm: 38,
          travelTimeMin: 25,
          trafficDelayMin: 0,
          warnings: [],
        },
      ],
    } as PlanningProviders;
    const res = await planTrip(
      {
        origin: { lat: 47, lng: 15 },
        destination: { lat: 47, lng: 15.5 },
        vehicle: DEFAULT_VEHICLES[0],
        options: DEFAULT_TRIP_OPTIONS,
        tomtomApiKey: 'budget-key',
      },
      { TELEMETRY_KV: kv },
      providers,
    );
    expect(res.corridorChargers).toHaveLength(1);
    expect(kv.put).not.toHaveBeenCalled();
  });
});
