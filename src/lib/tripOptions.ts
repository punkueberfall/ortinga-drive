import type { LatLng, TripOptions, TripPreferences } from '../../shared/types';

/**
 * Trip options mix standing preferences (networks, reserves, speed, ...) with fields that only
 * describe the trip being planned. Preferences are persisted and synced; the draft is not, so
 * loading a saved route or re-planning on the road never rewrites the user's defaults.
 */
export function preferencesOf(options: TripOptions | TripPreferences): TripPreferences {
  const {
    startSocPct: _startSocPct,
    departureTimeIso: _departureTimeIso,
    roundTrip: _roundTrip,
    liveBatteryTempC: _liveBatteryTempC,
    chargeAtDestination: _chargeAtDestination,
    ...preferences
  } = options;
  return preferences;
}

/** Applies preferences from storage or another device while keeping this trip's draft fields. */
export function withPreferences(
  current: TripOptions,
  incoming: Partial<TripOptions> | TripPreferences | undefined,
): TripOptions {
  if (!incoming) return current;
  return { ...current, ...preferencesOf(incoming as TripPreferences) };
}

/** Arrival reserve that is enough when the car can charge at the destination. */
export const CHARGE_AT_DESTINATION_SOC_PCT = 8;

/** Stored instead of a plain flag, so the lower reserve never carries over to another destination. */
export const placeKey = (place: LatLng) => `${place.lat.toFixed(4)},${place.lng.toFixed(4)}`;

/** Options as planned: a charger at the trip end lowers the arrival reserve. */
export function effectiveOptions(options: TripOptions, end: LatLng | null): TripOptions {
  if (!end || options.chargeAtDestination !== placeKey(end)) return options;
  return {
    ...options,
    minDestinationSocPct: Math.min(options.minDestinationSocPct, CHARGE_AT_DESTINATION_SOC_PCT),
  };
}

/** A departure time that already passed means "now". */
export function futureDepartureOrUndefined(iso: string | undefined, nowMs = Date.now()) {
  return iso && Date.parse(iso) > nowMs ? iso : undefined;
}
