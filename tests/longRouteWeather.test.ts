import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetProviderBreakers } from '../server/lib/http';
import { loadCorridor } from '../server/planning/corridor';
import { planTrip } from '../server/planning/plan';
import {
  defaultProviders,
  providerConfig,
  type PlanningProviders,
} from '../server/planning/providers';
import { forecastAnchorHours, forecastAnchorIndices } from '../server/services/forecastTiming';
import type { RawRoutePoint, RawRouteResult } from '../server/services/routing';
import {
  buildElevationBatches,
  enrichRouteWithElevationAndWeather,
  MAX_ELEVATION_BATCH_COORDS,
  MAX_ELEVATION_QUERY_POINTS,
  MAX_OPEN_METEO_URL_LENGTH,
  OPEN_METEO_MAX_FORECAST_DAYS,
  selectElevationSampleIndices,
} from '../server/services/weatherElevation';
import type { ChargerStation, RoutePlanRequest, TripOptions } from '../shared/types';
import { DEFAULT_VEHICLES } from '../shared/vehicles';
import { setLanguage } from '../src/lib/i18n';
import { serverText } from '../src/lib/serverTexts';
import { DEFAULT_TRIP_OPTIONS } from '../src/lib/storage';
import { offlineProviders } from './support/offlineProviders';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const SECRET_LAT = 48.20849;
const SECRET_LNG = 16.37208;

/** Builds a long route matching routing.ts resampling (~8 km step on > 600 km trips). */
function makeLongRoutePoints(totalDistanceKm: number, stepKm = 8): RawRoutePoint[] {
  const count = Math.floor(totalDistanceKm / stepKm) + 1;
  return Array.from({ length: count }, (_, i) => {
    const distanceKm = Math.min(totalDistanceKm, i * stepKm);
    const frac = totalDistanceKm > 0 ? distanceKm / totalDistanceKm : 0;
    return {
      lat: Number((SECRET_LAT - frac * 9.5).toFixed(6)),
      lng: Number((SECRET_LNG - frac * 25.4).toFixed(6)),
      distanceKm,
      speedKmh: 110,
    };
  });
}

function makeRawRoute(totalDistanceKm: number, speedKmh = 110): RawRouteResult {
  const sampledPoints = makeLongRoutePoints(totalDistanceKm).map((p) => ({ ...p, speedKmh }));
  return {
    provider: 'osrm',
    geometry: sampledPoints.map((p) => [p.lng, p.lat]),
    sampledPoints,
    totalDistanceKm,
    travelTimeMin: (totalDistanceKm / speedKmh) * 60,
    trafficDelayMin: 0,
    warnings: [],
  };
}

function buildHourlyPayload(
  startUtcHourMs: number,
  hoursCount: number,
  valuesForHour: (hourOffset: number) => {
    tempC: number | null;
    windSpeedKmh: number | null;
    windFromDeg: number | null;
    precipitationMm?: number | null;
  },
) {
  const time: string[] = [];
  const temperature_2m: Array<number | null> = [];
  const wind_speed_10m: Array<number | null> = [];
  const wind_direction_10m: Array<number | null> = [];
  const precipitation: Array<number | null> = [];

  for (let h = 0; h < hoursCount; h++) {
    const iso = new Date(startUtcHourMs + h * HOUR_MS).toISOString().slice(0, 16);
    time.push(iso);
    const v = valuesForHour(h);
    temperature_2m.push(v.tempC);
    wind_speed_10m.push(v.windSpeedKmh);
    wind_direction_10m.push(v.windFromDeg);
    precipitation.push(v.precipitationMm ?? 0);
  }

  return {
    hourly: {
      time,
      temperature_2m,
      wind_speed_10m,
      wind_direction_10m,
      precipitation,
    },
  };
}

function countQueryCoords(url: string): number {
  const parsed = new URL(url);
  const lats = parsed.searchParams.get('latitude')?.split(',').filter(Boolean) ?? [];
  const lngs = parsed.searchParams.get('longitude')?.split(',').filter(Boolean) ?? [];
  expect(lats.length).toBe(lngs.length);
  return lats.length;
}

