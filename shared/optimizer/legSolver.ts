import { estimatePreconditioning, simulateChargingSession } from '../physics.js';
import { evaluateStopPricing } from '../pricing.js';
import type { ChargerStation, TripOptions, VehicleProfile } from '../types.js';
import {
  cheapestObjective,
  computeStationPreferencePenaltyMin,
  DETOUR_AVG_SPEED_KMH,
  isInMealBreakWindow,
} from './candidates.js';
import {
  effectiveBatteryTempC,
  MIN_CHARGE_TARGET_SOC_PCT,
  STOP_OVERHEAD_MIN,
} from './chargingStop.js';
import { interpolateSampleAtKm, socAfterLeg } from './routeEnergy.js';
import type { EvaluatedSample } from './types.js';

export interface DpChoice {
  station: ChargerStation;
  arrivalSocPct: number;
  departureSocPct: number;
}

/**
 * Dynamic Programming / Shortest-Path State-Space Solver over corridor chargers & discrete departure SoC buckets.
 * Globally optimizes total trip time ('fastest') or total charging cost ('cheapest') while strictly obeying
 * mountain-pass peak energy, min arrival SoC, max charge limit, and locked chargers.
 */
export function solveChargingStopsDp(params: {
  evaluated: EvaluatedSample[];
  candidates: ChargerStation[];
  startKm: number;
  endKm: number;
  startSocPct: number;
  destMinSocPct: number;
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
    startKm: legStartKm,
    endKm: legEndKm,
    startSocPct: legStartSocPct,
    destMinSocPct: legDestMinSocPct,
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
