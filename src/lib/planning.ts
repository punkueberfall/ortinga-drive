import { isAvoidedStation } from './stationNotes';
import { planningVehicle } from '../../shared/calibration';
import type {
  CalibrationEntry,
  DrivenSegment,
  RoutePlanRequest,
  RoutePlanResponse,
  SavedRoutePlan,
  StationNote,
  TripOptions,
  VehicleProfile,
} from '../../shared/types';
import { localized } from './i18n';
import type { SelectedPlace } from './places';
import { effectiveOptions } from './tripOptions';

export class LatestRequest {
  private request?: AbortController;
  start() {
    this.cancel();
    this.request = new AbortController();
    return this.request.signal;
  }
  cancel() {
    this.request?.abort();
  }
}

export interface PlanRequestInput {
  origin: SelectedPlace | null;
  destination: SelectedPlace | null;
  waypoints: Array<SelectedPlace | null>;
  vehicle: VehicleProfile;
  options: TripOptions;
  calibrationHistory: CalibrationEntry[];
  /** Recorded driving to learn from (segmentModel.ts). */
  drivenSegments?: DrivenSegment[];
  stationNotes: StationNote[];
  lockedChargerIds: string[];
  lockedChargerTargets?: Record<string, number>;
  excludedChargerIds: string[];
  tomtomKey?: string;
  econtrolKey?: string;
  ocmKey?: string;
}

/**
 * Derives both the effective `/api/route/plan` request payload and a deterministic validity
 * fingerprint from the exact planning parameters (including calibrated consumption and
 * station favorite/avoid rules, while intentionally omitting API credentials and pure note text).
 */
export function buildEffectivePlanRequest(input: PlanRequestInput): {
  payload: RoutePlanRequest | null;
  fingerprint: string;
} {
  const effectiveVehicle: VehicleProfile = planningVehicle(
    input.calibrationHistory,
    input.drivenSegments ?? [],
    input.vehicle,
    input.options.bikeRackMounted,
    input.options.cargoMode,
  ).vehicle;

  const validWaypoints = input.waypoints.filter((w): w is SelectedPlace => Boolean(w));
  const hasIncompleteWaypoints = input.waypoints.includes(null);

  const lockedChargerIds = Array.from(new Set(input.lockedChargerIds)).sort();
  const excludedChargerIds = Array.from(
    new Set([
      ...input.excludedChargerIds,
      ...input.stationNotes.filter(isAvoidedStation).map((n) => n.stationId),
    ]),
  ).sort();
  const favoriteChargerIds = Array.from(
    new Set(input.stationNotes.filter((n) => n.rating === 'favorite').map((n) => n.stationId)),
  ).sort();
  const excludedSet = new Set(excludedChargerIds);
  const lockedTargetEntries = Object.entries(input.lockedChargerTargets ?? {})
    .filter(([id, pct]) => !excludedSet.has(id) && Number.isFinite(pct))
    .sort(([a], [b]) => a.localeCompare(b));
  const lockedChargerTargets =
    lockedTargetEntries.length > 0 ? Object.fromEntries(lockedTargetEntries) : undefined;
  const effectiveLockedChargerIds = Array.from(
    new Set([...lockedChargerIds, ...lockedTargetEntries.map(([id]) => id)]),
  ).sort();
  const includeAlternatives = validWaypoints.length === 0 && !input.options.roundTrip;

  const options = effectiveOptions(
    input.options,
    input.options.roundTrip ? input.origin : input.destination,
  );

  const core = {
    origin: input.origin,
    destination: input.destination,
    waypoints: hasIncompleteWaypoints ? input.waypoints : validWaypoints,
    vehicle: effectiveVehicle,
    options,
    includeAlternatives,
    lockedChargerIds: effectiveLockedChargerIds,
    lockedChargerTargets: lockedChargerTargets ?? {},
    excludedChargerIds,
    favoriteChargerIds,
  };

  const fingerprint = JSON.stringify(core);

  if (!input.origin || !input.destination || hasIncompleteWaypoints) {
    return { payload: null, fingerprint };
  }

  const payload: RoutePlanRequest = {
    origin: input.origin,
    destination: input.destination,
    waypoints: validWaypoints,
    vehicle: effectiveVehicle,
    options,
    tomtomApiKey: input.tomtomKey || undefined,
    econtrolApiKey: input.econtrolKey || undefined,
    ocmApiKey: input.ocmKey || undefined,
    includeAlternatives,
    lockedChargerIds: effectiveLockedChargerIds,
    ...(lockedChargerTargets ? { lockedChargerTargets } : {}),
    excludedChargerIds,
    favoriteChargerIds,
  };

  return { payload, fingerprint };
}

export function savedStopConstraints(
  plan: Pick<SavedRoutePlan, 'locked' | 'excluded' | 'lockedChargerTargets'>,
  notes: StationNote[],
) {
  const excluded = new Set([
    ...(plan.excluded ?? []),
    ...notes.filter(isAvoidedStation).map((n) => n.stationId),
  ]);
  const locked = (plan.locked ?? []).filter((id) => !excluded.has(id));
  const lockedTargets = Object.fromEntries(
    Object.entries(plan.lockedChargerTargets ?? {}).filter(
      ([id, pct]) => locked.includes(id) && Number.isFinite(pct) && pct >= 20 && pct <= 100,
    ),
  );
  return { locked, lockedTargets };
}

export function sameJourney(a: SavedRoutePlan, b: RoutePlanResponse) {
  const left = [a.origin, ...(a.waypoints ?? []), a.destination];
  const right = [b.origin, ...(b.waypoints ?? []), b.destination];
  return (
    a.roundTrip === b.roundTrip &&
    left.length === right.length &&
    left.every(
      (p, i) =>
        Math.abs(p.lat - right[i].lat) < 0.00001 && Math.abs(p.lng - right[i].lng) < 0.00001,
    )
  );
}

export function selectRoute(plan: RoutePlanResponse, id: string): RoutePlanResponse {
  const { alternatives = [], ...previous } = plan;
  const chosen = alternatives.find((a) => a.id === id);
  if (!chosen) return plan;
  const { id: _id, label: _label, ...next } = chosen;
  return {
    ...next,
    alternatives: alternatives.map((a) =>
      a === chosen ? { ...previous, id, label: localized('Vorherige Route', 'Previous route') } : a,
    ),
  };
}
