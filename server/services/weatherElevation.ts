import { calculateBearingDeg, calculateHeadwindKmh } from '../../shared/physics.js';
import {
  buildTripTimeline,
  tripDepartureTimeMs,
  type TripPause,
} from '../../shared/tripTimeline.js';
import type { RouteSample } from '../../shared/optimizer.js';
import type { TripOptions, WeatherSummary } from '../../shared/types.js';
import type { RawRoutePoint } from './routing.js';
import { forecastAnchorIndices } from './forecastTiming.js';
import { ProviderError, providerFetch } from '../lib/http.js';
import { errorName, logEvent } from '../lib/log.js';

const ELEVATION_TIMEOUT_MS = 6_000;
const WEATHER_TIMEOUT_MS = 8_000;
const ELEVATION_CONCURRENCY = 2;

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** Open-Meteo hourly grid spacing is 1 h; gaps beyond 3 h mean the timestamp is outside coverage. */
const MAX_FORECAST_MATCH_DIFF_MS = 3 * HOUR_MS;

/** Documented Open-Meteo /v1/elevation coordinate cap is 100 per request; stay safely under it. */
export const MAX_ELEVATION_BATCH_COORDS = 90;
/** Cap long-route elevation queries at 3 batches (270 anchors) and interpolate intermediate points. */
export const MAX_ELEVATION_QUERY_POINTS = 270;
/** Keep GET URLs comfortably below proxy and Worker query-string limits. */
export const MAX_OPEN_METEO_URL_LENGTH = 3_800;
/** Documented Open-Meteo /v1/forecast horizon cap is 16 days. */
export const OPEN_METEO_DEFAULT_FORECAST_DAYS = 7;
export const OPEN_METEO_MAX_FORECAST_DAYS = 16;
export const MAX_WEATHER_ANCHORS_PER_BATCH = 7;

function fetchOpenMeteo(url: string, timeoutMs: number, init?: RequestInit): Promise<Response> {
  return providerFetch(url, { ...init, provider: 'open-meteo', timeoutMs });
}

function providerErrorKind(err: unknown): string {
  return err instanceof ProviderError ? err.kind : 'unexpected';
}

/** Value used when no elevation at all is available: a flat profile, i.e. no grade. */
const FLAT_FALLBACK_ELEVATION_M = 300;

/**
 * Fills missing elevations by linear interpolation over route distance; ends take the
 * nearest known value. A missing batch used to become a constant 300 m, which on an
 * alpine route created fake cliffs worth several kWh of climb or regeneration.
 */
export function fillElevationGaps(
  points: Array<Pick<RawRoutePoint, 'distanceKm'>>,
  raw: Array<number | null>,
): { elevations: number[]; missing: number } {
  const known = raw
    .map((e, i) => (e !== null && Number.isFinite(e) ? i : -1))
    .filter((i) => i >= 0);
  const missing = raw.length - known.length;
  if (known.length === 0) {
    return { elevations: raw.map(() => FLAT_FALLBACK_ELEVATION_M), missing };
  }
  const elevations = raw.map((e, i) => {
    if (e !== null && Number.isFinite(e)) return e;
    let prev = -1;
    let next = -1;
    for (const k of known) {
      if (k < i) prev = k;
      else if (k > i) {
        next = k;
        break;
      }
    }
    if (prev < 0) return raw[next] as number;
    if (next < 0) return raw[prev] as number;
    const span = points[next].distanceKm - points[prev].distanceKm;
    const t = span > 0 ? (points[i].distanceKm - points[prev].distanceKm) / span : 0.5;
    return (raw[prev] as number) + t * ((raw[next] as number) - (raw[prev] as number));
  });
  return { elevations, missing };
}

export function selectElevationSampleIndices(
  pointCount: number,
  maxPoints = MAX_ELEVATION_QUERY_POINTS,
): number[] {
  if (pointCount <= 0) return [];
  const budget = Math.max(2, maxPoints);
  if (pointCount <= budget) {
    return Array.from({ length: pointCount }, (_, i) => i);
  }
  return Array.from({ length: budget }, (_, i) =>
    Math.round((i / (budget - 1)) * (pointCount - 1)),
  );
}

