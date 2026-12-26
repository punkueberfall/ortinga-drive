import { describe, expect, it } from 'vitest';
import { allowStation, isAvoidedStation, toggleStationHealth } from '../src/lib/stationNotes';

const station = { id: 's1', name: 'Lader' };

describe('allowing an avoided charger again', () => {
  const base = { ...toggleStationHealth(null, station, 'broken'), healthStatus: undefined };

  it('removes the note when only the mark was stored', () => {
    expect(allowStation({ ...base, healthStatus: 'broken' })).toBeNull();
    for (const note of ['Dauerhaft gemieden', 'Permanently avoided', '']) {
      expect(allowStation({ ...base, rating: 'avoid', note })).toBeNull();
    }
  });

  it("keeps the driver's text, a favorite and other states", () => {
    const text = allowStation({ ...base, rating: 'avoid', note: 'Schranke' })!;
    expect(text).toMatchObject({ rating: 'note', note: 'Schranke' });
    const favorite = allowStation({ ...base, rating: 'favorite', healthStatus: 'broken' })!;
    expect(favorite).toMatchObject({ rating: 'favorite', healthStatus: undefined });
    const throttled = allowStation({ ...base, rating: 'avoid', healthStatus: 'throttled' })!;
    expect(throttled).toMatchObject({ rating: 'note', healthStatus: 'throttled' });
    expect([text, favorite, throttled].some(isAvoidedStation)).toBe(false);
  });
});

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
