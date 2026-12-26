import { describe, expect, it } from 'vitest';
import { arrivalTimesMs } from '../server/services/weatherElevation';

const HOUR = 3_600_000;
const at = (iso: string) => Date.parse(iso);
/** 100 km/h along 15°E, where local solar time is UTC+1. */
const points = [0, 100, 200, 300].map((distanceKm) => ({ distanceKm, speedKmh: 100, lng: 15 }));

describe('arrival times for the weather forecast', () => {
  it('adds charging time after the stop', () => {
    const start = at('2026-12-26T08:00:00Z');
    const times = arrivalTimesMs(points, start, [{ km: 150, minutes: 30 }]);
    expect(times.map((t) => (t - start) / HOUR)).toEqual([0, 1, 2, 3.5]);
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
