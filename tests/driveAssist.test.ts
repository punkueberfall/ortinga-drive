import { describe, expect, it } from 'vitest';
import {
  backupChargers,
  breakCharger,
  chargersOnRoute,
  comparisonKm,
  estimateSoc,
  evaluateDynamicReplan,
  skippedStop,
  upcomingChargers,
} from '../shared/dynamicDrive';
import { optimizeChargingStops } from '../shared/optimizer';
import { expectedSoc } from '../shared/tracking';
import type { ChargerStation, RoutePlanResponse } from '../shared/types';
import { DEFAULT_VEHICLES } from '../shared/vehicles';
import { DEFAULT_TRIP_OPTIONS } from '../src/lib/storage';
import { syntheticChargers, syntheticSamples } from './support/syntheticRoute';

const KM = 500;
const samples = syntheticSamples(KM);
const chargers = syntheticChargers(KM);
const opt = optimizeChargingStops(samples, chargers, DEFAULT_VEHICLES[0], {
  ...DEFAULT_TRIP_OPTIONS,
  startSocPct: 90,
});
const plan = {
  origin: { lat: 47, lng: 15, label: 'A' },
  destination: { lat: 47, lng: 15 + KM / 76, label: 'B' },
  waypoints: [],
  roundTrip: false,
  profile: opt.profile,
  chargingStops: opt.chargingStops,
  corridorChargers: chargers,
  summary: { totalDistanceKm: KM, startSocPct: 90, arrivalSocPct: opt.arrivalSocPct },
} as unknown as RoutePlanResponse;
const [first] = plan.chargingStops;
const stopKm = first.distanceFromStartKm;

describe('battery level without a live reading', () => {
  it('follows the plan and drops off the route', () => {
    expect(estimateSoc(plan, 50)).toBeCloseTo(expectedSoc(plan.profile, 50)!);
    expect(estimateSoc(plan, 50, 20)!).toBeLessThan(estimateSoc(plan, 50)! - 3);
  });

  it('lowers a typed value by the planned consumption', () => {
    const typed = { socPct: 80, km: 0 };
    const used = expectedSoc(plan.profile, 0)! - expectedSoc(plan.profile, 100)!;
    expect(used).toBeGreaterThan(20);
    expect(estimateSoc(plan, 100, 0, typed)).toBeCloseTo(80 - used);
  });

  it('forgets a typed value once a planned stop lies in between', () => {
    const typed = { socPct: 60, km: 10 };
    expect(estimateSoc(plan, stopKm + 10, 0, typed)).toBeCloseTo(
      expectedSoc(plan.profile, stopKm + 10)!,
    );
  });

  it('keeps a value typed at the charger after charging', () => {
    const typed = { socPct: first.departureSocPct - 9, km: stopKm - 0.5 };
    expect(estimateSoc(plan, stopKm + 10, 0, typed)).toBeCloseTo(
      expectedSoc(plan.profile, stopKm + 10)! - 9,
      0,
    );
  });
});

describe('charging differently than planned', () => {
  it('compares with the departure level once the car has charged', () => {
    const at = (soc: number) => expectedSoc(plan.profile, comparisonKm(plan, stopKm - 0.5, soc))!;
    expect(at(first.arrivalSocPct + 1)).toBeCloseTo(first.arrivalSocPct, 0);
    expect(at(first.departureSocPct - 6)).toBeCloseTo(first.departureSocPct, 0);
  });

  it('notices a planned stop that was passed without charging', () => {
    expect(skippedStop(plan, stopKm + 5, first.arrivalSocPct - 1)).toBe(first);
    expect(skippedStop(plan, stopKm + 5, first.departureSocPct - 2)).toBeUndefined();
    expect(skippedStop(plan, stopKm + 1, first.arrivalSocPct)).toBeUndefined();
    expect(skippedStop(plan, stopKm + 5)).toBeUndefined();
  });

  it('plans on without the skipped stop, but not again and again', () => {
    const input = {
      nowMs: 1_000_000,
      lastReplanMs: 0,
      autoReplanEnabled: true,
      pending: false,
      hasGps: true,
      offRoute: false,
      remainingKm: 200,
      actualSocPct: 15,
      expectedSocPct: 70,
      isCharging: false,
      nextStop: null,
      skippedStopId: first.station.id,
      kmToNextStop: null,
      nextStopFull: false,
      planArrivalSocPct: 20,
      hasPlannedStops: true,
      minChargerArrivalSocPct: 12,
      minDestinationSocPct: 15,
    };
    expect(evaluateDynamicReplan(input)).toMatchObject({ reason: 'stop_skipped' });
    expect(evaluateDynamicReplan({ ...input, lastReplanMs: 990_000 })).toEqual({ action: 'none' });
  });
});

