import { itinerary, roundTripCandidates } from './journey.js';
import { isLikelyRestHub } from './optimizer.js';
import { haversineDistanceM, simulateChargingSession } from './physics.js';
import { expectedSoc, roadPoints } from './tracking.js';
import type {
  ChargerStation,
  LatLng,
  LiveSocReading,
  PlannedChargingStop,
  RoutePlanResponse,
  TripOptions,
  VehicleProfile,
} from './types.js';

export const AUTO_REPLAN_SOC_COOLDOWN_MS = 4 * 60_000;
export const AUTO_REPLAN_SURPLUS_COOLDOWN_MS = 5 * 60_000;
export const AUTO_REPLAN_OFF_ROUTE_COOLDOWN_MS = 90_000;

/** Distance to a charging stop within which the car counts as standing there. */
const AT_STOP_KM = 1.5;

/** Battery level typed in by the driver, with the route position where it was entered. */
export interface ManualSoc {
  socPct: number;
  km: number;
}

/**
 * Position to compare a battery reading with. A car that stands at a planned stop and is closer
 * to the departure than to the arrival level has charged, so it counts as just past the stop.
 */
export function comparisonKm(plan: RoutePlanResponse, km: number, socPct?: number): number {
  const stop = plan.chargingStops.find((s) => Math.abs(s.distanceFromStartKm - km) <= AT_STOP_KM);
  if (!stop || socPct === undefined) return km;
  return socPct > (stop.arrivalSocPct + stop.departureSocPct) / 2
    ? Math.max(km, stop.distanceFromStartKm + 0.01)
    : km;
}

/**
 * Battery level without a live reading: the plan, shifted by what the driver last typed in and
 * reduced by the way off the route. A typed value says nothing about later charging, so after
 * the next stop the plan counts again.
 */
export function estimateSoc(
  plan: RoutePlanResponse,
  km: number,
  offRouteKm = 0,
  manual?: ManualSoc,
): number | undefined {
  const planned = expectedSoc(plan.profile, km);
  if (planned === undefined) return undefined;
  let shift = 0;
  if (manual) {
    const from = comparisonKm(plan, manual.km, manual.socPct);
    const charged =
      plan.chargingStops.some((s) => s.distanceFromStartKm > from && s.distanceFromStartKm < km) ||
      plan.profile.some(
        (p, idx) =>
          idx > 0 &&
          p.distanceKm > from &&
          p.distanceKm < km &&
          p.distanceKm === plan.profile[idx - 1].distanceKm &&
          p.socPct > plan.profile[idx - 1].socPct,
      );
    if (km <= from) return clampSoc(manual.socPct);
    if (!charged) shift = manual.socPct - (expectedSoc(plan.profile, from) ?? manual.socPct);
  }
  return clampSoc(planned + shift - offRouteKm * averageSocPerKm(plan));
}

const clampSoc = (soc: number) => Math.max(0, Math.min(100, soc));

const chargedSoc = (stops: PlannedChargingStop[]) =>
  stops.reduce((sum, s) => sum + s.departureSocPct - s.arrivalSocPct, 0);

function averageSocPerKm(plan: RoutePlanResponse): number {
  const { startSocPct, arrivalSocPct, totalDistanceKm } = plan.summary;
  if (plan.profile.length >= 2) {
    let drivingSocUsed = 0;
    for (let i = 1; i < plan.profile.length; i++) {
      const prev = plan.profile[i - 1];
      const curr = plan.profile[i];
      if (curr.distanceKm > prev.distanceKm) {
        drivingSocUsed += prev.socPct - curr.socPct;
      }
    }
    if (drivingSocUsed > 0) {
      return drivingSocUsed / Math.max(1, totalDistanceKm);
    }
  }
  const used = startSocPct + chargedSoc(plan.chargingStops) - arrivalSocPct;
  return Math.max(0, used / Math.max(1, totalDistanceKm));
}

