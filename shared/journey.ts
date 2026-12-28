import { haversineDistanceM } from './physics.js';
import type { LatLng, RoutePlanResponse, RouteStatus, TripOptions } from './types.js';

type Sample = LatLng & { distanceKm: number };

// Match all visits together. The same location may occur on both legs of a trip.
export function visitDistances(visits: LatLng[], samples: Sample[]): number[] {
  if (!visits.length || !samples.length) return visits.map(() => 0);
  const strict = samples.length >= visits.length + 2;
  const first = strict ? 1 : 0;
  const last = samples.length - 1 - first;
  let costs = samples.map(() => 0);
  const parents: number[][] = [];
  for (const [i, visit] of visits.entries()) {
    const next = samples.map(() => Infinity);
    const prev: number[] = [];
    let best = first;
    const step = strict && i > 0 ? 1 : 0;
    for (let j = first + step; j <= last; j++) {
      if (costs[j - step] < costs[best]) best = j - step;
      next[j] = costs[best] + haversineDistanceM(visit, samples[j]);
      prev[j] = best;
    }
    parents.push(prev);
    costs = next;
  }
  let cursor = costs.indexOf(Math.min(...costs));
  const result: number[] = [];
  for (let i = visits.length - 1; i >= 0; i--) {
    result[i] = samples[cursor].distanceKm;
    cursor = parents[i][cursor];
  }
  return result;
}

export function itinerary(plan: RoutePlanResponse) {
  const waypoints = plan.waypoints ?? [];
  const returnWaypoints = [...waypoints]
    .reverse()
    .map(({ departureSocPct: _overnightOutboundOnly, ...rest }) => rest);
  const visits = plan.roundTrip ? [...waypoints, plan.destination, ...returnWaypoints] : waypoints;
  const km = visitDistances(
    visits,
    plan.profile.filter((p) => !p.isChargingStop),
  );
  return [
    ...visits.map((place, i) => ({ place, km: km[i], stopIndex: -1 })),
    ...plan.chargingStops.map((s, stopIndex) => ({
      place: { ...s.station, label: s.station.name },
      km: s.distanceFromStartKm,
      stopIndex,
    })),
  ].sort((a, b) => a.km - b.km);
}

type ReserveLimits = Pick<TripOptions, 'minDestinationSocPct' | 'minChargerArrivalSocPct'>;

/** Shared by corridor speed simulations and final routes, including arrivals before a reset. */
export function energyStatus(
  plan: Pick<RoutePlanResponse, 'chargingStops' | 'profile'> & { arrivalSocPct: number },
  limits: ReserveLimits,
  locked: string[] = [],
): RouteStatus {
  const { arrivalSocPct, chargingStops, profile } = plan;
  const levels = [
    arrivalSocPct,
    ...profile.map((p) => p.socPct),
    ...chargingStops.map((s) => s.arrivalSocPct),
  ];
  if (levels.some((s) => s < 0)) return 'unreachable';
  if (
    profile.length < 2 ||
    !levels.every(Number.isFinite) ||
    locked.some((id) => !chargingStops.some((s) => s.station.id === id))
  )
    return 'incomplete';
  if (
    arrivalSocPct < limits.minDestinationSocPct ||
    chargingStops.some((s) => s.arrivalSocPct < limits.minChargerArrivalSocPct) ||
    // Overnight charges appear only in the profile, not in the fast charger list.
    profile.some((p) => p.isChargingStop && p.socPct < limits.minChargerArrivalSocPct) ||
    levels.some((s) => s < Math.min(limits.minDestinationSocPct, limits.minChargerArrivalSocPct))
  )
    return 'reserve';
  return 'ready';
}

export function routeStatus(
  plan: Pick<
    RoutePlanResponse,
    'summary' | 'chargingStops' | 'profile' | 'geometry' | 'reroutedThroughChargers'
  >,
  limits: ReserveLimits,
  locked: string[] = [],
): RouteStatus {
  const { summary, chargingStops, profile } = plan;
  const status = energyStatus(
    { arrivalSocPct: summary.arrivalSocPct, chargingStops, profile },
    limits,
    locked,
  );
  if (status === 'unreachable') return status;
  if (plan.geometry.length < 2 || (chargingStops.length > 0 && !plan.reroutedThroughChargers))
    return 'incomplete';
  return status;
}

// A corridor search returns each physical station once. Keep its original ID
// for cards, notes and exclusions, but allow a second visit on the other leg.
export function roundTripCandidates<
  T extends LatLng & { id: string; routeKm: number; distanceFromRouteKm: number },
>(stations: T[], samples: Sample[], turnaroundKm: number, locked: string[]): T[] {
  return stations.flatMap((station) => {
    // A pin refers to one particular visit, never require two charges.
    if (locked.includes(station.id)) return [station];
    const outbound = station.routeKm < turnaroundKm;
    let best = Infinity;
    let km = 0;
    for (const point of samples) {
      if (
        point.distanceKm < turnaroundKm === outbound ||
        Math.abs(point.distanceKm - station.routeKm) < 10
      )
        continue;
      const distance = haversineDistanceM(point, station) / 1000;
      if (distance < best) {
        best = distance;
        km = point.distanceKm;
      }
    }
    if (best > Math.min(5, station.distanceFromRouteKm + 1)) return [station];
    return [station, { ...station, routeKm: km, distanceFromRouteKm: best }];
  });
}

