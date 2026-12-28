import { calculateSegmentEnergy } from '../physics.js';
import type {
  EnergyBreakdown,
  TripOptions,
  VehicleProfile,
  WaypointChargeReset,
} from '../types.js';
import type { EvaluatedSample, RouteSample } from './types.js';

export function overnightDepartureSoc(arrivalSocPct: number, reset: WaypointChargeReset): number {
  return Math.max(arrivalSocPct, reset.departureSocPct);
}

export function routeWaypointResets(
  resets: WaypointChargeReset[],
  distanceKm: number,
): WaypointChargeReset[] {
  return resets
    .filter((r) => r.km > 0.5 && r.km < distanceKm - 0.5 && Number.isFinite(r.departureSocPct))
    .map((r) => ({ ...r, departureSocPct: Math.max(10, Math.min(100, r.departureSocPct)) }))
    .sort((a, b) => a.km - b.km);
}

export function evaluateRouteSegments(
  samples: RouteSample[],
  vehicle: VehicleProfile,
  options: TripOptions,
): {
  evaluated: EvaluatedSample[];
  breakdown: EnergyBreakdown;
  totalDurationSec: number;
} {
  const evaluated: EvaluatedSample[] = [];
  const breakdown: EnergyBreakdown = {
    totalKwh: 0,
    aerodynamicKwh: 0,
    rollingKwh: 0,
    elevationNetKwh: 0,
    elevationClimbKwh: 0,
    regenRecoveredKwh: 0,
    hvacAndAuxKwh: 0,
    windImpactKwh: 0,
  };

  let cumEnergyKwh = 0;
  let cumDurationSec = 0;

  for (let i = 0; i < samples.length; i++) {
    const curr = samples[i];
    if (i === 0) {
      evaluated.push({
        ...curr,
        segDistanceKm: 0,
        segEnergyKwh: 0,
        segDurationSec: 0,
        cumEnergyKwh: 0,
        cumDurationSec: 0,
        consumptionKwhPer100: vehicle.referenceConsumption110Kwh100,
      });
      continue;
    }

    const prev = samples[i - 1];
    const segDistanceKm = Math.max(0, curr.distanceKm - prev.distanceKm);
    const segRes = calculateSegmentEnergy(
      {
        distanceM: segDistanceKm * 1000,
        elevationDeltaM: curr.elevationM - prev.elevationM,
        avgElevationM: (curr.elevationM + prev.elevationM) / 2,
        speedKmh: curr.speedKmh,
        tempC: curr.tempC,
        headwindKmh: curr.headwindKmh,
        precipitationMm: curr.precipitationMm,
      },
      vehicle,
      options,
    );

    let segHvacKwh = segRes.hvacAndAuxKwh;
    let segTotalKwh = segRes.totalKwh;
    if (options.preheatedAtDeparture && curr.tempC < 10 && curr.distanceKm <= 25) {
      const savedHvacKwh = segHvacKwh * 0.45;
      segHvacKwh -= savedHvacKwh;
      segTotalKwh -= savedHvacKwh;
    }

    cumEnergyKwh += segTotalKwh;
    cumDurationSec += segRes.durationSec;

    breakdown.totalKwh += segTotalKwh;
    breakdown.aerodynamicKwh += segRes.aerodynamicKwh;
    breakdown.rollingKwh += segRes.rollingKwh;
    breakdown.elevationNetKwh += segRes.elevationNetKwh;
    breakdown.elevationClimbKwh += segRes.elevationClimbKwh;
    breakdown.regenRecoveredKwh += segRes.regenRecoveredKwh;
    breakdown.hvacAndAuxKwh += segHvacKwh;
    breakdown.windImpactKwh += segRes.windImpactKwh;

    const consumptionKwhPer100 =
      segDistanceKm > 0.05
        ? Math.max(-25, Math.min(60, (segTotalKwh / segDistanceKm) * 100))
        : vehicle.referenceConsumption110Kwh100;

    evaluated.push({
      ...curr,
      segDistanceKm,
      segEnergyKwh: segTotalKwh,
      segDurationSec: segRes.durationSec,
      cumEnergyKwh,
      cumDurationSec,
      consumptionKwhPer100,
    });
  }

  return { evaluated, breakdown, totalDurationSec: cumDurationSec };
}

