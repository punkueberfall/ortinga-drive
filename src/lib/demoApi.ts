import { matchNetworkId } from '../../shared/networks';
import { activeRoutePlanningContext } from '../../shared/activeRoute';
import {
  energyStatus,
  roundTripCandidates,
  routeStatus,
  visitDistances,
} from '../../shared/journey';
import { optimizeChargingStops } from '../../shared/optimizer';
import { haversineDistanceM } from '../../shared/physics';
import { evaluateSubscriptionSavings } from '../../shared/pricing';
import { computeSpeedTradeoffs } from '../../shared/speedAdvisor';
import { detectTollAdvisories } from '../../shared/tolls';
import { buildTripTimeline, tripDepartureTimeMs, type TripPause } from '../../shared/tripTimeline';
import type {
  ChargerAvailability,
  ChargerStation,
  ReachabilityFailureReason,
  RoutePlanDiagnostics,
  RoutePlanRequest,
  RoutePlanResponse,
  TripSchedule,
  WaypointChargeReset,
} from '../../shared/types';
import {
  buildDemoRouteGeometry,
  DEMO_CORRIDORS,
  DEMO_PLACES,
  matchDemoCorridor,
} from './demoCorridors';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function planDemoRoute(req: RoutePlanRequest): RoutePlanResponse {
  const departureTimeMs = tripDepartureTimeMs(req.options.departureTimeIso);
  const userWaypoints = (req.waypoints ?? []).map((w, idx) => ({
    lat: w.lat,
    lng: w.lng,
    label: w.label || `Zwischenstopp ${idx + 1}`,
    departureSocPct: w.departureSocPct,
  }));

  const isRoundTrip = Boolean(req.options.roundTrip);
  const lockedTargets = req.lockedChargerTargets ?? {};
  const lockedIds = Array.from(
    new Set([...(req.lockedChargerIds ?? []), ...Object.keys(lockedTargets)]),
  );
  const excludedIds = [...(req.excludedChargerIds ?? [])];
  const favoriteIds = req.favoriteChargerIds ?? [];

  const built = buildDemoRouteGeometry(
    req.origin,
    req.destination,
    userWaypoints,
    req.options,
    departureTimeMs,
  );

  const sampledRaw = built.samples.map((s) => ({
    lat: s.lat,
    lng: s.lng,
    distanceKm: s.distanceKm,
    speedKmh: s.speedKmh,
  }));

  const middleUserPts = isRoundTrip
    ? [...userWaypoints, req.destination, ...[...userWaypoints].reverse()]
    : userWaypoints;
  const middleDistances = visitDistances(middleUserPts, sampledRaw);
  const totalDistanceKm = built.samples.at(-1)?.distanceKm ?? 0;

  interface ScheduledDemoReset extends WaypointChargeReset {
    waypointIndex: number;
    lng: number;
  }
  const waypointResets: ScheduledDemoReset[] = userWaypoints
    .map((wp, idx) =>
      typeof wp.departureSocPct === 'number' &&
      middleDistances[idx] > 0.5 &&
      middleDistances[idx] < totalDistanceKm - 0.5
        ? {
            km: middleDistances[idx],
            label: wp.label,
            departureSocPct: wp.departureSocPct,
            waypointIndex: idx,
            lng: wp.lng,
          }
        : null,
    )
    .filter((r): r is ScheduledDemoReset => r !== null);

  const candidates = isRoundTrip
    ? roundTripCandidates(
        built.chargers,
        sampledRaw,
        middleDistances[userWaypoints.length],
        lockedIds,
      )
    : built.chargers;

  const opt = optimizeChargingStops(
    built.samples,
    candidates,
    req.vehicle,
    req.options,
    lockedIds,
    excludedIds,
    favoriteIds,
    waypointResets,
    lockedTargets,
  );

  interface DemoScheduledPause extends TripPause {
    kind: 'overnight' | 'charging';
    index: number;
  }
  const pauses: DemoScheduledPause[] = [
    ...waypointResets.map((r) => ({
      km: r.km,
      minutes: 'overnight' as const,
      lng: r.lng,
      kind: 'overnight' as const,
      index: r.waypointIndex,
    })),
    ...opt.chargingStops.map((s, idx) => ({
      km: s.distanceFromStartKm,
      minutes: s.chargeTimeMin,
      kind: 'charging' as const,
      index: idx,
    })),
  ];

  const timeline = buildTripTimeline(sampledRaw, departureTimeMs, pauses, opt.drivingTimeMin);
  const schedule: TripSchedule = {
    departureTimeIso: new Date(departureTimeMs).toISOString(),
    arrivalTimeIso: new Date(timeline.arrivalTimeMs).toISOString(),
    elapsedTimeMin: Number(timeline.elapsedTimeMin.toFixed(1)),
    overnightTimeMin: Number(timeline.overnightTimeMin.toFixed(1)),
    stops: timeline.stops.map(({ pause, arrivalTimeMs, departureTimeMs: depMs }) => ({
      kind: pause.kind,
      index: pause.index,
      arrivalTimeIso: new Date(arrivalTimeMs).toISOString(),
      departureTimeIso: new Date(depMs).toISOString(),
    })),
  };

  const finalDistanceKm = Number(opt.totalDistanceKm.toFixed(1));
  const avgConsumptionKwh100 =
    finalDistanceKm > 0.5
      ? Number(((opt.totalEnergyConsumedKwh / finalDistanceKm) * 100).toFixed(1))
      : req.vehicle.referenceConsumption110Kwh100;

  const tollAdvisories = detectTollAdvisories(built.geometry, Boolean(req.options.avoid?.tolls));
  const subscriptionAdvice = evaluateSubscriptionSavings(opt.chargingStops);
  const finalEnergyStatus = energyStatus(opt, req.options, lockedIds);

  let diagnostics: RoutePlanDiagnostics | undefined;
  if (finalEnergyStatus !== 'ready') {
    const gap = opt.unresolvedGap;
    const filteredOutCount = gap?.filteredOutCount ?? 0;
    const reason: ReachabilityFailureReason =
      built.chargers.length === 0
        ? 'no_chargers_found'
        : filteredOutCount > 0
          ? 'excluded_or_filtered_stations'
          : 'infeasible_leg';
    diagnostics = {
      reason,
      ...(gap ? { gapIntervalKm: { startKm: gap.startKm, endKm: gap.endKm } } : {}),
      ...(filteredOutCount > 0 ? { filteredOutCount } : {}),
      providersTried: ['tomtom'],
    };
  }

  const speedOptions = computeSpeedTradeoffs({
    samples: built.samples,
    candidates,
    vehicle: req.vehicle,
    options: req.options,
    lockedIds,
    excludedIds,
    favoriteIds,
    waypointResets,
    lockedTargets,
    trafficDelayMin: 0,
  });

  const response: RoutePlanResponse = {
    routingProvider: 'tomtom',
    chargerProvider: 'tomtom',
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
    reroutedThroughChargers: true,
    geometry: built.geometry,
    profile: opt.profile,
    chargingStops: opt.chargingStops,
    corridorChargers: built.chargers,
    summary: {
      totalDistanceKm: finalDistanceKm,
      drivingTimeMin: opt.drivingTimeMin,
      chargingTimeMin: opt.chargingTimeMin,
      totalTripTimeMin: Number((opt.drivingTimeMin + opt.chargingTimeMin).toFixed(1)),
      trafficDelayMin: 0,
      totalEnergyConsumedKwh: opt.totalEnergyConsumedKwh,
      totalEnergyChargedKwh: opt.totalEnergyChargedKwh,
      avgConsumptionKwh100,
      startSocPct: req.options.startSocPct,
      arrivalSocPct: opt.arrivalSocPct,
      estimatedChargingCostEur: opt.estimatedChargingCostEur,
      reachableWithoutCharging: opt.reachableWithoutCharging,
    },
    schedule,
    energyBreakdown: opt.energyBreakdown,
    weather: built.weather,
    tollAdvisories: tollAdvisories.length ? tollAdvisories : undefined,
    subscriptionAdvice: subscriptionAdvice.length > 0 ? subscriptionAdvice : undefined,
    speedOptions: speedOptions.length >= 2 ? speedOptions : undefined,
    planningContext: activeRoutePlanningContext(req),
    warnings: opt.warnings,
    ...(diagnostics ? { diagnostics } : {}),
    computedAt: new Date().toISOString(),
  };

  return response;
}

