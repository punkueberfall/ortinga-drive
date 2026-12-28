import type { EnergyBreakdown, PlannedChargingStop, RouteProfilePoint } from '../types.js';

export interface RouteSample {
  lat: number;
  lng: number;
  distanceKm: number; // cumulative distance from start
  elevationM: number;
  speedKmh: number;
  tempC: number;
  headwindKmh: number;
  precipitationMm: number;
}

export interface EvaluatedSample extends RouteSample {
  segDistanceKm: number;
  segEnergyKwh: number;
  segDurationSec: number;
  cumEnergyKwh: number;
  cumDurationSec: number;
  consumptionKwhPer100: number;
}

export interface ReachabilityGap {
  legIndex: number;
  startKm: number;
  endKm: number;
  legStartKm: number;
  legEndKm: number;
  filteredOutCount: number;
}

export interface OptimizationOutput {
  profile: RouteProfilePoint[];
  chargingStops: PlannedChargingStop[];
  energyBreakdown: EnergyBreakdown;
  drivingTimeMin: number;
  /** Per-sample road time, indexed like the samples passed to the optimizer. */
  segmentDrivingTimesMin: number[];
  chargingTimeMin: number;
  totalDistanceKm: number;
  totalEnergyConsumedKwh: number;
  totalEnergyChargedKwh: number;
  estimatedChargingCostEur: number;
  arrivalSocPct: number;
  reachableWithoutCharging: boolean;
  warnings: string[];
  unresolvedGap?: ReachabilityGap;
}
