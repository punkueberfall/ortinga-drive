import { visitDistances } from './journey.js';
import { evaluateStopPricing } from './pricing.js';
import {
  calculateSegmentEnergy,
  estimatePreconditioning,
  resolveCargoMode,
  simulateChargingSession,
} from './physics.js';
import type {
  ChargerStation,
  EnergyBreakdown,
  PlannedChargingStop,
  RouteProfilePoint,
  TripOptions,
  VehicleProfile,
  WaypointChargeReset,
} from './types.js';

/** Fixed time per charging stop for plugging in, payment and leaving (min). */
const STOP_OVERHEAD_MIN = 3;

function overnightDepartureSoc(arrivalSocPct: number, reset: WaypointChargeReset): number {
  return Math.max(arrivalSocPct, reset.departureSocPct);
}

function routeWaypointResets(
  resets: WaypointChargeReset[],
  distanceKm: number,
): WaypointChargeReset[] {
  return resets
    .filter((r) => r.km > 0.5 && r.km < distanceKm - 0.5 && Number.isFinite(r.departureSocPct))
    .map((r) => ({ ...r, departureSocPct: Math.max(10, Math.min(100, r.departureSocPct)) }))
    .sort((a, b) => a.km - b.km);
}
/** Assumed average speed on the off-route detour to a charger and back (km/h). */
const DETOUR_AVG_SPEED_KMH = 48;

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
}

/** Lowest charge target the planner uses; lower targets make most long trips infeasible. */
export const MIN_CHARGE_TARGET_SOC_PCT = 60;

/**
 * Resolves the starting battery temperature used for DC preconditioning and charge curves.
 * When preheated in a garage / at a wallbox (and no live battery sensor overrides it),
 * the first leg starts at least at 16 °C.
 */
function effectiveBatteryTempC(
  ambientTempC: number,
  options: TripOptions,
  isFirstLeg: boolean,
): number {
  if (typeof options.liveBatteryTempC === 'number' && Number.isFinite(options.liveBatteryTempC)) {
    return options.liveBatteryTempC;
  }
  if (isFirstLeg && options.preheatedAtDeparture) {
    return Math.max(ambientTempC, 16);
  }
  return ambientTempC;
}

export function evaluateRouteSegments(
  samples: RouteSample[],
  vehicle: VehicleProfile,
  options: TripOptions,
): {
  evaluated: EvaluatedSample[];
  breakdown: EnergyBreakdown;
  totalDurationSec: number;
} {
  const evaluated: EvaluatedSample[] = [];
  const breakdown: EnergyBreakdown = {
    totalKwh: 0,
    aerodynamicKwh: 0,
    rollingKwh: 0,
    elevationNetKwh: 0,
    elevationClimbKwh: 0,
    regenRecoveredKwh: 0,
    hvacAndAuxKwh: 0,
    windImpactKwh: 0,
  };

  let cumEnergyKwh = 0;
  let cumDurationSec = 0;

  for (let i = 0; i < samples.length; i++) {
    const curr = samples[i];
    if (i === 0) {
      evaluated.push({
        ...curr,
        segDistanceKm: 0,
        segEnergyKwh: 0,
        segDurationSec: 0,
        cumEnergyKwh: 0,
        cumDurationSec: 0,
        consumptionKwhPer100: vehicle.referenceConsumption110Kwh100,
      });
      continue;
    }

    const prev = samples[i - 1];
    const segDistanceKm = Math.max(0, curr.distanceKm - prev.distanceKm);
    const segRes = calculateSegmentEnergy(
      {
        distanceM: segDistanceKm * 1000,
        elevationDeltaM: curr.elevationM - prev.elevationM,
        avgElevationM: (curr.elevationM + prev.elevationM) / 2,
        speedKmh: curr.speedKmh,
        tempC: curr.tempC,
        headwindKmh: curr.headwindKmh,
        precipitationMm: curr.precipitationMm,
      },
      vehicle,
      options,
    );

    let segHvacKwh = segRes.hvacAndAuxKwh;
    let segTotalKwh = segRes.totalKwh;
    if (options.preheatedAtDeparture && curr.tempC < 10 && curr.distanceKm <= 25) {
      const savedHvacKwh = segHvacKwh * 0.45;
      segHvacKwh -= savedHvacKwh;
      segTotalKwh -= savedHvacKwh;
    }

    cumEnergyKwh += segTotalKwh;
    cumDurationSec += segRes.durationSec;

    breakdown.totalKwh += segTotalKwh;
    breakdown.aerodynamicKwh += segRes.aerodynamicKwh;
    breakdown.rollingKwh += segRes.rollingKwh;
    breakdown.elevationNetKwh += segRes.elevationNetKwh;
    breakdown.elevationClimbKwh += segRes.elevationClimbKwh;
    breakdown.regenRecoveredKwh += segRes.regenRecoveredKwh;
    breakdown.hvacAndAuxKwh += segHvacKwh;
    breakdown.windImpactKwh += segRes.windImpactKwh;

    const consumptionKwhPer100 =
      segDistanceKm > 0.05
        ? Math.max(-25, Math.min(60, (segTotalKwh / segDistanceKm) * 100))
        : vehicle.referenceConsumption110Kwh100;

    evaluated.push({
      ...curr,
      segDistanceKm,
      segEnergyKwh: segTotalKwh,
      segDurationSec: segRes.durationSec,
      cumEnergyKwh,
      cumDurationSec,
      consumptionKwhPer100,
    });
  }

  return { evaluated, breakdown, totalDurationSec: cumDurationSec };
}