export interface ElevationBatch {
  indices: number[];
  url: string;
}

function formatElevationUrl(lats: string[], lngs: string[]): string {
  return `https://api.open-meteo.com/v1/elevation?latitude=${lats.join(',')}&longitude=${lngs.join(',')}`;
}

export function buildElevationBatches(
  points: Array<Pick<RawRoutePoint, 'lat' | 'lng'>>,
  sampleIndices: number[],
): ElevationBatch[] {
  const batches: ElevationBatch[] = [];
  let currentIndices: number[] = [];
  let currentLats: string[] = [];
  let currentLngs: string[] = [];

  for (const idx of sampleIndices) {
    const pt = points[idx];
    const latStr = pt.lat.toFixed(5);
    const lngStr = pt.lng.toFixed(5);
    const nextLats = [...currentLats, latStr];
    const nextLngs = [...currentLngs, lngStr];
    const candidateUrl = formatElevationUrl(nextLats, nextLngs);

    if (
      currentIndices.length > 0 &&
      (currentIndices.length >= MAX_ELEVATION_BATCH_COORDS ||
        candidateUrl.length > MAX_OPEN_METEO_URL_LENGTH)
    ) {
      batches.push({
        indices: currentIndices,
        url: formatElevationUrl(currentLats, currentLngs),
      });
      currentIndices = [idx];
      currentLats = [latStr];
      currentLngs = [lngStr];
    } else {
      currentIndices.push(idx);
      currentLats = nextLats;
      currentLngs = nextLngs;
    }
  }

  if (currentIndices.length > 0) {
    batches.push({
      indices: currentIndices,
      url: formatElevationUrl(currentLats, currentLngs),
    });
  }

  return batches;
}

interface ElevationFetchResult {
  rawElevations: Array<number | null>;
  queriedPoints: number;
  missingQueriedPoints: number;
  batchCount: number;
  failedBatches: number;
  downsampled: boolean;
}

/**
 * Fetches real terrain elevations (m) from Open-Meteo Elevation API within documented
 * coordinate (<= 100/request) and URL limits. Long routes (> 270 samples) query evenly
 * spaced elevation anchors with bounded concurrency and interpolate intermediate points.
 */
async function fetchElevations(points: RawRoutePoint[]): Promise<ElevationFetchResult> {
  if (points.length === 0) {
    return {
      rawElevations: [],
      queriedPoints: 0,
      missingQueriedPoints: 0,
      batchCount: 0,
      failedBatches: 0,
      downsampled: false,
    };
  }

  const sampleIndices = selectElevationSampleIndices(points.length);
  const batches = buildElevationBatches(points, sampleIndices);
  const rawElevations = new Array<number | null>(points.length).fill(null);
  let validQueriedPoints = 0;
  let failedBatches = 0;
  let nextBatch = 0;

  const runWorker = async () => {
    while (nextBatch < batches.length) {
      const batchIndex = nextBatch++;
      const batch = batches[batchIndex];
      try {
        const res = await fetchOpenMeteo(batch.url, ELEVATION_TIMEOUT_MS);
        if (!res.ok) {
          failedBatches++;
          logEvent('warn', 'elevation_batch_failed', {
            batchIndex,
            batchCount: batches.length,
            points: batch.indices.length,
            totalPoints: points.length,
            urlLength: batch.url.length,
            status: res.status,
            errorKind: 'http_status',
          });
          continue;
        }
        const data = (await res.json()) as { elevation?: unknown; error?: boolean };
        if (
          !data?.error &&
          Array.isArray(data?.elevation) &&
          data.elevation.length === batch.indices.length
        ) {
          let batchMissing = 0;
          for (let k = 0; k < batch.indices.length; k++) {
            const val = data.elevation[k];
            if (typeof val === 'number' && Number.isFinite(val)) {
              rawElevations[batch.indices[k]] = val;
              validQueriedPoints++;
            } else {
              batchMissing++;
            }
          }
          if (batchMissing === batch.indices.length) failedBatches++;
        } else {
          failedBatches++;
          logEvent('warn', 'elevation_batch_failed', {
            batchIndex,
            batchCount: batches.length,
            points: batch.indices.length,
            totalPoints: points.length,
            urlLength: batch.url.length,
            errorKind: 'invalid_payload',
          });
        }
      } catch (err) {
        failedBatches++;
        logEvent('warn', 'elevation_batch_failed', {
          batchIndex,
          batchCount: batches.length,
          points: batch.indices.length,
          totalPoints: points.length,
          urlLength: batch.url.length,
          errorKind: providerErrorKind(err),
          error: errorName(err),
        });
      }
    }
  };

  const workerCount = Math.min(ELEVATION_CONCURRENCY, batches.length);
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

  return {
    rawElevations,
    queriedPoints: sampleIndices.length,
    missingQueriedPoints: sampleIndices.length - validQueriedPoints,
    batchCount: batches.length,
    failedBatches,
    downsampled: sampleIndices.length < points.length,
  };
}

