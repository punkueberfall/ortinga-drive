import { type DriveReplan, useRoutePlanner } from '../lib/useRoutePlanner';
import { routeStatus } from '../../shared/journey';
import { buildEffectivePlanRequest, selectRoute } from '../lib/planning';
import { useSheet } from '../lib/useSheet';
import { useEffect, useMemo, useRef, useState } from 'react';
import { clearTripSession, loadTripSession, saveTripSession } from '../lib/tripSession';
import type { TripOptions, VehicleProfile } from '../../shared/types';
import { DEFAULT_VEHICLES } from '../../shared/vehicles';
import { pushRecentPlace } from '../lib/storage';
import { type SelectedPlace, isSameCoords } from '../lib/places';
import { parseSharedRouteFromUrl } from '../lib/exportRoute';
import { localized } from '../lib/i18n';
import { effectiveOptions } from '../lib/tripOptions';
import { getPlannerStore, useFields } from '../state/planner';

export function usePlanning(sheet: ReturnType<typeof useSheet>) {
  const {
    vehicles,
    activeVehicleId,
    options,
    setOptions,
    tomtomKey,
    econtrolKey,
    ocmKey,
    homePlace,
    workPlace,
    favorites,
    setRecentPlaces,
    calibrationHistory,
    drivenSegments,
    stationNotes,
    origin,
    setOrigin,
    destination,
    setDestination,
    waypoints,
    setWaypoints,
    cardView,
    setCardView,
    setReviewTrip,
    lockedChargerIds,
    setLockedChargerIds,
    lockedChargerTargets,
    setLockedChargerTargets,
    excludedChargerIds,
    setExcludedChargerIds,
    showVehicleModal,
    showSettingsModal,
    showPlanOptionsModal,
    setPanelOpen,
  } = useFields(
    'vehicles',
    'activeVehicleId',
    'options',
    'setOptions',
    'tomtomKey',
    'econtrolKey',
    'ocmKey',
    'homePlace',
    'workPlace',
    'favorites',
    'setRecentPlaces',
    'calibrationHistory',
    'drivenSegments',
    'stationNotes',
    'origin',
    'setOrigin',
    'destination',
    'setDestination',
    'waypoints',
    'setWaypoints',
    'cardView',
    'setCardView',
    'setReviewTrip',
    'lockedChargerIds',
    'setLockedChargerIds',
    'lockedChargerTargets',
    'setLockedChargerTargets',
    'excludedChargerIds',
    'setExcludedChargerIds',
    'showVehicleModal',
    'showSettingsModal',
    'showPlanOptionsModal',
    'setPanelOpen',
  );
  // Restore an interrupted trip once (reload, PWA killed, service-worker update).
  // A shared link brings its own trip, which profile.ts imports.
  const [restored] = useState(() =>
    parseSharedRouteFromUrl(window.location.search) ? null : loadTripSession(),
  );
  const { plan, setPlan, planning, plannedInputs, adjustment, error, setError, cancel, calculate } =
    useRoutePlanner(restored);
  useEffect(() => {
    if (!restored) return;
    setOrigin(restored.origin);
    setDestination(restored.destination);
    setWaypoints(restored.waypoints);
    // The restored options come first to keep their key order: the fingerprint depends on it.
    setOptions((prev) => ({ ...restored.options, ...prev, ...restored.options }));
    setLockedChargerIds(restored.lockedChargerIds ?? []);
    setLockedChargerTargets(restored.lockedChargerTargets ?? {});
    setExcludedChargerIds(restored.excludedChargerIds ?? []);
    if (restored.cardView === 'result' || restored.cardView === 'drive') {
      setCardView(restored.cardView);
      setPanelOpen(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once with the restored session
  }, []);
  useEffect(() => {
    // Only an open result or a running drive is worth restoring.
    if (!plan || (cardView !== 'result' && cardView !== 'drive')) {
      clearTripSession();
      return;
    }
    saveTripSession({
      plan,
      plannedInputs,
      adjustment,
      origin,
      destination,
      waypoints,
      cardView,
      options,
      lockedChargerIds,
      lockedChargerTargets,
      excludedChargerIds,
    });
  }, [
    plan,
    plannedInputs,
    adjustment,
    origin,
    destination,
    waypoints,
    cardView,
    options,
    lockedChargerIds,
    lockedChargerTargets,
    excludedChargerIds,
  ]);
  const activeVehicle =
    vehicles.find((v) => v.id === activeVehicleId) ?? vehicles[0] ?? DEFAULT_VEHICLES[0];
  const handleSelectAlternative = (altId: string) => {
    setPlan((current) => (current ? selectRoute(current, altId) : null));
    sheet.setLevel(1);
    sheet.body.current?.scrollTo(0, 0);
  };

  const currentPlan = useMemo(
    () =>
      buildEffectivePlanRequest({
        origin,
        destination,
        waypoints,
        vehicle: activeVehicle,
        options,
        calibrationHistory,
        drivenSegments,
        stationNotes,
        lockedChargerIds,
        lockedChargerTargets,
        excludedChargerIds,
        tomtomKey,
        econtrolKey,
        ocmKey,
      }),
    [
      origin,
      destination,
      waypoints,
      activeVehicle,
      options,
      calibrationHistory,
      drivenSegments,
      stationNotes,
      lockedChargerIds,
      lockedChargerTargets,
      excludedChargerIds,
      tomtomKey,
      econtrolKey,
      ocmKey,
    ],
  );
  const currentInputs = currentPlan.fingerprint;
  const stale = currentInputs !== plannedInputs;
  /** Trip options with the arrival reserve that applies to the current destination. */
  const tripOptions = effectiveOptions(options, options.roundTrip ? origin : destination);
  const effectiveLockedIds = useMemo(
    () => Array.from(new Set([...lockedChargerIds, ...Object.keys(lockedChargerTargets)])),
    [lockedChargerIds, lockedChargerTargets],
  );
  const status: ReturnType<typeof routeStatus> = plan
    ? routeStatus(plan, tripOptions, effectiveLockedIds)
    : 'incomplete';

  const runPlan = async (overrides?: {
    origin?: SelectedPlace | null;
    destination?: SelectedPlace | null;
    waypoints?: Array<SelectedPlace | null>;
    options?: TripOptions;
    vehicle?: VehicleProfile;
    locked?: string[];
    lockedTargets?: Record<string, number>;
    excluded?: string[];
    driveReplan?: DriveReplan;
  }) => {
    const useOrigin = overrides?.origin !== undefined ? overrides.origin : origin;
    const useDest = overrides?.destination !== undefined ? overrides.destination : destination;
    const rawWaypoints = overrides?.waypoints ?? waypoints;
    const useOptions = overrides?.options ?? options;
    const useLocked = overrides?.locked ?? lockedChargerIds;
    const useLockedTargets = overrides?.lockedTargets ?? lockedChargerTargets;
    const useExcluded = overrides?.excluded ?? excludedChargerIds;
    const vehicle = overrides?.vehicle ?? activeVehicle;

    const { payload, fingerprint } = buildEffectivePlanRequest({
      origin: useOrigin,
      destination: useDest,
      waypoints: rawWaypoints,
      vehicle,
      options: useOptions,
      calibrationHistory,
      drivenSegments,
      stationNotes,
      lockedChargerIds: useLocked,
      lockedChargerTargets: useLockedTargets,
      excludedChargerIds: useExcluded,
      tomtomKey,
      econtrolKey,
      ocmKey,
    });

    if (!payload || !useOrigin || !useDest) {
      setError(
        localized(
          'Bitte wähle Start, Ziel und alle Zwischenstopps aus der Vorschlagsliste aus.',
          'Please pick the start, destination and all waypoints from the suggestion list.',
        ),
      );
      return;
    }

    setPanelOpen(true);
    const result = await calculate(payload, fingerprint, overrides?.driveReplan);
    if (result === undefined) return undefined;
    if (overrides?.driveReplan) {
      if (result) {
        // Publish the inputs together only after the new route was validated and saved.
        getPlannerStore().setState({
          origin: useOrigin,
          destination: useDest,
          waypoints: rawWaypoints,
          options: useOptions,
          lockedChargerIds: useLocked,
          lockedChargerTargets: useLockedTargets,
          excludedChargerIds: useExcluded,
        });
      } else {
        // The driver may have requested a charger change from far down the sheet.
        sheet.body.current?.scrollTo(0, 0);
      }
      return result;
    }
    sheet.setLevel(1);
    sheet.body.current?.scrollTo(0, 0);
    if (result) {
      setReviewTrip(false);
      const matchedKnown =
        (homePlace && isSameCoords(homePlace, useDest) ? homePlace : null) ??
        (workPlace && isSameCoords(workPlace, useDest) ? workPlace : null) ??
        favorites.find((f) => isSameCoords(f, useDest)) ??
        null;
      setRecentPlaces((prev) =>
        pushRecentPlace(prev, {
          label: matchedKnown ? matchedKnown.label : useDest.label,
          address: matchedKnown?.address ?? useDest.label,
          lat: useDest.lat,
          lng: useDest.lng,
        }),
      );
      setCardView('result');
      setPanelOpen(true);
    }
  };

  // The auto-replan timer must call the runPlan of the latest render, not the one captured
  // when the timer was scheduled.
  const runPlanRef = useRef(runPlan);
  runPlanRef.current = runPlan;

  useEffect(() => {
    if (
      cardView !== 'result' ||
      !stale ||
      planning ||
      error ||
      !origin ||
      !destination ||
      showVehicleModal ||
      showSettingsModal ||
      showPlanOptionsModal
    )
      return;
    const timer = setTimeout(() => runPlanRef.current(), 650);
    return () => clearTimeout(timer);
  }, [
    currentInputs,
    cardView,
    stale,
    planning,
    error,
    showVehicleModal,
    showSettingsModal,
    showPlanOptionsModal,
    origin,
    destination,
  ]);

  const handleSwapEndpoints = () => {
    setOrigin(destination);
    setDestination(origin);
    setWaypoints([...waypoints].reverse());
    setLockedChargerIds([]);
    setLockedChargerTargets({});
    setExcludedChargerIds([]);
  };

  const handleExcludeCharger = (chargerId: string) => {
    const nextExcluded = [...excludedChargerIds, chargerId];
    const nextLocked = lockedChargerIds.filter((id) => id !== chargerId);
    const nextTargets = { ...lockedChargerTargets };
    delete nextTargets[chargerId];
    setExcludedChargerIds(nextExcluded);
    setLockedChargerIds(nextLocked);
    setLockedChargerTargets(nextTargets);
    runPlan({ locked: nextLocked, lockedTargets: nextTargets, excluded: nextExcluded });
  };

  const handleLockCharger = (chargerId: string) => {
    const nextLocked = Array.from(new Set([...lockedChargerIds, chargerId]));
    const nextExcluded = excludedChargerIds.filter((id) => id !== chargerId);
    setLockedChargerIds(nextLocked);
    setExcludedChargerIds(nextExcluded);
    runPlan({ locked: nextLocked, excluded: nextExcluded });
  };

  const handleSetStopTarget = (chargerId: string, targetSocPct: number | null) => {
    const nextTargets = { ...lockedChargerTargets };
    let nextLocked = lockedChargerIds;
    let nextExcluded = excludedChargerIds;
    if (targetSocPct === null) {
      delete nextTargets[chargerId];
    } else {
      nextTargets[chargerId] = targetSocPct;
      nextLocked = Array.from(new Set([...lockedChargerIds, chargerId]));
      nextExcluded = excludedChargerIds.filter((id) => id !== chargerId);
    }
    setLockedChargerTargets(nextTargets);
    setLockedChargerIds(nextLocked);
    setExcludedChargerIds(nextExcluded);
    runPlan({ locked: nextLocked, lockedTargets: nextTargets, excluded: nextExcluded });
  };

  const handleSwapCharger = (oldId: string, newId: string) => {
    const nextExcluded = Array.from(new Set([...excludedChargerIds, oldId])).filter(
      (id) => id !== newId,
    );
    const nextLocked = Array.from(
      new Set([...lockedChargerIds.filter((id) => id !== oldId), newId]),
    );
    const nextTargets = { ...lockedChargerTargets };
    delete nextTargets[oldId];
    setExcludedChargerIds(nextExcluded);
    setLockedChargerIds(nextLocked);
    setLockedChargerTargets(nextTargets);
    runPlan({ locked: nextLocked, lockedTargets: nextTargets, excluded: nextExcluded });
  };

  return {
    activeVehicle,
    plan,
    setPlan,
    planning,
    adjustment,
    cancel,
    error,
    setError,
    stale,
    status,
    tripOptions,
    runPlan,
    handleSwapEndpoints,
    handleExcludeCharger,
    handleLockCharger,
    handleSetStopTarget,
    handleSwapCharger,
    handleSelectAlternative,
  } as const;
}
