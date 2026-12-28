import { optimizeChargingStops, replanStopsOnRoute } from '../../shared/optimizer.js';
import { energyStatus, visitDistances, roundTripCandidates } from '../../shared/journey.js';
import { evaluateSubscriptionSavings } from '../../shared/pricing.js';
import { detectTollAdvisories } from '../../shared/tolls.js';
import { buildTripTimeline } from '../../shared/tripTimeline.js';
import type {
  ChargerStation,
  LatLng,
  ReachabilityFailureReason,
  RoutePlanDiagnostics,
  RoutePlanResponse,
  TripSchedule,
} from '../../shared/types.js';
import {
  mergeCorridorStations,
  type ChargerProviderName,
  type CorridorChargerResult,
} from '../services/chargers.js';
import { mergeDistanceIntervals, type DistanceInterval } from '../services/corridorCoverage.js';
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
const MAX_SUPPLEMENT_RETRIES = 2;
const SUPPLEMENT_GAP_PAD_KM = 15;
const SUPPLEMENT_MAX_ANCHORS_PER_PROVIDER = 6;
const SUPPLEMENT_MAX_OVERPASS_SLICES = 8;
const INCOMPLETE_CHARGER_DATA_WARNING =
  'Die Ladesuche konnte keine vollständigen Daten abrufen. Bitte erneut versuchen.';

function intervalsOverlap(a: DistanceInterval, b: DistanceInterval, toleranceKm = 1): boolean {
  return a.startKm <= b.endKm + toleranceKm && b.startKm <= a.endKm + toleranceKm;
}