interface WeatherAnchor {
  distanceKm: number;
  tempC: number;
  windSpeedKmh: number;
  windFromDeg: number;
  precipitationMm: number;
}

interface HourlyForecastPayload {
  error?: boolean;
  hourly?: {
    time?: string[];
    temperature_2m?: Array<number | null>;
    wind_speed_10m?: Array<number | null>;
    wind_direction_10m?: Array<number | null>;
    precipitation?: Array<number | null>;
  };
  current?: {
    temperature_2m?: number | null;
    wind_speed_10m?: number | null;
    wind_direction_10m?: number | null;
    precipitation?: number | null;
  };
}

function parseOpenMeteoUtcMs(value: string): number {
  return Date.parse(value.endsWith('Z') ? value : `${value}Z`);
}

function computeForecastDays(arrivalsMs: number[], nowMs = Date.now()): number {
  if (arrivalsMs.length === 0) return OPEN_METEO_DEFAULT_FORECAST_DAYS;
  let minMs = Infinity;
  let maxMs = -Infinity;
  for (const t of arrivalsMs) {
    if (Number.isFinite(t)) {
      if (t < minMs) minMs = t;
      if (t > maxMs) maxMs = t;
    }
  }
  if (!Number.isFinite(maxMs)) return OPEN_METEO_DEFAULT_FORECAST_DAYS;
  const utcTodayStartMs = Math.floor(nowMs / DAY_MS) * DAY_MS;
  const tripSpanDays = Math.ceil(Math.max(0, maxMs - minMs) / DAY_MS) + 2;
  const daysFromToday = Math.ceil((maxMs - utcTodayStartMs) / DAY_MS) + 1;
  const neededDays = daysFromToday > 0 ? Math.max(daysFromToday, tripSpanDays) : tripSpanDays;
  return Math.min(
    OPEN_METEO_MAX_FORECAST_DAYS,
    Math.max(OPEN_METEO_DEFAULT_FORECAST_DAYS, neededDays),
  );
}

function buildWeatherAnchorChunks<T extends { pt: Pick<RawRoutePoint, 'lat' | 'lng'> }>(
  anchors: T[],
  forecastDays: number,
): Array<{ items: T[]; url: string }> {
  if (anchors.length === 0) return [];
  const targetChunkCount = Math.ceil(anchors.length / MAX_WEATHER_ANCHORS_PER_BATCH);
  const targetChunkSize = Math.ceil(anchors.length / targetChunkCount);

  const makeUrl = (lats: string[], lngs: string[]) =>
    `https://api.open-meteo.com/v1/forecast?latitude=${lats.join(',')}&longitude=${lngs.join(',')}&hourly=temperature_2m,wind_speed_10m,wind_direction_10m,precipitation&current=temperature_2m,wind_speed_10m,wind_direction_10m,precipitation&wind_speed_unit=kmh&forecast_days=${forecastDays}&timezone=UTC`;

  const chunks: Array<{ items: T[]; url: string }> = [];
  let items: T[] = [];
  let lats: string[] = [];
  let lngs: string[] = [];

  for (const item of anchors) {
    const latStr = item.pt.lat.toFixed(4);
    const lngStr = item.pt.lng.toFixed(4);
    const nextLats = [...lats, latStr];
    const nextLngs = [...lngs, lngStr];
    const candidateUrl = makeUrl(nextLats, nextLngs);

    if (
      items.length > 0 &&
      (items.length >= targetChunkSize || candidateUrl.length > MAX_OPEN_METEO_URL_LENGTH)
    ) {
      chunks.push({ items, url: makeUrl(lats, lngs) });
      items = [item];
      lats = [latStr];
      lngs = [lngStr];
    } else {
      items.push(item);
      lats = nextLats;
      lngs = nextLngs;
    }
  }

  if (items.length > 0) {
    chunks.push({ items, url: makeUrl(lats, lngs) });
  }
  return chunks;
}

