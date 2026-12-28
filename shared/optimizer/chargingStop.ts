import { simulateChargingSession } from '../physics.js';
import { evaluateStopPricing } from '../pricing.js';
import type { ChargerStation, PlannedChargingStop, TripOptions, VehicleProfile } from '../types.js';
import { isInMealBreakWindow } from './candidates.js';
import { interpolateSampleAtKm } from './routeEnergy.js';
import type { EvaluatedSample } from './types.js';

/** Fixed time per charging stop for plugging in, payment and leaving (min). */
export const STOP_OVERHEAD_MIN = 3;

/** Lowest charge target the planner uses; lower targets make most long trips infeasible. */
export const MIN_CHARGE_TARGET_SOC_PCT = 60;

/**
 * Resolves the starting battery temperature used for DC preconditioning and charge curves.
 * When preheated in a garage / at a wallbox (and no live battery sensor overrides it),
 * the first leg starts at least at 16 °C.
 */
export function effectiveBatteryTempC(
  ambientTempC: number,
  options: TripOptions,
  isFirstLeg: boolean,
): number {
  if (typeof options.liveBatteryTempC === 'number' && Number.isFinite(options.liveBatteryTempC)) {
    return options.liveBatteryTempC;
  }
  if (isFirstLeg && options.preheatedAtDeparture) {
    return Math.max(ambientTempC, 16);
  }
  return ambientTempC;
}

/** Simulates one charging session (curve + temperature) and prices it. */
export function buildPlannedStop(params: {
  station: ChargerStation;
  arrivalSocPct: number;
  departureSocPct: number;
  routeKm: number;
  detourKm: number;
  evaluated: EvaluatedSample[];
  vehicle: VehicleProfile;
  options: TripOptions;
  alternatives: ChargerStation[];
  alreadyWarmFromPrevCharge?: boolean;
  legStartDurationSec?: number;
  isFirstLeg?: boolean;
}): PlannedChargingStop {
  const {
    station,
    arrivalSocPct,
    departureSocPct,
    routeKm,
    detourKm,
    evaluated,
    vehicle,
    options,
    alreadyWarmFromPrevCharge = false,
    legStartDurationSec = 0,
    isFirstLeg = legStartDurationSec === 0,
  } = params;
  const localSample = interpolateSampleAtKm(evaluated, routeKm);
  const effTempC = effectiveBatteryTempC(localSample.tempC, options, isFirstLeg);
  const driveTimeMin = Math.max(0, (localSample.cumDurationSec - legStartDurationSec) / 60);

  const sim = simulateChargingSession(
    vehicle,
    arrivalSocPct,
    departureSocPct,
    station.maxPowerKw,
    effTempC,
    options.batteryPreconditioning,
    driveTimeMin,
    alreadyWarmFromPrevCharge,
  );

  const pricing =
    sim.energyAddedKwh > 0
      ? evaluateStopPricing({
          networkId: station.networkId,
          energyAddedKwh: sim.energyAddedKwh,
          chargeTimeMin: sim.chargeTimeMin,
          adHocPrice: station.adHocPrice,
          chargingCards: options.chargingCards,
          networkPricesEurPerKwh: options.networkPricesEurPerKwh,
          fallbackPriceEurPerKwh: options.defaultFallbackPriceEurPerKwh,
        })
      : undefined;

  return {
    station,
    arrivalSocPct: Number(arrivalSocPct.toFixed(1)),
    departureSocPct: Number((pricing ? departureSocPct : arrivalSocPct).toFixed(1)),
    energyAddedKwh: Number(sim.energyAddedKwh.toFixed(1)),
    chargeTimeMin: Number(sim.chargeTimeMin.toFixed(1)),
    overheadTimeMin: pricing ? STOP_OVERHEAD_MIN : 0,
    avgChargePowerKw: Number(sim.avgPowerKw.toFixed(1)),
    peakChargePowerKw: Number(sim.peakPowerKw.toFixed(1)),
    distanceFromStartKm: Number(routeKm.toFixed(1)),
    detourKm: Number(detourKm.toFixed(1)),
    estimatedCostEur: pricing?.bestQuote.estimatedCostEur ?? 0,
    priceEurPerKwh: pricing?.bestQuote.effectiveEurPerKwh ?? 0,
    bestCardQuote: pricing?.bestQuote,
    adHocQuote: pricing?.adHocQuote,
    allQuotes: pricing?.allQuotes,
    preconditioningEnergyKwh: sim.preconditioningEnergyKwh || undefined,
    preconditioningRecommendedMinBefore: sim.preconditioningRecommendedMinBefore || undefined,
    coldBatteryWarning: sim.coldBatteryWarning,
    isMealBreakStop: isInMealBreakWindow(station, options) || undefined,
    alternatives: params.alternatives,
  };
}