describe('chargers ahead', () => {
  it('lists only chargers ahead, nearest first, with the current deviation', () => {
    const list = upcomingChargers(plan, chargers, 100, -5);
    expect(list[0].station.id).toBe('chg-120');
    expect(list[0].kmAhead).toBeCloseTo(20);
    expect(list[0].arrivalSocPct).toBeCloseTo(expectedSoc(plan.profile, 120)! - 5);
    expect(list.map((c) => c.kmAhead)).toEqual(list.map((c) => c.kmAhead).sort((a, b) => a - b));
    expect(list.filter((c) => c.planned)).toHaveLength(plan.chargingStops.length);
    expect(new Set(list.map((c) => c.station.id)).size).toBe(list.length);
  });

  it('places chargers on the final route, on a round trip on both legs', () => {
    // Out and back on one road; the final route is 40 km longer than the one searched.
    const geometry = [0, 50, 100, 150, 200, 150, 100, 50, 0].map((km) => [15 + km / 76, 47]);
    const round = {
      ...plan,
      roundTrip: true,
      destination: { lat: 47, lng: 15 + 200 / 76, label: 'B' },
      geometry,
      chargingStops: [],
      profile: geometry.map(([lng, lat], i) => ({ lat, lng, distanceKm: i * 55, socPct: 50 })),
      corridorChargers: [{ ...chargers[0], lng: 15 + 100 / 76, routeKm: 100 }],
      summary: { ...plan.summary, totalDistanceKm: 440 },
    } as unknown as RoutePlanResponse;
    expect(chargersOnRoute(round).map((c) => Math.round(c.routeKm))).toEqual([110, 330]);
  });

  it('leaves out excluded chargers', () => {
    expect(upcomingChargers(plan, chargers, 100, 0, ['chg-120'])[0].station.id).toBe('chg-160');
  });

  it('offers backups for a full stop only ahead and within reach', () => {
    const limits = { minArrivalSocPct: 12, maxDcPowerKw: 100 };
    const offers = (km: number, delta = 0, list = chargers) =>
      backupChargers(plan, upcomingChargers(plan, list, km, delta), first, km, delta, limits);
    const km = stopKm - 45;
    const found = offers(km);
    expect(found.length).toBeGreaterThan(0);
    for (const c of found) {
      expect(c.station.id).not.toBe(first.station.id);
      expect(c.kmAhead).toBeGreaterThan(0);
      expect(Math.abs(c.station.routeKm - stopKm)).toBeLessThanOrEqual(50);
      expect(c.arrivalSocPct).toBeGreaterThanOrEqual(12);
    }
    // Behind the full stop the battery lacks the charge the plan counts on.
    const behind = { ...chargers[0], id: 'behind', routeKm: stopKm + 10 };
    const [later] = backupChargers(plan, upcomingChargers(plan, [behind], km), first, km, 0, {
      ...limits,
      minArrivalSocPct: 0,
    });
    expect(later.arrivalSocPct).toBeLessThan(first.arrivalSocPct);
    expect(offers(km, -40)).toEqual([]);
  });

  it('keeps a charger the driver picked, even right ahead', () => {
    const near = { ...chargers[0], id: 'near', routeKm: 2, lng: 15 + 2 / 76 };
    const options = { ...DEFAULT_TRIP_OPTIONS, startSocPct: 30 };
    const planned = (locked: string[]) =>
      optimizeChargingStops(samples, [near, ...chargers], DEFAULT_VEHICLES[0], options, locked);
    expect(planned(['near']).chargingStops[0].station.id).toBe('near');
    expect(planned([]).chargingStops[0].station.id).not.toBe('near');
  });

  it('prefers a service area nearby for a break and respects the reserve', () => {
    const charger = (id: string, kmAhead: number, arrivalSocPct: number, name = 'Laden') => ({
      station: { id, name, operator: 'X', stallCount: 2 } as ChargerStation,
      kmAhead,
      arrivalSocPct,
      planned: false,
    });
    const near = charger('near', 5, 50);
    const rest = charger('rest', 25, 45, 'Raststation Nord');
    expect(breakCharger([charger('here', 1, 52), near, rest], 12)?.station.id).toBe('rest');
    expect(breakCharger([near, { ...rest, kmAhead: 60 }], 12)?.station.id).toBe('near');
    expect(breakCharger([charger('far', 90, 8)], 12)).toBeUndefined();
  });
});