type AnchorExtraction =
  { kind: 'ok'; anchor: WeatherAnchor } | { kind: 'out_of_horizon' } | { kind: 'missing_data' };

function extractWeatherAnchor(
  entry: HourlyForecastPayload | undefined,
  meta: { pt: RawRoutePoint; arrivalMs: number },
  nowMs: number,
): AnchorExtraction {
  if (!entry || entry.error) return { kind: 'missing_data' };
  const hourly = entry.hourly;

  if (Array.isArray(hourly?.time) && hourly.time.length > 0) {
    const nearby: Array<{ idx: number; diffMs: number }> = [];
    let minDiffMs = Infinity;
    let parsedCount = 0;
    let lastValidTempMs: number | null = null;

    for (let i = 0; i < hourly.time.length; i++) {
      const tMs = parseOpenMeteoUtcMs(hourly.time[i]);
      if (!Number.isFinite(tMs)) continue;
      parsedCount++;
      const tempVal = hourly.temperature_2m?.[i];
      if (typeof tempVal === 'number' && Number.isFinite(tempVal)) {
        if (lastValidTempMs === null || tMs > lastValidTempMs) lastValidTempMs = tMs;
      }
      const diffMs = Math.abs(tMs - meta.arrivalMs);
      if (diffMs < minDiffMs) minDiffMs = diffMs;
      if (diffMs <= MAX_FORECAST_MATCH_DIFF_MS) {
        nearby.push({ idx: i, diffMs });
      }
    }

    if (parsedCount === 0) return { kind: 'missing_data' };
    if (minDiffMs > MAX_FORECAST_MATCH_DIFF_MS) return { kind: 'out_of_horizon' };

    nearby.sort((a, b) => a.diffMs - b.diffMs);
    for (const { idx } of nearby) {
      const tempC = hourly.temperature_2m?.[idx];
      const windSpeedKmh = hourly.wind_speed_10m?.[idx];
      const windDirRaw = hourly.wind_direction_10m?.[idx];
      if (
        typeof tempC === 'number' &&
        Number.isFinite(tempC) &&
        typeof windSpeedKmh === 'number' &&
        Number.isFinite(windSpeedKmh) &&
        ((typeof windDirRaw === 'number' && Number.isFinite(windDirRaw)) || windSpeedKmh === 0)
      ) {
        const windFromDeg =
          typeof windDirRaw === 'number' && Number.isFinite(windDirRaw) ? windDirRaw : 0;
        const precipRaw = hourly.precipitation?.[idx];
        const precipitationMm =
          typeof precipRaw === 'number' && Number.isFinite(precipRaw) ? precipRaw : 0;
        return {
          kind: 'ok',
          anchor: {
            distanceKm: meta.pt.distanceKm,
            tempC,
            windSpeedKmh,
            windFromDeg,
            precipitationMm,
          },
        };
      }
    }

    if (lastValidTempMs !== null && meta.arrivalMs > lastValidTempMs + HOUR_MS) {
      return { kind: 'out_of_horizon' };
    }
    return { kind: 'missing_data' };
  }

  const c = entry.current;
  if (
    c &&
    Math.abs(meta.arrivalMs - nowMs) <= MAX_FORECAST_MATCH_DIFF_MS &&
    typeof c.temperature_2m === 'number' &&
    Number.isFinite(c.temperature_2m) &&
    typeof c.wind_speed_10m === 'number' &&
    Number.isFinite(c.wind_speed_10m)
  ) {
    const windFromDeg =
      typeof c.wind_direction_10m === 'number' && Number.isFinite(c.wind_direction_10m)
        ? c.wind_direction_10m
        : 0;
    const precipitationMm =
      typeof c.precipitation === 'number' && Number.isFinite(c.precipitation) ? c.precipitation : 0;
    return {
      kind: 'ok',
      anchor: {
        distanceKm: meta.pt.distanceKm,
        tempC: c.temperature_2m,
        windSpeedKmh: c.wind_speed_10m,
        windFromDeg,
        precipitationMm,
      },
    };
  }

  return { kind: 'missing_data' };
}