function interpolateSampleAtKm(evaluated: EvaluatedSample[], km: number): EvaluatedSample {
  if (!evaluated.length) {
    throw new Error('Route has no sample points');
  }
  if (km <= evaluated[0].distanceKm) return evaluated[0];
  const last = evaluated[evaluated.length - 1];
  if (km >= last.distanceKm) return last;

  // Binary search for the segment containing `km` (O(log S) instead of linear scan)
  let lo = 0;
  let hi = evaluated.length - 2;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (evaluated[mid + 1].distanceKm < km) {
      lo = mid + 1;
    } else if (evaluated[mid].distanceKm > km) {
      hi = mid - 1;
    } else {
      lo = mid;
      break;
    }
  }
  const a = evaluated[Math.min(lo, evaluated.length - 2)];
  const b = evaluated[Math.min(lo + 1, evaluated.length - 1)];
  const span = Math.max(0.0001, b.distanceKm - a.distanceKm);
  const t = Math.max(0, Math.min(1, (km - a.distanceKm) / span));
  return {
    lat: a.lat + t * (b.lat - a.lat),
    lng: a.lng + t * (b.lng - a.lng),
    distanceKm: km,
    elevationM: a.elevationM + t * (b.elevationM - a.elevationM),
    speedKmh: a.speedKmh + t * (b.speedKmh - a.speedKmh),
    tempC: a.tempC + t * (b.tempC - a.tempC),
    headwindKmh: a.headwindKmh + t * (b.headwindKmh - a.headwindKmh),
    precipitationMm: a.precipitationMm + t * (b.precipitationMm - a.precipitationMm),
    segDistanceKm: 0,
    segEnergyKwh: 0,
    segDurationSec: 0,
    cumEnergyKwh: a.cumEnergyKwh + t * (b.cumEnergyKwh - a.cumEnergyKwh),
    cumDurationSec: a.cumDurationSec + t * (b.cumDurationSec - a.cumDurationSec),
    consumptionKwhPer100: a.consumptionKwhPer100,
  };
}

interface LegEnergy {
  endDeltaKwh: number;
  peakDeltaKwh: number;
  /** Net energy from the lowest point of the cumulative curve (end of the regeneration) to the end. */
  endFromLowKwh: number;
  /** Largest net energy use between any two points of the leg. */
  maxClimbKwh: number;
}

/**
 * Finds the peak cumulative energy needed between fromKm and toKm
 * (crucial for mountain passes where you need enough SoC to crest the peak!).
 */
function maxEnergyBetweenKm(evaluated: EvaluatedSample[], fromKm: number, toKm: number): LegEnergy {
  const startEnergy = interpolateSampleAtKm(evaluated, fromKm).cumEnergyKwh;
  const endEnergy = interpolateSampleAtKm(evaluated, toKm).cumEnergyKwh;
  const end = endEnergy - startEnergy;
  let peak = end;
  let low = 0;
  let climb = 0;

  for (const s of evaluated) {
    if (s.distanceKm > fromKm && s.distanceKm < toKm) {
      const delta = s.cumEnergyKwh - startEnergy;
      if (delta > peak) peak = delta;
      if (delta < low) low = delta;
      if (delta - low > climb) climb = delta - low;
    }
  }
  const endFromLowKwh = Math.max(0, end - low);

  return {
    endDeltaKwh: end,
    peakDeltaKwh: peak,
    endFromLowKwh,
    maxClimbKwh: Math.max(climb, endFromLowKwh),
  };
}

/**
 * SoC at the end of a leg and its lowest point. A full battery cannot take more energy, so what a
 * descent would add above 100 % is lost and the rest of the leg counts from 100 % at best.
 */
function socAfterLeg(
  startSocPct: number,
  leg: LegEnergy,
  usableKwh: number,
  extraKwh = 0,
): { endSocPct: number; minSocPct: number } {
  const pct = (kwh: number) => ((kwh + extraKwh) / usableKwh) * 100;
  return {
    endSocPct: Math.min(startSocPct - pct(leg.endDeltaKwh), 100 - pct(leg.endFromLowKwh)),
    minSocPct: Math.min(
      startSocPct - pct(Math.max(leg.endDeltaKwh, leg.peakDeltaKwh)),
      100 - pct(leg.maxClimbKwh),
    ),
  };
}

export function isLikelyRestHub(station: ChargerStation): boolean {
  const labelLower =
    `${station.name} ${station.operator} ${station.address ?? ''} ${station.amenitiesText ?? ''}`.toLowerCase();
  return (
    labelLower.includes('rast') ||
    labelLower.includes('autohof') ||
    labelLower.includes('landzeit') ||
    labelLower.includes('rosenberger') ||
    labelLower.includes('marché') ||
    labelLower.includes('asfinag') ||
    labelLower.includes('omv') ||
    labelLower.includes('shell') ||
    labelLower.includes('aral') ||
    labelLower.includes('ionity') ||
    labelLower.includes('fastned') ||
    (station.stallCount ?? 0) >= 4
  );
}

function isInMealBreakWindow(station: ChargerStation, options: TripOptions): boolean {
  const mb = options.mealBreak;
  if (!mb?.enabled) return false;
  const targetKm = Math.max(40, mb.afterHours * 105);
  return Math.abs(station.routeKm - targetKm) <= 65 && isLikelyRestHub(station);
}

/** Collects partner network IDs from all enabled charging cards in the user's wallet. */
export function getWalletPartnerNetworkIds(options: TripOptions): Set<string> {
  const ids = new Set<string>();
  for (const card of options.chargingCards ?? []) {
    if (!card.enabled) continue;
    for (const netId of card.partnerNetworkIds ?? []) {
      if (netId) ids.add(netId);
    }
  }
  return ids;
}

