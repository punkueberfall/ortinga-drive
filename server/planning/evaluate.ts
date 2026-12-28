import { optimizeChargingStops, replanStopsOnRoute } from '../../shared/optimizer.js';
import { energyStatus, visitDistances, roundTripCandidates } from '../../shared/journey.js';
import { evaluateSubscriptionSavings } from '../../shared/pricing.js';
import { detectTollAdvisories } from '../../shared/tolls.js';
import { buildTripTimeline } from '../../shared/tripTimeline.js';
import type { LatLng, RoutePlanResponse, TripSchedule } from '../../shared/types.js';
import { recordAndEnrichStationHealth } from '../services/stationHealth.js';
import type { RawRoutePoint, RawRouteResult } from '../services/routing.js';
import type { PlanningContext } from './providers.js';
import { loadCorridor } from './corridor.js';
import {
  chargingPauses,
  overnightPauses,
  planWithForecast,
  type ScheduledReset,
} from './itinerary.js';
import { errorName, logEvent } from '../lib/log.js';

/**
 * Merges user waypoints and chosen charging stops in true driving order along the base route.
 */
function buildOrderedReroutePoints(
  basePoints: LatLng[],
  sampledPoints: RawRoutePoint[],
  stops: Array<{ lat: number; lng: number; routeKm: number }>,
) {
  const start = basePoints[0];
  const end = basePoints[basePoints.length - 1];
  const middleUserPts = basePoints.slice(1, -1);

  const distances = visitDistances(middleUserPts, sampledPoints);
  const combined: Array<{ pt: LatLng; km: number; charger?: boolean; userWpIndex?: number }> = [
    ...middleUserPts.map((pt, i) => ({ pt, km: distances[i], userWpIndex: i })),
    ...stops.map((s) => ({ pt: { lat: s.lat, lng: s.lng }, km: s.routeKm, charger: true })),
  ].sort((a, b) => a.km - b.km);

  return { points: [start, ...combined.map((c) => c.pt), end], combined };
}

const activeResets = (resets: ScheduledReset[], points: RawRoutePoint[]) => {
  const distanceKm = points.at(-1)?.distanceKm ?? 0;
  return resets.filter((reset) => reset.km > 0.5 && reset.km < distanceKm - 0.5);
};

const MAX_CORRIDOR_CHARGERS = 80;