export type { TripPause } from '../../shared/tripTimeline.js';

export function arrivalTimesMs(
  points: Array<Pick<RawRoutePoint, 'distanceKm' | 'speedKmh' | 'lng'>>,
  departureTimeMs: number,
  pauses: TripPause[] = [],
): number[] {
  return buildTripTimeline(points, departureTimeMs, pauses).pointArrivalTimesMs;
}

interface WeatherFetchResult {
  anchors: WeatherAnchor[];
  totalAnchors: number;
  outOfHorizonAnchors: number;
  missingDataAnchors: number;
  chunkCount: number;
  failedChunks: number;
  forecastDays: number;
}

/**
 * Fetches hourly weather (temp, wind speed, wind direction, precipitation) along 2..12 anchors
 * on the route via Open-Meteo Forecast API within the documented 16-day forecast horizon,
 * chunked to keep payload and URL sizes bounded while preserving usable partial results.
 */
async function fetchWeatherAnchors(
  points: RawRoutePoint[],
  arrivals: number[],
): Promise<WeatherFetchResult> {
  if (points.length === 0) {
    return {
      anchors: [],
      totalAnchors: 0,
      outOfHorizonAnchors: 0,
      missingDataAnchors: 0,
      chunkCount: 0,
      failedChunks: 0,
      forecastDays: OPEN_METEO_DEFAULT_FORECAST_DAYS,
    };
  }

  const nowMs = Date.now();
  const anchorMeta = forecastAnchorIndices(points.length).map((idx) => ({
    pt: points[idx],
    arrivalMs: arrivals[idx] ?? arrivals[arrivals.length - 1] ?? nowMs,
  }));
  const forecastDays = computeForecastDays(
    anchorMeta.map((a) => a.arrivalMs),
    nowMs,
  );
  const chunks = buildWeatherAnchorChunks(anchorMeta, forecastDays);

  let outOfHorizonAnchors = 0;
  let missingDataAnchors = 0;
  let failedChunks = 0;

  const chunkResults = await Promise.all(
    chunks.map(async (chunk, chunkIndex): Promise<WeatherAnchor[]> => {
      try {
        const res = await fetchOpenMeteo(chunk.url, WEATHER_TIMEOUT_MS);
        if (!res.ok) {
          failedChunks++;
          missingDataAnchors += chunk.items.length;
          logEvent('warn', 'weather_forecast_failed', {
            chunkIndex,
            chunkCount: chunks.length,
            anchorCount: chunk.items.length,
            totalAnchors: anchorMeta.length,
            forecastDays,
            urlLength: chunk.url.length,
            status: res.status,
            errorKind: 'http_status',
          });
          return [];
        }

        const raw = (await res.json()) as HourlyForecastPayload | HourlyForecastPayload[];
        if (!Array.isArray(raw) && raw?.error) {
          failedChunks++;
          missingDataAnchors += chunk.items.length;
          logEvent('warn', 'weather_forecast_failed', {
            chunkIndex,
            chunkCount: chunks.length,
            anchorCount: chunk.items.length,
            totalAnchors: anchorMeta.length,
            forecastDays,
            urlLength: chunk.url.length,
            errorKind: 'provider_error_payload',
          });
          return [];
        }

        const entries = Array.isArray(raw) ? raw : chunk.items.length === 1 ? [raw] : [];
        if (entries.length === 0) {
          failedChunks++;
          missingDataAnchors += chunk.items.length;
          logEvent('warn', 'weather_forecast_failed', {
            chunkIndex,
            chunkCount: chunks.length,
            anchorCount: chunk.items.length,
            totalAnchors: anchorMeta.length,
            forecastDays,
            urlLength: chunk.url.length,
            errorKind: 'invalid_payload',
          });
          return [];
        }

        const valid: WeatherAnchor[] = [];
        for (let i = 0; i < chunk.items.length; i++) {
          const outcome = extractWeatherAnchor(entries[i], chunk.items[i], nowMs);
          if (outcome.kind === 'ok') {
            valid.push(outcome.anchor);
          } else if (outcome.kind === 'out_of_horizon') {
            outOfHorizonAnchors++;
          } else {
            missingDataAnchors++;
          }
        }
        return valid;
      } catch (err) {
        failedChunks++;
        missingDataAnchors += chunk.items.length;
        logEvent('warn', 'weather_forecast_failed', {
          chunkIndex,
          chunkCount: chunks.length,
          anchorCount: chunk.items.length,
          totalAnchors: anchorMeta.length,
          forecastDays,
          urlLength: chunk.url.length,
          errorKind: providerErrorKind(err),
          error: errorName(err),
        });
        return [];
      }
    }),
  );

  return {
    anchors: chunkResults.flat(),
    totalAnchors: anchorMeta.length,
    outOfHorizonAnchors,
    missingDataAnchors,
    chunkCount: chunks.length,
    failedChunks,
    forecastDays,
  };
}

