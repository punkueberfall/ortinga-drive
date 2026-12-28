import { useEffect, useRef, useState } from 'react';
import {
  evaluateDynamicReplan,
  skippedStop,
  type DynamicReplanDecision,
} from '../../shared/dynamicDrive';
import type { ChargerStation, LatLng, RoutePlanResponse, TripOptions } from '../../shared/types';
import { localeTag } from './i18n';
import type { TripProgress } from './useTripProgress';

/** Charger to add to and to leave out of the new plan. */
interface ChargerChange {
  lock?: string;
  exclude?: string;
}

/** Resolves to the new plan, null when planning failed, undefined when it was superseded. */
export type ReplanFromHere = (
  pos: LatLng,
  currentSocPct: number,
  km: number,
  change?: ChargerChange & { manual?: boolean },
) => Promise<RoutePlanResponse | null | undefined>;

export type AutoReplan = Extract<DynamicReplanDecision, { action: 'auto_replan' }>;

interface ReplanInputs {
  plan: RoutePlanResponse;
  progress: TripProgress;
  options: TripOptions;
  pending: boolean;
  nextStopFull: boolean;
  backup?: ChargerStation;
  onReplanFromHere: ReplanFromHere;
}

export function useDriveReplan({
  plan,
  progress,
  options,
  pending,
  nextStopFull,
  backup,
  onReplanFromHere,
}: ReplanInputs) {
  const {
    gpsPos,
    currentSoc,
    km,
    now,
    offRoute,
    remainingKm,
    knownSoc,
    expected,
    actualSoc,
    reading,
    nextStop,
    kmToNextStop,
  } = progress;
  const [autoDynamic, setAutoDynamic] = useState(true);
  const [dynamicBanner, setDynamicBanner] = useState<{
    decision: AutoReplan;
    failed: boolean;
    at: string;
  } | null>(null);
  const lastAutoReplanMs = useRef(0);
  const attempt = useRef(0);
  const replanRef = useRef(onReplanFromHere);
  replanRef.current = onReplanFromHere;
  const canReplan = Boolean(gpsPos && currentSoc !== undefined && !pending);

  const replan = (change?: ChargerChange, socPct = currentSoc) => {
    if (!gpsPos || socPct === undefined || pending) return;
    attempt.current++;
    setDynamicBanner(null);
    void onReplanFromHere({ lat: gpsPos.lat, lng: gpsPos.lng }, Math.round(socPct), km, {
      ...change,
      manual: true,
    });
  };

  useEffect(
    () => () => {
      attempt.current++;
    },
    [],
  );

  useEffect(() => {
    if (!canReplan || !gpsPos || currentSoc === undefined) return;
    const skipped = skippedStop(plan, km, actualSoc);
    const decision = evaluateDynamicReplan({
      nowMs: now,
      lastReplanMs: lastAutoReplanMs.current,
      autoReplanEnabled: autoDynamic,
      pending,
      hasGps: true,
      offRoute,
      remainingKm,
      actualSocPct: knownSoc,
      expectedSocPct: expected,
      skippedStopId: skipped?.station.id,
      isCharging: Boolean(reading?.isCharging),
      nextStop,
      kmToNextStop,
      nextStopFull,
      backup,
      planArrivalSocPct: plan.summary.arrivalSocPct,
      hasPlannedStops: plan.chargingStops.length > 0,
      minChargerArrivalSocPct: options.minChargerArrivalSocPct,
      minDestinationSocPct: options.minDestinationSocPct,
    });
    if (decision.action !== 'auto_replan') return;

    lastAutoReplanMs.current = now;
    const request = ++attempt.current;
    const change =
      decision.reason === 'stop_skipped' ? { exclude: skipped?.station.id } : undefined;
    void replanRef
      .current({ lat: gpsPos.lat, lng: gpsPos.lng }, Math.round(currentSoc), km, change)
      .then((updated) => {
        if (request !== attempt.current || updated === undefined) return;
        setDynamicBanner({
          decision,
          failed: updated === null,
          at: new Date().toLocaleTimeString(localeTag(), { hour: '2-digit', minute: '2-digit' }),
        });
      });
  }, [
    canReplan,
    gpsPos,
    currentSoc,
    plan,
    km,
    actualSoc,
    now,
    autoDynamic,
    pending,
    offRoute,
    remainingKm,
    knownSoc,
    expected,
    reading?.isCharging,
    nextStop,
    kmToNextStop,
    nextStopFull,
    backup,
    options.minChargerArrivalSocPct,
    options.minDestinationSocPct,
  ]);

  return {
    autoDynamic,
    toggleAutoDynamic: () => setAutoDynamic((value) => !value),
    dynamicBanner,
    dismissBanner: () => setDynamicBanner(null),
    canReplan,
    replan,
  };
}