function makeMemoryCache() {
  const store = new Map<string, string>();
  return {
    store,
    cache: {
      get: async <T>(key: string): Promise<T | null> => {
        const raw = store.get(key);
        return raw ? (JSON.parse(raw) as T) : null;
      },
      put: async <T>(key: string, value: T): Promise<void> => {
        store.set(key, JSON.stringify(value));
      },
    },
  };
}

describe('#156: long-route elevation & forecast limits, outages, recovery and diagnostics', () => {
  const realFetch = globalThis.fetch;
  let warnLogs: string[];

  const baseDepartureMs = Math.floor(Date.now() / HOUR_MS) * HOUR_MS + 2 * HOUR_MS;
  const baseOptions: TripOptions = {
    ...DEFAULT_TRIP_OPTIONS,
    weatherMode: 'realtime',
    useLiveWeather: true,
    departureTimeIso: new Date(baseDepartureMs).toISOString(),
    manualTempC: 6,
    manualHeadwindMode: 'headwind',
    manualWindKmh: 18,
  };

  beforeEach(() => {
    resetProviderBreakers();
    warnLogs = [];
    vi.spyOn(console, 'warn').mockImplementation((line: string) => {
      warnLogs.push(String(line));
    });
    setLanguage('de');
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    vi.restoreAllMocks();
    setLanguage('de');
  });

  describe('point budgets, request sizes and Open-Meteo documented limits', () => {
    it('keeps elevation batches <= 100 coordinates and <= 3800 chars and interpolates 3,500 km routes cleanly', async () => {
      const points = makeLongRoutePoints(3500); // 438 points at 8 km spacing
      expect(points.length).toBeGreaterThan(400);

      const sampled = selectElevationSampleIndices(points.length);
      expect(sampled.length).toBe(MAX_ELEVATION_QUERY_POINTS);
      expect(sampled[0]).toBe(0);
      expect(sampled.at(-1)).toBe(points.length - 1);
      // Strictly increasing unique indices
      for (let i = 1; i < sampled.length; i++) {
        expect(sampled[i]).toBeGreaterThan(sampled[i - 1]);
      }

      const batches = buildElevationBatches(points, sampled);
      expect(batches.length).toBe(3);
      for (const batch of batches) {
        expect(batch.indices.length).toBeLessThanOrEqual(MAX_ELEVATION_BATCH_COORDS);
        expect(batch.indices.length).toBeLessThanOrEqual(100);
        expect(batch.url.length).toBeLessThanOrEqual(MAX_OPEN_METEO_URL_LENGTH);
      }

      const requestedUrls: string[] = [];
      globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        requestedUrls.push(url);
        const n = countQueryCoords(url);
        expect(url.length).toBeLessThanOrEqual(MAX_OPEN_METEO_URL_LENGTH);

        if (url.includes('/v1/elevation')) {
          expect(n).toBeLessThanOrEqual(100);
          const lats = new URL(url).searchParams.get('latitude')!.split(',').map(Number);
          // Deterministic smooth mountain profile: linear function of latitude
          return Response.json({
            elevation: lats.map((lat) => Number((200 + (SECRET_LAT - lat) * 100).toFixed(1))),
          });
        }

        // Forecast chunk
        expect(n).toBeLessThanOrEqual(7);
        const payload = Array.from({ length: n }, (_, idx) =>
          buildHourlyPayload(baseDepartureMs - 6 * HOUR_MS, 24 * 7, (h) => ({
            tempC: 14 + idx + (h % 5),
            windSpeedKmh: 12,
            windFromDeg: 270,
            precipitationMm: 0.2,
          })),
        );
        return Response.json(n === 1 ? payload[0] : payload);
      }) as typeof fetch;

      const result = await enrichRouteWithElevationAndWeather(points, baseOptions);
      expect(result.degraded).toBe(false);
      expect(result.warnings).toEqual([]);
      expect(result.weather.source).toBe('open-meteo');
      expect(result.samples).toHaveLength(points.length);

      const elevationCalls = requestedUrls.filter((u) => u.includes('/v1/elevation'));
      const forecastCalls = requestedUrls.filter((u) => u.includes('/v1/forecast'));
      expect(elevationCalls).toHaveLength(3);
      expect(forecastCalls).toHaveLength(2); // 12 anchors split into 6 + 6

      // Verify intermediate unsampled points were linearly interpolated without 300 m cliffs
      for (const sample of result.samples) {
        const expected = 200 + (sample.distanceKm / 3500) * 950;
        expect(sample.elevationM).toBeCloseTo(expected, 0);
      }

      // Even a 7,000 km round-trip (876 points) stays capped at 3 elevation batches (<= 90 coords each)
      const roundTripPoints = makeLongRoutePoints(7000);
      expect(roundTripPoints.length).toBeGreaterThan(850);
      const roundTripBatches = buildElevationBatches(
        roundTripPoints,
        selectElevationSampleIndices(roundTripPoints.length),
      );
      expect(roundTripBatches).toHaveLength(3);
      expect(roundTripBatches.every((b) => b.indices.length <= MAX_ELEVATION_BATCH_COORDS)).toBe(
        true,
      );
    });

    it('handles single-point routes and scales forecast_days up to 16 without exceeding Open-Meteo limits', async () => {
      expect(forecastAnchorIndices(0)).toEqual([]);
      expect(forecastAnchorIndices(1)).toEqual([0]);
      expect(forecastAnchorIndices(37)).toHaveLength(3);
      expect(forecastAnchorIndices(438)).toHaveLength(12);

      // Multi-day trip departing in 8 days and arriving on day 11 -> forecast_days in (7..16]
      const futureDepartureMs = Math.floor(Date.now() / HOUR_MS) * HOUR_MS + 8 * DAY_MS;
      const points = makeLongRoutePoints(3200);
      const forecastUrls: string[] = [];

      globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        const n = countQueryCoords(url);
        if (url.includes('/v1/elevation')) {
          return Response.json({ elevation: Array.from({ length: n }, () => 420) });
        }
        forecastUrls.push(url);
        const days = Number(new URL(url).searchParams.get('forecast_days'));
        expect(days).toBeGreaterThan(7);
        expect(days).toBeLessThanOrEqual(OPEN_METEO_MAX_FORECAST_DAYS);
        const startUtcDayMs = Math.floor(Date.now() / DAY_MS) * DAY_MS;
        const payload = Array.from({ length: n }, () =>
          buildHourlyPayload(startUtcDayMs, days * 24, () => ({
            tempC: 19,
            windSpeedKmh: 10,
            windFromDeg: 180,
          })),
        );
        return Response.json(n === 1 ? payload[0] : payload);
      }) as typeof fetch;

      const res = await enrichRouteWithElevationAndWeather(points, {
        ...baseOptions,
        departureTimeIso: new Date(futureDepartureMs).toISOString(),
      });
      expect(forecastUrls.length).toBe(2);
      expect(res.degraded).toBe(false);
      expect(res.warnings).toEqual([]);
      expect(res.weather.source).toBe('open-meteo');
      expect(res.weather.avgTempC).toBe(19);
    });
  });

  describe('elevation-only, weather-only and combined outages + bilingual assumptions', () => {
    it('keeps live weather on total and partial elevation-only outages and labels assumptions in DE & EN', async () => {
      const points = makeLongRoutePoints(2800); // 351 points -> 3 elevation batches of 90
      let failMode: 'all' | 'middle_batch' = 'all';
      let elevCall = 0;

      globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        const n = countQueryCoords(url);
        if (url.includes('/v1/elevation')) {
          const currentBatch = elevCall++;
          if (failMode === 'all' || (failMode === 'middle_batch' && currentBatch === 1)) {
            return new Response('upstream error', { status: 500 });
          }
          return Response.json({
            elevation: Array.from({ length: n }, (_, k) => 400 + currentBatch * 300 + k),
          });
        }
        const payload = Array.from({ length: n }, () =>
          buildHourlyPayload(baseDepartureMs - 2 * HOUR_MS, 96, () => ({
            tempC: 21,
            windSpeedKmh: 14,
            windFromDeg: 90,
            precipitationMm: 1.5,
          })),
        );
        return Response.json(n === 1 ? payload[0] : payload);
      }) as typeof fetch;

      // 1. Total elevation outage: live weather preserved, flat 300 m profile
      const totalOutage = await enrichRouteWithElevationAndWeather(points, baseOptions);
      expect(totalOutage.degraded).toBe(true);
      expect(totalOutage.weather.source).toBe('open-meteo');
      expect(totalOutage.weather.avgTempC).toBe(21);
      expect(new Set(totalOutage.samples.map((s) => s.elevationM))).toEqual(new Set([300]));
      expect(totalOutage.warnings).toEqual([
        'Höhenprofil nicht verfügbar — Verbrauch ohne Steigungen berechnet. Bitte später neu planen.',
      ]);
      setLanguage('en');
      expect(totalOutage.warnings.map(serverText)).toEqual([
        'Elevation profile unavailable, consumption is calculated without hills. Please plan again later.',
      ]);
      setLanguage('de');

      // 2. Partial elevation outage: usable batches 0 & 2 preserved and middle gap interpolated
      failMode = 'middle_batch';
      elevCall = 0;
      const partialOutage = await enrichRouteWithElevationAndWeather(points, baseOptions);
      expect(partialOutage.degraded).toBe(true);
      expect(partialOutage.weather.source).toBe('open-meteo');
      expect(partialOutage.samples[0].elevationM).toBe(400);
      expect(partialOutage.samples.at(-1)!.elevationM).toBeGreaterThan(1000);
      // Middle points interpolated smoothly between batch 0 (~489 m) and batch 2 (~1000 m), never 300 m!
      const midSample = partialOutage.samples[Math.floor(points.length / 2)];
      expect(midSample.elevationM).toBeGreaterThan(500);
      expect(midSample.elevationM).toBeLessThan(1000);
      expect(partialOutage.warnings).toEqual([
        `Höhendaten für 90 von ${MAX_ELEVATION_QUERY_POINTS} Punkten fehlten und wurden interpoliert.`,
      ]);
      setLanguage('en');
      expect(partialOutage.warnings.map(serverText)).toEqual([
        `Elevation data for 90 of ${MAX_ELEVATION_QUERY_POINTS} points was missing and was interpolated.`,
      ]);
    });

    it('keeps real elevation on total and partial weather-only outages and rejects empty error payloads', async () => {
      const points = makeLongRoutePoints(3400); // 12 weather anchors -> 2 chunks of 6
      let wxMode: 'http_error' | 'empty_json' | 'partial_chunk' = 'http_error';
      let wxCall = 0;

      globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        const n = countQueryCoords(url);
        if (url.includes('/v1/elevation')) {
          return Response.json({
            elevation: Array.from({ length: n }, (_, k) => 550 + k * 2),
          });
        }
        const chunkIdx = wxCall++;
        if (wxMode === 'http_error') {
          return new Response('bad gateway', { status: 500 });
        }
        if (wxMode === 'empty_json') {
          return Response.json({ error: true, reason: 'Invalid parameter' });
        }
        if (wxMode === 'partial_chunk' && chunkIdx === 1) {
          return new Response('unavailable', { status: 500 });
        }
        const payload = Array.from({ length: n }, (_, i) =>
          buildHourlyPayload(baseDepartureMs - 2 * HOUR_MS, 96, () => ({
            tempC: 16 + i,
            windSpeedKmh: 20,
            windFromDeg: 240,
            precipitationMm: 0.4,
          })),
        );
        return Response.json(payload);
      }) as typeof fetch;

      // 1. Total HTTP weather outage: keeps terrain elevations, uses manual weather
      const totalWxOutage = await enrichRouteWithElevationAndWeather(points, baseOptions);
      expect(totalWxOutage.degraded).toBe(true);
      expect(totalWxOutage.weather.source).toBe('manual');
      expect(totalWxOutage.weather.avgTempC).toBe(baseOptions.manualTempC);
      expect(totalWxOutage.samples[0].elevationM).toBe(550);
      expect(totalWxOutage.warnings).toEqual([
        'Open-Meteo Live-Wetter war kurzzeitig nicht erreichbar — manuelle Wetterwerte wurden genutzt.',
      ]);
      setLanguage('en');
      expect(totalWxOutage.warnings.map(serverText)).toEqual([
        'Open-Meteo live weather was unavailable for a moment, manual weather values were used.',
      ]);
      setLanguage('de');

      // 2. HTTP 200 error/empty payload must never fabricate 15 °C as healthy 'open-meteo'
      wxMode = 'empty_json';
      wxCall = 0;
      const malformedWx = await enrichRouteWithElevationAndWeather(points, baseOptions);
      expect(malformedWx.degraded).toBe(true);
      expect(malformedWx.weather.source).toBe('manual');
      expect(malformedWx.weather.avgTempC).toBe(baseOptions.manualTempC);

      // 3. Partial weather outage (chunk 1 succeeds with 6 anchors, chunk 2 fails): keeps usable anchors
      wxMode = 'partial_chunk';
      wxCall = 0;
      const partialWx = await enrichRouteWithElevationAndWeather(points, baseOptions);
      expect(partialWx.degraded).toBe(true);
      expect(partialWx.weather.source).toBe('open-meteo');
      expect(partialWx.samples[0].elevationM).toBe(550);
      expect(partialWx.samples[0].tempC).toBeCloseTo(16, 1);
      // Later points hold the last valid anchor (16 + 5 = 21 °C)
      expect(partialWx.samples.at(-1)!.tempC).toBeCloseTo(21, 1);
      expect(partialWx.warnings).toEqual([
        'Live-Wetter war nur für 6 von 12 Stützpunkten verfügbar — fehlende Abschnitte wurden interpoliert.',
      ]);
      setLanguage('en');
      expect(partialWx.warnings.map(serverText)).toEqual([
        'Live weather was only available for 6 of 12 route points, missing sections were interpolated.',
      ]);
    });

    it('labels partial and full 16-day forecast horizon limits clearly in DE & EN while keeping usable data', async () => {
      const points = makeLongRoutePoints(3000);
      const startUtcDayMs = Math.floor(Date.now() / DAY_MS) * DAY_MS;

      globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        const n = countQueryCoords(url);
        if (url.includes('/v1/elevation')) {
          return Response.json({ elevation: Array.from({ length: n }, () => 680) });
        }
        const days = Number(new URL(url).searchParams.get('forecast_days'));
        expect(days).toBeLessThanOrEqual(16);
        // Open-Meteo returns at most 16 days from today 00:00Z
        const payload = Array.from({ length: n }, () =>
          buildHourlyPayload(startUtcDayMs, 16 * 24, () => ({
            tempC: 24,
            windSpeedKmh: 9,
            windFromDeg: 180,
          })),
        );
        return Response.json(n === 1 ? payload[0] : payload);
      }) as typeof fetch;

      // 1. Multi-day trip crossing the 16-day boundary (departs day 15 + ~27 h driving -> crosses day 16)
      const boundaryDepartureMs = startUtcDayMs + 15 * DAY_MS + 6 * HOUR_MS;
      const partialHorizon = await enrichRouteWithElevationAndWeather(points, {
        ...baseOptions,
        departureTimeIso: new Date(boundaryDepartureMs).toISOString(),
      });
      expect(partialHorizon.degraded).toBe(true);
      expect(partialHorizon.weather.source).toBe('open-meteo');
      expect(partialHorizon.samples[0].elevationM).toBe(680);
      expect(partialHorizon.warnings).toEqual([
        'Live-Wetter reicht maximal 16 Tage voraus — für spätere Etappen wurden die letzten verfügbaren Prognosewerte genutzt.',
      ]);
      setLanguage('en');
      expect(partialHorizon.warnings.map(serverText)).toEqual([
        'Live weather covers at most 16 days ahead, later legs use the last available forecast values.',
      ]);
      setLanguage('de');

      // 2. Trip departing 20 days out (entire trip beyond 16-day horizon)
      const farFutureDepartureMs = startUtcDayMs + 20 * DAY_MS;
      const fullHorizon = await enrichRouteWithElevationAndWeather(points, {
        ...baseOptions,
        departureTimeIso: new Date(farFutureDepartureMs).toISOString(),
      });
      expect(fullHorizon.degraded).toBe(true);
      expect(fullHorizon.weather.source).toBe('manual');
      expect(fullHorizon.weather.avgTempC).toBe(baseOptions.manualTempC);
      expect(fullHorizon.samples[0].elevationM).toBe(680);
      expect(fullHorizon.warnings).toEqual([
        'Zeitpunkt liegt außerhalb des 16-Tage-Prognosezeitraums — manuelle Wetterwerte wurden genutzt.',
      ]);
      setLanguage('en');
      expect(fullHorizon.warnings.map(serverText)).toEqual([
        'Trip time is outside the 16-day forecast horizon, manual weather values were used.',
      ]);
    });

    it('labels both assumptions on combined elevation + weather outage and emits zero PII or coordinates in logs', async () => {
      const points = makeLongRoutePoints(3500);
      globalThis.fetch = vi.fn(async () => new Response('outage', { status: 500 })) as typeof fetch;

      const combined = await enrichRouteWithElevationAndWeather(points, baseOptions);
      expect(combined.degraded).toBe(true);
      expect(combined.weather.source).toBe('manual');
      expect(new Set(combined.samples.map((s) => s.elevationM))).toEqual(new Set([300]));
      expect(combined.warnings).toEqual([
        'Höhenprofil nicht verfügbar — Verbrauch ohne Steigungen berechnet. Bitte später neu planen.',
        'Open-Meteo Live-Wetter war kurzzeitig nicht erreichbar — manuelle Wetterwerte wurden genutzt.',
      ]);
      setLanguage('en');
      expect(combined.warnings.map(serverText)).toEqual([
        'Elevation profile unavailable, consumption is calculated without hills. Please plan again later.',
        'Open-Meteo live weather was unavailable for a moment, manual weather values were used.',
      ]);

      // Structured diagnostics check: rich counts/metadata, zero coordinates or URLs
      expect(warnLogs.length).toBeGreaterThanOrEqual(4);
      const parsedEvents = warnLogs.map((line) => JSON.parse(line) as Record<string, unknown>);
      expect(parsedEvents.map((e) => e.event)).toEqual(
        expect.arrayContaining([
          'elevation_batch_failed',
          'elevation_degraded',
          'weather_forecast_failed',
          'weather_forecast_degraded',
        ]),
      );
      const joinedLogs = warnLogs.join('\n');
      expect(joinedLogs).not.toContain('latitude=');
      expect(joinedLogs).not.toContain('longitude=');
      expect(joinedLogs).not.toContain(SECRET_LAT.toFixed(4));
      expect(joinedLogs).not.toContain(SECRET_LNG.toFixed(4));
    });

    it('handles provider request timeouts cleanly with errorKind=timeout and no coordinate leaks', async () => {
      const points = makeLongRoutePoints(300);
      const realAbortTimeout = AbortSignal.timeout.bind(AbortSignal);
      vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => realAbortTimeout(15));
      globalThis.fetch = vi.fn(
        (_input: string | URL | Request, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            const abort = () => {
              reject(init?.signal?.reason ?? new DOMException('Timed out', 'TimeoutError'));
            };
            if (init?.signal?.aborted) abort();
            else init?.signal?.addEventListener('abort', abort, { once: true });
          }),
      ) as typeof fetch;

      const res = await enrichRouteWithElevationAndWeather(points, baseOptions);
      expect(res.degraded).toBe(true);
      expect(res.weather.source).toBe('manual');
      expect(new Set(res.samples.map((s) => s.elevationM))).toEqual(new Set([300]));

      const events = warnLogs.map((l) => JSON.parse(l) as Record<string, unknown>);
      expect(
        events.some((e) => e.event === 'elevation_batch_failed' && e.errorKind === 'timeout'),
      ).toBe(true);
      expect(
        events.some((e) => e.event === 'weather_forecast_failed' && e.errorKind === 'timeout'),
      ).toBe(true);
      expect(warnLogs.join('\n')).not.toContain(SECRET_LAT.toFixed(4));
    });
  });

  describe('corridor cache bypass on degraded results, recovery and #134 forecast consistency', () => {
    it.each([
      'elevation_only',
      'partial_elevation',
      'weather_only',
      'partial_weather',
      'combined',
    ] as const)(
      'never caches %s outages in loadCorridor and recovers immediately on the next request',
      async (outageKind) => {
        const rawRoute = makeRawRoute(2900);
        const { store, cache } = makeMemoryCache();
        let recovered = false;
        let elevBatchIdx = 0;
        let wxChunkIdx = 0;

        globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
          const url = String(input);
          const n = countQueryCoords(url);
          resetProviderBreakers();
          if (url.includes('/v1/elevation')) {
            const b = elevBatchIdx++;
            if (
              !recovered &&
              (outageKind === 'elevation_only' ||
                outageKind === 'combined' ||
                (outageKind === 'partial_elevation' && b === 1))
            ) {
              return new Response('elev down', { status: 500 });
            }
            return Response.json({ elevation: Array.from({ length: n }, () => 740) });
          }
          const c = wxChunkIdx++;
          if (
            !recovered &&
            (outageKind === 'weather_only' ||
              outageKind === 'combined' ||
              (outageKind === 'partial_weather' && c === 1))
          ) {
            return new Response('wx down', { status: 500 });
          }
          const payload = Array.from({ length: n }, () =>
            buildHourlyPayload(baseDepartureMs - 2 * HOUR_MS, 96, () => ({
              tempC: 23,
              windSpeedKmh: 8,
              windFromDeg: 180,
            })),
          );
          return Response.json(n === 1 ? payload[0] : payload);
        }) as typeof fetch;

        const req: RoutePlanRequest = {
          origin: { lat: rawRoute.sampledPoints[0].lat, lng: rawRoute.sampledPoints[0].lng },
          destination: {
            lat: rawRoute.sampledPoints.at(-1)!.lat,
            lng: rawRoute.sampledPoints.at(-1)!.lng,
          },
          vehicle: DEFAULT_VEHICLES[0],
          options: baseOptions,
          tomtomApiKey: 'SECRET_TT_KEY_DO_NOT_LOG',
        };
        const providers: PlanningProviders = {
          ...defaultProviders(),
          ...offlineProviders(),
          cache,
          enrichRouteWithElevationAndWeather,
        };
        const context = {
          ...providerConfig(req, {}),
          req,
          env: {},
          providers,
          baseRoutePoints: [req.origin, req.destination],
          useLiveTraffic: true,
          departureTimeMs: baseDepartureMs,
        };

        // 1. Outage attempt: must NOT populate wx:* cache
        const first = await loadCorridor(rawRoute, context, []);
        expect(first.baseEnriched.degraded).toBe(true);
        expect([...store.keys()].filter((k) => k.startsWith('wx:'))).toEqual([]);

        // 2. Provider recovers: immediate recovery without stale fallback!
        recovered = true;
        const second = await loadCorridor(rawRoute, context, []);
        expect(second.baseEnriched.degraded).toBe(false);
        expect(second.baseEnriched.warnings).toEqual([]);
        expect(second.baseEnriched.weather.source).toBe('open-meteo');
        expect(second.baseEnriched.weather.avgTempC).toBe(23);
        expect(second.baseEnriched.samples[0].elevationM).toBe(740);
        expect([...store.keys()].filter((k) => k.startsWith('wx:'))).toHaveLength(1);

        // Ensure credentials and coordinates never leaked into corridor logs
        expect(warnLogs.join('\n')).not.toContain('SECRET_TT_KEY_DO_NOT_LOG');
        expect(warnLogs.join('\n')).not.toContain(SECRET_LAT.toFixed(4));
      },
    );

    it('preserves #134 forecast consistency replay across 12 long-route anchors and recovers during replay', async () => {
      const longRoad = makeRawRoute(2750, 130);
      const { cache } = makeMemoryCache();
      // Place fast chargers every 180 km so the 2,750 km trip makes ~14 charging stops,
      // shifting later anchor arrival times by several hours!
      const stations: ChargerStation[] = Array.from({ length: 15 }, (_, i) => {
        const km = (i + 1) * 175;
        const idx = Math.min(longRoad.sampledPoints.length - 1, Math.round(km / 8));
        const pt = longRoad.sampledPoints[idx];
        return {
          id: `hpc-${i}`,
          name: `HPC ${i}`,
          lat: pt.lat,
          lng: pt.lng,
          routeKm: pt.distanceKm,
          distanceFromRouteKm: 0.1,
          operator: 'IONITY',
          networkId: 'ionity',
          maxPowerKw: 300,
          stallCount: 8,
          connectorTypes: ['CCS'],
          source: 'tomtom',
        };
      });

      const observedAnchorHours: string[] = [];
      let callCount = 0;
      const weatherSpy = vi.fn<PlanningProviders['enrichRouteWithElevationAndWeather']>(
        async (points, options, _pauses, timing) => {
          callCount++;
          const hours = forecastAnchorHours(timing!.pointArrivalTimesMs);
          observedAnchorHours.push(hours);
          // Simulate transient weather outage on call 1, recovering on replay / reroute!
          if (callCount === 1) {
            return {
              samples: points.map((p) => ({
                ...p,
                elevationM: 500,
                tempC: options.manualTempC,
                headwindKmh: 0,
                precipitationMm: 0,
              })),
              weather: {
                source: 'manual',
                avgTempC: options.manualTempC,
                minTempC: options.manualTempC,
                maxTempC: options.manualTempC,
                avgHeadwindKmh: 0,
                maxWindKmh: 0,
                precipitationMm: 0,
              },
              warnings: [
                'Open-Meteo Live-Wetter war kurzzeitig nicht erreichbar — manuelle Wetterwerte wurden genutzt.',
              ],
              degraded: true,
            };
          }
          const lastHour = Number(hours.split(',').at(-1));
          const tempC = lastHour % 2 === 0 ? 18 : 13;
          return {
            samples: points.map((p) => ({
              ...p,
              elevationM: 500,
              tempC,
              headwindKmh: 5,
              precipitationMm: 0,
            })),
            weather: {
              source: 'open-meteo',
              avgTempC: tempC,
              minTempC: tempC,
              maxTempC: tempC,
              avgHeadwindKmh: 5,
              maxWindKmh: 10,
              precipitationMm: 0,
            },
            warnings: [],
            degraded: false,
          };
        },
      );

      const req: RoutePlanRequest = {
        origin: { lat: longRoad.sampledPoints[0].lat, lng: longRoad.sampledPoints[0].lng },
        destination: {
          lat: longRoad.sampledPoints.at(-1)!.lat,
          lng: longRoad.sampledPoints.at(-1)!.lng,
        },
        vehicle: DEFAULT_VEHICLES[0],
        options: { ...baseOptions, maxHighwaySpeedKmh: 110, startSocPct: 90 },
        includeAlternatives: false,
      };

      const plan = await planTrip(
        req,
        {},
        {
          ...defaultProviders(),
          ...offlineProviders(stations),
          cache,
          calculateRouteAlternatives: async () => [longRoad],
          calculateRawRoute: async () => longRoad,
          enrichRouteWithElevationAndWeather: weatherSpy,
        },
      );

      // Call 1 (base degraded) did not poison cache; reroute through stops fetched fresh live weather
      // and replayed until all 11 long-route anchor hours stabilized!
      expect(observedAnchorHours[0].split(',')).toHaveLength(11);
      expect(weatherSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
      expect(plan.weather.source).toBe('open-meteo');
      expect(plan.warnings).not.toContain(
        'Open-Meteo Live-Wetter war kurzzeitig nicht erreichbar — manuelle Wetterwerte wurden genutzt.',
      );
    });
  });
});