export interface UpcomingCharger {
  station: ChargerStation;
  kmAhead: number;
  arrivalSocPct: number;
  planned: boolean;
}

/**
 * Corridor chargers with their position on the final route. Their own routeKm belongs to the
 * route before it was led through the charging stops, which can be many km shorter.
 */
export function chargersOnRoute(plan: RoutePlanResponse): ChargerStation[] {
  const road = roadPoints(plan).map((p) => ({ ...p, distanceKm: p.km }));
  if (!road.length) return plan.corridorChargers;
  const placed = plan.corridorChargers.map((station) => {
    let routeKm = station.routeKm;
    let best = Infinity;
    for (const point of road) {
      const distance = haversineDistanceM(point, station);
      if (distance < best) {
        best = distance;
        routeKm = point.km;
      }
    }
    return { ...station, routeKm };
  });
  if (!plan.roundTrip) return placed;
  const turn = itinerary(plan).find((v) => v.place === plan.destination);
  return turn ? roundTripCandidates(placed, road, turn.km, []) : placed;
}

/** Chargers ahead in driving order; `socDelta` is the current deviation from the plan. */
export function upcomingChargers(
  plan: RoutePlanResponse,
  chargers: ChargerStation[],
  km: number,
  socDelta = 0,
  excludedIds: string[] = [],
): UpcomingCharger[] {
  const plannedIds = new Set(plan.chargingStops.map((s) => s.station.id));
  const others = chargers.filter((c) => !plannedIds.has(c.id) && !excludedIds.includes(c.id));
  const nextPlannedKm = plan.chargingStops.find(
    (s) => s.distanceFromStartKm > km,
  )?.distanceFromStartKm;
  return [
    ...plan.chargingStops.map((s) => ({
      station: s.station,
      at: s.distanceFromStartKm,
      soc: s.arrivalSocPct,
      planned: true,
    })),
    ...others.map((c) => ({
      station: c,
      at: c.routeKm,
      soc: expectedSoc(plan.profile, c.routeKm) ?? 0,
      planned: false,
    })),
  ]
    .filter((c) => c.at > km + 1)
    .sort((a, b) => a.at - b.at)
    .map(({ station, at, soc, planned }) => ({
      station,
      planned,
      kmAhead: at - km,
      // Behind the next planned stop the battery follows the plan again.
      arrivalSocPct: clampSoc(
        soc + (nextPlannedKm === undefined || at <= nextPlannedKm ? socDelta : 0),
      ),
    }));
}

/** How far ahead a service area is still preferred over the very next charger. */
const BREAK_SEARCH_KM = 40;

/** Next charger for an unplanned break: a likely service area soon, otherwise the nearest one. */
export function breakCharger(
  ahead: UpcomingCharger[],
  minArrivalSocPct: number,
): UpcomingCharger | undefined {
  const reachable = ahead.filter((c) => c.kmAhead >= 2 && c.arrivalSocPct >= minArrivalSocPct);
  return (
    reachable.find((c) => c.kmAhead <= BREAK_SEARCH_KM && isLikelyRestHub(c.station)) ??
    reachable[0]
  );
}

/** Distance to a full stop from which other chargers are offered. */
export const SWAP_RANGE_KM = 60;
/** How far before or behind the full stop they may lie. */
const BACKUP_RANGE_KM = 50;

/**
 * Chargers to use instead of a full next stop, best first: ahead of the car and within reach
 * without charging at that stop. `ahead` comes from `upcomingChargers` with the same `socDelta`.
 */
