import { findCorridorChargers } from '../services/chargers.js';
import { buildCorridorCacheKey } from '../services/kvCache.js';
import { buildTripTimeline, type TripPause } from '../../shared/tripTimeline.js';
import { type RawRoutePoint } from '../services/routing.js';
import { enrichRouteWithElevationAndWeather } from '../services/weatherElevation.js';
import { forecastAnchorIndices } from '../services/forecastTiming.js';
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
  const weatherKeyExtra = `${req.options.weatherMode}:${req.options.departureTimeIso?.slice(0, 16) ?? 'now'}:${req.options.manualTempC}:${req.options.manualHeadwindMode}:${req.options.manualWindKmh}`;
  const chargerCacheKey = buildCorridorCacheKey(
    'chg',
    rawRoute.sampledPoints,
    `${req.options.minChargerPowerKw}:${tomtomApiKey ? 'tt' : 'osm'}:${ocmApiKey ? 'ocm' : 'no'}:${econtrolApiKey ? 'ec' : 'no'}`,
  );

  const loadWeather = async (
    points: RawRoutePoint[],
    pauses: TripPause[],
    pointArrivalTimesMs: number[],
  ) => {
    const hours = forecastAnchorIndices(points.length)
      .map((index) => Math.round(pointArrivalTimesMs[index] / 3_600_000))
      .join(',');
    const cacheKey = buildCorridorCacheKey('wx', points, `${weatherKeyExtra}:${hours}`);
    const cached =
      await providers.cache?.get<Awaited<ReturnType<typeof enrichRouteWithElevationAndWeather>>>(
        cacheKey,
      );
    if (cached) return cached;
    const fresh = await providers.enrichRouteWithElevationAndWeather(points, req.options, pauses, {
      departureTimeMs,
      pointArrivalTimesMs,
    });
    // Degraded results (interpolated elevation, manual weather fallback) would otherwise
    // pin the fallback for 15 minutes even after the provider recovered.
    // Route caches live for minutes and stay in memory: KV writes are too scarce for them.
    if (!fresh.degraded) await providers.cache?.put(cacheKey, fresh, 900);
    return fresh;
  };

  const hasClientKeyOverride = Boolean(req.tomtomApiKey || req.ocmApiKey || req.econtrolApiKey);
  const loadChargers = async () => {
    if (!hasClientKeyOverride) {
      const cached = await providers.cache?.get<{
        chargers: Awaited<ReturnType<typeof findCorridorChargers>>['chargers'];
        provider: Awaited<ReturnType<typeof findCorridorChargers>>['provider'];
        warnings: string[];
        econtrolWarnings: string[];
      }>(chargerCacheKey);
      if (cached) return cached;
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
    const bundled = { ...fresh, econtrolWarnings: ecWarnings };
    // Never cache degraded fallback responses or client-supplied API-key calls under shared keys.
    const degraded = fresh.warnings.length > 0 || ecWarnings.length > 0;
    if (!hasClientKeyOverride && !degraded && fresh.chargers.length > 0) {
      await providers.cache?.put(chargerCacheKey, bundled, 300);
    }
    return bundled;
  };

  const [baseEnriched, chargerBundle] = await Promise.all([
    loadWeather(
      rawRoute.sampledPoints,
      basePauses,
      buildTripTimeline(rawRoute.sampledPoints, departureTimeMs, basePauses, rawRoute.travelTimeMin)
        .pointArrivalTimesMs,
    ),
    loadChargers(),
  ]);
  const chargerRes = chargerBundle;
  const econtrolWarnings = chargerBundle.econtrolWarnings;

  return { baseEnriched, chargerRes, econtrolWarnings, loadWeather };
}
