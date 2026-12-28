import { describe, expect, it } from 'vitest';
import { summarizeFieldValidation } from '../scripts/field-validation';
import vectors from './fixtures/charging-parity.json';

const modelId = vectors.cases[0].vehicle.id;

describe('offline field validation', () => {
  it('aggregates paired values independently with measured minus planned bias', () => {
    const report = summarizeFieldValidation([
      {
        modelId,
        planned: { energyKwh: 10, arrivalSocPct: 20, chargingMinutes: 30 },
        measured: { energyKwh: 12, arrivalSocPct: 18, chargingMinutes: 35 },
        location: 'private',
      },
      { modelId, planned: { energyKwh: 20 }, measured: { energyKwh: 16 } },
      { modelId, planned: { energyKwh: -1 }, measured: { energyKwh: 5 } },
      { modelId, planned: { energyKwh: 7 }, measured: {} },
      { modelId: 'private', planned: {}, measured: {} },
    ]);
    expect(report.rejectedRecords).toBe(1);
    expect(report.models[0].metrics.energyKwh).toMatchObject({
      count: 2,
      missing: 1,
      invalid: 1,
      bias: -1,
      mae: 3,
      planned: { min: 10, p50: 15, p95: 20, max: 20 },
      absoluteError: { min: 2, p50: 3, p95: 4, max: 4 },
    });
    expect(report.models[0].metrics.arrivalSocPct).toMatchObject({
      count: 1,
      missing: 3,
      bias: -2,
    });
    expect(report.models[0].metrics.chargingMinutes).toMatchObject({ count: 1, bias: 5 });
    expect(JSON.stringify(report)).not.toContain('private');
  });

  it('handles invalid and absent pairs without inventing statistics', () => {
    const report = summarizeFieldValidation([
      {
        modelId,
        planned: { arrivalSocPct: 101, chargingMinutes: '2', energyKwh: NaN },
        measured: {},
      },
      { modelId },
    ]);
    expect(report.models[0].metrics.energyKwh).toMatchObject({
      count: 0,
      invalid: 1,
      missing: 1,
      bias: null,
      mae: null,
      planned: null,
    });
    expect(report.models[0].metrics.arrivalSocPct).toMatchObject({ invalid: 1 });
    expect(report.models[0].metrics.chargingMinutes).toMatchObject({ invalid: 1 });
    expect(() => summarizeFieldValidation({})).toThrow();
  });

  it('keeps catalog models separate', () => {
    const report = summarizeFieldValidation(
      vectors.cases.map(({ vehicle, sessions }) => ({
        modelId: vehicle.id,
        planned: {
          energyKwh: sessions[0].energyKwh,
          chargingMinutes: sessions[0].remainingMinutes,
        },
        measured: {},
      })),
    );
    expect(report.models).toHaveLength(vectors.cases.length);
    expect(report.models.every((model) => model.metrics.energyKwh !== undefined)).toBe(true);
  });
});