export function backupChargers(
  plan: RoutePlanResponse,
  ahead: UpcomingCharger[],
  fullStop: PlannedChargingStop,
  km: number,
  socDelta: number,
  limits: { minArrivalSocPct: number; maxDcPowerKw: number },
): UpcomingCharger[] {
  const stopAhead = fullStop.distanceFromStartKm - km;
  const socPerKm = averageSocPerKm(plan);
  const score = (c: UpcomingCharger) =>
    Math.min(c.station.maxPowerKw, limits.maxDcPowerKw) -
    c.station.distanceFromRouteKm * 18 -
    Math.abs(c.kmAhead - stopAhead) * 0.5;
  return ahead
    .filter((c) => !c.planned && Math.abs(c.kmAhead - stopAhead) <= BACKUP_RANGE_KM)
    .map((c) => {
      // The plan counts on the charge at the full stop, which is missing behind it.
      const missing = plan.chargingStops.filter(
        (s) =>
          s.distanceFromStartKm >= fullStop.distanceFromStartKm &&
          s.distanceFromStartKm - km < c.kmAhead,
      );
      const soc = missing.length
        ? c.arrivalSocPct - chargedSoc(missing) + socDelta
        : c.arrivalSocPct;
      return {
        ...c,
        arrivalSocPct: clampSoc(soc - c.station.distanceFromRouteKm * socPerKm),
      };
    })
    .filter((c) => c.arrivalSocPct >= limits.minArrivalSocPct)
    .sort((a, b) => score(b) - score(a));
}

export interface DynamicDriveInput {
  nowMs: number;
  lastReplanMs: number;
  autoReplanEnabled: boolean;
  pending: boolean;
  hasGps: boolean;
  offRoute: boolean;
  remainingKm: number;
  actualSocPct?: number;
  expectedSocPct?: number;
  isCharging: boolean;
  nextStop: PlannedChargingStop | null;
  /** Stop the car has just driven past without charging, see `skippedStop`. */
  skippedStopId?: string;
  kmToNextStop: number | null;
  nextStopFull: boolean;
  /** Best charger to use instead of a full next stop, see `backupChargers`. */
  backup?: ChargerStation;
  planArrivalSocPct: number;
  hasPlannedStops: boolean;
  minChargerArrivalSocPct: number;
  minDestinationSocPct: number;
}

export type DynamicReplanDecision =
  | { action: 'none' }
  | {
      action: 'auto_replan';
      reason: 'soc_low' | 'soc_surplus' | 'off_route' | 'stop_skipped';
      /** Actual minus expected battery level, where both are known. */
      socDeltaPct?: number;
    }
  | {
      action: 'suggest_swap';
      reason: 'charger_full';
      fromStationId: string;
      toStation: ChargerStation;
    };

/** A planned stop up to 20 km behind the car whose charge is missing in the live reading. */
export function skippedStop(
  plan: RoutePlanResponse,
  km: number,
  liveSocPct?: number,
): PlannedChargingStop | undefined {
  if (liveSocPct === undefined) return undefined;
  const passed = plan.chargingStops.filter((s) => s.distanceFromStartKm < km - AT_STOP_KM).at(-1);
  if (!passed || km - passed.distanceFromStartKm > 20) return undefined;
  return liveSocPct < (passed.arrivalSocPct + passed.departureSocPct) / 2 ? passed : undefined;
}

/**
 * Computes the projected arrival SoC at the next stop (or destination) by shifting the planned
 * arrival SoC by the current live SoC delta (actual - expected).
 */
export function projectArrivalSocPct(
  plannedArrivalSocPct: number,
  actualSocPct?: number,
  expectedSocPct?: number,
): number {
  if (actualSocPct === undefined || expectedSocPct === undefined) {
    return plannedArrivalSocPct;
  }
  return Math.max(0, Math.min(100, plannedArrivalSocPct + (actualSocPct - expectedSocPct)));
}

/**
 * Pure decision engine for dynamic in-drive charging optimization.
 * Enforces strict cooldowns and safety guards (never auto-replans while charging,
 * near the destination, or while a replan is already in flight).
 */
