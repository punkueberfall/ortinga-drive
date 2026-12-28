import { expect, it } from 'vitest';
import {
  optimizeChargingStops,
  replanStopsOnRoute,
  type OptimizationOutput,
  type RouteSample,
} from '../shared/optimizer';
import type { TripOptions, WaypointChargeReset } from '../shared/types';
import { DEFAULT_VEHICLES } from '../shared/vehicles';
import { DEFAULT_TRIP_OPTIONS } from '../src/lib/storage';
import { syntheticChargers, syntheticSamples } from './support/syntheticRoute';

const vehicle = DEFAULT_VEHICLES[0];
const baseOptions = { ...DEFAULT_TRIP_OPTIONS, startSocPct: 90, allowSpeedAdjustment: false };
const cases: Array<{
  name: string;
  samples: RouteSample[];
  chargers: ReturnType<typeof syntheticChargers>;
  options?: Partial<TripOptions>;
  locks?: string[];
  lockedTargets?: Record<string, number>;
  favorites?: string[];
  hotels?: WaypointChargeReset[];
}> = [
  { name: 'single-day', samples: syntheticSamples(450), chargers: syntheticChargers(450, 30) },
  {
    name: 'alpine',
    samples: syntheticSamples(360, { speedKmh: 105, tempC: -5 }).map((point) => ({
      ...point,
      elevationM: 350 + Math.max(0, 2_500 - Math.abs(point.distanceKm - 175) * 47),
    })),
    chargers: syntheticChargers(360, 35),
    options: { startSocPct: 70 },
  },
  {
    name: 'dense cheapest with a favorite',
    samples: syntheticSamples(660),
    chargers: syntheticChargers(660, 9, 250).map((charger, index) => ({
      ...charger,
      networkId: index % 5 === 0 ? 'cheap' : 'ionity',
    })),
    options: {
      routeOptimizationGoal: 'cheapest',
      chargingCards: [],
      networkPricesEurPerKwh: { ionity: 0.79, cheap: 0.29 },
    },
    favorites: ['chg-144'],
  },
  {
    name: 'locked target',
    samples: syntheticSamples(520),
    chargers: syntheticChargers(520, 20),
    locks: ['chg-80', 'chg-360'],
    lockedTargets: { 'chg-360': 85 },
  },
  {
    name: 'two overnight visits',
    samples: syntheticSamples(580, { tempC: -5, speedKmh: 130 }),
    chargers: syntheticChargers(580, 30),
    hotels: [
      { km: 145, label: 'First hotel', departureSocPct: 75 },
      { km: 345, label: 'Second hotel', departureSocPct: 90 },
    ],
    options: { preheatedAtDeparture: true },
  },
];

function summarize(result: OptimizationOutput) {
  return {
    reachableWithoutCharging: result.reachableWithoutCharging,
    warnings: result.warnings,
    minimumSocPct: Math.min(...result.profile.map((p) => p.socPct)),
    arrivalSocPct: result.arrivalSocPct,
    drivingTimeMin: result.drivingTimeMin,
    chargingTimeMin: result.chargingTimeMin,
    chargingCostEur: result.estimatedChargingCostEur,
    consumedKwh: result.totalEnergyConsumedKwh,
    chargedKwh: result.totalEnergyChargedKwh,
    stops: result.chargingStops.map(
      (s) =>
        `${s.station.id} @ ${s.distanceFromStartKm} km: ${s.arrivalSocPct}→${s.departureSocPct}% (${s.chargeTimeMin} + ${s.overheadTimeMin} min, €${s.estimatedCostEur})`,
    ),
    overnightSocPct: result.profile
      .filter((p) => p.stopName?.startsWith('🌙'))
      .map((p) => p.socPct),
  };
}

it.each(cases)('characterizes the $name plan and its real-road replay', (fixture) => {
  const { samples, chargers, locks, favorites, hotels, lockedTargets } = fixture;
  const options = { ...baseOptions, ...fixture.options };
  const planned = optimizeChargingStops(
    samples,
    chargers,
    vehicle,
    options,
    locks,
    [],
    favorites,
    hotels,
    lockedTargets,
  );
  const projectedStops = planned.chargingStops.map((stop) => stop.distanceFromStartKm);
  const replayed = replanStopsOnRoute(
    samples,
    planned.chargingStops,
    vehicle,
    options,
    projectedStops,
    hotels,
    lockedTargets,
    locks,
  );
  expect({ planned: summarize(planned), replayed: summarize(replayed) }).toMatchSnapshot();
});
