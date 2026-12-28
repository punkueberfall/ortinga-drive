import {
  availableCorridorChargers,
  DETOUR_AVG_SPEED_KMH,
  pickStopAlternatives,
} from './optimizer/candidates.js';
import { buildPlannedStop, MIN_CHARGE_TARGET_SOC_PCT } from './optimizer/chargingStop.js';
import { planRouteLegs } from './optimizer/legPlanner.js';
import { buildSocProfile } from './optimizer/profileReplay.js';
import {
  evaluateRouteSegments,
  interpolateSampleAtKm,
  maxEnergyBetweenKm,
  roundBreakdown,
  routeWaypointResets,
  socAfterLeg,
} from './optimizer/routeEnergy.js';
import type { OptimizationOutput, RouteSample } from './optimizer/types.js';
import type {
  ChargerStation,
  EnergyBreakdown,
  PlannedChargingStop,
  TripOptions,
  VehicleProfile,
  WaypointChargeReset,
} from './types.js';

export { getWalletPartnerNetworkIds, isLikelyRestHub } from './optimizer/candidates.js';
export { MIN_CHARGE_TARGET_SOC_PCT } from './optimizer/chargingStop.js';
export { findFirstReachabilityGap } from './optimizer/legPlanner.js';
export { replanStopsOnRoute } from './optimizer/reroute.js';
export { evaluateRouteSegments } from './optimizer/routeEnergy.js';
export type {
  EvaluatedSample,
  OptimizationOutput,
  ReachabilityGap,
  RouteSample,
} from './optimizer/types.js';

