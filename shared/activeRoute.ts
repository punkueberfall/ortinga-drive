import { itinerary } from './journey.js';
import { roadPoints } from './tracking.js';
import type { ActiveCarRoute, RoutePlanResponse, TripOptions } from './types.js';

const PATH_POINTS = 200;

/** Every n-th item so that at most `max` remain; the last one is always kept. */
function thin<T>(items: T[], max: number): T[] {
  const step = Math.max(1, Math.ceil(items.length / max));
  return items.filter((_, i) => i % step === 0 || i === items.length - 1);
}

/**
 * Downsamples a route's SoC profile into `(km, socPct)` checkpoints so Android Auto can compute
 * live SoC drift offline. Arrival and departure of every charging stop are always kept: thinning
 * them away would spread the charge over the whole leg before the stop.
 */
export function compactExpectedSocProfile(
  profile: RoutePlanResponse['profile'],
  maxDrivingPoints = 40,
): Array<{ km: number; socPct: number }> {
  const step = Math.max(1, Math.ceil(profile.length / maxDrivingPoints));
  return profile
    .filter((p, i) => p.isChargingStop || i % step === 0 || i === profile.length - 1)
    .map((p) => ({ km: Number(p.distanceKm.toFixed(1)), socPct: Math.round(p.socPct) }));
}

/**
 * Converts a full `RoutePlanResponse` into the compact `ActiveCarRoute` synced via Cloudflare KV
 * between the web planner and the native Ortinga Drive Android Auto app.
 */
export function buildActiveCarRoute(
  plan: RoutePlanResponse,
  options?: Pick<TripOptions, 'minChargerArrivalSocPct' | 'minDestinationSocPct'>,
): ActiveCarRoute {
  const target = plan.roundTrip ? plan.origin : plan.destination;
  const chargingStops = plan.chargingStops.map((stop) => ({
    id: stop.station.id,
    name: stop.station.name,
    powerKw: stop.station.maxPowerKw,
    km: stop.distanceFromStartKm,
    lat: Number(stop.station.lat.toFixed(6)),
    lng: Number(stop.station.lng.toFixed(6)),
    arrivalSocPct: Math.round(stop.arrivalSocPct),
    departureSocPct: Math.round(stop.departureSocPct),
    chargeMin: Math.round(stop.chargeTimeMin),
    preconditionAtKm:
      (stop.preconditioningRecommendedMinBefore ?? 0) > 0
        ? Math.max(0, Math.round(stop.distanceFromStartKm - 55))
        : null,
  }));
  const firstStop = chargingStops[0] ?? null;
  return {
    originLabel: plan.origin.label.split(',')[0].trim(),
    destinationLabel: target.label.split(',')[0].trim(),
    destinationLat: Number(target.lat.toFixed(6)),
    destinationLng: Number(target.lng.toFixed(6)),
    totalDistanceKm: plan.summary.totalDistanceKm,
    etaMinutes: Math.round(plan.summary.totalTripTimeMin),
    startSocPct: Math.round(plan.summary.startSocPct),
    arrivalSocPct: Math.round(plan.summary.arrivalSocPct),
    minChargerArrivalSocPct: options?.minChargerArrivalSocPct ?? 12,
    minDestinationSocPct: options?.minDestinationSocPct ?? 15,
    nextChargerName: firstStop?.name ?? null,
    nextChargerPowerKw: firstStop?.powerKw ?? null,
    nextChargerDistanceKm: firstStop?.km ?? null,
    nextChargerArrivalSocPct: firstStop?.arrivalSocPct ?? null,
    nextChargerDepartureSocPct: firstStop?.departureSocPct ?? null,
    nextChargerChargeMin: firstStop?.chargeMin ?? null,
    nextChargerLat: firstStop?.lat ?? null,
    nextChargerLng: firstStop?.lng ?? null,
    preconditionAtKm: firstStop?.preconditionAtKm ?? null,
    currentRoad: `Richtung ${target.label.split(',')[0].trim()}`,
    expectedSocProfile: compactExpectedSocProfile(plan.profile),
    waypoints: itinerary(plan)
      .filter((v) => v.stopIndex < 0)
      .map(({ place, km }) => {
        const dep = 'departureSocPct' in place ? place.departureSocPct : undefined;
        return {
          label: place.label,
          lat: place.lat,
          lng: place.lng,
          km: Number(km.toFixed(1)),
          ...(typeof dep === 'number' ? { departureSocPct: dep } : {}),
        };
      }),
    chargingStops,
    path: thin(roadPoints(plan), PATH_POINTS).map((p) => [
      Number(p.lat.toFixed(5)),
      Number(p.lng.toFixed(5)),
      Number(p.km.toFixed(1)),
    ]),
    sentAt: new Date().toISOString(),
  };
}
