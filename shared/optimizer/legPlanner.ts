import { estimatePreconditioning } from '../physics.js';
import type { ChargerStation, TripOptions, VehicleProfile, WaypointChargeReset } from '../types.js';
import { getWalletPartnerNetworkIds, selectLegCandidates } from './candidates.js';
import { effectiveBatteryTempC, MIN_CHARGE_TARGET_SOC_PCT } from './chargingStop.js';
import { solveChargingStopsDp, type DpChoice } from './legSolver.js';
import {
  interpolateSampleAtKm,
  maxEnergyBetweenKm,
  overnightDepartureSoc,
  routeWaypointResets,
  socAfterLeg,
} from './routeEnergy.js';
import type { EvaluatedSample, ReachabilityGap } from './types.js';

interface PlannedLeg {
  index: number;
  startKm: number;
  choices: DpChoice[];
}

interface RouteLegDef {
  startKm: number;
  endKm: number;
  destMinSocPct: number;
  reset: WaypointChargeReset | undefined;
}

const round1 = (value: number): number => Math.round(value * 10) / 10;

function buildRouteLegs(
  waypointResets: WaypointChargeReset[],
  totalDistanceKm: number,
  options: TripOptions,
): RouteLegDef[] {
  return [
    ...waypointResets.map((reset) => ({
      endKm: reset.km,
      destMinSocPct: options.minChargerArrivalSocPct,
      reset,
    })),
    { endKm: totalDistanceKm, destMinSocPct: options.minDestinationSocPct, reset: undefined },
  ].map((leg, i) => ({ ...leg, startKm: waypointResets[i - 1]?.km ?? 0 }));
}

function assignLockedChargersByLeg(
  legs: RouteLegDef[],
  chargers: ChargerStation[],
  lockedSet: Set<string>,
): Array<Set<string>> {
  const lockedByLeg: Array<Set<string>> = legs.map(() => new Set<string>());
  if (legs.length === 0 || lockedSet.size === 0) return lockedByLeg;
  for (const c of chargers) {
    if (!lockedSet.has(c.id)) continue;
    let targetLeg = legs.findIndex((l, li) =>
      li === legs.length - 1
        ? c.routeKm >= l.startKm && c.routeKm <= l.endKm
        : c.routeKm >= l.startKm && c.routeKm < l.endKm,
    );
    if (targetLeg < 0) targetLeg = c.routeKm < legs[0].startKm ? 0 : legs.length - 1;
    lockedByLeg[targetLeg].add(c.id);
  }
  return lockedByLeg;
}

