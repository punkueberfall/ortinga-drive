const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export const OVERNIGHT_DEPARTURE_HOUR = 8;
export const MIN_OVERNIGHT_HOURS = 6;

/** A stop starts at its route distance, including between sampled points. */
export interface TripPause {
  km: number;
  minutes: number | 'overnight';
  lng?: number;
}

interface TimelinePoint {
  distanceKm: number;
  speedKmh: number;
  lng: number;
  segmentDrivingTimeMin?: number;
}

export function tripDepartureTimeMs(
  departureTimeIso: string | undefined,
  now = Date.now(),
): number {
  const departure = Date.parse(departureTimeIso ?? '');
  return Number.isFinite(departure) ? departure : now;
}

/** Road travel, followed by each pause at its exact distance. At a stop, the sample time is arrival. */
export function buildTripTimeline<T extends TripPause>(
  points: TimelinePoint[],
  departureTimeMs: number,
  pauses: T[],
  drivingTimeMin?: number,
) {
  const segmentHours = points.map((point, i) =>
    i === 0
      ? 0
      : point.segmentDrivingTimeMin !== undefined
        ? point.segmentDrivingTimeMin / 60
        : Math.max(0, point.distanceKm - points[i - 1].distanceKm) / Math.max(5, point.speedKmh),
  );
  const totalHours = segmentHours.reduce((sum, hours) => sum + hours, 0);
  // Traffic and any estimated detours are distributed over the road travel time.
  const hourMs =
    drivingTimeMin !== undefined && totalHours > 0
      ? (drivingTimeMin * MINUTE_MS) / totalHours
      : HOUR_MS;
  const pending = [...pauses].sort((a, b) => a.km - b.km);
  const stops: Array<{ pause: T; arrivalTimeMs: number; departureTimeMs: number }> = [];
  let stopIndex = 0;
  let now = departureTimeMs;
  let overnightTimeMs = 0;
  const pointArrivalTimesMs = points.map((point, i) => {
    const previous = points[i - 1] ?? point;
    const distance = point.distanceKm - previous.distanceKm;
    const driveMs = segmentHours[i] * hourMs;
    let lastFraction = 0;
    let arrivalAtPoint: number | undefined;
    for (; stopIndex < pending.length && pending[stopIndex].km <= point.distanceKm; stopIndex++) {
      const pause = pending[stopIndex];
      const fraction = distance > 0 ? Math.max(0, (pause.km - previous.distanceKm) / distance) : 0;
      now += (fraction - lastFraction) * driveMs;
      lastFraction = fraction;
      if (pause.km === point.distanceKm) arrivalAtPoint ??= now;
      const arrivalTimeMs = now;
      if (pause.minutes === 'overnight') {
        const lng = pause.lng ?? previous.lng + (point.lng - previous.lng) * fraction;
        const morningUtc = (OVERNIGHT_DEPARTURE_HOUR - lng / 15) * HOUR_MS;
        now =
          Math.ceil((now + MIN_OVERNIGHT_HOURS * HOUR_MS - morningUtc) / DAY_MS) * DAY_MS +
          morningUtc;
        overnightTimeMs += now - arrivalTimeMs;
      } else {
        now += pause.minutes * MINUTE_MS;
      }
      stops.push({ pause, arrivalTimeMs, departureTimeMs: now });
    }
    now += (1 - lastFraction) * driveMs;
    return arrivalAtPoint ?? now;
  });

  const arrivalTimeMs = pointArrivalTimesMs.at(-1) ?? departureTimeMs;
  return {
    pointArrivalTimesMs,
    arrivalTimeMs,
    stops,
    elapsedTimeMin: (arrivalTimeMs - departureTimeMs) / MINUTE_MS,
    overnightTimeMin: overnightTimeMs / MINUTE_MS,
  };
}
