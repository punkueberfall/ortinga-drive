import { visitDistances } from '../journey.js';
import { estimatePreconditioning } from '../physics.js';
import type {
  EnergyBreakdown,
  PlannedChargingStop,
  TripOptions,
  VehicleProfile,
  WaypointChargeReset,
} from '../types.js';
import {
  buildPlannedStop,
  effectiveBatteryTempC,
  MIN_CHARGE_TARGET_SOC_PCT,
} from './chargingStop.js';
import {
  evaluateRouteSegments,
  interpolateSampleAtKm,
  maxEnergyBetweenKm,
  overnightDepartureSoc,
  roundBreakdown,
  routeWaypointResets,
  socAfterLeg,
} from './routeEnergy.js';
import { buildSocProfile } from './profileReplay.js';
import type { OptimizationOutput, RouteSample } from './types.js';

/**
 * Re-evaluates an already chosen stop sequence on the real (re-routed) geometry that runs
 * through the chargers. Detours are part of the samples here, so no detour estimates are added.
 * Arrival SoC at every stop is recomputed; a departure target is raised (up to the user's max
 * charge limit) when the next leg would otherwise undercut the safety floor.
 */
export function replanStopsOnRoute(
  samples: RouteSample[],
  stops: PlannedChargingStop[],
  vehicle: VehicleProfile,
  options: TripOptions,
  projectedStops?: number[],
  waypointResets: WaypointChargeReset[] = [],
  lockedTargets: Record<string, number> = {},
  lockedChargerIds: string[] = [],
): OptimizationOutput {
  const warnings: string[] = [];
  const { evaluated, breakdown, totalDurationSec } = evaluateRouteSegments(
    samples,
    vehicle,
    options,
  );
  const usableKwh = Math.max(10, vehicle.batteryUsableKwh);
  const totalDistanceKm = evaluated.length ? evaluated[evaluated.length - 1].distanceKm : 0;
  const userMaxLimit = Math.max(
    MIN_CHARGE_TARGET_SOC_PCT,
    Math.min(100, options.maxChargeTargetSocPct || 100),
  );
  const sortedResets = routeWaypointResets(waypointResets, totalDistanceKm);
  const lockedSet = new Set([...lockedChargerIds, ...Object.keys(lockedTargets)]);

  // The server also matches non-charging visits, so return stops stay after the turnaround.
  const stopKms =
    projectedStops ??
    visitDistances(
      stops.map((s) => s.station),
      evaluated,
    );

  const legSocDrop = (fromKm: number, toKm: number) => {
    const res = maxEnergyBetweenKm(evaluated, fromKm, toKm);
    return {
      endPct: (res.endDeltaKwh / usableKwh) * 100,
      peakPct: (Math.max(res.endDeltaKwh, res.peakDeltaKwh) / usableKwh) * 100,
    };
  };

  const legSoc = (startSocPct: number, fromKm: number, toKm: number, extraKwh = 0) =>
    socAfterLeg(startSocPct, maxEnergyBetweenKm(evaluated, fromKm, toKm), usableKwh, extraKwh);

  const stopPrecondKwh = (
    idx: number,
    alreadyWarm: boolean,
    legStartDurationSec: number,
    isFirstLeg: boolean,
  ): number => {
    const km = stopKms[idx];
    const sample = interpolateSampleAtKm(evaluated, km);
    const effTempC = effectiveBatteryTempC(sample.tempC, options, isFirstLeg);
    return estimatePreconditioning(
      vehicle,
      effTempC,
      options.batteryPreconditioning,
      Math.max(0, (sample.cumDurationSec - legStartDurationSec) / 60),
      alreadyWarm,
    ).energyKwh;
  };

  const plannedStops: PlannedChargingStop[] = [];
  const plannedStopKms: number[] = [];
  let soc = options.startSocPct;
  let prevKm = 0;
  let nextResetIdx = 0;
  let stopsInCurrentLeg = 0;
  let currentLegStartDurationSec = 0;
  let totalChargingTimeMin = 0;
  let totalEnergyChargedKwh = 0;
  let totalChargingCostEur = 0;
  let totalPrecondKwh = 0;

  for (let i = 0; i < stops.length; i++) {
    const stop = stops[i];
    const km = stopKms[i];
    // Apply any overnight waypoint recharge occurring between prevKm and this charging stop
    while (nextResetIdx < sortedResets.length && sortedResets[nextResetIdx].km <= km) {
      const r = sortedResets[nextResetIdx];
      const { endSocPct: arrivalAtReset, minSocPct } = legSoc(soc, prevKm, r.km);
      if (minSocPct < options.minChargerArrivalSocPct - 0.5) {
        warnings.push(
          `Auf der realen Strecke kommst du bei „${r.label}“ mit nur ~${Math.round(minSocPct)} % an (Ziel: ≥ ${options.minChargerArrivalSocPct} %).`,
        );
      }
      soc = overnightDepartureSoc(arrivalAtReset, r);
      prevKm = r.km;
      currentLegStartDurationSec = interpolateSampleAtKm(evaluated, r.km).cumDurationSec;
      stopsInCurrentLeg = 0;
      nextResetIdx++;
    }
    const alreadyWarm = stopsInCurrentLeg > 0;
    const isFirstLeg = nextResetIdx === 0;
    let { endSocPct: arrival, minSocPct } = legSoc(
      soc,
      prevKm,
      km,
      stopPrecondKwh(i, alreadyWarm, currentLegStartDurationSec, isFirstLeg),
    );
    // SoC needed to safely make the next leg (stopping at next overnight waypoint if closer)
    const isLast = i === stops.length - 1;
    const nextStopKm = isLast ? totalDistanceKm : stopKms[i + 1];
    const nextReset = sortedResets[nextResetIdx];
    const stopsAtOvernight = Boolean(nextReset && nextReset.km <= nextStopKm);
    const nextKm = stopsAtOvernight ? nextReset.km : nextStopKm;
    const next = legSocDrop(km, nextKm);
    const nextPrecondPct =
      isLast || stopsAtOvernight
        ? 0
        : (stopPrecondKwh(i + 1, true, currentLegStartDurationSec, isFirstLeg) / usableKwh) * 100;
    const nextFloor =
      isLast && !stopsAtOvernight ? options.minDestinationSocPct : options.minChargerArrivalSocPct;
    const minSafeMidway = Math.min(options.minChargerArrivalSocPct, options.minDestinationSocPct);
    const needed = Math.ceil(
      Math.max(
        nextFloor + next.endPct + nextPrecondPct,
        minSafeMidway + next.peakPct + nextPrecondPct,
      ) + 0.5,
    );

    const rawForced = lockedTargets[stop.station.id];
    const forcedMinDep =
      typeof rawForced === 'number' && Number.isFinite(rawForced)
        ? Math.max(20, Math.min(100, rawForced))
        : undefined;
    let departure = Math.max(stop.departureSocPct, arrival, forcedMinDep ?? 0);
    if (needed > departure) {
      const raised = Math.min(userMaxLimit, needed);
      if (raised > departure + 0.5) {
        warnings.push(
          `Ladeziel an „${stop.station.name}“ auf ${Math.round(raised)} % angehoben (reale Strecke braucht mehr Energie als geschätzt).`,
        );
      }
      departure = Math.max(departure, raised);
    }

    let replanned = buildPlannedStop({
      station: stop.station,
      arrivalSocPct: arrival,
      departureSocPct: departure,
      routeKm: km,
      detourKm: stop.detourKm,
      evaluated,
      vehicle,
      options,
      alternatives: stop.alternatives,
      alreadyWarmFromPrevCharge: alreadyWarm,
      legStartDurationSec: currentLegStartDurationSec,
      isFirstLeg,
    });
    if (replanned.chargeTimeMin === 0) {
      if (!lockedSet.has(stop.station.id)) continue;
      // A visit without charging does not precondition the battery.
      ({ endSocPct: arrival, minSocPct } = legSoc(soc, prevKm, km));
      departure = arrival;
      replanned = {
        ...replanned,
        arrivalSocPct: Number(arrival.toFixed(1)),
        departureSocPct: Number(arrival.toFixed(1)),
      };
    }
    if (minSocPct < options.minChargerArrivalSocPct - 0.5) {
      warnings.push(
        `Auf der realen Strecke kommst du bei „${stop.station.name}“ mit nur ~${Math.round(minSocPct)} % an (Ziel: ≥ ${options.minChargerArrivalSocPct} %).`,
      );
    }

    plannedStops.push(replanned);
    plannedStopKms.push(km);
    totalChargingTimeMin += replanned.chargeTimeMin + replanned.overheadTimeMin;
    totalEnergyChargedKwh += replanned.energyAddedKwh;
    totalChargingCostEur += replanned.estimatedCostEur;
    totalPrecondKwh += replanned.preconditioningEnergyKwh ?? 0;

    soc = departure;
    prevKm = km;
    if (replanned.chargeTimeMin > 0) stopsInCurrentLeg++;
  }

  // Verify any remaining overnight waypoints occurring after the final fast-charging stop
  while (nextResetIdx < sortedResets.length) {
    const r = sortedResets[nextResetIdx];
    const { endSocPct: arrivalAtReset, minSocPct } = legSoc(soc, prevKm, r.km);
    if (minSocPct < options.minChargerArrivalSocPct - 0.5) {
      warnings.push(
        `Auf der realen Strecke kommst du bei „${r.label}“ mit nur ~${Math.round(minSocPct)} % an (Ziel: ≥ ${options.minChargerArrivalSocPct} %).`,
      );
    }
    soc = overnightDepartureSoc(arrivalAtReset, r);
    prevKm = r.km;
    nextResetIdx++;
  }

  const profile = buildSocProfile(
    evaluated,
    plannedStops,
    plannedStopKms,
    options.startSocPct,
    usableKwh,
    () => 0,
    sortedResets,
  );
  const finalArrivalSocPct = profile.length
    ? profile[profile.length - 1].socPct
    : options.startSocPct;

  if (finalArrivalSocPct < options.minDestinationSocPct - 0.5) {
    warnings.push(
      `Auf der realen Strecke erreichst du das Ziel mit nur ~${Math.round(finalArrivalSocPct)} % (Ziel: ≥ ${options.minDestinationSocPct} %).`,
    );
  }

  const adjustedBreakdown: EnergyBreakdown = {
    ...breakdown,
    hvacAndAuxKwh: breakdown.hvacAndAuxKwh + totalPrecondKwh,
    totalKwh: breakdown.totalKwh + totalPrecondKwh,
  };

  return {
    profile,
    chargingStops: plannedStops,
    energyBreakdown: roundBreakdown(adjustedBreakdown, adjustedBreakdown.totalKwh),
    drivingTimeMin: Number((totalDurationSec / 60).toFixed(1)),
    segmentDrivingTimesMin: evaluated.map((s) => s.segDurationSec / 60),
    chargingTimeMin: Number(totalChargingTimeMin.toFixed(1)),
    totalDistanceKm: Number(totalDistanceKm.toFixed(1)),
    totalEnergyConsumedKwh: Number(adjustedBreakdown.totalKwh.toFixed(2)),
    totalEnergyChargedKwh: Number(totalEnergyChargedKwh.toFixed(2)),
    estimatedChargingCostEur: Number(totalChargingCostEur.toFixed(2)),
    arrivalSocPct: Number(finalArrivalSocPct.toFixed(1)),
    reachableWithoutCharging:
      plannedStops.length === 0 && finalArrivalSocPct >= options.minDestinationSocPct,
    warnings,
  };
}