export function interpolateSampleAtKm(evaluated: EvaluatedSample[], km: number): EvaluatedSample {
  if (!evaluated.length) {
    throw new Error('Route has no sample points');
  }
  if (km <= evaluated[0].distanceKm) return evaluated[0];
  const last = evaluated[evaluated.length - 1];
  if (km >= last.distanceKm) return last;

  // Binary search for the segment containing `km` (O(log S) instead of linear scan)
  let lo = 0;
  let hi = evaluated.length - 2;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (evaluated[mid + 1].distanceKm < km) {
      lo = mid + 1;
    } else if (evaluated[mid].distanceKm > km) {
      hi = mid - 1;
    } else {
      lo = mid;
      break;
    }
  }
  const a = evaluated[Math.min(lo, evaluated.length - 2)];
  const b = evaluated[Math.min(lo + 1, evaluated.length - 1)];
  const span = Math.max(0.0001, b.distanceKm - a.distanceKm);
  const t = Math.max(0, Math.min(1, (km - a.distanceKm) / span));
  return {
    lat: a.lat + t * (b.lat - a.lat),
    lng: a.lng + t * (b.lng - a.lng),
    distanceKm: km,
    elevationM: a.elevationM + t * (b.elevationM - a.elevationM),
    speedKmh: a.speedKmh + t * (b.speedKmh - a.speedKmh),
    tempC: a.tempC + t * (b.tempC - a.tempC),
    headwindKmh: a.headwindKmh + t * (b.headwindKmh - a.headwindKmh),
    precipitationMm: a.precipitationMm + t * (b.precipitationMm - a.precipitationMm),
    segDistanceKm: 0,
    segEnergyKwh: 0,
    segDurationSec: 0,
    cumEnergyKwh: a.cumEnergyKwh + t * (b.cumEnergyKwh - a.cumEnergyKwh),
    cumDurationSec: a.cumDurationSec + t * (b.cumDurationSec - a.cumDurationSec),
    consumptionKwhPer100: a.consumptionKwhPer100,
  };
}

interface LegEnergy {
  endDeltaKwh: number;
  peakDeltaKwh: number;
  /** Net energy from the lowest point of the cumulative curve (end of the regeneration) to the end. */
  endFromLowKwh: number;
  /** Largest net energy use between any two points of the leg. */
  maxClimbKwh: number;
}

/**
 * Finds the peak cumulative energy needed between fromKm and toKm
 * (crucial for mountain passes where you need enough SoC to crest the peak!).
 */
export function maxEnergyBetweenKm(
  evaluated: EvaluatedSample[],
  fromKm: number,
  toKm: number,
): LegEnergy {
  const startEnergy = interpolateSampleAtKm(evaluated, fromKm).cumEnergyKwh;
  const endEnergy = interpolateSampleAtKm(evaluated, toKm).cumEnergyKwh;
  const end = endEnergy - startEnergy;
  let peak = end;
  let low = 0;
  let climb = 0;

  for (const s of evaluated) {
    if (s.distanceKm > fromKm && s.distanceKm < toKm) {
      const delta = s.cumEnergyKwh - startEnergy;
      if (delta > peak) peak = delta;
      if (delta < low) low = delta;
      if (delta - low > climb) climb = delta - low;
    }
  }
  const endFromLowKwh = Math.max(0, end - low);

  return {
    endDeltaKwh: end,
    peakDeltaKwh: peak,
    endFromLowKwh,
    maxClimbKwh: Math.max(climb, endFromLowKwh),
  };
}

/**
 * SoC at the end of a leg and its lowest point. A full battery cannot take more energy, so what a
 * descent would add above 100 % is lost and the rest of the leg counts from 100 % at best.
 */
export function socAfterLeg(
  startSocPct: number,
  leg: LegEnergy,
  usableKwh: number,
  extraKwh = 0,
): { endSocPct: number; minSocPct: number } {
  const pct = (kwh: number) => ((kwh + extraKwh) / usableKwh) * 100;
  return {
    endSocPct: Math.min(startSocPct - pct(leg.endDeltaKwh), 100 - pct(leg.endFromLowKwh)),
    minSocPct: Math.min(
      startSocPct - pct(Math.max(leg.endDeltaKwh, leg.peakDeltaKwh)),
      100 - pct(leg.maxClimbKwh),
    ),
  };
}

export function roundBreakdown(b: EnergyBreakdown, totalKwh: number): EnergyBreakdown {
  return {
    totalKwh: Number(totalKwh.toFixed(2)),
    aerodynamicKwh: Number(b.aerodynamicKwh.toFixed(2)),
    rollingKwh: Number(b.rollingKwh.toFixed(2)),
    elevationNetKwh: Number(b.elevationNetKwh.toFixed(2)),
    elevationClimbKwh: Number(b.elevationClimbKwh.toFixed(2)),
    regenRecoveredKwh: Number(b.regenRecoveredKwh.toFixed(2)),
    hvacAndAuxKwh: Number(b.hvacAndAuxKwh.toFixed(2)),
    windImpactKwh: Number(b.windImpactKwh.toFixed(2)),
  };
}
