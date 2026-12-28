import { it, expect } from 'vitest';
import { savedStopConstraints } from '../src/lib/planning';
it('restores legacy locks and ignores excluded, broken or invalid saved targets', () => {
  expect(savedStopConstraints({ locked: ['a'] }, [])).toEqual({ locked: ['a'], lockedTargets: {} });
  const saved = {
    locked: ['a', 'b', 'c', 'd'],
    excluded: ['b'],
    lockedChargerTargets: { a: 90, b: 100, c: 80, d: 200, e: 90 },
  };
  expect(
    savedStopConstraints(saved, [
      { stationId: 'c', name: 'C', note: '', rating: 'avoid', updatedAt: '2026-01-01' },
    ]),
  ).toEqual({ locked: ['a', 'd'], lockedTargets: { a: 90 } });
});
