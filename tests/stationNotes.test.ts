import { describe, expect, it } from 'vitest';
import { toggleStationHealth } from '../src/lib/stationNotes';

const station = { id: 's1', name: 'Lader' };

describe('charger health status', () => {
  it('leaves no trace in the rating after "broken" is taken back', () => {
    const broken = toggleStationHealth(null, station, 'broken');
    expect(broken).toMatchObject({ healthStatus: 'broken', rating: 'note' });
    const cleared = toggleStationHealth(broken, station, 'broken');
    expect(cleared).toMatchObject({ healthStatus: undefined, rating: 'note' });
  });

  it('keeps the rating the driver chose', () => {
    for (const rating of ['favorite', 'avoid'] as const) {
      const own = { ...toggleStationHealth(null, station, 'working'), rating, note: 'Text' };
      const broken = toggleStationHealth(own, station, 'broken');
      expect(toggleStationHealth(broken, station, 'broken').rating).toBe(rating);
    }
  });

  it('repairs the "avoid" that older versions stored along with "broken"', () => {
    const old = {
      ...toggleStationHealth(null, station, 'broken'),
      rating: 'avoid' as const,
    };
    expect(toggleStationHealth(old, station, 'broken').rating).toBe('note');
    expect(toggleStationHealth(old, station, 'working').rating).toBe('note');
  });
});