function computeStationPreferencePenaltyMin(
  station: ChargerStation,
  options: TripOptions,
  lockedIds: Set<string>,
  favoriteIds: Set<string> = new Set(),
): number {
  if (lockedIds.has(station.id) || favoriteIds.has(station.id)) return 0;

  let penalty = 0;

  const walletNets = options.preferWalletNetworksOnly
    ? getWalletPartnerNetworkIds(options)
    : new Set<string>();
  const isWalletPartner = Boolean(station.networkId && walletNets.has(station.networkId));

  // Network preference (non-negative relative penalty so extra stops never yield negative cost)
  if (walletNets.size > 0) {
    if (!isWalletPartner) penalty += 30;
  } else {
    const pref = station.networkId
      ? (options.networkPreferences[station.networkId] ?? 'neutral')
      : 'neutral';
    if (pref === 'neutral') penalty += 3.5;
    if (pref === 'avoid') penalty += 38;
  }

  // Stall count reliability
  if (station.stallCount && station.stallCount < 4) {
    penalty += 1.5;
  }
  if (station.maxPowerKw < 75) penalty += 6;

  // Amenities & towing preference (trailers/caravans strongly favor pull-through & multi-stall hubs)
  const am = options.amenities;
  const cargo = resolveCargoMode(options);
  const towing = cargo === 'trailer_small' || cargo === 'caravan';
  if (towing) {
    if (station.pullThrough) {
      // Pull-through trailer stalls avoid unhitching — zero towing penalty!
    } else {
      penalty += isLikelyRestHub(station) ? 5 : 13;
      if ((station.stallCount ?? 0) < 4) penalty += 4;
    }
  } else if (am && (am.restroom || am.trailerFriendly || am.dogFriendly || am.familyFriendly)) {
    if (am.trailerFriendly && !station.pullThrough) {
      penalty += isLikelyRestHub(station) ? 3 : 7;
    } else if (!isLikelyRestHub(station)) {
      penalty += 5;
    }
  }

  // Live availability
  if (station.availability && station.availability.total > 0) {
    if (station.availability.available === 0) {
      penalty += 26; // All stalls currently occupied!
    } else if (station.availability.available === 1) {
      penalty += 2;
    }
  }

  // If user has personal favorites, slightly prefer them over non-favorites
  if (favoriteIds.size > 0) {
    penalty += 4;
  }

  return Math.max(0, penalty);
}

/**
 * Rough cost of one typical 30 kWh stop, weighted like the 'cheapest' objective of the solver.
 * Without the price, the preselection would drop cheap chargers before the solver sees them.
 */
function cheapestStopCost(
  station: ChargerStation,
  options: TripOptions,
  lockedIds: Set<string>,
  favoriteIds: Set<string>,
): number {
  const chargeTimeMin = (30 / Math.min(100, Math.max(1, station.maxPowerKw))) * 60;
  const { bestQuote } = evaluateStopPricing({
    networkId: station.networkId,
    energyAddedKwh: 30,
    chargeTimeMin,
    adHocPrice: station.adHocPrice,
    chargingCards: options.chargingCards,
    networkPricesEurPerKwh: options.networkPricesEurPerKwh,
    fallbackPriceEurPerKwh: options.defaultFallbackPriceEurPerKwh,
  });
  const detourMin = ((station.distanceFromRouteKm * 2) / DETOUR_AVG_SPEED_KMH) * 60;
  return cheapestObjective(
    bestQuote.estimatedCostEur,
    chargeTimeMin + detourMin,
    computeStationPreferencePenaltyMin(station, options, lockedIds, favoriteIds),
  );
}

function cheapestObjective(costEur: number, timeMin: number, preferencePenaltyMin: number): number {
  return costEur * 5.0 + timeMin * 0.22 + preferencePenaltyMin * 0.45;
}

/**
 * Downsamples dense corridor chargers within `[startKm, endKm]` to at most ~48 high-quality
 * candidates while always preserving locked & favorite chargers and evenly covering the leg.
 */
