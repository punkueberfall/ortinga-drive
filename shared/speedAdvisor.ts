import { energyStatus } from './journey.js';
import { optimizeChargingStops, type RouteSample } from './optimizer.js';
import { resolveCargoMode } from './physics.js';
import { CARGO_PROFILES } from './physicsConstants.js';
import type {
  ChargerStation,
  SpeedTradeoffOption,
  TripOptions,
  VehicleProfile,
  WaypointChargeReset,
} from './types.js';

const STANDARD_HIGHWAY_SPEEDS = [100, 115, 130] as const;

/**
 * Computes physics-backed highway speed trade-offs (driving time, charging time, total time,
 * stop count, and charging cost) directly on the already-fetched route samples and corridor
 * chargers — requiring zero extra external API calls.
 */
export function computeSpeedTradeoffs(params: {
  samples: RouteSample[];
  candidates: ChargerStation[];
  vehicle: VehicleProfile;
  options: TripOptions;
  lockedIds: string[];
  excludedIds: string[];
  favoriteIds: string[];
  waypointResets?: WaypointChargeReset[];
  lockedTargets?: Record<string, number>;
  trafficDelayMin?: number;
  incompleteChargerData?: boolean;
}): SpeedTradeoffOption[] {
  const {
    samples,
    candidates,
    vehicle,
    options,
    lockedIds,
    excludedIds,
    favoriteIds,
    waypointResets = [],
    lockedTargets = {},
    trafficDelayMin = 0,
    incompleteChargerData = false,
  } = params;
  if (samples.length < 2) return [];
  const totalKm = samples[samples.length - 1].distanceKm;
  if (totalKm < 80) return [];
  const hasHighway = samples.some((s) => s.speedKmh >= 95);
  if (!hasHighway) return [];

  const cargo = resolveCargoMode(options);
  const cargoCap = cargo === 'bike_rack' ? null : CARGO_PROFILES[cargo].maxSpeedKmh;
  const maxAllowed = cargoCap ?? 140;

  const speedSet = new Set<number>();
  for (const s of STANDARD_HIGHWAY_SPEEDS) {
    if (s <= maxAllowed) speedSet.add(s);
  }
  const currentCap = Math.round(Math.min(maxAllowed, Math.max(80, options.maxHighwaySpeedKmh)));
  speedSet.add(currentCap);
  const speeds = Array.from(speedSet).sort((a, b) => a - b);
  if (speeds.length < 2) return [];

  const requiredStops = [...new Set([...lockedIds, ...Object.keys(lockedTargets)])];
  const results: SpeedTradeoffOption[] = [];
  for (const speed of speeds) {
    const opt = optimizeChargingStops(
      samples,
      candidates,
      vehicle,
      { ...options, maxHighwaySpeedKmh: speed, allowSpeedAdjustment: false },
      lockedIds,
      excludedIds,
      favoriteIds,
      waypointResets,
      lockedTargets,
    );
    const drivingMin = Number((opt.drivingTimeMin + trafficDelayMin).toFixed(1));
    const totalMin = Number((drivingMin + opt.chargingTimeMin).toFixed(1));
    const avgConsumption =
      opt.totalDistanceKm > 0.5
        ? Number(((opt.totalEnergyConsumedKwh / opt.totalDistanceKm) * 100).toFixed(1))
        : vehicle.referenceConsumption110Kwh100;
    const rawStatus = energyStatus(opt, options, requiredStops);
    const dependsOnIncompleteChargers =
      incompleteChargerData &&
      (!opt.reachableWithoutCharging || rawStatus === 'unreachable' || rawStatus === 'incomplete');
    const status = dependsOnIncompleteChargers ? 'incomplete' : rawStatus;
    results.push({
      maxHighwaySpeedKmh: speed,
      drivingTimeMin: drivingMin,
      chargingTimeMin: opt.chargingTimeMin,
      totalTripTimeMin: totalMin,
      stopCount: opt.chargingStops.length,
      estimatedChargingCostEur: opt.estimatedChargingCostEur,
      avgConsumptionKwh100: avgConsumption,
      arrivalSocPct: Math.round(opt.arrivalSocPct),
      status,
      reachable: status === 'ready' || status === 'reserve',
    });
  }

  return results;
}