function analyzeLegReachability(params: {
  legIndex: number;
  leg: RouteLegDef;
  legStartSocPct: number;
  evaluated: EvaluatedSample[];
  corridorChargers: ChargerStation[];
  totalDistanceKm: number;
  avgKwhPerKm: number;
  usableKwh: number;
  vehicle: VehicleProfile;
  options: TripOptions;
  legLocked: Set<string>;
  lockedTargets: Record<string, number>;
  excludedSet: Set<string>;
}): { reachable: true; bestDestArrivalSoc: number } | { reachable: false; gap: ReachabilityGap } {
  const {
    legIndex,
    leg,
    legStartSocPct,
    evaluated,
    corridorChargers,
    totalDistanceKm,
    avgKwhPerKm,
    usableKwh,
    vehicle,
    options,
    legLocked,
    lockedTargets,
    excludedSet,
  } = params;

  const minSafeMidwaySoc = Math.min(options.minChargerArrivalSocPct, leg.destMinSocPct);
  const legDirect = maxEnergyBetweenKm(evaluated, leg.startKm, leg.endKm);
  const direct = socAfterLeg(legStartSocPct, legDirect, usableKwh);
  if (
    legLocked.size === 0 &&
    direct.endSocPct >= leg.destMinSocPct &&
    direct.minSocPct >= minSafeMidwaySoc
  ) {
    return { reachable: true, bestDestArrivalSoc: direct.endSocPct };
  }

  const walletPartnerNets = options.preferWalletNetworksOnly
    ? getWalletPartnerNetworkIds(options)
    : new Set<string>();
  const minStalls = Math.max(1, options.minChargerStalls ?? 1);
  const userMaxLimit = Math.max(
    MIN_CHARGE_TARGET_SOC_PCT,
    Math.min(100, options.maxChargeTargetSocPct || 100),
  );

  // Strictly eligible stops on this leg (never relaxing power, wallet, stalls, or exclusions).
  const eligible = corridorChargers
    .filter((c) => {
      if (excludedSet.has(c.id)) return false;
      if (legLocked.has(c.id)) return true;
      if (c.routeKm <= 5 || c.routeKm >= totalDistanceKm - 2) return false;
      if (c.routeKm <= leg.startKm + 2 || c.routeKm >= leg.endKm - 2) return false;
      if (c.maxPowerKw < options.minChargerPowerKw) return false;
      if (walletPartnerNets.size > 0 && (!c.networkId || !walletPartnerNets.has(c.networkId))) {
        return false;
      }
      if (minStalls > 1 && typeof c.stallCount === 'number' && c.stallCount < minStalls) {
        return false;
      }
      return true;
    })
    .sort((a, b) => a.routeKm - b.routeKm);

  const M = eligible.length;
  const DEST = M + 1;
  const isFirstLeg = leg.startKm === 0;
  const legStartDurationSec = interpolateSampleAtKm(evaluated, leg.startKm).cumDurationSec;

  const nodeKm = (idx: number): number => {
    if (idx === 0) return leg.startKm;
    if (idx === DEST) return leg.endKm;
    return eligible[idx - 1].routeKm;
  };
  const nodeDetourKwh = (idx: number): number => {
    if (idx === 0 || idx === DEST) return 0;
    return eligible[idx - 1].distanceFromRouteKm * avgKwhPerKm;
  };

  const nodeKms = new Float64Array(DEST + 1);
  const nodeCumKwh = new Float64Array(DEST + 1);
  for (let i = 0; i <= DEST; i++) {
    nodeKms[i] = nodeKm(i);
    nodeCumKwh[i] = interpolateSampleAtKm(evaluated, nodeKms[i]).cumEnergyKwh;
  }

  const nodeTempC: number[] = [15];
  const nodeDriveMin: number[] = [0];
  const lockedIndices: number[] = [];
  for (let i = 1; i <= M; i++) {
    const station = eligible[i - 1];
    const sample = interpolateSampleAtKm(evaluated, station.routeKm);
    nodeTempC.push(effectiveBatteryTempC(sample.tempC, options, isFirstLeg));
    nodeDriveMin.push(Math.max(0, (sample.cumDurationSec - legStartDurationSec) / 60));
    if (legLocked.has(station.id)) lockedIndices.push(i);
  }
  const hasLockedBetween = (u: number, v: number): boolean => {
    for (const li of lockedIndices) {
      if (li > u && li < v) return true;
    }
    return false;
  };

  const reachable = new Array<boolean>(DEST + 1).fill(false);
  const maxDepSoc = new Float64Array(DEST + 1).fill(-Infinity);
  reachable[0] = true;
  maxDepSoc[0] = legStartSocPct;
  let bestDestArrivalSoc = -Infinity;

  const sampleCount = evaluated.length;
  for (let u = 0; u <= M; u++) {
    if (!reachable[u]) continue;
    const kmU = nodeKms[u];
    const startEnergy = nodeCumKwh[u];
    const returnDetourU = nodeDetourKwh(u);

    let sIdx = 0;
    while (sIdx < sampleCount && evaluated[sIdx].distanceKm <= kmU) {
      sIdx++;
    }
    let runningMaxCum = -Infinity;
    let runningLowCum = startEnergy;
    let runningClimb = 0;

    for (let v = u + 1; v <= DEST; v++) {
      const kmV = nodeKms[v];
      while (sIdx < sampleCount && evaluated[sIdx].distanceKm < kmV) {
        const c = evaluated[sIdx].cumEnergyKwh;
        if (c > runningMaxCum) runningMaxCum = c;
        if (c < runningLowCum) runningLowCum = c;
        if (c - runningLowCum > runningClimb) runningClimb = c - runningLowCum;
        sIdx++;
      }

      if (hasLockedBetween(u, v)) continue;

      const endDeltaKwh = nodeCumKwh[v] - startEnergy;
      const peakDeltaKwh =
        runningMaxCum === -Infinity
          ? endDeltaKwh
          : Math.max(endDeltaKwh, runningMaxCum - startEnergy);
      const endFromLowKwh = Math.max(0, nodeCumKwh[v] - runningLowCum);
      const maxClimbKwh = Math.max(runningClimb, endFromLowKwh);

      const entryDetourV = nodeDetourKwh(v);
      const precondKwhV =
        v < DEST
          ? estimatePreconditioning(
              vehicle,
              nodeTempC[v],
              options.batteryPreconditioning,
              nodeDriveMin[v],
              u > 0,
            ).energyKwh
          : 0;

      const { endSocPct, minSocPct } = socAfterLeg(
        maxDepSoc[u],
        { endDeltaKwh, peakDeltaKwh, endFromLowKwh, maxClimbKwh },
        usableKwh,
        returnDetourU + entryDetourV + precondKwhV,
      );

      if (v === DEST) {
        if (endSocPct >= leg.destMinSocPct && minSocPct >= minSafeMidwaySoc) {
          reachable[DEST] = true;
          if (endSocPct > bestDestArrivalSoc) bestDestArrivalSoc = endSocPct;
        }
        continue;
      }

      if (
        endSocPct < options.minChargerArrivalSocPct ||
        minSocPct < options.minChargerArrivalSocPct
      ) {
        continue;
      }

      const stationV = eligible[v - 1];
      const vLocked = legLocked.has(stationV.id);
      const rawForced = lockedTargets[stationV.id];
      const forcedMinDep =
        typeof rawForced === 'number' && Number.isFinite(rawForced)
          ? Math.max(20, Math.min(100, Math.round(rawForced)))
          : undefined;
      const effectiveMaxTarget = vLocked
        ? Math.max(userMaxLimit, forcedMinDep ?? 0, Math.min(100, Math.ceil(endSocPct + 1)))
        : userMaxLimit;
      const depSocV = Math.min(100, Math.max(endSocPct, effectiveMaxTarget));

      reachable[v] = true;
      if (depSocV > maxDepSoc[v]) maxDepSoc[v] = depSocV;
    }
  }

  if (reachable[DEST]) {
    return { reachable: true, bestDestArrivalSoc };
  }

  let farthestIdx = 0;
  for (let i = M; i >= 0; i--) {
    if (reachable[i]) {
      farthestIdx = i;
      break;
    }
  }
  const farthestKm = nodeKms[farthestIdx];
  const nextKm = Math.min(leg.endKm, nodeKms[Math.min(DEST, farthestIdx + 1)]);

  const eligibleKeys = new Set(eligible.map((c) => `${c.id}@${c.routeKm}`));
  const countedFilteredKeys = new Set<string>();
  for (const c of corridorChargers) {
    const key = `${c.id}@${c.routeKm}`;
    if (eligibleKeys.has(key) || countedFilteredKeys.has(key)) continue;
    if (c.routeKm <= 5 || c.routeKm >= totalDistanceKm - 2) continue;
    if (c.routeKm <= leg.startKm + 2 || c.routeKm >= leg.endKm - 2) continue;
    if (c.routeKm > farthestKm + 0.5 && c.routeKm < nextKm - 0.5) {
      countedFilteredKeys.add(key);
    }
  }

  return {
    reachable: false,
    gap: {
      legIndex,
      startKm: round1(farthestKm),
      endKm: round1(Math.max(farthestKm, nextKm)),
      legStartKm: round1(leg.startKm),
      legEndKm: round1(leg.endKm),
      filteredOutCount: countedFilteredKeys.size,
    },
  };
}

