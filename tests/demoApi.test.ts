import { describe, expect, it } from 'vitest';
import { routeStatus } from '../shared/journey';
import type { RoutePlanRequest, RoutePlanResponse } from '../shared/types';
import { DEFAULT_VEHICLES } from '../shared/vehicles';
import { demoApiFetch } from '../src/lib/demoApi';
import { DEMO_CORRIDORS } from '../src/lib/demoCorridors';
import { DEFAULT_TRIP_OPTIONS } from '../src/lib/storage';

const ID3 = DEFAULT_VEHICLES[0];

function makeDemoReq(
  corridorIdx: number,
  overrides: Partial<RoutePlanRequest> = {},
): RoutePlanRequest {
  const c = DEMO_CORRIDORS[corridorIdx];
  return {
    origin: { label: c.origin.label, lat: c.origin.lat, lng: c.origin.lng },
    destination: { label: c.destination.label, lat: c.destination.lat, lng: c.destination.lng },
    vehicle: ID3,
    options: {
      ...DEFAULT_TRIP_OPTIONS,
      startSocPct: 85,
      minChargerArrivalSocPct: 12,
      minDestinationSocPct: 15,
      maxHighwaySpeedKmh: 120,
      minChargerPowerKw: 100,
    },
    includeAlternatives: true,
    ...overrides,
  };
}

describe('Client-side GitHub Pages browser demo engine (#166)', () => {
  it('plans all 4 curated EU corridors cleanly with real physics, ordered stops, and speed tradeoffs', async () => {
    for (let i = 0; i < DEMO_CORRIDORS.length; i++) {
      const req = makeDemoReq(i);
      const res = await demoApiFetch('/api/route/plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req),
      });
      expect(res.ok).toBe(true);
      const plan = (await res.json()) as RoutePlanResponse;

      expect(routeStatus(plan, req.options)).toBe('ready');
      expect(plan.summary.totalDistanceKm).toBeGreaterThanOrEqual(DEMO_CORRIDORS[i].roadDistanceKm);
      expect(plan.summary.totalDistanceKm).toBeLessThanOrEqual(
        DEMO_CORRIDORS[i].roadDistanceKm + 25,
      );
      expect(plan.summary.arrivalSocPct).toBeGreaterThanOrEqual(req.options.minDestinationSocPct);
      expect(plan.chargingStops.length).toBeGreaterThanOrEqual(1);
      expect(plan.speedOptions?.length).toBeGreaterThanOrEqual(2);
      expect(plan.profile.length).toBeGreaterThan(20);

      let prevKm = 0;
      for (const stop of plan.chargingStops) {
        expect(stop.distanceFromStartKm).toBeGreaterThan(prevKm);
        expect(stop.arrivalSocPct).toBeGreaterThanOrEqual(req.options.minChargerArrivalSocPct);
        prevKm = stop.distanceFromStartKm;
      }
    }
  });

  it('recomputes real energy consumption live when toggling bike rack or higher speed', async () => {
    const baseReq = makeDemoReq(1); // Munich -> Lake Garda (Brenner Pass)
    const bikeReq = makeDemoReq(1, {
      options: {
        ...baseReq.options,
        cargoMode: 'bike_rack',
        bikeRackMounted: true,
      },
    });

    const basePlan = (await (
      await demoApiFetch('/api/route/plan', { method: 'POST', body: JSON.stringify(baseReq) })
    ).json()) as RoutePlanResponse;
    const bikePlan = (await (
      await demoApiFetch('/api/route/plan', { method: 'POST', body: JSON.stringify(bikeReq) })
    ).json()) as RoutePlanResponse;

    expect(bikePlan.summary.totalEnergyConsumedKwh).toBeGreaterThan(
      basePlan.summary.totalEnergyConsumedKwh + 5,
    );
    expect(bikePlan.summary.avgConsumptionKwh100).toBeGreaterThan(
      basePlan.summary.avgConsumptionKwh100 + 1,
    );
  });

  it('supports reversed corridors, arbitrary custom map pins, geocode, reverse-geocode, and nearby chargers', async () => {
    const sienaToGraz = makeDemoReq(0, {
      origin: {
        label: DEMO_CORRIDORS[0].destination.label,
        lat: DEMO_CORRIDORS[0].destination.lat,
        lng: DEMO_CORRIDORS[0].destination.lng,
      },
      destination: {
        label: DEMO_CORRIDORS[0].origin.label,
        lat: DEMO_CORRIDORS[0].origin.lat,
        lng: DEMO_CORRIDORS[0].origin.lng,
      },
    });
    const revPlan = (await (
      await demoApiFetch('/api/route/plan', { method: 'POST', body: JSON.stringify(sienaToGraz) })
    ).json()) as RoutePlanResponse;
    expect(routeStatus(revPlan, sienaToGraz.options)).toBe('ready');
    expect(revPlan.summary.totalDistanceKm).toBeGreaterThanOrEqual(741);
    expect(revPlan.summary.totalDistanceKm).toBeLessThanOrEqual(766);

    // Custom route between two non-preset cities (Berlin -> Munich)
    const customReq = makeDemoReq(0, {
      origin: { label: 'Berlin', lat: 52.52, lng: 13.405 },
      destination: { label: 'München', lat: 48.1351, lng: 11.582 },
    });
    const customPlan = (await (
      await demoApiFetch('/api/route/plan', { method: 'POST', body: JSON.stringify(customReq) })
    ).json()) as RoutePlanResponse;
    expect(routeStatus(customPlan, customReq.options)).toBe('ready');
    expect(customPlan.summary.totalDistanceKm).toBeGreaterThan(500);

    // Geocode & reverse-geocode & destination chargers & health
    const geo = (await (await demoApiFetch('/api/geocode?q=toskana')).json()) as {
      results: Array<{ label: string }>;
    };
    expect(geo.results.some((r) => r.label === 'Siena')).toBe(true);

    const revGeo = (await (
      await demoApiFetch('/api/reverse-geocode?lat=47.0707&lng=15.4395')
    ).json()) as { label: string };
    expect(revGeo.label).toBe('Graz');

    const nearby = (await (
      await demoApiFetch('/api/chargers/nearby', {
        method: 'POST',
        body: JSON.stringify({ lat: 43.3188, lng: 11.3308 }),
      })
    ).json()) as { stations: Array<{ name: string }> };
    expect(nearby.stations.length).toBeGreaterThanOrEqual(2);

    const health = (await (await demoApiFetch('/api/health')).json()) as {
      ok: boolean;
      mode: string;
      kvEnabled: boolean;
    };
    expect(health).toMatchObject({ ok: true, mode: 'demo', kvEnabled: false });
  });
});