function interpolateAnchor(anchors: WeatherAnchor[], distanceKm: number): WeatherAnchor {
  if (anchors.length === 1 || distanceKm <= anchors[0].distanceKm) return anchors[0];
  const last = anchors[anchors.length - 1];
  if (distanceKm >= last.distanceKm) return last;

  for (let i = 0; i < anchors.length - 1; i++) {
    const a = anchors[i];
    const b = anchors[i + 1];
    if (distanceKm >= a.distanceKm && distanceKm <= b.distanceKm) {
      const t = (distanceKm - a.distanceKm) / Math.max(0.001, b.distanceKm - a.distanceKm);
      const diff = ((b.windFromDeg - a.windFromDeg + 540) % 360) - 180;
      const windFromDeg = (a.windFromDeg + t * diff + 360) % 360;
      return {
        distanceKm,
        tempC: a.tempC + t * (b.tempC - a.tempC),
        windSpeedKmh: a.windSpeedKmh + t * (b.windSpeedKmh - a.windSpeedKmh),
        windFromDeg,
        precipitationMm: a.precipitationMm + t * (b.precipitationMm - a.precipitationMm),
      };
    }
  }
  return last;
}

export async function enrichRouteWithElevationAndWeather(
  points: RawRoutePoint[],
  options: TripOptions,
  pauses: TripPause[] = [],
  timing?: {
    departureTimeMs: number;
    pointArrivalTimesMs: number[];
    precomputedElevations?: number[];
  },
): Promise<{
  samples: RouteSample[];
  weather: WeatherSummary;
  warnings: string[];
  /** Fallback data was used; such results must not be cached. */
  degraded?: boolean;
  /** True when elevation data itself was missing or interpolated due to batch failures. */
  elevationDegraded?: boolean;
}> {
  const warnings: string[] = [];

  const departureMs = timing?.departureTimeMs ?? tripDepartureTimeMs(options.departureTimeIso);
  const weatherMode = options.weatherMode ?? (options.useLiveWeather ? 'realtime' : 'manual');
  const routeDistanceKm = Math.round(points.at(-1)?.distanceKm ?? 0);

  // Austrian / Central European monthly seasonal averages (°C, light wind)
  const SEASONAL_TEMP_BY_MONTH = [0, 2, 7, 12, 16, 20, 22, 22, 17, 11, 5, 1];
  const refMonth = new Date(departureMs).getMonth();
  const seasonalTempC = SEASONAL_TEMP_BY_MONTH[refMonth] ?? 12;

  const hasPrecomputedElevations =
    Array.isArray(timing?.precomputedElevations) &&
    timing.precomputedElevations.length === points.length &&
    timing.precomputedElevations.every((e) => Number.isFinite(e));

  const [elevResult, wxResult] = await Promise.all([
    hasPrecomputedElevations
      ? Promise.resolve<ElevationFetchResult>({
          rawElevations: timing!.precomputedElevations!,
          queriedPoints: points.length,
          missingQueriedPoints: 0,
          batchCount: 0,
          failedBatches: 0,
          downsampled: false,
        })
      : fetchElevations(points),
    weatherMode === 'realtime'
      ? fetchWeatherAnchors(
          points,
          timing?.pointArrivalTimesMs ?? arrivalTimesMs(points, departureMs, pauses),
        )
      : Promise.resolve(null),
  ]);

  const { elevations } = fillElevationGaps(points, elevResult.rawElevations);
  let degraded = false;
  let elevationDegraded = false;
  if (elevResult.missingQueriedPoints === elevResult.queriedPoints && points.length > 0) {
    degraded = true;
    elevationDegraded = true;
    warnings.push(
      'Höhenprofil nicht verfügbar — Verbrauch ohne Steigungen berechnet. Bitte später neu planen.',
    );
    logEvent('warn', 'elevation_degraded', {
      totalPoints: points.length,
      queriedPoints: elevResult.queriedPoints,
      missingQueriedPoints: elevResult.missingQueriedPoints,
      batchCount: elevResult.batchCount,
      failedBatches: elevResult.failedBatches,
      downsampled: elevResult.downsampled,
      routeDistanceKm,
    });
  } else if (elevResult.missingQueriedPoints > 0) {
    degraded = true;
    elevationDegraded = true;
    warnings.push(
      `Höhendaten für ${elevResult.missingQueriedPoints} von ${elevResult.queriedPoints} Punkten fehlten und wurden interpoliert.`,
    );
    logEvent('warn', 'elevation_degraded', {
      totalPoints: points.length,
      queriedPoints: elevResult.queriedPoints,
      missingQueriedPoints: elevResult.missingQueriedPoints,
      batchCount: elevResult.batchCount,
      failedBatches: elevResult.failedBatches,
      downsampled: elevResult.downsampled,
      routeDistanceKm,
    });
  }

  const validAnchors = wxResult?.anchors ?? [];
  const useLive = weatherMode === 'realtime' && validAnchors.length > 0;
  if (weatherMode === 'realtime' && points.length > 0 && wxResult) {
    if (validAnchors.length === 0) {
      degraded = true;
      if (
        wxResult.outOfHorizonAnchors === wxResult.totalAnchors &&
        wxResult.totalAnchors > 0 &&
        wxResult.failedChunks === 0
      ) {
        warnings.push(
          'Zeitpunkt liegt außerhalb des 16-Tage-Prognosezeitraums — manuelle Wetterwerte wurden genutzt.',
        );
      } else {
        warnings.push(
          'Open-Meteo Live-Wetter war kurzzeitig nicht erreichbar — manuelle Wetterwerte wurden genutzt.',
        );
      }
      logEvent('warn', 'weather_forecast_degraded', {
        totalAnchors: wxResult.totalAnchors,
        validAnchors: 0,
        outOfHorizonAnchors: wxResult.outOfHorizonAnchors,
        missingDataAnchors: wxResult.missingDataAnchors,
        chunkCount: wxResult.chunkCount,
        failedChunks: wxResult.failedChunks,
        forecastDays: wxResult.forecastDays,
        routeDistanceKm,
      });
    } else if (validAnchors.length < wxResult.totalAnchors) {
      degraded = true;
      if (wxResult.missingDataAnchors > 0) {
        warnings.push(
          `Live-Wetter war nur für ${validAnchors.length} von ${wxResult.totalAnchors} Stützpunkten verfügbar — fehlende Abschnitte wurden interpoliert.`,
        );
      }
      if (wxResult.outOfHorizonAnchors > 0) {
        warnings.push(
          'Live-Wetter reicht maximal 16 Tage voraus — für spätere Etappen wurden die letzten verfügbaren Prognosewerte genutzt.',
        );
      }
      logEvent('warn', 'weather_forecast_degraded', {
        totalAnchors: wxResult.totalAnchors,
        validAnchors: validAnchors.length,
        outOfHorizonAnchors: wxResult.outOfHorizonAnchors,
        missingDataAnchors: wxResult.missingDataAnchors,
        chunkCount: wxResult.chunkCount,
        failedChunks: wxResult.failedChunks,
        forecastDays: wxResult.forecastDays,
        routeDistanceKm,
      });
    }
  }

  return {
    ...applyWeather(
      points.map((point, i) => ({ ...point, elevationM: elevations[i] ?? 300 })),
      options,
      weatherMode === 'seasonal' ? seasonalTempC : undefined,
      useLive ? validAnchors : undefined,
    ),
    warnings,
    degraded,
    ...(elevationDegraded ? { elevationDegraded: true } : {}),
  };
}

