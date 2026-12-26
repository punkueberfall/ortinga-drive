import { optimizeChargingStops, replanStopsOnRoute } from '../../shared/optimizer.js';
import { computeSpeedTradeoffs } from '../../shared/speedAdvisor.js';
import { visitDistances, roundTripCandidates } from '../../shared/journey.js';
import { evaluateSubscriptionSavings } from '../../shared/pricing.js';
import { detectTollAdvisories } from '../../shared/tolls.js';
import type { LatLng, RoutePlanResponse, WaypointChargeReset } from '../../shared/types.js';
import { recordAndEnrichStationHealth } from '../services/stationHealth.js';
import { type RawRoutePoint } from '../services/routing.js';
import type { PlanningContext } from './providers.js';
import type { RawRouteResult } from '../services/routing.js';
import { loadCorridor } from './corridor.js';
import type { TripPause } from '../services/weatherElevation.js';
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

const overnightPauses = (resets: WaypointChargeReset[]): TripPause[] =>
  resets.map((r) => ({ km: r.km, minutes: 'overnight' }));

const MAX_CORRIDOR_CHARGERS = 80;

export async function evaluateRoute(
  rawRoute: RawRouteResult,
  context: PlanningContext,
  opts: { isAlternative?: boolean } = {},
) {
  const { req, env, providers, tomtomApiKey, baseRoutePoints, useLiveTraffic } = context;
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
  const baseWaypointResets: WaypointChargeReset[] = userWaypoints
    .map((wp, idx) =>
      typeof wp.departureSocPct === 'number'
        ? { km: baseMiddleDistances[idx], label: wp.label, departureSocPct: wp.departureSocPct }
        : null,
    )
    .filter((r): r is WaypointChargeReset => r !== null);

  const { baseEnriched, chargerRes, econtrolWarnings, loadWeather } = await loadCorridor(
    rawRoute,
    context,
    overnightPauses(baseWaypointResets),
  );

  const candidates = isRoundTrip
    ? roundTripCandidates(
        chargerRes.chargers,
        rawRoute.sampledPoints,
        baseMiddleDistances[userWaypoints.length],
        lockedIds,
      )
    : chargerRes.chargers;

  // 3. Initial EV Physics & Charging Stop Optimization
  let enriched = baseEnriched;
  let opt = optimizeChargingStops(
    baseEnriched.samples,
    candidates,
    req.vehicle,
    req.options,
    lockedIds,
    excludedIds,
    favoriteIds,
    baseWaypointResets,
    lockedTargets,
  );

  let provider = rawRoute.provider;
  let finalGeometry = rawRoute.geometry;
  let finalTrafficDelayMin = rawRoute.trafficDelayMin;
  let finalDistanceKm = opt.totalDistanceKm;
  let finalDrivingTimeMin = opt.drivingTimeMin;
  let reroutedThroughChargers = false;
  let tollsNotAvoided = rawRoute.tollsNotAvoided;
  let roadWarnings: string[] = [];
  const rerouteWarnings: string[] = [];

  // 4. Real Re-Routing through chosen charging stops (+ opposite-carriageway detection!)
  if (opt.chargingStops.length > 0) {
    const tryReroute = async (stops: typeof opt.chargingStops) => {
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
      const userWpKms = new Map<number, number>();
      orderedPts.combined.forEach((entry, i) => {
        if (entry.userWpIndex !== undefined) {
          userWpKms.set(entry.userWpIndex, positions[i]);
        }
      });
      return { ...road, stopKms, userWpKms };
    };

    try {
      let rerouted = await tryReroute(opt.chargingStops);
      const expectedDetourKm = opt.chargingStops.reduce((sum, s) => sum + s.detourKm, 0);
      const realExtraKm = rerouted.totalDistanceKm - rawRoute.totalDistanceKm;

      // Detect highway opposite-carriageway trap (tiny straight-line distance, huge road detour!)
      if (realExtraKm > Math.max(12, expectedDetourKm + 11)) {
        const lockedSet = new Set(lockedIds);
        const suspect = [...opt.chargingStops]
          .filter((s) => !lockedSet.has(s.station.id))
          .sort((a, b) => a.station.distanceFromRouteKm - b.station.distanceFromRouteKm)[0];

        if (suspect && !lockedIds.includes(suspect.station.id)) {
          const altOpt = optimizeChargingStops(
            baseEnriched.samples,
            candidates,
            req.vehicle,
            req.options,
            lockedIds,
            [...excludedIds, suspect.station.id],
            favoriteIds,
            baseWaypointResets,
            lockedTargets,
          );

          if (altOpt.chargingStops.length > 0) {
            try {
              const altRerouted = await tryReroute(altOpt.chargingStops);
              if (altRerouted.totalDistanceKm < rerouted.totalDistanceKm - 5) {
                rerouteWarnings.push(
                  `Gegenfahrbahn-Schutz: „${suspect.station.name}“ hätte +${Math.round(realExtraKm)} km realen Umweg verursacht und wurde automatisch ersetzt.`,
                );
                opt = altOpt;
                rerouted = altRerouted;
              }
            } catch (err) {
              // Keep first reroute
              logEvent('warn', 'reroute_alternative_failed', { error: errorName(err) });
            }
          }
        }
      }

      // Use the exact outbound waypoint distances already matched alongside destination & stops
      // (never re-run visitDistances(userWaypoints, ...) alone, which can snap onto the return leg!).
      const reroutedWaypointResets: WaypointChargeReset[] = userWaypoints
        .map((wp, idx) => {
          const km = rerouted.userWpKms.get(idx);
          return typeof wp.departureSocPct === 'number' && typeof km === 'number'
            ? { km, label: wp.label, departureSocPct: wp.departureSocPct }
            : null;
        })
        .filter((r): r is WaypointChargeReset => r !== null);

      // Re-evaluate the chosen stops on the real geometry (detours included), so arrival SoC
      // at every charger reflects the actual road distance, elevation and weather.
      const reroutedWeather = await loadWeather(
        rerouted.sampledPoints,
        [
          ...overnightPauses(reroutedWaypointResets),
          ...opt.chargingStops.map((stop, i) => ({
            km: rerouted.stopKms[i],
            minutes: stop.chargeTimeMin + stop.overheadTimeMin,
          })),
        ],
        ':via',
      );

      const replanned = replanStopsOnRoute(
        reroutedWeather.samples,
        opt.chargingStops,
        req.vehicle,
        req.options,
        rerouted.stopKms,
        reroutedWaypointResets,
        lockedTargets,
      );

      opt = { ...replanned, warnings: [...opt.warnings, ...replanned.warnings] };
      enriched = reroutedWeather;
      provider = rerouted.provider;
      finalGeometry = rerouted.geometry;
      finalTrafficDelayMin = rerouted.trafficDelayMin;
      finalDistanceKm = Number(rerouted.totalDistanceKm.toFixed(1));
      finalDrivingTimeMin = opt.drivingTimeMin;
      reroutedThroughChargers = true;
      roadWarnings = rerouted.warnings;
      tollsNotAvoided = rerouted.tollsNotAvoided;
    } catch (err) {
      logEvent('warn', 'reroute_through_chargers_failed', { error: errorName(err) });
      rerouteWarnings.push(
        'Zufahrten zu Ladestationen konnten nicht geprüft werden. Bitte neu planen.',
      );
    }
  }

  // 4b. Enrich chosen charging stops with live TomTom/OCPDB availability, KV occupancy history & OSM amenities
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

  const totalDrivingTimeMin = Number((finalDrivingTimeMin + finalTrafficDelayMin).toFixed(1));
  const totalTripTimeMin = Number((totalDrivingTimeMin + opt.chargingTimeMin).toFixed(1));
  const avgConsumptionKwh100 =
    finalDistanceKm > 0.5
      ? Number(((opt.totalEnergyConsumedKwh / finalDistanceKm) * 100).toFixed(1))
      : req.vehicle.referenceConsumption110Kwh100;

  const tollAdvisories = detectTollAdvisories(
    finalGeometry,
    req.options.avoid?.tolls && !tollsNotAvoided,
  );
  const subscriptionAdvice = evaluateSubscriptionSavings(opt.chargingStops);
  // Skip speed advisor DP sweeps on non-primary alternatives to cut Workers CPU in half
  const speedOptions = opts.isAlternative
    ? []
    : computeSpeedTradeoffs({
        samples: baseEnriched.samples,
        candidates,
        vehicle: req.vehicle,
        options: req.options,
        lockedIds,
        excludedIds,
        favoriteIds,
        waypointResets: baseWaypointResets,
        lockedTargets,
        trafficDelayMin: finalTrafficDelayMin,
      });

  const response: RoutePlanResponse = {
    routingProvider: provider,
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
    geometry: finalGeometry,
    profile: opt.profile,
    chargingStops: opt.chargingStops,
    // Sorted by route km: thin out evenly, or the end of a long route has no chargers at all.
    corridorChargers: chargerRes.chargers.filter(
      (_, i, all) =>
        all.length <= MAX_CORRIDOR_CHARGERS ||
        Math.floor((i * MAX_CORRIDOR_CHARGERS) / all.length) !==
          Math.floor(((i - 1) * MAX_CORRIDOR_CHARGERS) / all.length),
    ),
    speedOptions: speedOptions.length >= 2 ? speedOptions : undefined,
    tollAdvisories: tollAdvisories.length > 0 ? tollAdvisories : undefined,
    subscriptionAdvice: subscriptionAdvice.length > 0 ? subscriptionAdvice : undefined,
    summary: {
      totalDistanceKm: finalDistanceKm,
      drivingTimeMin: totalDrivingTimeMin,
      trafficDelayMin: Number(finalTrafficDelayMin.toFixed(1)),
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
        ...roadWarnings,
        ...enriched.warnings,
        ...chargerRes.warnings,
        ...econtrolWarnings,
        ...rerouteWarnings,
        ...opt.warnings,
      ]),
    ],
    computedAt: new Date().toISOString(),
  };

  return response;
}