/**
 * Pure forward-reachability check across all legs (including origin, destination, and overnight
 * waypoint resets) strictly respecting vehicle, reserves, power, wallet, stall, and exclusion rules.
 * Returns the first broken `[startKm, endKm]` interval and count of filtered-out corridor stations
 * inside that gap, or `null` when every leg is reachable.
 */
export function findFirstReachabilityGap(params: {
  evaluated: EvaluatedSample[];
  corridorChargers: ChargerStation[];
  waypointResets?: WaypointChargeReset[];
  totalDistanceKm?: number;
  avgKwhPerKm?: number;
  usableKwh?: number;
  vehicle: VehicleProfile;
  options: TripOptions;
  lockedSet?: Set<string>;
  lockedTargets?: Record<string, number>;
  excludedIds?: string[];
}): ReachabilityGap | null {
  const {
    evaluated,
    corridorChargers,
    vehicle,
    options,
    lockedSet = new Set<string>(),
    lockedTargets = {},
    excludedIds = [],
  } = params;
  if (evaluated.length < 2) return null;

  const totalDistanceKm = params.totalDistanceKm ?? evaluated[evaluated.length - 1].distanceKm;
  if (totalDistanceKm <= 0) return null;

  const usableKwh = params.usableKwh ?? Math.max(10, vehicle.batteryUsableKwh);
  const totalKwh = evaluated[evaluated.length - 1].cumEnergyKwh;
  const avgKwhPerKm =
    params.avgKwhPerKm ?? (totalDistanceKm > 1 ? Math.max(0.12, totalKwh / totalDistanceKm) : 0.18);

  const sortedResets = routeWaypointResets(params.waypointResets ?? [], totalDistanceKm);
  const legs = buildRouteLegs(sortedResets, totalDistanceKm, options);
  const excludedSet = new Set(excludedIds);
  const availableForLocks = corridorChargers.filter((c) => !excludedSet.has(c.id));
  const lockedByLeg = assignLockedChargersByLeg(legs, availableForLocks, lockedSet);

  let legStartSocPct = options.startSocPct;
  for (let legIdx = 0; legIdx < legs.length; legIdx++) {
    const leg = legs[legIdx];
    const analysis = analyzeLegReachability({
      legIndex: legIdx,
      leg,
      legStartSocPct,
      evaluated,
      corridorChargers,
      totalDistanceKm,
      avgKwhPerKm,
      usableKwh,
      vehicle,
      options,
      legLocked: lockedByLeg[legIdx],
      lockedTargets,
      excludedSet,
    });
    if (!analysis.reachable) {
      return analysis.gap;
    }
    if (leg.reset) {
      legStartSocPct = overnightDepartureSoc(analysis.bestDestArrivalSoc, leg.reset);
    }
  }

  return null;
}