export function evaluateDynamicReplan(input: DynamicDriveInput): DynamicReplanDecision {
  if (input.pending || input.isCharging || input.remainingKm < 2.5) {
    return { action: 'none' };
  }

  // 1. Live full-station swap suggestion (always offered proactively as 1-tap choice, even if auto-replan is off)
  if (
    input.nextStop &&
    input.nextStopFull &&
    input.kmToNextStop !== null &&
    input.kmToNextStop <= SWAP_RANGE_KM &&
    input.backup
  ) {
    return {
      action: 'suggest_swap',
      reason: 'charger_full',
      fromStationId: input.nextStop.station.id,
      toStation: input.backup,
    };
  }

  if (!input.autoReplanEnabled || !input.hasGps) {
    return { action: 'none' };
  }

  const sinceLastMs = input.lastReplanMs > 0 ? input.nowMs - input.lastReplanMs : Infinity;

  // 2. Off-route auto-replan; without a reading the caller falls back to estimateSoc
  if (input.offRoute && sinceLastMs >= AUTO_REPLAN_OFF_ROUTE_COOLDOWN_MS) {
    return {
      action: 'auto_replan',
      reason: 'off_route',
    };
  }

  // 3. The driver passed a planned stop on purpose: plan on without sending them back
  if (input.skippedStopId && sinceLastMs >= AUTO_REPLAN_OFF_ROUTE_COOLDOWN_MS) {
    return { action: 'auto_replan', reason: 'stop_skipped' };
  }

  if (input.actualSocPct === undefined || input.expectedSocPct === undefined) {
    return { action: 'none' };
  }

  const socDelta = input.actualSocPct - input.expectedSocPct;

  // 4. Battery below plan or projected reserve breach
  const projectedNextStopSoc = input.nextStop
    ? projectArrivalSocPct(input.nextStop.arrivalSocPct, input.actualSocPct, input.expectedSocPct)
    : null;
  const projectedDestSoc = projectArrivalSocPct(
    input.planArrivalSocPct,
    input.actualSocPct,
    input.expectedSocPct,
  );

  const nextStopReserveBreached =
    projectedNextStopSoc !== null && projectedNextStopSoc < input.minChargerArrivalSocPct - 2;
  const destReserveBreached =
    !input.hasPlannedStops && projectedDestSoc < input.minDestinationSocPct - 2;

  if (
    (socDelta <= -5 || nextStopReserveBreached || destReserveBreached) &&
    sinceLastMs >= AUTO_REPLAN_SOC_COOLDOWN_MS
  ) {
    return {
      action: 'auto_replan',
      reason: 'soc_low',
      socDeltaPct: Math.round(socDelta),
    };
  }

  // 5. Significant positive SoC surplus -> shorten or skip upcoming charging stop
  if (
    socDelta >= 7 &&
    input.hasPlannedStops &&
    input.remainingKm >= 25 &&
    sinceLastMs >= AUTO_REPLAN_SURPLUS_COOLDOWN_MS
  ) {
    return {
      action: 'auto_replan',
      reason: 'soc_surplus',
      socDeltaPct: Math.round(socDelta),
    };
  }

  return { action: 'none' };
}

export type LiveChargingStatus = {
  currentSocPct: number;
  livePowerKw: number | null;
} & (
  | {
      stationId: string;
      stationName: string;
      arrivalSocPct: number;
      targetSocPct: number;
      remainingSocPct: number;
      remainingEnergyKwh: number;
      estimatedRemainingMin: number;
      readyToContinue: boolean;
      progressPct: number;
      /** The station delivers far less than it could at this battery level. */
      slowCharger: boolean;
    }
  | {
      stationId: null;
      stationName: null;
      arrivalSocPct: null;
      targetSocPct: null;
      remainingSocPct: null;
      remainingEnergyKwh: null;
      estimatedRemainingMin: null;
      readyToContinue: false;
      progressPct: null;
      slowCharger: false;
    }
);

/**
 * Evaluates an active DC/AC charging session during a live drive using real telemetry
 * (SoC, live chargingPowerKw, live batteryTempC) and the vehicle's charging curve.
 */
