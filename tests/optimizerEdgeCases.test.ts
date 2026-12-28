import { describe, expect, it } from 'vitest';
import {
  evaluateRouteSegments,
  MIN_CHARGE_TARGET_SOC_PCT,
  optimizeChargingStops,
  replanStopsOnRoute,
} from '../shared/optimizer';
import { DEFAULT_VEHICLES } from '../shared/vehicles';
import { DEFAULT_TRIP_OPTIONS } from '../src/lib/storage';
import { syntheticChargers, syntheticSamples } from './support/syntheticRoute';

const vehicle = DEFAULT_VEHICLES[0];
const options = { ...DEFAULT_TRIP_OPTIONS, startSocPct: 90, minDestinationSocPct: 15 };

describe('#17: optimizer edge cases', () => {
  it('plans a long trip with stops and never arrives below the charger floor', () => {
    const result = optimizeChargingStops(
      syntheticSamples(600),
      syntheticChargers(600),
      vehicle,
      options,
    );
    expect(result.chargingStops.length).toBeGreaterThan(0);
    for (const stop of result.chargingStops) {
      expect(stop.arrivalSocPct).toBeGreaterThanOrEqual(
        Math.min(3, options.minChargerArrivalSocPct),
      );
      expect(stop.departureSocPct).toBeLessThanOrEqual(100);
    }
  });

  it('warns instead of inventing stops when no chargers exist', () => {
    const result = optimizeChargingStops(syntheticSamples(600), [], vehicle, options);
    expect(result.chargingStops).toHaveLength(0);
    expect(result.warnings.join(' ')).toMatch(/keine durchgängigen Schnelllader/);
  });

  it('needs no stop for a short trip', () => {
    const result = optimizeChargingStops(
      syntheticSamples(80),
      syntheticChargers(80),
      vehicle,
      options,
    );
    expect(result.chargingStops).toHaveLength(0);
  });

  it('plans legs that need more than nine stops', () => {
    const result = optimizeChargingStops(
      syntheticSamples(2600),
      syntheticChargers(2600),
      vehicle,
      options,
    );
    expect(result.chargingStops.length).toBeGreaterThan(9);
    expect(result.warnings.join(' ')).not.toMatch(/keine/);
    expect(result.arrivalSocPct).toBeGreaterThanOrEqual(options.minDestinationSocPct - 0.5);
  });

  it('never charges a full battery further on a descent', () => {
    // 40 km down from 2000 m, then flat: what the descent adds above 100 % is lost.
    const descent = (km: number) =>
      syntheticSamples(km, { speedKmh: 60, tempC: 20 }).map((s) => ({
        ...s,
        elevationM: Math.max(300, 2000 - s.distanceKm * 42.5),
      }));
    const full = { ...options, startSocPct: 100, preheatedAtDeparture: false };
    const result = optimizeChargingStops(descent(120), [], vehicle, full);
    expect(Math.max(...result.profile.map((p) => p.socPct))).toBe(100);
    const atBottom = result.profile.find((p) => p.distanceKm >= 40)!;
    expect(atBottom.socPct).toBe(100);
    // The flat part after it costs the same as on its own.
    const flat = optimizeChargingStops(
      descent(120)
        .filter((s) => s.distanceKm >= 40)
        .map((s) => ({ ...s, distanceKm: s.distanceKm - 40 })),
      [],
      vehicle,
      full,
    );
    expect(result.arrivalSocPct).toBeCloseTo(flat.arrivalSocPct, 0);
  });

  it('is deterministic for identical input', () => {
    const a = optimizeChargingStops(
      syntheticSamples(500),
      syntheticChargers(500, 35),
      vehicle,
      options,
    );
    const b = optimizeChargingStops(
      syntheticSamples(500),
      syntheticChargers(500, 35),
      vehicle,
      options,
    );
    expect(b.chargingStops.map((s) => [s.station.id, s.departureSocPct])).toEqual(
      a.chargingStops.map((s) => [s.station.id, s.departureSocPct]),
    );
  });

  it('says so when a charge target below the minimum is raised', () => {
    const result = optimizeChargingStops(syntheticSamples(600), syntheticChargers(600), vehicle, {
      ...options,
      maxChargeTargetSocPct: 50,
    });
    expect(result.warnings.join(' ')).toContain(`${MIN_CHARGE_TARGET_SOC_PCT} %`);
    for (const stop of result.chargingStops) {
      expect(stop.departureSocPct).toBeLessThanOrEqual(MIN_CHARGE_TARGET_SOC_PCT + 0.5);
    }
  });

  it('finds cheap chargers for the cheapest goal among many powerful expensive ones', () => {
    const expensive = syntheticChargers(600, 9, 350);
    const cheap = syntheticChargers(600, 45, 150).map((c) => ({
      ...c,
      id: `cheap-${c.routeKm}`,
      networkId: 'cheap',
    }));
    const goal = {
      ...options,
      routeOptimizationGoal: 'cheapest' as const,
      chargingCards: [],
      networkPricesEurPerKwh: { ionity: 0.79, cheap: 0.29 },
    };
    const few = optimizeChargingStops(syntheticSamples(600), cheap, vehicle, goal);
    const many = optimizeChargingStops(
      syntheticSamples(600),
      [...expensive, ...cheap],
      vehicle,
      goal,
    );
    expect(many.estimatedChargingCostEur).toBeLessThanOrEqual(few.estimatedChargingCostEur * 1.05);
  });

  it('respects a lower user charge target', () => {
    const result = optimizeChargingStops(
      syntheticSamples(600),
      syntheticChargers(600, 30),
      vehicle,
      {
        ...options,
        maxChargeTargetSocPct: 70,
      },
    );
    for (const stop of result.chargingStops) expect(stop.departureSocPct).toBeLessThanOrEqual(70.5);
  });
});

