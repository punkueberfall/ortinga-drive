import type { TireEfficiencyClass, TireProfile, TireSeason, WheelSizeDelta } from './types.js';

/**
 * EU Tire Label Regulation (EU) 2020/740 / UNECE R117 rolling resistance midpoints (C_rr).
 * Class A represents factory EV-optimized low-rolling-resistance tires (<= 6.5 kg/t).
 */
export const TIRE_EFFICIENCY_CRR: Record<TireEfficiencyClass, number> = {
  A: 0.0062,
  B: 0.0072,
  C: 0.0084,
  D: 0.0098,
  E: 0.0112,
};

/**
 * Larger, more open alloy rims worsen aerodynamic drag (Cd) and add unsprung mass
 * compared to standard factory aero wheels.
 */
export const WHEEL_SIZE_EFFECT: Record<WheelSizeDelta, { cdDelta: number; massDeltaKg: number }> = {
  0: { cdDelta: 0, massDeltaKg: 0 },
  1: { cdDelta: 0.009, massDeltaKg: 10 },
  2: { cdDelta: 0.018, massDeltaKg: 22 },
};

export const DEFAULT_TIRE_PROFILE: TireProfile = {
  season: 'summer',
  efficiencyClass: 'A',
  wheelSizeDelta: 0,
  presetId: 'oem_ev_summer',
};

export interface TirePreset {
  id: string;
  labelDe: string;
  labelEn: string;
  season: TireSeason;
  efficiencyClass: TireEfficiencyClass;
}

/** Curated European EV tire presets mapped to official EU 2020/740 rolling-resistance labels. */
export const TIRE_PRESETS: readonly TirePreset[] = [
  {
    id: 'oem_ev_summer',
    labelDe: 'Werks-EV-Sommerreifen (Standard, Label A)',
    labelEn: 'OEM EV Summer (Standard, Label A)',
    season: 'summer',
    efficiencyClass: 'A',
  },
  {
    id: 'michelin_e_primacy',
    labelDe: 'Michelin e.Primacy / Bridgestone Turanza Eco (Sommer, A)',
    labelEn: 'Michelin e.Primacy / Bridgestone Turanza Eco (Summer, A)',
    season: 'summer',
    efficiencyClass: 'A',
  },
  {
    id: 'hankook_ion_evo',
    labelDe: 'Hankook iON evo (EV-Sommer, A)',
    labelEn: 'Hankook iON evo (EV Summer, A)',
    season: 'summer',
    efficiencyClass: 'A',
  },
  {
    id: 'sport_summer_b',
    labelDe: 'Sport-/Komfort-Sommerreifen (z. B. Conti PremiumContact, B)',
    labelEn: 'Touring / Sport Summer (e.g. Conti PremiumContact, B)',
    season: 'summer',
    efficiencyClass: 'B',
  },
  {
    id: 'michelin_crossclimate_2',
    labelDe: 'Michelin CrossClimate 2 / Hankook iON FlexClimate (Ganzjahr, B)',
    labelEn: 'Michelin CrossClimate 2 / Hankook iON FlexClimate (All-Season, B)',
    season: 'all_season',
    efficiencyClass: 'B',
  },
  {
    id: 'goodyear_vector_4s',
    labelDe: 'Goodyear Vector 4Seasons Gen-3 (Ganzjahr, C)',
    labelEn: 'Goodyear Vector 4Seasons Gen-3 (All-Season, C)',
    season: 'all_season',
    efficiencyClass: 'C',
  },
  {
    id: 'hankook_ion_icept',
    labelDe: 'Hankook iON i*cept (EV-Winter, B)',
    labelEn: 'Hankook iON i*cept (EV Winter, B)',
    season: 'winter',
    efficiencyClass: 'B',
  },
  {
    id: 'conti_wintercontact_ts870',
    labelDe: 'Continental WinterContact TS 870 P / Bridgestone Blizzak (Winter, C)',
    labelEn: 'Continental WinterContact TS 870 P / Bridgestone Blizzak (Winter, C)',
    season: 'winter',
    efficiencyClass: 'C',
  },
  {
    id: 'alpine_winter_d',
    labelDe: 'Griffige Alpine-Winterreifen (Label D)',
    labelEn: 'Deep-Tread Alpine Winter Tires (Label D)',
    season: 'winter',
    efficiencyClass: 'D',
  },
] as const;

export interface EffectiveTirePhysics {
  crr: number;
  cdDelta: number;
  extraMassKg: number;
}

/**
 * Computes effective rolling resistance, aerodynamic drag offset, and extra unsprung wheel mass
 * for the active tire & wheel setup at the current ambient temperature.
 * When `profile` is omitted, preserves the vehicle's baseline `baseCrr` untouched.
 */
export function effectiveTirePhysics(
  profile: TireProfile | undefined,
  baseCrr: number,
  tempC: number,
): EffectiveTirePhysics {
  if (!profile) {
    return { crr: baseCrr, cdDelta: 0, extraMassKg: 0 };
  }

  // The vehicle value already describes its factory (class A) tires on the road, so the label only
  // scales it. Using the drum-test label value directly would make every choice too efficient.
  let crr =
    baseCrr *
    ((TIRE_EFFICIENCY_CRR[profile.efficiencyClass] ?? TIRE_EFFICIENCY_CRR.A) /
      TIRE_EFFICIENCY_CRR.A);
  if (profile.season === 'summer') {
    // Pure summer compounds stiffen slightly near freezing.
    if (tempC < 4) crr += 0.0003;
  } else if (profile.season === 'all_season') {
    // Deeper sipes vs. dedicated EV summer ribs.
    crr += 0.0003;
  } else if (profile.season === 'winter') {
    // Softer 3PMSF silica compound + deeper tread blocks, plus extra squirm in warm weather.
    crr += 0.0005;
    if (tempC > 15) crr += 0.0004;
  }

  const wheel = WHEEL_SIZE_EFFECT[profile.wheelSizeDelta] ?? WHEEL_SIZE_EFFECT[0];
  return {
    crr,
    cdDelta: wheel.cdDelta,
    extraMassKg: wheel.massDeltaKg,
  };
}

/**
 * Estimates headline real-world highway/mixed consumption delta (%) compared to
 * factory OEM EV Summer Class A tires on standard aero wheels (for UI previews).
 */
export function estimateTireConsumptionDeltaPct(profile: TireProfile | undefined): number {
  if (!profile) return 0;
  const baselineCrr = TIRE_EFFICIENCY_CRR.A;
  const sampleTempC = profile.season === 'winter' ? 5 : 15;
  const eff = effectiveTirePhysics(profile, baselineCrr, sampleTempC);
  // At ~110 km/h typical EV wheel load is ~38% rolling resistance and ~62% aerodynamic drag.
  const rollingPct = (eff.crr / baselineCrr - 1) * 38;
  const aeroPct = (eff.cdDelta / 0.27) * 62;
  return Math.round(rollingPct + aeroPct);
}

export function isCustomTireProfile(profile: TireProfile | undefined): boolean {
  if (!profile) return false;
  return (
    profile.season !== 'summer' || profile.efficiencyClass !== 'A' || profile.wheelSizeDelta !== 0
  );
}