function handleGeocode(query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return { results: [] };
  const matches = DEMO_PLACES.filter((p) => {
    const hay = `${p.label} ${p.address} ${(p.aliases ?? []).join(' ')}`.toLowerCase();
    return hay.includes(q);
  }).slice(0, 8);
  return {
    results: matches.map((p) => ({
      label: p.label,
      address: p.address,
      lat: p.lat,
      lng: p.lng,
    })),
  };
}

function handleReverseGeocode(lat: number, lng: number) {
  let nearest = DEMO_PLACES[0];
  let bestDistKm = Infinity;
  for (const p of DEMO_PLACES) {
    const d = haversineDistanceM({ lat, lng }, p) / 1000;
    if (d < bestDistKm) {
      bestDistKm = d;
      nearest = p;
    }
  }
  if (bestDistKm <= 45) {
    return {
      label: bestDistKm <= 12 ? nearest.label : `Nahe ${nearest.label}`,
      address: nearest.address,
      lat,
      lng,
    };
  }
  return {
    label: `${lat.toFixed(3)}° N, ${lng.toFixed(3)}° E`,
    address: 'Demo-Kartenpunkt',
    lat,
    lng,
  };
}

function handleNearbyDestinationChargers(lat: number, lng: number): { stations: ChargerStation[] } {
  for (const corridor of DEMO_CORRIDORS) {
    if (haversineDistanceM({ lat, lng }, corridor.destination) <= 20_000) {
      return {
        stations: corridor.destinationChargers.map((c) => ({
          id: c.id,
          name: c.name,
          operator: c.operator,
          networkId: matchNetworkId(`${c.operator} ${c.name}`),
          lat: c.lat,
          lng: c.lng,
          address: c.address,
          maxPowerKw: c.maxPowerKw,
          connectorTypes: c.connectorTypes,
          stallCount: c.stallCount,
          distanceFromRouteKm: c.distanceKm,
          routeKm: c.distanceKm,
          source: 'tomtom',
        })),
      };
    }
  }
  return {
    stations: [
      {
        id: 'demo-dest-generic-ac',
        name: 'Stadtwerke Zentrum AC (22 kW)',
        operator: 'Stadtwerke',
        networkId: null,
        lat: Number((lat + 0.003).toFixed(5)),
        lng: Number((lng + 0.003).toFixed(5)),
        maxPowerKw: 22,
        connectorTypes: ['Typ 2 AC'],
        stallCount: 4,
        distanceFromRouteKm: 0.4,
        routeKm: 0.4,
        source: 'tomtom',
      },
      {
        id: 'demo-dest-generic-dc',
        name: 'City Schnelllader HPC (150 kW)',
        operator: 'EnBW',
        networkId: matchNetworkId('EnBW'),
        lat: Number((lat - 0.008).toFixed(5)),
        lng: Number((lng + 0.006).toFixed(5)),
        maxPowerKw: 150,
        connectorTypes: ['CCS', 'Typ 2'],
        stallCount: 4,
        distanceFromRouteKm: 1.1,
        routeKm: 1.1,
        source: 'tomtom',
      },
    ],
  };
}