export function optimizeChargingStops(
  samples: RouteSample[],
  corridorChargers: ChargerStation[],
  vehicle: VehicleProfile,
  options: TripOptions,
  lockedChargerIds: string[] = [],
  excludedChargerIds: string[] = [],
  favoriteChargerIds: string[] = [],
  waypointResets: WaypointChargeReset[] = [],
  lockedTargets: Record<string, number> = {},
): OptimizationOutput {
  const warnings: string[] = [];
  let effectiveOptions = options;
  let evalRes = evaluateRouteSegments(samples, vehicle, effectiveOptions);
  if (
    options.maxChargeTargetSocPct > 0 &&
    options.maxChargeTargetSocPct < MIN_CHARGE_TARGET_SOC_PCT
  ) {
    warnings.push(
      `Ladelimit ${options.maxChargeTargetSocPct} % liegt unter ${MIN_CHARGE_TARGET_SOC_PCT} % und wurde für die Planung auf ${MIN_CHARGE_TARGET_SOC_PCT} % angehoben.`,
    );
  }

  const usableKwh = Math.max(10, vehicle.batteryUsableKwh);
  const totalDistanceKm = evalRes.evaluated.length
    ? evalRes.evaluated[evalRes.evaluated.length - 1].distanceKm
    : 0;

  const sortedResets = routeWaypointResets(waypointResets, totalDistanceKm);

  const effectiveLockedIds = Array.from(
    new Set([...lockedChargerIds, ...Object.keys(lockedTargets)]),
  );

  // Optional speed adjustment — test lower highway speed to skip a charging stop if close!
  if (
    options.allowSpeedAdjustment &&
    effectiveLockedIds.length === 0 &&
    sortedResets.length === 0
  ) {
    const baseDirect = maxEnergyBetweenKm(evalRes.evaluated, 0, totalDistanceKm);
    const base = socAfterLeg(options.startSocPct, baseDirect, usableKwh);
    const safeMin = Math.min(options.minChargerArrivalSocPct, options.minDestinationSocPct);

    if (base.endSocPct < options.minDestinationSocPct || base.minSocPct < safeMin) {
      for (const trySpeed of [115, 105, 95]) {
        if (trySpeed >= options.maxHighwaySpeedKmh) continue;
        const slowedOpts = { ...options, maxHighwaySpeedKmh: trySpeed };
        const slowedEval = evaluateRouteSegments(samples, vehicle, slowedOpts);
        const slowedDirect = maxEnergyBetweenKm(slowedEval.evaluated, 0, totalDistanceKm);
        const slowed = socAfterLeg(options.startSocPct, slowedDirect, usableKwh);
        if (slowed.endSocPct >= options.minDestinationSocPct && slowed.minSocPct >= safeMin) {
          effectiveOptions = slowedOpts;
          evalRes = slowedEval;
          warnings.push(
            `Tempo automatisch auf max. ${trySpeed} km/h reduziert, um das Ziel ohne Ladestopp zu erreichen.`,
          );
          break;
        }
      }
    }
  }

  const { evaluated, breakdown, totalDurationSec } = evalRes;
  const avgKwhPerKm =
    totalDistanceKm > 1 ? Math.max(0.12, breakdown.totalKwh / totalDistanceKm) : 0.18;

  const lockedSet = new Set(effectiveLockedIds);
  const availableChargers = availableCorridorChargers(
    corridorChargers,
    excludedChargerIds,
    lockedSet,
    totalDistanceKm,
  );
  const {
    plannedLegs,
    reachableWithoutCharging,
    warnings: legWarnings,
    unresolvedGap,
  } = planRouteLegs({
    evaluated,
    availableChargers,
    corridorChargers,
    waypointResets: sortedResets,
    totalDistanceKm,
    avgKwhPerKm,
    usableKwh,
    vehicle,
    options: effectiveOptions,
    lockedSet,
    lockedTargets,
    excludedSet: new Set(excludedChargerIds),
    favoriteSet: new Set(favoriteChargerIds),
  });
  warnings.push(...legWarnings);

  const plannedStops: PlannedChargingStop[] = [];
  const plannedStopKms: number[] = [];
  let extraDetourKm = 0;
  let extraDetourTimeMin = 0;
  let totalChargingTimeMin = 0;
  let totalEnergyChargedKwh = 0;
  let totalChargingCostEur = 0;

  for (const leg of plannedLegs) {
    const legStartDurationSec = interpolateSampleAtKm(evaluated, leg.startKm).cumDurationSec;
    for (const [stopIndex, choice] of leg.choices.entries()) {
      const detourTotalKm = choice.station.distanceFromRouteKm * 2;
      const stop = buildPlannedStop({
        station: choice.station,
        arrivalSocPct: choice.arrivalSocPct,
        departureSocPct: choice.departureSocPct,
        routeKm: choice.station.routeKm,
        detourKm: detourTotalKm,
        evaluated,
        vehicle,
        options: effectiveOptions,
        alternatives: pickStopAlternatives(availableChargers, choice.station),
        alreadyWarmFromPrevCharge: stopIndex > 0,
        legStartDurationSec,
        isFirstLeg: leg.index === 0,
      });

      extraDetourKm += detourTotalKm;
      extraDetourTimeMin += (detourTotalKm / DETOUR_AVG_SPEED_KMH) * 60;
      totalChargingTimeMin += stop.chargeTimeMin + stop.overheadTimeMin;
      totalEnergyChargedKwh += stop.energyAddedKwh;
      totalChargingCostEur += stop.estimatedCostEur;
      plannedStops.push(stop);
      plannedStopKms.push(choice.station.routeKm);
    }
  }

  const profile = buildSocProfile(
    evaluated,
    plannedStops,
    plannedStopKms,
    options.startSocPct,
    usableKwh,
    (stop) => (stop.detourKm / 2) * avgKwhPerKm,
    sortedResets,
  );

  const finalArrivalSocPct = profile.length
    ? profile[profile.length - 1].socPct
    : options.startSocPct;

  const extraDetourEnergyKwh = extraDetourKm * avgKwhPerKm;
  const totalPrecondKwh = plannedStops.reduce(
    (sum, stop) => sum + (stop.preconditioningEnergyKwh ?? 0),
    0,
  );
  const totalEnergyConsumedKwh = breakdown.totalKwh + extraDetourEnergyKwh + totalPrecondKwh;
  const adjustedBreakdown: EnergyBreakdown = {
    ...breakdown,
    hvacAndAuxKwh: breakdown.hvacAndAuxKwh + totalPrecondKwh,
    totalKwh: totalEnergyConsumedKwh,
  };
  const drivingTimeMin = totalDurationSec / 60 + extraDetourTimeMin;

  if (finalArrivalSocPct < 0) {
    warnings.push(
      `Der Akku würde vor dem Ziel leer werden. Plane einen erreichbaren Ladestopp ein.`,
    );
  }

  return {
    profile,
    chargingStops: plannedStops,
    energyBreakdown: roundBreakdown(adjustedBreakdown, totalEnergyConsumedKwh),
    drivingTimeMin: Number(drivingTimeMin.toFixed(1)),
    segmentDrivingTimesMin: evaluated.map((s) => s.segDurationSec / 60),
    chargingTimeMin: Number(totalChargingTimeMin.toFixed(1)),
    totalDistanceKm: Number((totalDistanceKm + extraDetourKm).toFixed(1)),
    totalEnergyConsumedKwh: Number(totalEnergyConsumedKwh.toFixed(2)),
    totalEnergyChargedKwh: Number(totalEnergyChargedKwh.toFixed(2)),
    estimatedChargingCostEur: Number(totalChargingCostEur.toFixed(2)),
    arrivalSocPct: Number(finalArrivalSocPct.toFixed(1)),
    reachableWithoutCharging,
    warnings,
    ...(unresolvedGap ? { unresolvedGap } : {}),
  };
}
