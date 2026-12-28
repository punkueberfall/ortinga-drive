import { routeStatus } from '../../shared/journey.js';
import { activeRoutePlanningContext } from '../../shared/activeRoute.js';
import { tripDepartureTimeMs } from '../../shared/tripTimeline.js';
import { computeSpeedTradeoffs } from '../../shared/speedAdvisor.js';
import type {
  LatLng,
  RouteAlternativeOption,
  RoutePlanRequest,
  RoutePlanResponse,
} from '../../shared/types.js';
import type { AppEnv } from '../environment.js';
import { evaluateRoute } from './evaluate.js';
import { NoRouteError } from '../lib/errors.js';
import { providerConfig, type PlanningProviders } from './providers.js';

export async function planTrip(
  req: RoutePlanRequest,
  env: AppEnv,
  providers: PlanningProviders,
): Promise<RoutePlanResponse> {
  const departureTimeMs = tripDepartureTimeMs(req.options.departureTimeIso);
  const config = providerConfig(req, env);
  const { tomtomApiKey } = config;
  const userWaypoints = (req.waypoints ?? []).map((w, idx) => ({
    lat: w.lat,
    lng: w.lng,
    label: w.label || `Zwischenstopp ${idx + 1}`,
  }));

  const isRoundTrip = Boolean(req.options.roundTrip);
  const baseRoutePoints: LatLng[] = isRoundTrip
    ? [req.origin, ...userWaypoints, req.destination, ...[...userWaypoints].reverse(), req.origin]
    : [req.origin, ...userWaypoints, req.destination];

  const useLiveTraffic = req.options.useLiveTraffic ?? true;
  const scenic = req.options.routeOptimizationGoal === 'scenic';
  const wantAlternatives = req.includeAlternatives !== false && baseRoutePoints.length === 2;

  // 1. Base route + up to 1 alternative (TomTom with Live Traffic or OSRM fallback)
  // Keeping at most 1 alternative evaluated after the primary route prevents QPS bursts
  // and keeps total Cloudflare Workers fetch subrequests well under the 50-request cap.
  const rawRoutes = await providers.calculateRouteAlternatives(
    baseRoutePoints,
    tomtomApiKey,
    req.options.avoid,
    useLiveTraffic,
    wantAlternatives ? 1 : 0,
    scenic,
  );

  if (!rawRoutes.length) throw new NoRouteError();
  const context = {
    ...config,
    req,
    env,
    providers,
    baseRoutePoints,
    useLiveTraffic,
    departureTimeMs,
  };
  const results = [await evaluateRoute(rawRoutes[0], context)];
  // Skip evaluating alternative corridors on long routes (> 900 km) so total upstream
  // fetches stay safely under the Cloudflare Workers Free-Tier 50-subrequest limit.
  const maxAltCorridorKm = 900;
  if (rawRoutes[0].totalDistanceKm <= maxAltCorridorKm) {
    for (const altRoute of rawRoutes.slice(1, 2)) {
      const result = await evaluateRoute(altRoute, context).catch(() => null);
      if (result) results.push(result);
    }
  }

  const allLockedIds = Array.from(
    new Set([...(req.lockedChargerIds ?? []), ...Object.keys(req.lockedChargerTargets ?? {})]),
  );
  const status = (r: RoutePlanResponse) => routeStatus(r, req.options, allLockedIds);
  const rank = (r: RoutePlanResponse) => {
    const st = status(r);
    if (st === 'ready') {
      const provisionalReady =
        Boolean(r.diagnostics?.incompleteChargerData) && !r.summary.reachableWithoutCharging;
      return provisionalReady ? 1 : 0;
    }
    if (st === 'reserve') return 2;
    return 3;
  };
  const goal = req.options.routeOptimizationGoal;
  // Stable sort: ties, and the whole scenic goal, keep the provider's order.
  const [winner, ...others] = results.sort(({ response: a }, { response: b }) => {
    const byStatus = rank(a) - rank(b);
    if (byStatus || goal === 'scenic') return byStatus;
    const byCost =
      goal === 'cheapest'
        ? a.summary.estimatedChargingCostEur - b.summary.estimatedChargingCostEur
        : 0;
    return byCost || a.summary.totalTripTimeMin - b.summary.totalTripTimeMin;
  });
  const { response, speedAdvisorInput } = winner;
  const speedOptions = computeSpeedTradeoffs(speedAdvisorInput);
  if (speedOptions.length >= 2) response.speedOptions = speedOptions;
  // Provider fallback notes are attached to its first route only and apply to the whole plan.
  response.warnings = [...new Set([...rawRoutes[0].warnings, ...response.warnings])];
  const planningContext = activeRoutePlanningContext(req);
  response.planningContext = planningContext;

  const alternatives: RouteAlternativeOption[] = [];
  for (const { response: candidate } of others) {
    if (rank(candidate) >= 3) continue;
    const number = alternatives.length + 1;
    alternatives.push({
      ...candidate,
      planningContext,
      id: 'alt-' + number,
      label: 'Alternative ' + number,
    });
  }
  if (alternatives.length) response.alternatives = alternatives;

  return response;
}
