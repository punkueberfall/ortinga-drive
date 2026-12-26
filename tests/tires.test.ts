import { describe, expect, it } from 'vitest';
import { calculateSegmentEnergy } from '../shared/physics.js';
import {
  DEFAULT_TIRE_PROFILE,
  TIRE_EFFICIENCY_CRR,
  TIRE_PRESETS,
  effectiveTirePhysics,
  estimateTireConsumptionDeltaPct,
  isCustomTireProfile,
} from '../shared/tires.js';
import { DEFAULT_VEHICLES } from '../shared/vehicles.js';
import { DEFAULT_TRIP_OPTIONS } from '../src/lib/storage.js';
import { preferencesOf, withPreferences } from '../src/lib/tripOptions.js';
import { validateRoutePlanRequest } from '../server/validation.js';
import type { TireEfficiencyClass, TireProfile } from '../shared/types.js';

describe('Tire & Wheel Physics Model (EU 2020/740, #63)', () => {
  const vehicle = DEFAULT_VEHICLES[0]; // VW ID.3 Neo Life
  const highwaySegment = {
    distanceM: 100_000,
    elevationDeltaM: 0,
    avgElevationM: 350,
    speedKmh: 120,
    tempC: 15,
    headwindKmh: 0,
    precipitationMm: 0,
  };

  it('keeps vehicle baseline untouched when tireProfile is undefined', () => {
    const eff = effectiveTirePhysics(undefined, vehicle.rollingResistance, 15);
    expect(eff).toEqual({ crr: vehicle.rollingResistance, cdDelta: 0, extraMassKg: 0 });
    expect(isCustomTireProfile(undefined)).toBe(false);
    expect(isCustomTireProfile(DEFAULT_TIRE_PROFILE)).toBe(false);
  });

  it('never plans less energy than without a tire choice (#74)', () => {
    const energy = (tireProfile?: TireProfile) =>
      calculateSegmentEnergy({ ...highwaySegment, tempC: 5 }, vehicle, {
        ...DEFAULT_TRIP_OPTIONS,
        tireProfile,
      }).totalKwh;
    const baseline = energy();
    expect(energy(DEFAULT_TIRE_PROFILE)).toBeCloseTo(baseline, 6);
    for (const { season, efficiencyClass } of TIRE_PRESETS) {
      expect(
        energy({ season, efficiencyClass, wheelSizeDelta: 0 }),
        `${season} ${efficiencyClass}`,
      ).toBeGreaterThanOrEqual(baseline - 1e-9);
    }
  });

  it('increases rolling resistance and segment energy monotonically from EU Label A to E', () => {
    const classes: TireEfficiencyClass[] = ['A', 'B', 'C', 'D', 'E'];
    const energies = classes.map((efficiencyClass) =>
      calculateSegmentEnergy(highwaySegment, vehicle, {
        ...DEFAULT_TRIP_OPTIONS,
        tireProfile: { season: 'summer', efficiencyClass, wheelSizeDelta: 0 },
      }),
    );

    for (let i = 1; i < energies.length; i++) {
      expect(energies[i].rollingKwh).toBeGreaterThan(energies[i - 1].rollingKwh);
      expect(energies[i].totalKwh).toBeGreaterThan(energies[i - 1].totalKwh);
    }

    // Realistic magnitude: Class E vs Class A at 120 km/h adds ~10-20% total energy
    const ratio = energies[4].totalKwh / energies[0].totalKwh;
    expect(ratio).toBeGreaterThan(1.1);
    expect(ratio).toBeLessThan(1.25);
  });

  it('models winter compound penalty (especially in warm weather) and larger wheel aero drag', () => {
    const summerA = calculateSegmentEnergy(highwaySegment, vehicle, {
      ...DEFAULT_TRIP_OPTIONS,
      tireProfile: { season: 'summer', efficiencyClass: 'A', wheelSizeDelta: 0 },
    });
    const winterC = calculateSegmentEnergy(highwaySegment, vehicle, {
      ...DEFAULT_TRIP_OPTIONS,
      tireProfile: { season: 'winter', efficiencyClass: 'C', wheelSizeDelta: 0 },
    });
    const winterCBigRims = calculateSegmentEnergy(highwaySegment, vehicle, {
      ...DEFAULT_TRIP_OPTIONS,
      tireProfile: { season: 'winter', efficiencyClass: 'C', wheelSizeDelta: 2 },
    });

    expect(winterC.rollingKwh).toBeGreaterThan(summerA.rollingKwh);
    expect(winterCBigRims.aerodynamicKwh).toBeGreaterThan(winterC.aerodynamicKwh);
    expect(winterCBigRims.totalKwh).toBeGreaterThan(winterC.totalKwh);

    // Warm weather (>15°C) increases winter tire rolling resistance vs cold weather (5°C)
    const winterCold = effectiveTirePhysics(
      { season: 'winter', efficiencyClass: 'C', wheelSizeDelta: 0 },
      vehicle.rollingResistance,
      5,
    );
    const winterWarm = effectiveTirePhysics(
      { season: 'winter', efficiencyClass: 'C', wheelSizeDelta: 0 },
      vehicle.rollingResistance,
      22,
    );
    expect(winterWarm.crr).toBeGreaterThan(winterCold.crr);

    // UI preview estimator reflects positive delta for winter / larger rims
    expect(estimateTireConsumptionDeltaPct(DEFAULT_TIRE_PROFILE)).toBe(0);
    expect(
      estimateTireConsumptionDeltaPct({
        season: 'winter',
        efficiencyClass: 'C',
        wheelSizeDelta: 0,
      }),
    ).toBeGreaterThanOrEqual(8);
    expect(
      estimateTireConsumptionDeltaPct({
        season: 'winter',
        efficiencyClass: 'C',
        wheelSizeDelta: 2,
      }),
    ).toBeGreaterThan(
      estimateTireConsumptionDeltaPct({
        season: 'winter',
        efficiencyClass: 'C',
        wheelSizeDelta: 0,
      }),
    );
  });

  it('validates tireProfile strictly in validateRoutePlanRequest and syncs via TripPreferences', () => {
    const validTire: TireProfile = {
      season: 'winter',
      efficiencyClass: 'C',
      wheelSizeDelta: 1,
      presetId: 'conti_wintercontact_ts870',
    };
    const baseReq = {
      origin: { lat: 47.07, lng: 15.43 },
      destination: { lat: 48.2, lng: 16.37 },
      vehicle,
      options: { ...DEFAULT_TRIP_OPTIONS, tireProfile: validTire },
    };

    expect(validateRoutePlanRequest(baseReq)).toBeNull();
    expect(
      validateRoutePlanRequest({
        ...baseReq,
        options: {
          ...DEFAULT_TRIP_OPTIONS,
          tireProfile: { ...validTire, season: 'slicks' as never },
        },
      }),
    ).toContain('Reifenprofil');
    expect(
      validateRoutePlanRequest({
        ...baseReq,
        options: {
          ...DEFAULT_TRIP_OPTIONS,
          tireProfile: { ...validTire, efficiencyClass: 'Z' as never },
        },
      }),
    ).toContain('Reifenprofil');
    expect(
      validateRoutePlanRequest({
        ...baseReq,
        options: {
          ...DEFAULT_TRIP_OPTIONS,
          tireProfile: { ...validTire, wheelSizeDelta: 5 as never },
        },
      }),
    ).toContain('Reifenprofil');

    // Persists through preferencesOf / withPreferences for cross-device KV sync
    const prefs = preferencesOf({ ...DEFAULT_TRIP_OPTIONS, tireProfile: validTire });
    expect(prefs.tireProfile).toEqual(validTire);
    const hydrated = withPreferences(DEFAULT_TRIP_OPTIONS, prefs);
    expect(hydrated.tireProfile).toEqual(validTire);
    expect(isCustomTireProfile(validTire)).toBe(true);
  });

  it('ships valid curated European EV tire presets', () => {
    expect(TIRE_PRESETS.length).toBeGreaterThanOrEqual(8);
    const ids = new Set<string>();
    for (const preset of TIRE_PRESETS) {
      expect(ids.has(preset.id)).toBe(false);
      ids.add(preset.id);
      expect(TIRE_EFFICIENCY_CRR[preset.efficiencyClass]).toBeGreaterThan(0.005);
      expect(preset.labelDe.length).toBeGreaterThan(5);
      expect(preset.labelEn.length).toBeGreaterThan(5);
    }
  });
});
