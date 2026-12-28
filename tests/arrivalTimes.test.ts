import { describe, expect, it } from 'vitest';
import { arrivalTimesMs } from '../server/services/weatherElevation';
import { buildTripTimeline } from '../shared/tripTimeline';
import { formatTripTime } from '../src/lib/tripSchedule';

const HOUR = 3_600_000;
const at = (iso: string) => Date.parse(iso);
/** 100 km/h along 15°E, where local solar time is UTC+1. */
const points = [0, 100, 200, 300].map((distanceKm) => ({ distanceKm, speedKmh: 100, lng: 15 }));

describe('arrival times for the weather forecast', () => {
  it('adds charging at its route distance, including between forecast points', () => {
    const start = at('2026-12-26T08:00:00Z');
    const times = arrivalTimesMs(points, start, [{ km: 150, minutes: 30 }]);
    expect(times.map((t) => (t - start) / HOUR)).toEqual([0, 1, 2.5, 3.5]);
  });

  it('continues in the morning after an overnight stop', () => {
    const evening = arrivalTimesMs(points, at('2026-12-26T18:00:00Z'), [
      { km: 100, minutes: 'overnight' },
    ]);
    expect(new Date(evening[1]).toISOString()).toBe('2026-12-26T19:00:00.000Z');
    // Leaves at 07:00Z = 08:00 local
    expect(new Date(evening[2]).toISOString()).toBe('2026-12-27T08:00:00.000Z');

    const afterMidnight = arrivalTimesMs(points, at('2026-12-27T00:00:00Z'), [
      { km: 100, minutes: 'overnight' },
    ]);
    expect(new Date(afterMidnight[2]).toISOString()).toBe('2026-12-27T08:00:00.000Z');
  });
});

describe('planned trip chronology', () => {
  it('uses the same stop arrival, departure and weather anchors across multiple nights', () => {
    const departure = at('2026-12-26T18:00:00Z');
    const pauses = [
      { km: 100, minutes: 'overnight' },
      { km: 150, minutes: 30 },
      { km: 200, minutes: 'overnight' },
    ] as const;
    const timeline = buildTripTimeline(points, departure, [...pauses]);
    expect(new Date(timeline.arrivalTimeMs).toISOString()).toBe('2026-12-28T08:00:00.000Z');
    expect(timeline.pointArrivalTimesMs).toEqual(arrivalTimesMs(points, departure, [...pauses]));
    expect(
      timeline.stops.map(({ arrivalTimeMs, departureTimeMs }) => [
        new Date(arrivalTimeMs).toISOString(),
        new Date(departureTimeMs).toISOString(),
      ]),
    ).toEqual([
      ['2026-12-26T19:00:00.000Z', '2026-12-27T07:00:00.000Z'],
      ['2026-12-27T07:30:00.000Z', '2026-12-27T08:00:00.000Z'],
      ['2026-12-27T08:30:00.000Z', '2026-12-28T07:00:00.000Z'],
    ]);
    expect(timeline.overnightTimeMin).toBe(34.5 * 60);
    expect(timeline.elapsedTimeMin).toBe(38 * 60);
  });

  it.each([
    { start: '2026-12-26T08:00:00Z', expected: '11:00 AM', elapsed: 180 },
    { start: '2026-12-26T22:00:00Z', expected: 'Dec 27, 01:00 AM', elapsed: 180 },
  ])(
    'formats the arrival day for a direct trip departing at $start',
    ({ start, expected, elapsed }) => {
      const timeline = buildTripTimeline(points, at(start), []);
      expect(timeline.overnightTimeMin).toBe(0);
      expect(timeline.elapsedTimeMin).toBe(elapsed);
      expect(
        formatTripTime(new Date(timeline.arrivalTimeMs), new Date(start), 'en-US', 'UTC'),
      ).toBe(expected);
    },
  );
});