export function evaluateLiveChargingSession(params: {
  reading: LiveSocReading | null;
  plan: RoutePlanResponse;
  position: (LatLng & { km: number }) | null;
  vehicle: VehicleProfile;
  options: TripOptions;
}): LiveChargingStatus | null {
  const { reading, plan, position, vehicle, options } = params;
  if (!reading?.isCharging) return null;

  const currentSocPct = Math.max(0, Math.min(100, Math.round(reading.socPct)));

  const livePowerKw =
    typeof reading.chargingPowerKw === 'number' &&
    Number.isFinite(reading.chargingPowerKw) &&
    reading.chargingPowerKw > 0.5
      ? Number(reading.chargingPowerKw.toFixed(1))
      : null;

  // Both the route pass and the physical position need to match the stop's plan.
  const candidates = position
    ? plan.chargingStops.filter(
        (stop) =>
          Math.abs(stop.distanceFromStartKm - position.km) <= AT_STOP_KM &&
          haversineDistanceM(position, stop.station) <= 500,
      )
    : [];
  const matchedStop = candidates.length === 1 ? candidates[0] : null;
  if (!matchedStop || !(matchedStop.departureSocPct >= 0 && matchedStop.departureSocPct <= 100)) {
    return {
      stationId: null,
      stationName: null,
      currentSocPct,
      arrivalSocPct: null,
      targetSocPct: null,
      remainingSocPct: null,
      remainingEnergyKwh: null,
      livePowerKw,
      estimatedRemainingMin: null,
      readyToContinue: false,
      progressPct: null,
      slowCharger: false,
    };
  }

  const usableKwh = Math.max(10, vehicle.batteryUsableKwh);
  const targetSocPct = Math.round(matchedStop.departureSocPct);
  const arrivalSocPct = Math.min(currentSocPct, Math.round(matchedStop.arrivalSocPct));
  const remainingSocPct = Math.max(0, targetSocPct - currentSocPct);
  const remainingEnergyKwh = Number(((remainingSocPct / 100) * usableKwh).toFixed(1));
  const readyToContinue = reading.socPct >= matchedStop.departureSocPct;

  let estimatedRemainingMin = 0;
  if (!readyToContinue) {
    const stationCapKw = matchedStop.station.maxPowerKw;
    const effectiveCapKw = livePowerKw ? Math.min(stationCapKw, livePowerKw) : stationCapKw;
    const tempC =
      typeof reading.batteryTempC === 'number' && Number.isFinite(reading.batteryTempC)
        ? reading.batteryTempC
        : plan.weather.avgTempC;

    const curveSim = simulateChargingSession(
      vehicle,
      currentSocPct,
      targetSocPct,
      effectiveCapKw,
      tempC,
      options.batteryPreconditioning,
      45,
      true,
    );
    // Remove initial 1.5 min handshake overhead since car is already plugged in & charging
    estimatedRemainingMin = Math.max(1, Math.round(Math.max(0, curveSim.chargeTimeMin - 1.5)));
  }

  const span = Math.max(1, targetSocPct - arrivalSocPct);
  const progressPct = readyToContinue
    ? 100
    : Math.max(0, Math.min(99, Math.round(((currentSocPct - arrivalSocPct) / span) * 100)));

  const slowCharger =
    !readyToContinue &&
    livePowerKw !== null &&
    matchedStop.station.maxPowerKw >= 100 &&
    currentSocPct < 65 &&
    livePowerKw < 48;

  return {
    stationId: matchedStop.station.id,
    stationName: matchedStop.station.name,
    currentSocPct,
    arrivalSocPct,
    targetSocPct,
    remainingSocPct,
    remainingEnergyKwh,
    livePowerKw,
    estimatedRemainingMin,
    readyToContinue,
    progressPct,
    slowCharger,
  };
}
