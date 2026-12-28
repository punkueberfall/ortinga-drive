import { resolveCargoMode } from '../physics.js';
import { evaluateStopPricing } from '../pricing.js';
import type { ChargerStation, TripOptions } from '../types.js';

/** Assumed average speed on the off-route detour to a charger and back (km/h). */
export const DETOUR_AVG_SPEED_KMH = 48;

/** Filters and orders the corridor before assigning candidates to each leg. */
export function availableCorridorChargers(
  corridor: ChargerStation[],
  excludedIds: string[],
  lockedSet: Set<string>,
  totalDistanceKm: number,
): ChargerStation[] {
  const excludedSet = new Set(excludedIds);
  return (
    corridor
      .filter((c) => !excludedSet.has(c.id))
      // Too close to the start or destination to be worth a stop, unless the driver chose it.
      .filter((c) => lockedSet.has(c.id) || (c.routeKm > 5 && c.routeKm < totalDistanceKm - 2))
      .sort((a, b) => a.routeKm - b.routeKm)
  );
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

export function isInMealBreakWindow(station: ChargerStation, options: TripOptions): boolean {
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

export function computeStationPreferencePenaltyMin(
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

export function cheapestObjective(
  costEur: number,
  timeMin: number,
  preferencePenaltyMin: number,
): number {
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

interface CandidateStage {
  minKw: number;
  requireStalls: boolean;
  requireWalletOnly: boolean;
  floorSoc: number;
  warning?: string;
}

/** Yields eligible leg candidates, relaxing constraints only if the caller needs another attempt. */
export function* selectLegCandidates(params: {
  availableChargers: ChargerStation[];
  startKm: number;
  endKm: number;
  options: TripOptions;
  lockedSet: Set<string>;
  legLocked: Set<string>;
  favoriteSet: Set<string>;
}): Generator<{ candidates: ChargerStation[]; floorSoc: number; warning?: string }> {
  const { availableChargers, startKm, endKm, options, lockedSet, legLocked, favoriteSet } = params;
  const minStalls = Math.max(1, options.minChargerStalls ?? 1);
  const walletPartnerNets = options.preferWalletNetworksOnly
    ? getWalletPartnerNetworkIds(options)
    : new Set<string>();
  const legPool = availableChargers.filter(
    (c) => legLocked.has(c.id) || (c.routeKm > startKm + 2 && c.routeKm < endKm - 2),
  );

  // Progressive DP attempts (strict wallet-only -> standard -> relax stalls -> relax power -> relax floor SoC)
  const stages: CandidateStage[] = [];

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

  for (const stage of stages) {
    const filtered = legPool.filter((c) => {
      if (lockedSet.has(c.id)) return true;
      if (stage.requireWalletOnly && (!c.networkId || !walletPartnerNets.has(c.networkId)))
        return false;
      if (c.maxPowerKw < stage.minKw) return false;
      if (
        stage.requireStalls &&
        minStalls > 1 &&
        typeof c.stallCount === 'number' &&
        c.stallCount < minStalls
      ) {
        return false;
      }
      return true;
    });
    if (filtered.length === 0) continue;
    yield {
      candidates: selectDpCandidates(filtered, startKm, endKm, options, legLocked, favoriteSet),
      floorSoc: stage.floorSoc,
      warning: stage.warning,
    };
  }
}

export function pickStopAlternatives(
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
