import { overnightVisits } from '../../shared/journey';
import { useMemo, useState } from 'react';
import { comparisonKm, estimateSoc, type ManualSoc } from '../../shared/dynamicDrive';
import { expectedSoc, freshReading } from '../../shared/tracking';
import type { LatLng, LiveSocReading, RoutePlanResponse } from '../../shared/types';
import { useDrive } from './useDrive';

export type TripProgress = NonNullable<ReturnType<typeof useTripProgress>>;

export function useTripProgress(
  plan: RoutePlanResponse | null,
  reading: LiveSocReading | null,
  onGpsUpdate: (pos: LatLng | null) => void,
) {
  const drive = useDrive(plan, onGpsUpdate);
  const [entry, setEntry] = useState<{ plan: RoutePlanResponse; value: ManualSoc }>();
  const nights = useMemo(() => (plan ? overnightVisits(plan) : []), [plan]);
  if (!plan) return null;

  const manual = entry?.plan === plan ? entry.value : undefined;
  const setManualSoc = (socPct: number) => setEntry({ plan, value: { socPct, km: drive.km } });
  const currentReading = freshReading(reading, drive.now);
  const actualSoc = currentReading?.socPct;
  const estimatedSoc = estimateSoc(plan, drive.km, drive.offRouteKm, manual);
  // Only measured or entered SoC can indicate drift from the plan.
  const knownSoc = actualSoc ?? (manual ? estimatedSoc : undefined);
  const comparison = comparisonKm(plan, drive.km, knownSoc);
  const expected = drive.expected === undefined ? undefined : expectedSoc(plan.profile, comparison);
  const socDelta =
    knownSoc !== undefined && expected !== undefined ? Math.round(knownSoc - expected) : null;
  const remainingKm = Math.max(0, plan.summary.totalDistanceKm - drive.km);
  const arrived = expected !== undefined && remainingKm < 0.25 && (drive.gpsPos?.speedKmh ?? 0) < 5;
  const upcomingStops = arrived
    ? []
    : plan.chargingStops.filter(
        (stop) => stop.distanceFromStartKm > (comparison > drive.km ? comparison : drive.km - 1),
      );
  const nextStop = upcomingStops[0] ?? null;
  const kmToNextStop = nextStop ? Math.max(0, nextStop.distanceFromStartKm - drive.km) : null;
  const drivingFraction = plan.summary.totalDistanceKm
    ? remainingKm / plan.summary.totalDistanceKm
    : 0;
  // Driving time is apportioned by distance. Charging and stop overhead count until each stop passes.
  const remainingTimeMin = arrived
    ? 0
    : plan.summary.drivingTimeMin * drivingFraction +
      nights.reduce(
        (sum, night) =>
          sum +
          (drive.km > night.km + 1
            ? 0
            : Math.abs(drive.km - night.km) <= 1
              ? Math.min(night.minutes, Math.max(0, (night.resumeAtMs - drive.now) / 60000))
              : night.minutes),
        0,
      ) +
      Math.min(
        plan.summary.chargingTimeMin,
        upcomingStops.reduce((sum, stop) => sum + stop.chargeTimeMin + stop.overheadTimeMin, 0),
      );
  const passedStop =
    actualSoc === undefined
      ? plan.chargingStops.find(
          (stop) =>
            stop.distanceFromStartKm < drive.km - 1 &&
            stop.distanceFromStartKm > drive.km - 20 &&
            (!manual || comparisonKm(plan, manual.km, manual.socPct) < stop.distanceFromStartKm),
        )
      : undefined;

  return {
    ...drive,
    reading: currentReading,
    actualSoc,
    estimatedSoc,
    currentSoc: actualSoc ?? estimatedSoc,
    knownSoc,
    setManualSoc,
    expected,
    socDelta,
    remainingKm,
    remainingTimeMin,
    arrived,
    nextStop,
    kmToNextStop,
    passedStop,
  };
}
