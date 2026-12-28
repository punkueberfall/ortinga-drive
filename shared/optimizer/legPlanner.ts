import type { ChargerStation, TripOptions, VehicleProfile, WaypointChargeReset } from '../types.js';
import { selectLegCandidates } from './candidates.js';
import { solveChargingStopsDp, type DpChoice } from './legSolver.js';
import { maxEnergyBetweenKm, overnightDepartureSoc, socAfterLeg } from './routeEnergy.js';
import type { EvaluatedSample } from './types.js';

interface PlannedLeg {
  index: number;
  startKm: number;
  choices: DpChoice[];
}

/** Plans successive legs, carrying the actual SoC into each overnight visit. */
export function planRouteLegs(params: {
  evaluated: EvaluatedSample[];
  availableChargers: ChargerStation[];
  waypointResets: WaypointChargeReset[];
  totalDistanceKm: number;
  avgKwhPerKm: number;
  usableKwh: number;
  vehicle: VehicleProfile;
  options: TripOptions;
  lockedSet: Set<string>;
  lockedTargets: Record<string, number>;
  favoriteSet: Set<string>;
}): {
  plannedLegs: PlannedLeg[];
  reachableWithoutCharging: boolean;
  warnings: string[];
} {
  const {
    evaluated,
    availableChargers,
    waypointResets,
    totalDistanceKm,
    avgKwhPerKm,
    usableKwh,
    vehicle,
    options,
    lockedSet,
    lockedTargets,
    favoriteSet,
  } = params;
  const minSafeMidwaySoc = Math.min(options.minChargerArrivalSocPct, options.minDestinationSocPct);

  // Hotel visits divide the candidate pool, but the next leg's SoC depends on the
  // previous leg's actual arrival, including charging, detours and regeneration.
  const legs = [
    ...waypointResets.map((reset) => ({
      endKm: reset.km,
      destMinSocPct: options.minChargerArrivalSocPct,
      reset,
    })),
    { endKm: totalDistanceKm, destMinSocPct: options.minDestinationSocPct, reset: undefined },
  ].map((leg, i) => ({ ...leg, startKm: waypointResets[i - 1]?.km ?? 0 }));

  const plannedLegs: PlannedLeg[] = [];
  const warnings: string[] = [];
  let anyLegFailed = false;
  let reachableWithoutCharging = lockedSet.size === 0;

  // Assign every locked charger inclusively to its owning leg (zero boundary dead-zone!)
  const lockedByLeg: Array<Set<string>> = legs.map(() => new Set<string>());
  for (const c of availableChargers) {
    if (!lockedSet.has(c.id)) continue;
    let targetLeg = legs.findIndex((l, li) =>
      li === legs.length - 1
        ? c.routeKm >= l.startKm && c.routeKm <= l.endKm
        : c.routeKm >= l.startKm && c.routeKm < l.endKm,
    );
    if (targetLeg < 0) targetLeg = c.routeKm < legs[0].startKm ? 0 : legs.length - 1;
    lockedByLeg[targetLeg].add(c.id);
  }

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
        if (stage.warning && !warnings.includes(stage.warning)) warnings.push(stage.warning);
        break;
      }
    }

    if (!legSol) {
      anyLegFailed = true;
    } else {
      plannedLegs.push({ index: legIdx, startKm: leg.startKm, choices: legSol.choices });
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
  return { plannedLegs, reachableWithoutCharging, warnings };
}