function selectDpCandidates(
  chargers: ChargerStation[],
  startKm: number,
  endKm: number,
  options: TripOptions,
  lockedIds: Set<string>,
  favoriteIds: Set<string> = new Set(),
): ChargerStation[] {
  if (chargers.length <= 48) return chargers;

  const pinned = chargers.filter((c) => lockedIds.has(c.id) || favoriteIds.has(c.id));
  const others = chargers.filter((c) => !lockedIds.has(c.id) && !favoriteIds.has(c.id));

  // Bucket into ~24 slices spanning [startKm, endKm] and keep top 2 stations per slice
  const spanKm = Math.max(1, endKm - startKm);
  const sliceCount = Math.max(8, Math.min(24, Math.ceil(spanKm / 40)));
  const sliceKm = spanKm / sliceCount;
  const kept = new Map<string, ChargerStation>();
  for (const c of pinned) kept.set(c.id + '@' + c.routeKm, c);
  const score = (c: ChargerStation) =>
    options.routeOptimizationGoal === 'cheapest'
      ? -cheapestStopCost(c, options, lockedIds, favoriteIds)
      : c.maxPowerKw * 0.4 -
        c.distanceFromRouteKm * 18 -
        computeStationPreferencePenaltyMin(c, options, lockedIds, favoriteIds) * 3;

  for (let s = 0; s < sliceCount; s++) {
    const lo = startKm + s * sliceKm;
    const hi = startKm + (s + 1) * sliceKm;
    const isLast = s === sliceCount - 1;
    const inSlice = others
      .filter((c) => c.routeKm >= lo && (isLast ? c.routeKm <= hi : c.routeKm < hi))
      .map((c) => ({ c, score: score(c) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 2);
    for (const { c } of inSlice) kept.set(c.id + '@' + c.routeKm, c);
  }

  return Array.from(kept.values()).sort((a, b) => a.routeKm - b.routeKm);
}

interface DpChoice {
  station: ChargerStation;
  arrivalSocPct: number;
  departureSocPct: number;
  legIndex?: number;
}

/**
 * Dynamic Programming / Shortest-Path State-Space Solver over corridor chargers & discrete departure SoC buckets.
 * Globally optimizes total trip time ('fastest') or total charging cost ('cheapest') while strictly obeying
 * mountain-pass peak energy, min arrival SoC, max charge limit, and locked chargers.
 */
function solveChargingStopsDp(params: {
  evaluated: EvaluatedSample[];
  candidates: ChargerStation[];
  startKm?: number;
  endKm?: number;
  startSocPct?: number;
  destMinSocPct?: number;
  totalDistanceKm: number;
  avgKwhPerKm: number;
  usableKwh: number;
  vehicle: VehicleProfile;
  options: TripOptions;
  lockedSet: Set<string>;
  lockedTargets?: Record<string, number>;
  favoriteSet: Set<string>;
  floorSoc: number;
  minSafeMidwaySoc: number;
}): { choices: DpChoice[]; arrivalSocPct: number } | null {
  const {
    evaluated,
    candidates,
    totalDistanceKm,
    avgKwhPerKm,
    usableKwh,
    vehicle,
    options,
    lockedSet,
    lockedTargets = {},
    favoriteSet,
    floorSoc,
    minSafeMidwaySoc,
  } = params;
  const legStartKm = params.startKm ?? 0;
  const legEndKm = params.endKm ?? totalDistanceKm;
  const legStartSocPct = params.startSocPct ?? options.startSocPct;
  const legDestMinSocPct = params.destMinSocPct ?? options.minDestinationSocPct;
  const isFirstLeg = legStartKm === 0;

  const N = candidates.length;
  const DEST = N + 1;
  const userMaxLimit = Math.max(
    MIN_CHARGE_TARGET_SOC_PCT,
    Math.min(100, options.maxChargeTargetSocPct || 100),
  );
  const strategy = options.chargeStopStrategy ?? 'optimal';
  const goal = options.routeOptimizationGoal ?? 'fastest';
  const stopPenaltyMin = strategy === 'fewest' ? 16 : strategy === 'fewer' ? 7 : 2.5;

  // Node coordinates (km) and one-way detour energy (kWh)
  const nodeKm = (idx: number): number => {
    if (idx === 0) return legStartKm;
    if (idx === DEST) return legEndKm;
    return candidates[idx - 1].routeKm;
  };
  const nodeDetourKwh = (idx: number): number => {
    if (idx === 0 || idx === DEST) return 0;
    return candidates[idx - 1].distanceFromRouteKm * avgKwhPerKm;
  };

  // Precompute pairwise leg energy & peak energy in O(N * (N + S)) via a single monotonic
  // forward sweep per start node u (replacing nested O(N^2 * S) scans).
  const nodeKms = new Float64Array(DEST + 1);
  const nodeCumKwh = new Float64Array(DEST + 1);
  for (let i = 0; i <= DEST; i++) {
    nodeKms[i] = nodeKm(i);
    nodeCumKwh[i] = interpolateSampleAtKm(evaluated, nodeKms[i]).cumEnergyKwh;
  }

  const legEndKwh = new Float64Array((DEST + 1) * (DEST + 1));
  const legPeakKwh = new Float64Array((DEST + 1) * (DEST + 1));
  const legEndFromLowKwh = new Float64Array((DEST + 1) * (DEST + 1));
  const legMaxClimbKwh = new Float64Array((DEST + 1) * (DEST + 1));
  const stride = DEST + 1;
  const sampleCount = evaluated.length;
  for (let u = 0; u <= N; u++) {
    const kmU = nodeKms[u];
    const startEnergy = nodeCumKwh[u];
    // Advance sample pointer past kmU once per start node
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
      const endDelta = nodeCumKwh[v] - startEnergy;
      const peakDelta =
        runningMaxCum === -Infinity ? endDelta : Math.max(endDelta, runningMaxCum - startEnergy);
      legEndKwh[u * stride + v] = endDelta;
      legPeakKwh[u * stride + v] = peakDelta;
      const endFromLow = Math.max(0, nodeCumKwh[v] - runningLowCum);
      legEndFromLowKwh[u * stride + v] = endFromLow;
      legMaxClimbKwh[u * stride + v] = Math.max(runningClimb, endFromLow);
    }
  }

  // Track indices of locked chargers (1..N) that MUST NOT be skipped
  const lockedIndices: number[] = [];
  for (let i = 1; i <= N; i++) {
    if (lockedSet.has(candidates[i - 1].id)) {
      lockedIndices.push(i);
    }
  }
  const hasLockedBetween = (u: number, v: number): boolean => {
    for (const li of lockedIndices) {
      if (li > u && li < v) return true;
    }
    return false;
  };

  // DP state table: dp[node] maps integer departure SoC (0..100) -> best cumulative cost + parent pointer
  interface StateRecord {
    cost: number;
    prevNode: number;
    prevDepSoc: number;
    arrivalSocPct: number;
    departureSocPct: number;
  }

  const dp: Array<Map<number, StateRecord>> = Array.from(
    { length: DEST + 1 },
    () => new Map<number, StateRecord>(),
  );

  const startSocInt = Math.round(legStartSocPct);
  dp[0].set(startSocInt, {
    cost: 0,
    prevNode: -1,
    prevDepSoc: -1,
    arrivalSocPct: legStartSocPct,
    departureSocPct: legStartSocPct,
  });

  // Precompute sample temps and drive times relative to leg start (crucial for Day 2+ cold packs)
  const legStartDurationSec = interpolateSampleAtKm(evaluated, legStartKm).cumDurationSec;
  const nodeTempC: number[] = [15];
  const nodeDriveMin: number[] = [0];
  for (let i = 1; i <= N; i++) {
    const sample = interpolateSampleAtKm(evaluated, candidates[i - 1].routeKm);
    nodeTempC.push(effectiveBatteryTempC(sample.tempC, options, isFirstLeg));
    nodeDriveMin.push(Math.max(0, (sample.cumDurationSec - legStartDurationSec) / 60));
  }

  for (let u = 0; u <= N; u++) {
    const statesU = dp[u];
    if (statesU.size === 0) continue;

    // Process departure SoC states in ascending order. States are keyed by integer SoC,
    // so a node holds at most 101 of them; there is no further Pareto pruning.
    const stateEntries = Array.from(statesU.entries()).sort((a, b) => a[0] - b[0]);

    for (const [depSocU, recU] of stateEntries) {
      const returnDetourU = nodeDetourKwh(u);

      for (let v = u + 1; v <= DEST; v++) {
        // Never skip a locked charger!
        if (hasLockedBetween(u, v)) continue;

        const kmU = nodeKm(u);
        const kmV = nodeKm(v);
        const vLocked = v < DEST && lockedSet.has(candidates[v - 1].id);
        if (u > 0 && v < DEST && !vLocked && kmV - kmU < 8) continue;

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
        const edge = u * stride + v;
        const { endSocPct: arrivalSocV, minSocPct: minSocOnLeg } = socAfterLeg(
          recU.departureSocPct,
          {
            endDeltaKwh: legEndKwh[edge],
            peakDeltaKwh: legPeakKwh[edge],
            endFromLowKwh: legEndFromLowKwh[edge],
            maxClimbKwh: legMaxClimbKwh[edge],
          },
          usableKwh,
          returnDetourU + entryDetourV + precondKwhV,
        );

        if (v === DEST) {
          if (arrivalSocV < legDestMinSocPct || minSocOnLeg < minSafeMidwaySoc) {
            continue;
          }
          // Reward slight excess arrival SoC weakly so ties favor comfortable buffer
          const finalCost = recU.cost - Math.max(0, arrivalSocV - legDestMinSocPct) * 0.01;
          const destBucket = Math.round(arrivalSocV);
          const existing = dp[DEST].get(destBucket);
          if (!existing || finalCost < existing.cost) {
            dp[DEST].set(destBucket, {
              cost: finalCost,
              prevNode: u,
              prevDepSoc: depSocU,
              arrivalSocPct: arrivalSocV,
              departureSocPct: arrivalSocV,
            });
          }
          continue;
        }

        // v is a charging station
        if (arrivalSocV < floorSoc || minSocOnLeg < floorSoc) {
          continue;
        }

        const stationV = candidates[v - 1];
        const rawForced = lockedTargets[stationV.id];
        const forcedMinDep =
          typeof rawForced === 'number' && Number.isFinite(rawForced)
            ? Math.max(20, Math.min(100, Math.round(rawForced)))
            : undefined;
        const effectiveMaxTarget = vLocked
          ? Math.max(userMaxLimit, forcedMinDep ?? 0, Math.min(100, Math.ceil(arrivalSocV + 1)))
          : userMaxLimit;
        const minChargeTo = vLocked
          ? Math.min(effectiveMaxTarget, Math.max(Math.ceil(arrivalSocV + 1), forcedMinDep ?? 0))
          : Math.min(userMaxLimit, Math.ceil(arrivalSocV + 6));
        if (minChargeTo > effectiveMaxTarget) continue;

        // Build candidate departure SoC targets:
        // 1. Exact SoC needed to reach Destination directly (if feasible & no locked charger ahead)
        // 2. Discrete 5% buckets from minChargeTo up to effectiveMaxTarget
        const targetSet = new Set<number>();

        if (!hasLockedBetween(v, DEST)) {
          const remEndKwh = legEndKwh[v * stride + DEST] + nodeDetourKwh(v);
          const remPeakKwh = Math.max(remEndKwh, legPeakKwh[v * stride + DEST] + nodeDetourKwh(v));
          const needDest = legDestMinSocPct + (remEndKwh / usableKwh) * 100;
          const needPeak = minSafeMidwaySoc + (remPeakKwh / usableKwh) * 100;
          const exactFinish = Math.ceil(Math.max(needDest, needPeak) + 0.5);
          if (exactFinish >= minChargeTo && exactFinish <= effectiveMaxTarget) {
            targetSet.add(exactFinish);
          }
        }

        const firstBucket = Math.ceil(minChargeTo / 5) * 5;
        for (let b = firstBucket; b <= effectiveMaxTarget; b += 5) {
          targetSet.add(b);
        }
        targetSet.add(effectiveMaxTarget);
        if (forcedMinDep !== undefined) {
          targetSet.add(Math.max(forcedMinDep, Math.min(100, Math.ceil(arrivalSocV))));
        }
        if (vLocked) targetSet.add(Math.min(100, Math.ceil(arrivalSocV + 1)));

        const overheadTimeMin = STOP_OVERHEAD_MIN;
        const detourMin = ((stationV.distanceFromRouteKm * 2) / DETOUR_AVG_SPEED_KMH) * 60;
        const prefPenaltyMin = computeStationPreferencePenaltyMin(
          stationV,
          options,
          lockedSet,
          favoriteSet,
        );
        const mealWindow = isInMealBreakWindow(stationV, options);
        const driveTimeMinV = nodeDriveMin[v];

        for (const depSocV of targetSet) {
          if (!vLocked && depSocV <= arrivalSocV + 4) continue;
          if (vLocked && depSocV < Math.max(arrivalSocV, forcedMinDep ?? 0)) continue;
          const sim = simulateChargingSession(
            vehicle,
            arrivalSocV,
            depSocV,
            stationV.maxPowerKw,
            nodeTempC[v],
            options.batteryPreconditioning,
            driveTimeMinV,
            u > 0,
          );
          if (!vLocked && sim.energyAddedKwh === 0) continue;
          const pricing =
            sim.energyAddedKwh > 0
              ? evaluateStopPricing({
                  networkId: stationV.networkId,
                  energyAddedKwh: sim.energyAddedKwh,
                  chargeTimeMin: sim.chargeTimeMin,
                  adHocPrice: stationV.adHocPrice,
                  chargingCards: options.chargingCards,
                  networkPricesEurPerKwh: options.networkPricesEurPerKwh,
                  fallbackPriceEurPerKwh: options.defaultFallbackPriceEurPerKwh,
                })
              : undefined;

          // If user plans a meal/coffee break around this km, charging during the break is mostly "free time"
          const mealCreditMin =
            mealWindow && options.mealBreak?.enabled
              ? Math.min(sim.chargeTimeMin * 0.72, options.mealBreak.durationMin * 0.7)
              : 0;
          const chargeAndOverheadMin = pricing
            ? Math.max(2, sim.chargeTimeMin - mealCreditMin) + overheadTimeMin
            : 0;
          const timeCostMin = chargeAndOverheadMin + detourMin + stopPenaltyMin;
          const costEur = pricing?.bestQuote.estimatedCostEur ?? 0;

          // Objective function: 'fastest' minimizes total trip time; 'cheapest' minimizes € cost!
          const edgeCost =
            goal === 'cheapest'
              ? cheapestObjective(costEur, timeCostMin, prefPenaltyMin)
              : timeCostMin + prefPenaltyMin + costEur * 0.12;

          const nextCost = recU.cost + edgeCost;
          const existing = dp[v].get(depSocV);
          if (!existing || nextCost < existing.cost) {
            dp[v].set(depSocV, {
              cost: nextCost,
              prevNode: u,
              prevDepSoc: depSocU,
              arrivalSocPct: arrivalSocV,
              departureSocPct: depSocV,
            });
          }
        }
      }
    }
  }

  // Find globally best final state at DEST
  let bestDestRec: StateRecord | null = null;
  for (const rec of dp[DEST].values()) {
    if (!bestDestRec || rec.cost < bestDestRec.cost) {
      bestDestRec = rec;
    }
  }

  if (!bestDestRec) return null;

  // Backtrack path from DEST to 0
  const choices: DpChoice[] = [];
  let curNode = bestDestRec.prevNode;
  let curDepSoc = bestDestRec.prevDepSoc;

  while (curNode > 0) {
    const rec = dp[curNode].get(curDepSoc);
    if (!rec) break;
    choices.push({
      station: candidates[curNode - 1],
      arrivalSocPct: rec.arrivalSocPct,
      departureSocPct: rec.departureSocPct,
    });
    curNode = rec.prevNode;
    curDepSoc = rec.prevDepSoc;
  }

  choices.reverse();
  return { choices, arrivalSocPct: bestDestRec.arrivalSocPct };
}

function pickStopAlternatives(
  availableChargers: ChargerStation[],
  station: ChargerStation,
): ChargerStation[] {
  return availableChargers
    .filter((c) => c.id !== station.id && Math.abs(c.routeKm - station.routeKm) <= 50)
    .sort((a, b) => {
      const aS = a.maxPowerKw - a.distanceFromRouteKm * 18;
      const bS = b.maxPowerKw - b.distanceFromRouteKm * 18;
      return bS - aS;
    })
    .filter((c, i, all) => all.findIndex((x) => x.id === c.id) === i)
    .slice(0, 4);
}

/** Simulates one charging session (curve + temperature) and prices it. */
function buildPlannedStop(params: {
  station: ChargerStation;
  arrivalSocPct: number;
  departureSocPct: number;
  routeKm: number;
  detourKm: number;
  evaluated: EvaluatedSample[];
  vehicle: VehicleProfile;
  options: TripOptions;
  alternatives: ChargerStation[];
  alreadyWarmFromPrevCharge?: boolean;
  legStartDurationSec?: number;
  isFirstLeg?: boolean;
}): PlannedChargingStop {
  const {
    station,
    arrivalSocPct,
    departureSocPct,
    routeKm,
    detourKm,
    evaluated,
    vehicle,
    options,
    alreadyWarmFromPrevCharge = false,
    legStartDurationSec = 0,
    isFirstLeg = legStartDurationSec === 0,
  } = params;
  const localSample = interpolateSampleAtKm(evaluated, routeKm);
  const effTempC = effectiveBatteryTempC(localSample.tempC, options, isFirstLeg);
  const driveTimeMin = Math.max(0, (localSample.cumDurationSec - legStartDurationSec) / 60);

  const sim = simulateChargingSession(
    vehicle,
    arrivalSocPct,
    departureSocPct,
    station.maxPowerKw,
    effTempC,
    options.batteryPreconditioning,
    driveTimeMin,
    alreadyWarmFromPrevCharge,
  );

  const pricing =
    sim.energyAddedKwh > 0
      ? evaluateStopPricing({
          networkId: station.networkId,
          energyAddedKwh: sim.energyAddedKwh,
          chargeTimeMin: sim.chargeTimeMin,
          adHocPrice: station.adHocPrice,
          chargingCards: options.chargingCards,
          networkPricesEurPerKwh: options.networkPricesEurPerKwh,
          fallbackPriceEurPerKwh: options.defaultFallbackPriceEurPerKwh,
        })
      : undefined;

  return {
    station,
    arrivalSocPct: Number(arrivalSocPct.toFixed(1)),
    departureSocPct: Number((pricing ? departureSocPct : arrivalSocPct).toFixed(1)),
    energyAddedKwh: Number(sim.energyAddedKwh.toFixed(1)),
    chargeTimeMin: Number(sim.chargeTimeMin.toFixed(1)),
    overheadTimeMin: pricing ? STOP_OVERHEAD_MIN : 0,
    avgChargePowerKw: Number(sim.avgPowerKw.toFixed(1)),
    peakChargePowerKw: Number(sim.peakPowerKw.toFixed(1)),
    distanceFromStartKm: Number(routeKm.toFixed(1)),
    detourKm: Number(detourKm.toFixed(1)),
    estimatedCostEur: pricing?.bestQuote.estimatedCostEur ?? 0,
    priceEurPerKwh: pricing?.bestQuote.effectiveEurPerKwh ?? 0,
    bestCardQuote: pricing?.bestQuote,
    adHocQuote: pricing?.adHocQuote,
    allQuotes: pricing?.allQuotes,
    preconditioningEnergyKwh: sim.preconditioningEnergyKwh || undefined,
    preconditioningRecommendedMinBefore: sim.preconditioningRecommendedMinBefore || undefined,
    coldBatteryWarning: sim.coldBatteryWarning,
    isMealBreakStop: isInMealBreakWindow(station, options) || undefined,
    alternatives: params.alternatives,
  };
}

/**
 * Builds the SoC sawtooth profile along the evaluated samples, including both en-route
 * fast-charging stops and optional multi-day overnight AC recharges at waypoints.
 * `detourReturnKwh` is the extra energy for leaving a stop back to the route
 * (0 when the geometry already runs through the charger).
 */
function buildSocProfile(
  evaluated: EvaluatedSample[],
  plannedStops: PlannedChargingStop[],
  stopKms: number[],
  startSocPct: number,
  usableKwh: number,
  detourReturnKwh: (stop: PlannedChargingStop) => number,
  waypointResets: WaypointChargeReset[] = [],
): RouteProfilePoint[] {
  const profile: RouteProfilePoint[] = [];
  let runningSoc = startSocPct;
  let stopIdx = 0;
  let resetIdx = 0;
  let prevResetKm = 0;
  let previous = evaluated[0];

  function advanceTo(point: EvaluatedSample) {
    const upcomingStop = plannedStops[stopIdx];
    const preheatKwh = upcomingStop?.preconditioningEnergyKwh ?? 0;
    let preheatSegKwh = 0;
    if (preheatKwh > 0) {
      const preheatEndKm = stopKms[stopIdx];
      const pendingReset = waypointResets[resetIdx];
      const preheatSpanKm = Math.max(10, Math.min(40, preheatEndKm - prevResetKm));
      let preheatStartKm = Math.max(prevResetKm, preheatEndKm - preheatSpanKm);
      if (pendingReset && pendingReset.km <= preheatEndKm) {
        preheatStartKm = Math.max(preheatStartKm, pendingReset.km);
      }
      const overlapStart = Math.max(previous.distanceKm, preheatStartKm);
      const overlapEnd = Math.min(point.distanceKm, preheatEndKm);
      if (overlapEnd > overlapStart) {
        preheatSegKwh =
          preheatKwh * ((overlapEnd - overlapStart) / Math.max(1, preheatEndKm - preheatStartKm));
      }
    }
    const energyKwh = point.cumEnergyKwh - previous.cumEnergyKwh + preheatSegKwh;
    runningSoc = Math.min(100, runningSoc - (energyKwh / usableKwh) * 100);
    previous = point;
  }

  function addMarkers(
    sample: EvaluatedSample,
    lat: number,
    lng: number,
    label: string,
    socValues: number[],
  ) {
    for (const socPct of socValues) {
      profile.push({
        lat,
        lng,
        distanceKm: Number(sample.distanceKm.toFixed(1)),
        elevationM: Math.round(sample.elevationM),
        socPct: Number(socPct.toFixed(1)),
        speedKmh: Math.round(sample.speedKmh),
        tempC: Number(sample.tempC.toFixed(1)),
        headwindKmh: Number(sample.headwindKmh.toFixed(1)),
        consumptionKwhPer100: Number(sample.consumptionKwhPer100.toFixed(1)),
        isChargingStop: true,
        stopName: label,
      });
    }
  }

  for (const pt of evaluated) {
    // Split the sample interval at visits so regeneration and preconditioning stay on the correct leg.
    while (true) {
      const stopKm = stopKms[stopIdx] ?? Infinity;
      const reset = waypointResets[resetIdx];
      const resetKm = reset?.km ?? Infinity;
      if (Math.min(stopKm, resetKm) > pt.distanceKm) break;

      if (stopKm < resetKm) {
        const stop = plannedStops[stopIdx];
        const sample = interpolateSampleAtKm(evaluated, stopKm);
        addMarkers(sample, stop.station.lat, stop.station.lng, stop.station.name, [
          stop.arrivalSocPct,
          stop.departureSocPct,
        ]);
        runningSoc = Math.min(
          100,
          stop.departureSocPct - (detourReturnKwh(stop) / usableKwh) * 100,
        );
        previous = sample;
        stopIdx++;
      } else {
        const sample = interpolateSampleAtKm(evaluated, resetKm);
        advanceTo(sample);
        const departureSocPct = overnightDepartureSoc(runningSoc, reset);
        addMarkers(sample, sample.lat, sample.lng, `🌙 ${reset.label}`, [
          runningSoc,
          departureSocPct,
        ]);
        runningSoc = departureSocPct;
        prevResetKm = resetKm;
        resetIdx++;
      }
    }

    advanceTo(pt);
    profile.push({
      lat: pt.lat,
      lng: pt.lng,
      distanceKm: Number(pt.distanceKm.toFixed(2)),
      elevationM: Math.round(pt.elevationM),
      socPct: Number(runningSoc.toFixed(1)),
      speedKmh: Math.round(pt.speedKmh),
      tempC: Number(pt.tempC.toFixed(1)),
      headwindKmh: Number(pt.headwindKmh.toFixed(1)),
      consumptionKwhPer100: Number(pt.consumptionKwhPer100.toFixed(1)),
    });
  }
  return profile;
}

function roundBreakdown(b: EnergyBreakdown, totalKwh: number): EnergyBreakdown {
  return {
    totalKwh: Number(totalKwh.toFixed(2)),
    aerodynamicKwh: Number(b.aerodynamicKwh.toFixed(2)),
    rollingKwh: Number(b.rollingKwh.toFixed(2)),
    elevationNetKwh: Number(b.elevationNetKwh.toFixed(2)),
    elevationClimbKwh: Number(b.elevationClimbKwh.toFixed(2)),
    regenRecoveredKwh: Number(b.regenRecoveredKwh.toFixed(2)),
    hvacAndAuxKwh: Number(b.hvacAndAuxKwh.toFixed(2)),
    windImpactKwh: Number(b.windImpactKwh.toFixed(2)),
  };
}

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

  const excludedSet = new Set(excludedChargerIds);
  const lockedSet = new Set(effectiveLockedIds);
  const favoriteSet = new Set(favoriteChargerIds);

  const availableChargers = corridorChargers
    .filter((c) => !excludedSet.has(c.id))
    // Too close to the start or destination to be worth a stop, unless the driver chose it.
    .filter((c) => lockedSet.has(c.id) || (c.routeKm > 5 && c.routeKm < totalDistanceKm - 2))
    .sort((a, b) => a.routeKm - b.routeKm);

  const minSafeMidwaySoc = Math.min(options.minChargerArrivalSocPct, options.minDestinationSocPct);
  const walletPartnerNets = options.preferWalletNetworksOnly
    ? getWalletPartnerNetworkIds(effectiveOptions)
    : new Set<string>();

  // Hotel visits divide the candidate pool, but the next leg's SoC depends on the
  // previous leg's actual arrival, including charging, detours and regeneration.
  const legs = [
    ...sortedResets.map((reset) => ({
      endKm: reset.km,
      destMinSocPct: options.minChargerArrivalSocPct,
      reset,
    })),
    { endKm: totalDistanceKm, destMinSocPct: options.minDestinationSocPct, reset: undefined },
  ].map((leg, i) => ({ ...leg, startKm: sortedResets[i - 1]?.km ?? 0 }));

  const plannedStops: PlannedChargingStop[] = [];
  const plannedStopKms: number[] = [];
  let extraDetourKm = 0;
  let extraDetourTimeMin = 0;
  let totalChargingTimeMin = 0;
  let totalEnergyChargedKwh = 0;
  let totalChargingCostEur = 0;

  let reachableWithoutCharging = lockedSet.size === 0;
  {
    const minStalls = Math.max(1, options.minChargerStalls ?? 1);
    const filterChargers = (
      pool: ChargerStation[],
      minKw: number,
      requireStalls: boolean,
      requireWalletOnly: boolean,
    ) =>
      pool.filter((c) => {
        if (lockedSet.has(c.id)) return true;
        if (requireWalletOnly && (!c.networkId || !walletPartnerNets.has(c.networkId))) {
          return false;
        }
        if (c.maxPowerKw < minKw) return false;
        if (
          requireStalls &&
          minStalls > 1 &&
          typeof c.stallCount === 'number' &&
          c.stallCount < minStalls
        ) {
          return false;
        }
        return true;
      });

    // Progressive DP attempts (strict wallet-only -> standard -> relax stalls -> relax power -> relax floor SoC)
    const stages: Array<{
      minKw: number;
      requireStalls: boolean;
      requireWalletOnly: boolean;
      floorSoc: number;
      warning?: string;
    }> = [];

    if (walletPartnerNets.size > 0) {
      stages.push({
        minKw: options.minChargerPowerKw,
        requireStalls: true,
        requireWalletOnly: true,
        floorSoc: options.minChargerArrivalSocPct,
      });
      stages.push({
        minKw: options.minChargerPowerKw,
        requireStalls: false,
        requireWalletOnly: true,
        floorSoc: options.minChargerArrivalSocPct,
      });
    }

    stages.push({
      minKw: options.minChargerPowerKw,
      requireStalls: true,
      requireWalletOnly: false,
      floorSoc: options.minChargerArrivalSocPct,
      warning:
        walletPartnerNets.size > 0
          ? '„Nur meine Ladekarten“ konnte nicht auf jedem Abschnitt eingehalten werden — Fremdnetz-Lader ergänzt.'
          : undefined,
    });

    if (minStalls > 1) {
      stages.push({
        minKw: options.minChargerPowerKw,
        requireStalls: false,
        requireWalletOnly: false,
        floorSoc: options.minChargerArrivalSocPct,
        warning:
          walletPartnerNets.size > 0
            ? '„Nur meine Ladekarten“ konnte nicht auf jedem Abschnitt eingehalten werden — Fremdnetz-Lader ergänzt.'
            : undefined,
      });
    }
    if (options.minChargerPowerKw > 50) {
      stages.push({
        minKw: 50,
        requireStalls: false,
        requireWalletOnly: false,
        floorSoc: options.minChargerArrivalSocPct,
        warning: `Nicht auf jedem Abschnitt wurden Lader ≥ ${options.minChargerPowerKw} kW gefunden — 50+ kW Lader eingebunden.`,
      });
    }
    stages.push({
      minKw: 22,
      requireStalls: false,
      requireWalletOnly: false,
      floorSoc: Math.min(3, options.minChargerArrivalSocPct),
      warning: `Knapper Streckenabschnitt: Ankunfts-SoC am Lader musste unter ${options.minChargerArrivalSocPct}% abgesenkt werden.`,
    });

    const combinedChoices: DpChoice[] = [];
    let anyLegFailed = false;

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

      const legPool = availableChargers.filter(
        (c) => legLocked.has(c.id) || (c.routeKm > leg.startKm + 2 && c.routeKm < leg.endKm - 2),
      );

      let legSol: ReturnType<typeof solveChargingStopsDp> = null;
      for (const stage of stages) {
        const filtered = filterChargers(
          legPool,
          stage.minKw,
          stage.requireStalls,
          stage.requireWalletOnly,
        );
        if (filtered.length === 0) continue;
        const dpCandidates = selectDpCandidates(
          filtered,
          leg.startKm,
          leg.endKm,
          effectiveOptions,
          legLocked,
          favoriteSet,
        );
        const sol = solveChargingStopsDp({
          evaluated,
          candidates: dpCandidates,
          startKm: leg.startKm,
          endKm: leg.endKm,
          startSocPct: legStartSocPct,
          destMinSocPct: leg.destMinSocPct,
          totalDistanceKm,
          avgKwhPerKm,
          usableKwh,
          vehicle,
          options: effectiveOptions,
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
        combinedChoices.push(...legSol.choices.map((ch) => ({ ...ch, legIndex: legIdx })));
      }
      if (leg.reset) {
        legStartSocPct = overnightDepartureSoc(
          legSol?.arrivalSocPct ?? direct.endSocPct,
          leg.reset,
        );
      }
    }

    if (anyLegFailed && combinedChoices.length === 0) {
      warnings.push(
        `Für diese Strecke wurden im Korridor keine durchgängigen Schnelllader gefunden. Prüfe Startladung und Ladefilter.`,
      );
    } else {
      if (anyLegFailed) {
        warnings.push(
          `Für mindestens eine Etappe wurden keine passenden Schnelllader gefunden. Prüfe Startladung und Ladefilter.`,
        );
      }
      const legStartDurations = legs.map(
        (l) => interpolateSampleAtKm(evaluated, l.startKm).cumDurationSec,
      );
      const stopsSeenInLeg = new Map<number, number>();
      for (let idx = 0; idx < combinedChoices.length; idx++) {
        const choice = combinedChoices[idx];
        const lIdx = choice.legIndex ?? 0;
        const prevInLeg = stopsSeenInLeg.get(lIdx) ?? 0;
        stopsSeenInLeg.set(lIdx, prevInLeg + 1);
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
          alreadyWarmFromPrevCharge: prevInLeg > 0,
          legStartDurationSec: legStartDurations[lIdx] ?? 0,
          isFirstLeg: lIdx === 0,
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
  };
}