function handleAvailability(stationIds: string[]): {
  availability: Record<string, ChargerAvailability>;
} {
  const availability: Record<string, ChargerAvailability> = {};
  const nowIso = new Date().toISOString();
  const byId = new Map(DEMO_CORRIDORS.flatMap((c) => c.stations).map((s) => [s.id, s]));
  for (const id of stationIds) {
    const seed = byId.get(id);
    if (seed) {
      availability[id] = {
        total: seed.stallCount,
        available: seed.availableStalls,
        occupied: seed.occupiedStalls,
        outOfService: 0,
        unknown: 0,
        updatedAt: nowIso,
      };
    }
  }
  return { availability };
}

/**
 * Pure client-side `/api/*` handler used exclusively when built with `VITE_DEMO_MODE=1`
 * (e.g. GitHub Pages browser demo). Runs the real `shared/` EV physics & charging optimizer
 * directly in the browser with zero network backend or API keys.
 */
export async function demoApiFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const url = new URL(input, 'https://demo.ortinga.local');
  const path = url.pathname;
  const method = (init.method || 'GET').toUpperCase();

  if (path === '/api/health') {
    return jsonResponse({
      ok: true,
      mode: 'demo',
      kvEnabled: false,
      tomtomConfigured: false,
      econtrolConfigured: false,
      haConfigured: false,
      evccConfigured: false,
    });
  }

  if (path === '/api/auth/check') {
    return jsonResponse({ ok: true, authRequired: false });
  }

  if (path === '/api/profile') {
    if (method === 'GET') {
      return jsonResponse({ profile: null, kvEnabled: false });
    }
    if (method === 'PUT') {
      const body =
        typeof init.body === 'string'
          ? (JSON.parse(init.body) as { profile?: unknown })
          : { profile: null };
      return jsonResponse({
        ok: true,
        persistedToKv: false,
        kvEnabled: false,
        savedAt: new Date().toISOString(),
        profile: body.profile ?? null,
      });
    }
  }

  if (path === '/api/geocode') {
    return jsonResponse(handleGeocode(url.searchParams.get('q') ?? ''));
  }

  if (path === '/api/reverse-geocode') {
    const lat = Number(url.searchParams.get('lat'));
    const lng = Number(url.searchParams.get('lng'));
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return jsonResponse({ error: 'Ungültige Koordinaten.' }, 400);
    }
    return jsonResponse(handleReverseGeocode(lat, lng));
  }

  if (path === '/api/route/plan' && method === 'POST') {
    const req = JSON.parse(String(init.body ?? '{}')) as RoutePlanRequest;
    const plan = planDemoRoute(req);
    // For matched corridors with no waypoints, also synthesize a slightly slower scenic alternative
    // if requested, so visitors can inspect the RouteComparison tabs as well.
    if (
      req.includeAlternatives !== false &&
      !(req.waypoints && req.waypoints.length > 0) &&
      !req.options.roundTrip &&
      req.options.routeOptimizationGoal !== 'scenic' &&
      matchDemoCorridor(req.origin, req.destination)
    ) {
      const altPlan = planDemoRoute({
        ...req,
        includeAlternatives: false,
        options: {
          ...req.options,
          routeOptimizationGoal: 'scenic',
        },
      });
      if (routeStatus(altPlan, req.options) === 'ready') {
        plan.alternatives = [
          {
            ...altPlan,
            id: 'alt-1',
            label: 'Alternative 1',
          },
        ];
      }
    }
    return jsonResponse(plan);
  }

  if (path === '/api/chargers/nearby' && method === 'POST') {
    const body = JSON.parse(String(init.body ?? '{}')) as { lat?: number; lng?: number };
    return jsonResponse(
      handleNearbyDestinationChargers(Number(body.lat ?? 47), Number(body.lng ?? 11)),
    );
  }

  if (path === '/api/chargers/availability' && method === 'POST') {
    const body = JSON.parse(String(init.body ?? '{}')) as {
      stations?: Array<{ id?: string }>;
      stationIds?: string[];
    };
    const ids = body.stationIds ?? (body.stations ?? []).map((s) => s.id ?? '').filter(Boolean);
    return jsonResponse(handleAvailability(ids));
  }

  if (path === '/api/trips/log' && method === 'POST') {
    return jsonResponse({ ok: true, persistedToKv: false });
  }

  if (path === '/api/active-route' && method === 'POST') {
    return jsonResponse({
      ok: true,
      persistedToKv: false,
      storedIn: 'memory',
      sentAt: new Date().toISOString(),
    });
  }

  if (
    path === '/api/live-soc/fetch' ||
    path === '/api/test-tomtom' ||
    path === '/api/test-econtrol'
  ) {
    return jsonResponse(
      {
        error:
          'Im Browser-Demo-Modus nicht aktiv — für Live-Telemetrie & eigene API-Keys bitte selbst hosten (Cloudflare Workers / Docker).',
      },
      400,
    );
  }

  return jsonResponse({ error: `Demo endpoint not implemented: ${path}` }, 404);
}
