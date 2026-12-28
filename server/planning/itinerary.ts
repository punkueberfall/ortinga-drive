import type { OptimizationOutput } from '../../shared/optimizer.js';
import { buildTripTimeline, type TripPause } from '../../shared/tripTimeline.js';
import type { TripOptions, TripSchedule, WaypointChargeReset } from '../../shared/types.js';
import { forecastAnchorHours } from '../services/forecastTiming.js';
import type { RawRouteResult } from '../services/routing.js';
import {
  applyWeather,
  type enrichRouteWithElevationAndWeather,
} from '../services/weatherElevation.js';
import { errorName, logEvent } from '../lib/log.js';
import type { loadCorridor } from './corridor.js';

export type ScheduledReset = WaypointChargeReset & { waypointIndex: number; lng: number };
type ScheduledPause = TripPause & Pick<TripSchedule['stops'][number], 'kind' | 'index'>;
type EnrichedRoute = Awaited<ReturnType<typeof enrichRouteWithElevationAndWeather>>;

export const overnightPauses = (resets: ScheduledReset[]): ScheduledPause[] =>
  resets.map((r) => ({
    km: r.km,
    minutes: 'overnight',
    lng: r.lng,
    kind: 'overnight',
    index: r.waypointIndex,
  }));

export const chargingPauses = (
  stops: OptimizationOutput['chargingStops'],
  stopKms?: number[],
): ScheduledPause[] =>
  stops.map((stop, index) => ({
    km: stopKms?.[index] ?? stop.distanceFromStartKm,
    minutes: stop.chargeTimeMin + stop.overheadTimeMin,
    kind: 'charging',
    index,
  }));

const MAX_FORECAST_REPLAYS = 2;

export async function planWithForecast({
  road,
  resets,
  stopKms,
  initialWeather,
  initialArrivalTimesMs,
  calculate,
  loadWeather,
  departureTimeMs,
  options,
}: {
  road: RawRouteResult;
  resets: ScheduledReset[];
  stopKms?: number[];
  initialWeather: EnrichedRoute;
  initialArrivalTimesMs: number[];
  calculate: (samples: EnrichedRoute['samples']) => OptimizationOutput;
  loadWeather: Awaited<ReturnType<typeof loadCorridor>>['loadWeather'];
  departureTimeMs: number;
  options: TripOptions;
}) {
  const assess = (enriched: EnrichedRoute) => {
    const opt = calculate(enriched.samples);
    const timeline = buildTripTimeline(
      road.sampledPoints.map((point, i) => ({
        ...point,
        segmentDrivingTimeMin: opt.segmentDrivingTimesMin[i],
      })),
      departureTimeMs,
      [
        ...overnightPauses(resets),
        ...chargingPauses(
          opt.chargingStops,
          stopKms?.length === opt.chargingStops.length ? stopKms : undefined,
        ),
      ],
      Number((opt.drivingTimeMin + road.trafficDelayMin).toFixed(1)),
    );
    return { road, enriched, opt, timeline };
  };

  let current = assess(initialWeather);
  let currentHours = forecastAnchorHours(initialArrivalTimesMs);
  const forecastHours = new Set([currentHours]);
  for (let replay = 0; current.enriched.weather.source === 'open-meteo'; replay++) {
    const arrivals = current.timeline.pointArrivalTimesMs;
    const hours = forecastAnchorHours(arrivals);
    if (hours === currentHours) return current;
    if (replay === MAX_FORECAST_REPLAYS || forecastHours.has(hours)) break;

    const pauses = current.timeline.stops.map(({ pause: { km, minutes, lng } }) =>
      lng === undefined ? { km, minutes } : { km, minutes, lng },
    );
    const updated = await loadWeather(road.sampledPoints, pauses, arrivals).catch((err) => {
      logEvent('warn', 'weather_replay_failed', { error: errorName(err) });
      return null;
    });
    if (!updated) break;
    current = assess(updated);
    forecastHours.add(hours);
    currentHours = hours;
  }
  if (current.enriched.weather.source !== 'open-meteo') return current;

  // With no matching hourly forecast, use the same manual conditions for the whole evaluation.
  return assess({
    ...applyWeather(current.enriched.samples, options),
    warnings: [
      ...current.enriched.warnings,
      'Live-Wetter konnte nicht mit dem Fahrtzeitplan abgeglichen werden. Manuelle Wetterwerte wurden genutzt.',
    ],
  });
}
