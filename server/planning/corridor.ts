import type { CorridorChargerResult } from '../services/chargers.js';
import type { DistanceInterval } from '../services/corridorCoverage.js';
import { buildCorridorCacheKey } from '../services/kvCache.js';
import { buildTripTimeline, type TripPause } from '../../shared/tripTimeline.js';
import { type RawRoutePoint } from '../services/routing.js';
import { enrichRouteWithElevationAndWeather } from '../services/weatherElevation.js';
import { forecastAnchorHours } from '../services/forecastTiming.js';
import { logEvent } from '../lib/log.js';
import type { PlanningContext } from './providers.js';
import type { RawRouteResult } from '../services/routing.js';
export async function loadCorridor(
  rawRoute: RawRouteResult,
  context: PlanningContext,
  basePauses: TripPause[],
) {
  const {
    req,
    providers,
    tomtomApiKey,
    ocmApiKey,
    econtrolApiKey,
    econtrolReferer,
    departureTimeMs,
  } = context;
  const weatherMode =
    req.options.weatherMode ?? (req.options.useLiveWeather ? 'realtime' : 'manual');
  const weatherKeyExtra = `${weatherMode}:${req.options.departureTimeIso?.slice(0, 16) ?? 'now'}:${req.options.manualTempC}:${req.options.manualHeadwindMode}:${req.options.manualWindKmh}`;
  const chargerCacheKey = buildCorridorCacheKey(
    'chg',
    rawRoute.sampledPoints,
    `${req.options.minChargerPowerKw}:${tomtomApiKey ? 'tt' : 'osm'}:${ocmApiKey ? 'ocm' : 'no'}:${econtrolApiKey ? 'ec' : 'no'}`,
  );

  const isDegradedWeatherResult = (
    result: Awaited<ReturnType<typeof enrichRouteWithElevationAndWeather>>,
  ): boolean =>
    result.degraded ??
    (result.warnings.length > 0 ||
      (weatherMode === 'realtime' && result.weather.source !== 'open-meteo'));

  // Terrain elevation is static per route geometry; reuse clean elevation arrays across
  // `#134` forecast replays so replays only fetch `/v1/forecast` (saving 3+ subrequests each).
  const elevationByGeometry = new Map<string, number[]>();

  const loadWeather = async (
    points: RawRoutePoint[],
    pauses: TripPause[],
    pointArrivalTimesMs: number[],
  ) => {
    const hours = forecastAnchorHours(pointArrivalTimesMs);
    const cacheKey = buildCorridorCacheKey('wx', points, `${weatherKeyExtra}:${hours}`);
    const elevKey = buildCorridorCacheKey('elev', points, `${points.length}`);
    const cached =
      await providers.cache?.get<Awaited<ReturnType<typeof enrichRouteWithElevationAndWeather>>>(
        cacheKey,
      );
    if (cached && !isDegradedWeatherResult(cached)) {
      if (!elevationByGeometry.has(elevKey) && cached.samples.length === points.length) {
        elevationByGeometry.set(
          elevKey,
          cached.samples.map((s) => s.elevationM),
        );
      }
      return cached;
    }
    const precomputedElevations = elevationByGeometry.get(elevKey);
    const fresh = await providers.enrichRouteWithElevationAndWeather(points, req.options, pauses, {
      departureTimeMs,
      pointArrivalTimesMs,
      ...(precomputedElevations ? { precomputedElevations } : {}),
    });
    const elevFailed =
      Boolean(fresh.elevationDegraded) ||
      fresh.warnings.some((w) => w.includes('Höhenprofil') || w.includes('Höhendaten'));
    if (!elevFailed && fresh.samples.length === points.length) {
      elevationByGeometry.set(
        elevKey,
        fresh.samples.map((s) => s.elevationM),
      );
    }
    // Degraded results (interpolated elevation, manual or partial weather fallback) would
    // otherwise pin the fallback for 15 minutes even after the provider recovered.
    // Route caches live for minutes and stay in memory: KV writes are too scarce for them.
    if (isDegradedWeatherResult(fresh)) {
      if (fresh.degraded) {
        logEvent('warn', 'corridor_weather_cache_bypassed', {
          points: points.length,
          routeDistanceKm: Math.round(points.at(-1)?.distanceKm ?? 0),
          weatherMode,
          weatherSource: fresh.weather.source,
          warningCount: fresh.warnings.length,
        });
      }
    } else {
      await providers.cache?.put(cacheKey, fresh, 900);
    }
    return fresh;
  };

  const hasClientKeyOverride = Boolean(req.tomtomApiKey || req.ocmApiKey || req.econtrolApiKey);
  type CachedChargerBundle = CorridorChargerResult & {
    econtrolWarnings: string[];
  };
  const isDegradedChargerResult = (result: {
    partial?: boolean;
    uncoveredIntervals?: DistanceInterval[];
    warnings: string[];
    econtrolWarnings?: string[];
  }): boolean =>
    Boolean(result.partial) ||
    (result.uncoveredIntervals?.length ?? 0) > 0 ||
    result.warnings.length > 0 ||
    (result.econtrolWarnings?.length ?? 0) > 0;

  const loadChargers = async (): Promise<CachedChargerBundle> => {
    if (!hasClientKeyOverride) {
      const cached = await providers.cache?.get<CachedChargerBundle>(chargerCacheKey);
      if (cached) {
        const uncoveredIntervals = cached.uncoveredIntervals ?? [];
        return {
          ...cached,
          partial: Boolean(cached.partial) || uncoveredIntervals.length > 0,
          uncoveredIntervals,
          providersTried: cached.providersTried,
          econtrolWarnings: cached.econtrolWarnings ?? [],
        };
      }
    }

    const fresh = await providers.findCorridorChargers(
      rawRoute.sampledPoints,
      req.options.minChargerPowerKw,
      tomtomApiKey,
      ocmApiKey,
    );
    const ecWarnings: string[] = [];
    if (econtrolApiKey && fresh.chargers.length > 0) {
      const ecRes = await providers.enrichChargersWithEControl(
        fresh.chargers,
        econtrolApiKey,
        econtrolReferer,
      );
      if (ecRes.warning) ecWarnings.push(ecRes.warning);
    }
    const uncoveredIntervals = fresh.uncoveredIntervals ?? [];
    const partial = Boolean(fresh.partial) || uncoveredIntervals.length > 0;
    const bundled: CachedChargerBundle = {
      ...fresh,
      partial,
      uncoveredIntervals,
      providersTried: fresh.providersTried,
      econtrolWarnings: ecWarnings,
    };
    // Never cache degraded/partial fallback responses or client-supplied API-key calls under shared keys.
    const degraded = isDegradedChargerResult(bundled);
    if (!hasClientKeyOverride && !degraded && fresh.chargers.length > 0) {
      await providers.cache?.put(chargerCacheKey, bundled, 300);
    }
    return bundled;
  };

  const baseArrivalTimesMs = buildTripTimeline(
    rawRoute.sampledPoints,
    departureTimeMs,
    basePauses,
    rawRoute.travelTimeMin,
  ).pointArrivalTimesMs;
  const [baseEnriched, chargerBundle] = await Promise.all([
    loadWeather(rawRoute.sampledPoints, basePauses, baseArrivalTimesMs),
    loadChargers(),
  ]);
  const chargerRes = chargerBundle;
  const econtrolWarnings = chargerBundle.econtrolWarnings;

  return { baseEnriched, baseArrivalTimesMs, chargerRes, econtrolWarnings, loadWeather };
}