export function applyWeather(
  points: Array<RawRoutePoint & { elevationM: number }>,
  options: TripOptions,
  seasonalTempC?: number,
  weatherAnchors?: WeatherAnchor[],
): { samples: RouteSample[]; weather: WeatherSummary } {
  let tempSum = 0;
  let minTempC = Infinity;
  let maxTempC = -Infinity;
  let headwindSum = 0;
  let maxWindKmh = 0;
  let maxPrecipMm = 0;

  const samples: RouteSample[] = points.map((pt, i) => {
    const nextPt = points[Math.min(points.length - 1, i + 1)];
    const prevPt = points[Math.max(0, i - 1)];
    const bearingDeg =
      i < points.length - 1 ? calculateBearingDeg(pt, nextPt) : calculateBearingDeg(prevPt, pt);

    let tempC = seasonalTempC ?? options.manualTempC;
    let headwindKmh =
      seasonalTempC !== undefined
        ? 4
        : options.manualHeadwindMode === 'headwind'
          ? options.manualWindKmh
          : options.manualHeadwindMode === 'tailwind'
            ? -options.manualWindKmh
            : 0;
    let windSpeedKmh =
      seasonalTempC !== undefined
        ? 8
        : options.manualHeadwindMode === 'calm'
          ? 0
          : options.manualWindKmh;
    let precipitationMm = 0;

    if (weatherAnchors) {
      const w = interpolateAnchor(weatherAnchors, pt.distanceKm);
      tempC = w.tempC;
      windSpeedKmh = w.windSpeedKmh;
      headwindKmh = calculateHeadwindKmh(bearingDeg, w.windSpeedKmh, w.windFromDeg);
      precipitationMm = w.precipitationMm;
    }

    tempSum += tempC;
    if (tempC < minTempC) minTempC = tempC;
    if (tempC > maxTempC) maxTempC = tempC;
    headwindSum += headwindKmh;
    if (windSpeedKmh > maxWindKmh) maxWindKmh = windSpeedKmh;
    if (precipitationMm > maxPrecipMm) maxPrecipMm = precipitationMm;

    return {
      lat: pt.lat,
      lng: pt.lng,
      distanceKm: pt.distanceKm,
      elevationM: pt.elevationM,
      speedKmh: pt.speedKmh,
      tempC,
      headwindKmh,
      precipitationMm,
    };
  });

  const n = Math.max(1, samples.length);
  return {
    samples,
    weather: {
      source: weatherAnchors ? 'open-meteo' : 'manual',
      avgTempC: Number((tempSum / n).toFixed(1)),
      minTempC: Number((Number.isFinite(minTempC) ? minTempC : options.manualTempC).toFixed(1)),
      maxTempC: Number((Number.isFinite(maxTempC) ? maxTempC : options.manualTempC).toFixed(1)),
      avgHeadwindKmh: Number((headwindSum / n).toFixed(1)),
      maxWindKmh: Number(maxWindKmh.toFixed(1)),
      precipitationMm: Number(maxPrecipMm.toFixed(1)),
    },
  };
}
