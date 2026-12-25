import { afterEach, describe, expect, it } from 'vitest';
import { availabilityInfo } from '../src/lib/availability';
import { setLanguage } from '../src/lib/i18n';

const now = Date.parse('2026-12-25T12:00:00Z');
const reading = (available: number, unknown: number, minutesAgo = 0, source?: string) => ({
  total: 8,
  available,
  occupied: 8 - available - unknown,
  outOfService: 0,
  unknown,
  updatedAt: new Date(now - minutesAgo * 60_000).toISOString(),
  source,
});

afterEach(() => setLanguage('de'));

describe('live stall status', () => {
  it('does not count unknown stalls as busy', () => {
    expect(availabilityInfo(reading(2, 5), now)).toMatchObject({
      full: false,
      text: 'mind. 2/8 frei',
    });
    expect(availabilityInfo(reading(0, 5), now)).toBeNull();
    expect(availabilityInfo(reading(0, 0), now)).toMatchObject({ full: true, text: '0/8 frei' });
  });

  it('shows age and source and drops old readings', () => {
    setLanguage('en');
    expect(availabilityInfo(reading(3, 0, 12, 'MobiData BW'), now)).toEqual({
      full: false,
      text: '3/8 free',
      detail: '12 min ago · MobiData BW',
    });
    expect(availabilityInfo(reading(3, 0, 62), now)).toBeNull();
    expect(availabilityInfo({ ...reading(3, 0), updatedAt: undefined }, now)).toBeNull();
    expect(availabilityInfo(undefined, now)).toBeNull();
  });
});