const hotelSamples = syntheticSamples(180, { speedKmh: 130 });
const hotelChargers = syntheticChargers(180);
const hotelOptions = {
  ...options,
  startSocPct: 100,
  maxHighwaySpeedKmh: 130,
  allowSpeedAdjustment: false,
};
const hotelArrivalSoc =
  100 -
  (evaluateRouteSegments(hotelSamples, vehicle, hotelOptions).evaluated[5].cumEnergyKwh /
    vehicle.batteryUsableKwh) *
    100;

it.each([
  { relation: 'above', target: 80, departure: 95, arrival: 21.3 },
  { relation: 'equal to', target: hotelArrivalSoc, departure: 95, arrival: 21.3 },
  { relation: 'below', target: 100, departure: 100, arrival: 26.2 },
])(
  'preserves SoC when hotel arrival is $relation the set target',
  ({ target, departure, arrival }) => {
    const resets = [{ km: 10, label: 'Hotel', departureSocPct: target }];
    const planned = optimizeChargingStops(
      hotelSamples,
      hotelChargers,
      vehicle,
      hotelOptions,
      [],
      [],
      [],
      resets,
    );
    const replayed = replanStopsOnRoute(
      hotelSamples,
      planned.chargingStops,
      vehicle,
      hotelOptions,
      [],
      resets,
    );
    for (const result of [planned, replayed]) {
      expect(result.reachableWithoutCharging).toBe(true);
      expect(result.chargingStops).toHaveLength(0);
      expect(result.drivingTimeMin).toBe(83.1);
      expect(result.chargingTimeMin).toBe(0);
      expect(result.estimatedChargingCostEur).toBe(0);
      expect(result.arrivalSocPct).toBe(arrival);
      expect(result.profile.filter((p) => p.stopName === '🌙 Hotel').map((p) => p.socPct)).toEqual([
        95,
        departure,
      ]);
    }
  },
);

it('drops an empty rerouted charge unless the driver requested the visit', () => {
  const resets = [{ km: 10, label: 'Hotel', departureSocPct: 80 }];
  const plan = optimizeChargingStops(
    hotelSamples,
    hotelChargers,
    vehicle,
    { ...hotelOptions, startSocPct: 80 },
    [],
    [],
    [],
    resets,
  );
  expect(plan.chargingStops.map((s) => s.station.id)).toEqual(['chg-160']);
  expect(plan.totalEnergyChargedKwh).toBeGreaterThan(0);
  expect(plan.estimatedChargingCostEur).toBeGreaterThan(0);

  const auto = replanStopsOnRoute(
    hotelSamples,
    plan.chargingStops,
    vehicle,
    hotelOptions,
    [160],
    resets,
  );
  expect(auto.chargingStops).toHaveLength(0);
  const locked = replanStopsOnRoute(
    hotelSamples,
    plan.chargingStops,
    vehicle,
    hotelOptions,
    [160],
    resets,
    {},
    ['chg-160'],
  );
  expect(locked.chargingStops).toHaveLength(1);
  expect(locked.chargingStops[0]).toMatchObject({
    arrivalSocPct: 31.1,
    departureSocPct: 31.1,
    energyAddedKwh: 0,
    chargeTimeMin: 0,
    overheadTimeMin: 0,
    estimatedCostEur: 0,
  });
  for (const result of [auto, locked]) {
    expect(result.chargingTimeMin).toBe(0);
    expect(result.totalEnergyChargedKwh).toBe(0);
    expect(result.estimatedChargingCostEur).toBe(0);
    expect(result.arrivalSocPct).toBe(21.3);
  }
});

it('carries the arrival from a solved charging leg into the next morning', () => {
  const result = optimizeChargingStops(
    syntheticSamples(220, { speedKmh: 130 }),
    syntheticChargers(220),
    vehicle,
    { ...hotelOptions, startSocPct: 70 },
    ['chg-40'],
    [],
    [],
    [{ km: 80, label: 'Hotel', departureSocPct: 50 }],
    { 'chg-40': 95 },
  );
  expect(result.chargingStops.map((s) => s.station.id)).toEqual(['chg-40']);
  expect(result.profile.filter((p) => p.stopName === '🌙 Hotel').map((p) => p.socPct)).toEqual([
    78.2, 78.2,
  ]);
  expect(result.chargingTimeMin).toBe(28.7);
  expect(result.estimatedChargingCostEur).toBe(14.03);
  expect(result.arrivalSocPct).toBe(16.7);
});