export async function evaluateRoute(rawRoute: RawRouteResult, context: PlanningContext) {
  const { req, env, providers, tomtomApiKey, baseRoutePoints, useLiveTraffic, departureTimeMs } =
    context;
  const isRoundTrip = Boolean(req.options.roundTrip);
  const userWaypoints = (req.waypoints ?? []).map((w, idx) => ({
    lat: w.lat,
    lng: w.lng,
    label: w.label || `Zwischenstopp ${idx + 1}`,
    departureSocPct: w.departureSocPct,
  }));

  const lockedTargets = req.lockedChargerTargets ?? {};
  const lockedIds = Array.from(
    new Set([...(req.lockedChargerIds ?? []), ...Object.keys(lockedTargets)]),
  );
  const excludedIds = [...(req.excludedChargerIds ?? [])];
  const favoriteIds = req.favoriteChargerIds ?? [];

  const baseMiddleDistances = visitDistances(baseRoutePoints.slice(1, -1), rawRoute.sampledPoints);
  const baseWaypointResets = activeResets(
    userWaypoints
      .map((wp, idx) =>
        typeof wp.departureSocPct === 'number'
          ? {
              km: baseMiddleDistances[idx],
              label: wp.label,
              departureSocPct: wp.departureSocPct,
              waypointIndex: idx,
              lng: wp.lng,
            }
          : null,
      )
      .filter((r): r is ScheduledReset => r !== null),
    rawRoute.sampledPoints,
  );

  const basePauses = overnightPauses(baseWaypointResets);
  const { baseEnriched, baseArrivalTimesMs, chargerRes, econtrolWarnings, loadWeather } =
    await loadCorridor(
      rawRoute,
      context,
      basePauses.map(({ km, minutes, lng }) => ({
        km,
        minutes,
        lng,
      })),
    );

  const candidates = isRoundTrip
    ? roundTripCandidates(
        chargerRes.chargers,
        rawRoute.sampledPoints,
        baseMiddleDistances[userWaypoints.length],
        lockedIds,
      )
    : chargerRes.chargers;

  const optimize = (samples: typeof baseEnriched.samples, exclusions = excludedIds) =>
    optimizeChargingStops(
      samples,
      candidates,
      req.vehicle,
      req.options,
      lockedIds,
      exclusions,
      favoriteIds,
      baseWaypointResets,
      lockedTargets,
    );
  const settleBase = (exclusions: string[]) =>
    planWithForecast({
      road: rawRoute,
      resets: baseWaypointResets,
      initialWeather: baseEnriched,
      initialArrivalTimesMs: baseArrivalTimesMs,
      calculate: (samples) => optimize(samples, exclusions),
      loadWeather,
      departureTimeMs,
      options: req.options,
    });

  const base = await settleBase(excludedIds);
  let selected = { ...base, reroutedThroughChargers: false };
  const rerouteWarnings: string[] = [];

  async function routeThroughStops(seed: typeof base): Promise<typeof selected> {
    let stops = seed.opt.chargingStops;
    if (!stops.length) return { ...seed, reroutedThroughChargers: false };
    while (stops.length) {
      const orderedPts = buildOrderedReroutePoints(
        baseRoutePoints,
        rawRoute.sampledPoints,
        stops.map((s) => ({
          lat: s.station.lat,
          lng: s.station.lng,
          routeKm: s.distanceFromStartKm,
        })),
      );
      const road = await providers.calculateRawRoute(
        orderedPts.points,
        tomtomApiKey,
        req.options.avoid,
        useLiveTraffic,
        req.options.routeOptimizationGoal === 'scenic',
      );
      const positions = visitDistances(orderedPts.points.slice(1, -1), road.sampledPoints);
      const stopKms = positions.filter((_, i) => orderedPts.combined[i].charger);
      const resets = activeResets(
        orderedPts.combined.flatMap(({ userWpIndex }, i) => {
          if (userWpIndex === undefined) return [];
          const wp = userWaypoints[userWpIndex];
          if (typeof wp?.departureSocPct !== 'number') return [];
          return [
            {
              km: positions[i],
              label: wp.label,
              departureSocPct: wp.departureSocPct,
              waypointIndex: userWpIndex,
              lng: wp.lng,
            },
          ];
        }),
        road.sampledPoints,
      );
      const pauses = [...overnightPauses(resets), ...chargingPauses(stops, stopKms)].map(
        ({ km, minutes, lng }) => (lng === undefined ? { km, minutes } : { km, minutes, lng }),
      );
      const estimate = buildTripTimeline(
        road.sampledPoints,
        departureTimeMs,
        pauses,
        road.travelTimeMin,
      );
      const initialWeather = await loadWeather(
        road.sampledPoints,
        pauses,
        estimate.pointArrivalTimesMs,
      );
      const evaluated = await planWithForecast({
        road,
        resets,
        stopKms,
        initialWeather,
        initialArrivalTimesMs: estimate.pointArrivalTimesMs,
        calculate: (samples) =>
          replanStopsOnRoute(
            samples,
            stops,
            req.vehicle,
            req.options,
            stopKms,
            resets,
            lockedTargets,
            lockedIds,
          ),
        loadWeather,
        departureTimeMs,
        options: req.options,
      });

      if (evaluated.opt.chargingStops.length === stops.length) {
        evaluated.opt.warnings = [...seed.opt.warnings, ...evaluated.opt.warnings];
        return { ...evaluated, reroutedThroughChargers: true };
      }

      // Keep base-road distances for ordering when recalculating the route without unused stops.
      let nextStop = 0;
      stops = stops.filter((stop, i) => {
        const retained = evaluated.opt.chargingStops[nextStop];
        if (
          retained?.station !== stop.station ||
          retained.distanceFromStartKm !== Number(stopKms[i].toFixed(1))
        )
          return false;
        nextStop++;
        return true;
      });
    }

    const direct = await planWithForecast({
      road: rawRoute,
      resets: baseWaypointResets,
      initialWeather: seed.enriched,
      initialArrivalTimesMs: seed.timeline.pointArrivalTimesMs,
      calculate: (samples) =>
        replanStopsOnRoute(samples, [], req.vehicle, req.options, [], baseWaypointResets),
      loadWeather,
      departureTimeMs,
      options: req.options,
    });
    return { ...direct, reroutedThroughChargers: false };
  }

  if (base.opt.chargingStops.length) {
    try {
      selected = await routeThroughStops(base);
    } catch (err) {
      logEvent('warn', 'reroute_through_chargers_failed', { error: errorName(err) });
      rerouteWarnings.push(
        'Zufahrten zu Ladestationen konnten nicht geprüft werden. Bitte neu planen.',
      );
    }
  }

  const realExtraKm = selected.road.totalDistanceKm - rawRoute.totalDistanceKm;
  const expectedDetourKm = base.opt.chargingStops.reduce((sum, s) => sum + s.detourKm, 0);
  // Tiny straight-line distance can hide a long detour to the opposite carriageway.
  if (selected.reroutedThroughChargers && realExtraKm > Math.max(12, expectedDetourKm + 11)) {
    const suspect = [...selected.opt.chargingStops]
      .filter((s) => !lockedIds.includes(s.station.id))
      .sort((a, b) => a.station.distanceFromRouteKm - b.station.distanceFromRouteKm)[0];

    if (suspect) {
      try {
        const alternative = await routeThroughStops(
          await settleBase([...excludedIds, suspect.station.id]),
        );
        if (
          alternative.road.geometry.length >= 2 &&
          energyStatus(alternative.opt, req.options, lockedIds) === 'ready' &&
          alternative.road.totalDistanceKm < selected.road.totalDistanceKm - 5
        ) {
          rerouteWarnings.push(
            `Gegenfahrbahn-Schutz: „${suspect.station.name}“ hätte +${Math.round(realExtraKm)} km realen Umweg verursacht und wurde automatisch ersetzt.`,
          );
          selected = alternative;
        }
      } catch (err) {
        logEvent('warn', 'reroute_alternative_failed', { error: errorName(err) });
      }
    }
  }

  const { road, enriched, opt, timeline, reroutedThroughChargers } = selected;
  if (opt.chargingStops.length > 0) {
    await Promise.all([
      (async () => {
        await providers
          .enrichStopsWithTomTomAvailability?.(opt.chargingStops, tomtomApiKey)
          .catch(() => {});
        // Open data for Germany, only for the stops TomTom left without a status.
        await providers.enrichStopsWithOcpdbAvailability?.(opt.chargingStops).catch(() => {});
        // Record anonymous occupancy snapshots & surface historical congestion risk in KV.
        await recordAndEnrichStationHealth(opt.chargingStops, env.TELEMETRY_KV).catch(() => {});
      })(),
      providers.enrichStopsWithNearbyAmenities(opt.chargingStops, env.TELEMETRY_KV).catch((err) => {
        logEvent('warn', 'amenities_failed', { error: errorName(err) });
        rerouteWarnings.push('Ausstattung der Ladestationen konnte nicht geladen werden.');
      }),
    ]);
  }

  const totalDrivingTimeMin = Number((opt.drivingTimeMin + road.trafficDelayMin).toFixed(1));
  const totalTripTimeMin = Number((totalDrivingTimeMin + opt.chargingTimeMin).toFixed(1));
  const finalDistanceKm = reroutedThroughChargers
    ? Number(road.totalDistanceKm.toFixed(1))
    : opt.totalDistanceKm;
  const schedule: TripSchedule = {
    departureTimeIso: new Date(departureTimeMs).toISOString(),
    arrivalTimeIso: new Date(timeline.arrivalTimeMs).toISOString(),
    elapsedTimeMin: Number(timeline.elapsedTimeMin.toFixed(1)),
    overnightTimeMin: Number(timeline.overnightTimeMin.toFixed(1)),
    stops: timeline.stops.map(({ pause, arrivalTimeMs, departureTimeMs }) => ({
      kind: pause.kind,
      index: pause.index,
      arrivalTimeIso: new Date(arrivalTimeMs).toISOString(),
      departureTimeIso: new Date(departureTimeMs).toISOString(),
    })),
  };
  const avgConsumptionKwh100 =
    finalDistanceKm > 0.5
      ? Number(((opt.totalEnergyConsumedKwh / finalDistanceKm) * 100).toFixed(1))
      : req.vehicle.referenceConsumption110Kwh100;

  const tollAdvisories = detectTollAdvisories(
    road.geometry,
    req.options.avoid?.tolls && !road.tollsNotAvoided,
  );
  const subscriptionAdvice = evaluateSubscriptionSavings(opt.chargingStops);
  const response: RoutePlanResponse = {
    routingProvider: road.provider,
    chargerProvider: chargerRes.provider,
    origin: {
      lat: req.origin.lat,
      lng: req.origin.lng,
      label: req.origin.label || 'Start',
    },
    destination: {
      lat: req.destination.lat,
      lng: req.destination.lng,
      label: req.destination.label || 'Ziel',
    },
    waypoints: userWaypoints,
    roundTrip: isRoundTrip,
    reroutedThroughChargers,
    geometry: road.geometry,
    profile: opt.profile,
    chargingStops: opt.chargingStops,
    // Sorted by route km: thin out evenly, or the end of a long route has no chargers at all.
    corridorChargers: chargerRes.chargers.filter(
      (_, i, all) =>
        all.length <= MAX_CORRIDOR_CHARGERS ||
        Math.floor((i * MAX_CORRIDOR_CHARGERS) / all.length) !==
          Math.floor(((i - 1) * MAX_CORRIDOR_CHARGERS) / all.length),
    ),
    tollAdvisories: tollAdvisories.length > 0 ? tollAdvisories : undefined,
    subscriptionAdvice: subscriptionAdvice.length > 0 ? subscriptionAdvice : undefined,
    schedule,
    summary: {
      totalDistanceKm: finalDistanceKm,
      drivingTimeMin: totalDrivingTimeMin,
      trafficDelayMin: Number(road.trafficDelayMin.toFixed(1)),
      chargingTimeMin: opt.chargingTimeMin,
      totalTripTimeMin,
      startSocPct: req.options.startSocPct,
      arrivalSocPct: opt.arrivalSocPct,
      avgConsumptionKwh100,
      totalEnergyConsumedKwh: opt.totalEnergyConsumedKwh,
      totalEnergyChargedKwh: opt.totalEnergyChargedKwh,
      estimatedChargingCostEur: opt.estimatedChargingCostEur,
      reachableWithoutCharging: opt.reachableWithoutCharging,
    },
    energyBreakdown: opt.energyBreakdown,
    weather: enriched.weather,
    // The reroute asks the same routing service again, so its notes repeat those of the base route.
    warnings: [
      ...new Set([
        ...rawRoute.warnings,
        ...road.warnings,
        ...enriched.warnings,
        ...chargerRes.warnings,
        ...econtrolWarnings,
        ...rerouteWarnings,
        ...opt.warnings,
      ]),
    ],
    computedAt: new Date().toISOString(),
  };

  return {
    response,
    speedAdvisorInput: {
      samples: reroutedThroughChargers ? base.enriched.samples : enriched.samples,
      candidates,
      vehicle: req.vehicle,
      options: req.options,
      lockedIds,
      excludedIds,
      favoriteIds,
      waypointResets: baseWaypointResets,
      lockedTargets,
      trafficDelayMin: road.trafficDelayMin,
    },
  };
}