function combineChargerProvider(
  a: CorridorChargerResult['provider'],
  b: CorridorChargerResult['provider'],
): CorridorChargerResult['provider'] {
  if (b === 'none') return a;
  if (a === 'none') return b;
  return a === b ? a : 'mixed';
}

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

  const buildCandidates = (stations: ChargerStation[]) =>
    isRoundTrip
      ? roundTripCandidates(
          stations,
          rawRoute.sampledPoints,
          baseMiddleDistances[userWaypoints.length],
          lockedIds,
        )
      : stations;

  let currentChargers = chargerRes.chargers;
  let currentProvider = chargerRes.provider;
  const chargerWarnings = [...chargerRes.warnings];
  let uncoveredIntervals: DistanceInterval[] = [...(chargerRes.uncoveredIntervals ?? [])];
  let incompleteChargerData = Boolean(chargerRes.partial) || uncoveredIntervals.length > 0;
  const providersTriedSet = new Set<ChargerProviderName>(chargerRes.providersTried ?? []);
  if (
    providersTriedSet.size === 0 &&
    (chargerRes.provider === 'tomtom' ||
      chargerRes.provider === 'overpass' ||
      chargerRes.provider === 'ocm')
  ) {
    providersTriedSet.add(chargerRes.provider);
  }
  let supplementRetries = 0;

  let candidates = buildCandidates(currentChargers);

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

  let base = await settleBase(excludedIds);

  // Targeted, bounded supplementary charger search ONLY for affected gap / uncovered sections.
  // Never relaxes user constraints (min power, wallet, reserves, exclusions, or locked stops).
  if (providers.supplementCorridorChargers) {
    const routeEndKm = rawRoute.sampledPoints.at(-1)?.distanceKm ?? rawRoute.totalDistanceKm;
    let lastTargetKey: string | null = null;
    while (
      supplementRetries < MAX_SUPPLEMENT_RETRIES &&
      energyStatus(base.opt, req.options, lockedIds) !== 'ready'
    ) {
      const gap = base.opt.unresolvedGap;
      let targetIntervals: DistanceInterval[];
      if (gap) {
        const paddedGap: DistanceInterval = {
          startKm: Math.max(0, gap.startKm - SUPPLEMENT_GAP_PAD_KM),
          endKm: Math.min(routeEndKm, gap.endKm + SUPPLEMENT_GAP_PAD_KM),
        };
        const overlappingUncovered = uncoveredIntervals.filter((iv) =>
          intervalsOverlap(iv, paddedGap),
        );
        targetIntervals = mergeDistanceIntervals([paddedGap, ...overlappingUncovered]);
      } else if (uncoveredIntervals.length > 0) {
        targetIntervals = mergeDistanceIntervals(uncoveredIntervals);
      } else {
        break;
      }

      if (targetIntervals.length === 0) break;
      const targetKey = targetIntervals.map((iv) => `${iv.startKm}-${iv.endKm}`).join(',');
      if (targetKey === lastTargetKey) break;
      lastTargetKey = targetKey;

      supplementRetries += 1;
      let supplement: CorridorChargerResult;
      try {
        supplement = await providers.supplementCorridorChargers(
          rawRoute.sampledPoints,
          targetIntervals,
          {
            tomtomApiKey: context.tomtomApiKey,
            ocmApiKey: context.ocmApiKey,
            existingChargers: currentChargers,
            lockedIds,
            maxAnchorsPerProvider: SUPPLEMENT_MAX_ANCHORS_PER_PROVIDER,
            maxOverpassSlices: SUPPLEMENT_MAX_OVERPASS_SLICES,
          },
        );
      } catch (err) {
        logEvent('warn', 'supplement_corridor_chargers_failed', { error: errorName(err) });
        incompleteChargerData = true;
        break;
      }

      for (const providerName of supplement.providersTried ?? []) {
        providersTriedSet.add(providerName);
      }

      const prevById = new Map(currentChargers.map((c) => [c.id, c]));
      const merged = mergeCorridorStations(currentChargers, supplement.chargers, { lockedIds });
      const hasNewOrUpgraded =
        merged.length > currentChargers.length ||
        merged.some((c) => {
          const old = prevById.get(c.id);
          return (
            !old || c.maxPowerKw > old.maxPowerKw || (c.stallCount ?? 0) > (old.stallCount ?? 0)
          );
        });

      currentChargers = merged;
      currentProvider = combineChargerProvider(currentProvider, supplement.provider);
      if (supplement.warnings.length > 0) {
        chargerWarnings.push(...supplement.warnings);
      }

      const untouchedUncovered = uncoveredIntervals.filter(
        (iv) => !targetIntervals.some((t) => intervalsOverlap(iv, t)),
      );
      uncoveredIntervals = mergeDistanceIntervals([
        ...untouchedUncovered,
        ...(supplement.uncoveredIntervals ?? []),
      ]);
      if (supplement.partial || uncoveredIntervals.length > 0) {
        incompleteChargerData = true;
      } else {
        incompleteChargerData = false;
        for (let i = chargerWarnings.length - 1; i >= 0; i--) {
          if (chargerWarnings[i] === INCOMPLETE_CHARGER_DATA_WARNING) {
            chargerWarnings.splice(i, 1);
          }
        }
      }

      if (!hasNewOrUpgraded) break;

      candidates = buildCandidates(currentChargers);
      base = await settleBase(excludedIds);
    }
  }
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

  const finalEnergyStatus = energyStatus(opt, req.options, lockedIds);
  const providersTried = Array.from(providersTriedSet);
  let diagnostics: RoutePlanDiagnostics | undefined;
  if (finalEnergyStatus !== 'ready') {
    const gap = opt.unresolvedGap ?? base.opt.unresolvedGap;
    const filteredOutCount = gap?.filteredOutCount ?? 0;
    const gapAffectedByIncompleteData =
      incompleteChargerData &&
      (!gap ||
        uncoveredIntervals.length === 0 ||
        uncoveredIntervals.some((iv) => intervalsOverlap(iv, gap)));
    const reason: ReachabilityFailureReason = gapAffectedByIncompleteData
      ? 'incomplete_charger_data'
      : currentChargers.length === 0
        ? 'no_chargers_found'
        : filteredOutCount > 0
          ? 'excluded_or_filtered_stations'
          : 'infeasible_leg';
    diagnostics = {
      reason,
      ...(gap ? { gapIntervalKm: { startKm: gap.startKm, endKm: gap.endKm } } : {}),
      ...(uncoveredIntervals.length > 0 ? { uncoveredIntervalsKm: uncoveredIntervals } : {}),
      ...(incompleteChargerData ? { incompleteChargerData: true } : {}),
      ...(filteredOutCount > 0 ? { filteredOutCount } : {}),
      ...(supplementRetries > 0 ? { supplementRetries } : {}),
      ...(providersTried.length > 0 ? { providersTried } : {}),
    };
  } else if (incompleteChargerData || supplementRetries > 0) {
    diagnostics = {
      ...(uncoveredIntervals.length > 0 ? { uncoveredIntervalsKm: uncoveredIntervals } : {}),
      ...(incompleteChargerData ? { incompleteChargerData: true } : {}),
      ...(supplementRetries > 0 ? { supplementRetries } : {}),
      ...(providersTried.length > 0 ? { providersTried } : {}),
    };
  }

  const response: RoutePlanResponse = {
    routingProvider: road.provider,
    chargerProvider: currentProvider,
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
    corridorChargers: currentChargers.filter(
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
        ...chargerWarnings,
        ...econtrolWarnings,
        ...rerouteWarnings,
        ...opt.warnings,
      ]),
    ],
    ...(diagnostics ? { diagnostics } : {}),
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
      incompleteChargerData,
    },
  };
}
