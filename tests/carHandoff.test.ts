import { describe, expect, it, vi } from 'vitest';
import { createApiApp } from '../server/app';
import { activeRoutePlanningContext, buildActiveCarRoute } from '../shared/activeRoute';
import { optimizeChargingStops } from '../shared/optimizer';
import { expectedSoc } from '../shared/tracking';
import { DEFAULT_VEHICLES } from '../shared/vehicles';
import type { LatLng, RoutePlanResponse } from '../shared/types';
import { DEFAULT_TRIP_OPTIONS } from '../src/lib/storage';
import { syntheticChargers, syntheticSamples } from './support/syntheticRoute';

const options = { ...DEFAULT_TRIP_OPTIONS, startSocPct: 90 };

/** Outbound east along 47°N and back again on the same road, turning at `km / 2`. */
function roundTripPlan(km: number): RoutePlanResponse {
  const samples = syntheticSamples(km).map((s) => ({
    ...s,
    lng: 15 + Math.min(s.distanceKm, km - s.distanceKm) / 76,
  }));
  const opt = optimizeChargingStops(samples, syntheticChargers(km), DEFAULT_VEHICLES[0], options);
  return {
    origin: { lat: 47, lng: 15, label: 'Wien, AT' },
    destination: { lat: 47, lng: 15 + km / 2 / 76, label: 'Graz, AT' },
    waypoints: [],
    roundTrip: true,
    planningContext: activeRoutePlanningContext({ vehicle: DEFAULT_VEHICLES[0], options }),
    geometry: samples.map((s) => [s.lng, s.lat]),
    profile: opt.profile,
    chargingStops: opt.chargingStops,
    summary: {
      totalDistanceKm: km,
      totalTripTimeMin: 300,
      startSocPct: 90,
      arrivalSocPct: opt.arrivalSocPct,
    },
  } as unknown as RoutePlanResponse;
}

describe('car handoff', () => {
  const plan = roundTripPlan(500);
  const route = buildActiveCarRoute(plan, options);

  it('sends the turning point and every charging stop', () => {
    expect(plan.chargingStops.length).toBeGreaterThan(1);
    expect(route.chargingStops).toHaveLength(plan.chargingStops.length);
    expect(route.nextChargerName).toBe(plan.chargingStops[0].station.name);
    expect(route.waypoints).toHaveLength(1);
    expect(route.waypoints![0]).toMatchObject({ label: 'Graz, AT' });
    expect(route.waypoints![0].km).toBeCloseTo(250, -1);
    expect(route.path!.length).toBeLessThanOrEqual(201);
    expect(route.path!.at(-1)![2]).toBeCloseTo(500, 0);
  });

  it('lets a car that is exactly on plan see no drift, also around charging stops', () => {
    // Same interpolation as CarDynamicPlanner.interpolateExpectedSoc in the Android app.
    const points = route.expectedSocProfile!;
    const carExpects = (km: number) => {
      const i = points.findIndex((b, n) => n > 0 && km <= b.km && b.km > points[n - 1].km);
      const [a, b] = [points[i - 1], points[i]];
      return a.socPct + ((km - a.km) / (b.km - a.km)) * (b.socPct - a.socPct);
    };
    const drift = Array.from({ length: 500 }, (_, km) =>
      Math.abs(expectedSoc(plan.profile, km + 0.5)! - carExpects(km + 0.5)),
    );
    expect(Math.max(...drift)).toBeLessThan(3);
  });

  describe('replan from the car', () => {
    async function replan(body: Record<string, unknown>, stored: object = route) {
      const store = new Map<string, string>();
      const calculateRouteAlternatives = vi.fn(async (_points: LatLng[]) => []);
      const app = createApiApp(
        () => ({
          TELEMETRY_KV: {
            get: async (key: string) => store.get(key) ?? null,
            put: async (key: string, value: string) => void store.set(key, value),
          },
        }),
        { calculateRouteAlternatives },
      );
      const send = (method: string, path: string, data: object) =>
        app.request(path, {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
        });
      await send('PUT', '/api/active-route', stored);
      await send('POST', '/api/active-route/replan', { currentSocPct: 70, ...body });
      return calculateRouteAlternatives.mock.calls[0][0].map((p) => Number(p.lng.toFixed(2)));
    }
    const at = (km: number) => ({ lat: 47, lng: 15 + km / 76 });
    const turn = Number((15 + 250 / 76).toFixed(2));

    it('still drives to the turning point before it and home after it', async () => {
      expect(await replan({ ...at(25), drivenKm: 25 })).toEqual([15.33, turn, 15]);
      expect(await replan({ ...at(25), drivenKm: 475 })).toEqual([15.33, 15]);
    });

    it('locates app versions that do not send the driven distance', async () => {
      expect(await replan(at(100))).toEqual([16.32, turn, 15]);
    });

    it('still accepts routes stored before waypoints were sent', async () => {
      const { waypoints: _w, chargingStops: _c, path: _p, ...old } = route;
      expect(await replan({ ...at(25), drivenKm: 25 }, old)).toEqual([15.33, 15]);
    });
  });
});

it('includes an overnight stay once on a round trip and preserves legacy travel times', () => {
  const plan = roundTripPlan(500);
  expect(buildActiveCarRoute(plan, options).etaMinutes).toBe(300);
  plan.waypoints = [{ label: 'Hotel', lat: 47, lng: 16, departureSocPct: 90 }];
  plan.schedule = {
    departureTimeIso: '2026-12-27T18:00:00Z',
    arrivalTimeIso: '2026-12-28T11:00:00Z',
    overnightTimeMin: 720,
    elapsedTimeMin: 1020,
    stops: [
      {
        kind: 'overnight',
        index: 0,
        arrivalTimeIso: '2026-12-27T20:00:00Z',
        departureTimeIso: '2026-12-28T08:00:00Z',
      },
    ],
  };
  const route = buildActiveCarRoute(plan, options);
  expect(route.etaMinutes).toBe(1020);
  expect(route.waypoints?.map((w) => w.overnightMinutes)).toEqual([720, undefined, undefined]);
  expect(route.waypoints?.[0].resumeAtMs).toBe(Date.parse('2026-12-28T08:00:00Z'));
});