export interface AlpineDip {
  distanceKm: number;
  elevationM: number;
  socPct: number;
  regenGainAfterPct: number;
  recoveredAtKm: number;
}

/**
 * Finds the deepest alpine pass SoC dip along driving points where the vehicle subsequently
 * descends at least 250 m and recovers at least +3 % SoC via regenerative braking before
 * reaching the next charging stop or destination.
 */
export function findAlpineDip(profile: RoutePlanResponse['profile']): AlpineDip | null {
  if (profile.length < 2) return null;

  let best: AlpineDip | null = null;
  for (let i = 0; i < profile.length; i++) {
    const p = profile[i];
    if (p.isChargingStop) continue;

    let maxAfterSoc = -Infinity;
    let recoveredAtKm = p.distanceKm;
    let minElevAfter = Infinity;

    for (let j = i + 1; j < profile.length; j++) {
      const next = profile[j];
      if (next.isChargingStop) break;
      if (next.socPct > maxAfterSoc) {
        maxAfterSoc = next.socPct;
        recoveredAtKm = next.distanceKm;
      }
      if (next.elevationM < minElevAfter) {
        minElevAfter = next.elevationM;
      }
    }

    if (maxAfterSoc === -Infinity || minElevAfter === Infinity) continue;

    const regenGain = maxAfterSoc - p.socPct;
    const elevDrop = p.elevationM - minElevAfter;
    if (regenGain >= 3 && elevDrop >= 250) {
      if (
        !best ||
        p.socPct < best.socPct ||
        (p.socPct === best.socPct && regenGain > best.regenGainAfterPct)
      ) {
        best = {
          distanceKm: Number(p.distanceKm.toFixed(1)),
          elevationM: Math.round(p.elevationM),
          socPct: Number(p.socPct.toFixed(1)),
          regenGainAfterPct: Number(regenGain.toFixed(1)),
          recoveredAtKm: Number(recoveredAtKm.toFixed(1)),
        };
      }
    }
  }

  return best;
}

export interface TripCostBreakdown {
  homeKwh: number;
  homeCostEur: number;
  dcCostEur: number;
  estimatedTollsEur: number;
  totalCostEur: number;
}

/**
 * Estimates full trip cost across starting-battery electricity (at home AC rate, pure kWh),
 * en-route DC fast-charging cost, and detected Austrian/EU section tolls.
 */
export function estimateTripCostBreakdown(
  plan: Pick<RoutePlanResponse, 'summary' | 'tollAdvisories'>,
  capacityKwh: number,
  homePriceEurPerKwh = 0.22,
): TripCostBreakdown {
  const safeRate =
    typeof homePriceEurPerKwh === 'number' && Number.isFinite(homePriceEurPerKwh)
      ? Math.max(0, homePriceEurPerKwh)
      : 0.22;
  const fallbackConsumed = Math.max(
    0,
    ((plan.summary.startSocPct - Math.max(0, plan.summary.arrivalSocPct)) / 100) * capacityKwh,
  );
  const consumed = Number.isFinite(plan.summary.totalEnergyConsumedKwh)
    ? plan.summary.totalEnergyConsumedKwh
    : fallbackConsumed;
  const charged = Number.isFinite(plan.summary.totalEnergyChargedKwh)
    ? plan.summary.totalEnergyChargedKwh
    : 0;
  const homeKwh = Math.max(0, consumed - charged);
  const homeCostEur = homeKwh * safeRate;
  const dcCostEur = Math.max(0, plan.summary.estimatedChargingCostEur || 0);

  let estimatedTollsEur = 0;
  for (const toll of plan.tollAdvisories ?? []) {
    if (toll.kind !== 'section-toll') continue;
    const match = /(\d+[.,]\d{2})\s*€/.exec(toll.detail);
    if (match) {
      const parsed = Number(match[1].replace(',', '.'));
      if (Number.isFinite(parsed)) estimatedTollsEur += parsed;
    }
  }

  const round2 = (n: number) => Number(n.toFixed(2));
  const hKwh = Number(homeKwh.toFixed(1));
  const hCost = round2(homeCostEur);
  const dCost = round2(dcCostEur);
  const tCost = round2(estimatedTollsEur);
  return {
    homeKwh: hKwh,
    homeCostEur: hCost,
    dcCostEur: dCost,
    estimatedTollsEur: tCost,
    totalCostEur: round2(hCost + dCost + tCost),
  };
}

export function itineraryMinutes(plan: Pick<RoutePlanResponse, 'summary' | 'schedule'>) {
  return plan.schedule?.elapsedTimeMin ?? plan.summary.totalTripTimeMin;
}

export function overnightVisits(plan: RoutePlanResponse) {
  const nights = plan.schedule?.stops.filter((s) => s.kind === 'overnight') ?? [];
  if (!nights.length) return [];
  const visits = itinerary(plan).filter((v) => v.stopIndex < 0);
  return nights.flatMap((stop) => {
    const visit = visits[stop.index];
    const resumeAtMs = Date.parse(stop.departureTimeIso);
    const minutes = (resumeAtMs - Date.parse(stop.arrivalTimeIso)) / 60000;
    return visit && Number.isFinite(minutes) && minutes > 0
      ? [{ index: stop.index, km: visit.km, minutes, resumeAtMs }]
      : [];
  });
}