/** Plans successive legs, carrying the actual SoC into each overnight visit. */
export function planRouteLegs(params: {
  evaluated: EvaluatedSample[];
  availableChargers: ChargerStation[];
  corridorChargers?: ChargerStation[];
  waypointResets: WaypointChargeReset[];
  totalDistanceKm: number;
  avgKwhPerKm: number;
  usableKwh: number;
  vehicle: VehicleProfile;
  options: TripOptions;
  lockedSet: Set<string>;
  lockedTargets: Record<string, number>;
  excludedSet?: Set<string>;
  favoriteSet: Set<string>;
}): {
  plannedLegs: PlannedLeg[];
  reachableWithoutCharging: boolean;
  warnings: string[];
  unresolvedGap?: ReachabilityGap;
} {
  const {
    evaluated,
    availableChargers,
    corridorChargers = availableChargers,
    waypointResets,
    totalDistanceKm,
    avgKwhPerKm,
    usableKwh,
    vehicle,
    options,
    lockedSet,
    lockedTargets,
    excludedSet = new Set<string>(),
    favoriteSet,
  } = params;
  const minSafeMidwaySoc = Math.min(options.minChargerArrivalSocPct, options.minDestinationSocPct);

  // Hotel visits divide the candidate pool, but the next leg's SoC depends on the
  // previous leg's actual arrival, including charging, detours and regeneration.
  const legs = buildRouteLegs(waypointResets, totalDistanceKm, options);

  const plannedLegs: PlannedLeg[] = [];
  const warnings: string[] = [];
  let anyLegFailed = false;
  let unresolvedGap: ReachabilityGap | undefined;
  let reachableWithoutCharging = lockedSet.size === 0;

  // Assign every locked charger inclusively to its owning leg (zero boundary dead-zone!)
  const lockedByLeg = assignLockedChargersByLeg(legs, availableChargers, lockedSet);

  let legStartSocPct = options.startSocPct;
  for (let legIdx = 0; legIdx < legs.length; legIdx++) {
    const leg = legs[legIdx];
    const legLocked = lockedByLeg[legIdx];
    const legDirect = maxEnergyBetweenKm(evaluated, leg.startKm, leg.endKm);
    const direct = socAfterLeg(legStartSocPct, legDirect, usableKwh);
    if (
      legLocked.size === 0 &&
      direct.endSocPct >= leg.destMinSocPct &&
      direct.minSocPct >= minSafeMidwaySoc
    ) {
      if (leg.reset) legStartSocPct = overnightDepartureSoc(direct.endSocPct, leg.reset);
      continue;
    }
    reachableWithoutCharging = false;

    let legSol: ReturnType<typeof solveChargingStopsDp> = null;
    let usedFloorSoc = options.minChargerArrivalSocPct;
    for (const stage of selectLegCandidates({
      availableChargers,
      startKm: leg.startKm,
      endKm: leg.endKm,
      options,
      lockedSet,
      legLocked,
      favoriteSet,
    })) {
      const sol = solveChargingStopsDp({
        evaluated,
        candidates: stage.candidates,
        startKm: leg.startKm,
        endKm: leg.endKm,
        startSocPct: legStartSocPct,
        destMinSocPct: leg.destMinSocPct,
        avgKwhPerKm,
        usableKwh,
        vehicle,
        options,
        lockedSet: legLocked,
        lockedTargets,
        favoriteSet,
        floorSoc: stage.floorSoc,
        minSafeMidwaySoc: Math.min(stage.floorSoc, leg.destMinSocPct),
      });
      if (sol) {
        legSol = sol;
        usedFloorSoc = stage.floorSoc;
        if (stage.warning && !warnings.includes(stage.warning)) warnings.push(stage.warning);
        break;
      }
    }

    if (!legSol) {
      anyLegFailed = true;
    } else {
      plannedLegs.push({ index: legIdx, startKm: leg.startKm, choices: legSol.choices });
    }

    if ((!legSol || usedFloorSoc < options.minChargerArrivalSocPct) && !unresolvedGap) {
      const analysis = analyzeLegReachability({
        legIndex: legIdx,
        leg,
        legStartSocPct,
        evaluated,
        corridorChargers,
        totalDistanceKm,
        avgKwhPerKm,
        usableKwh,
        vehicle,
        options,
        legLocked,
        lockedTargets,
        excludedSet,
      });
      if (!analysis.reachable) {
        unresolvedGap = analysis.gap;
      }
    }

    if (leg.reset) {
      legStartSocPct = overnightDepartureSoc(legSol?.arrivalSocPct ?? direct.endSocPct, leg.reset);
    }
  }

  if (anyLegFailed) {
    warnings.push(
      plannedLegs.some((leg) => leg.choices.length > 0)
        ? 'Für mindestens eine Etappe wurden keine passenden Schnelllader gefunden. Prüfe Startladung und Ladefilter.'
        : 'Für diese Strecke wurden im Korridor keine durchgängigen Schnelllader gefunden. Prüfe Startladung und Ladefilter.',
    );
  }
  return { plannedLegs, reachableWithoutCharging, warnings, unresolvedGap };
}
