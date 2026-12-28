import { buildActiveCarRoute } from '../../shared/activeRoute';
import {
  assessTrip,
  bandCalibration,
  planningVehicle,
  type Measurement,
} from '../../shared/calibration';
import { sendActiveRouteApi, type CarHandoffResult } from '../lib/apiClient';
import { sameJourney } from '../lib/planning';
import type {
  CalibrationEntry,
  SavedRoutePlan,
  StationNote,
  VehicleProfile,
} from '../../shared/types';
import { DEFAULT_VEHICLES } from '../../shared/vehicles';
import {
  recordProfileDeletion,
  saveActiveVehicleId,
  saveCalibrationHistory,
  saveSavedPlans,
  saveStationNotes,
  saveVehicles,
} from '../lib/storage';
import { localized } from '../lib/i18n';
import { allowStation } from '../lib/stationNotes';
import { useFields } from '../state/planner';
import type { usePlanning } from './planning';

export function useTripActions({
  plan,
  stale,
  activeVehicle,
  tripOptions,
}: Pick<ReturnType<typeof usePlanning>, 'plan' | 'stale' | 'activeVehicle' | 'tripOptions'>) {
  const {
    vehicles,
    setVehicles,
    setActiveVehicleId,
    options,
    savedPlans,
    setSavedPlans,
    calibrationHistory,
    drivenSegments,
    setCalibrationHistory,
    stationNotes,
    setStationNotes,
    setProfileDeletions,
    lockedChargerIds,
    lockedChargerTargets,
    excludedChargerIds,
    setExcludedChargerIds,
  } = useFields(
    'vehicles',
    'setVehicles',
    'setActiveVehicleId',
    'options',
    'savedPlans',
    'setSavedPlans',
    'calibrationHistory',
    'drivenSegments',
    'setCalibrationHistory',
    'stationNotes',
    'setStationNotes',
    'setProfileDeletions',
    'lockedChargerIds',
    'lockedChargerTargets',
    'excludedChargerIds',
    'setExcludedChargerIds',
  );
  const updateVehicle = (updated: VehicleProfile) => {
    const exists = vehicles.some((v) => v.id === updated.id);
    const next = exists
      ? vehicles.map((v) => (v.id === updated.id ? updated : v))
      : [...vehicles, updated];
    setVehicles(next);
    saveVehicles(next);
    setActiveVehicleId(updated.id);
    saveActiveVehicleId(updated.id);
  };

  const removeVehicle = (id: string) => {
    if (vehicles.length <= 1) return;
    const next = vehicles.filter((v) => v.id !== id);
    if (next.length === 0) return;
    setVehicles(next);
    saveVehicles(next);
    if (activeVehicle.id === id) {
      setActiveVehicleId(next[0].id);
      saveActiveVehicleId(next[0].id);
    }
  };

  const resetVehicles = () => {
    setVehicles(DEFAULT_VEHICLES);
    saveVehicles(DEFAULT_VEHICLES);
    setActiveVehicleId(DEFAULT_VEHICLES[0].id);
    saveActiveVehicleId(DEFAULT_VEHICLES[0].id);
  };

  const isCurrentPlanSaved = plan && savedPlans.some((sp) => sameJourney(sp, plan));

  const toggleSaveCurrentPlan = () => {
    if (!plan) return;
    if (isCurrentPlanSaved) {
      const removed = savedPlans.filter((sp) => sameJourney(sp, plan));
      const next = savedPlans.filter((sp) => !sameJourney(sp, plan));
      setSavedPlans(next);
      saveSavedPlans(next);
      if (removed.length > 0) {
        const nowIso = new Date().toISOString();
        setProfileDeletions((prev) =>
          removed.reduce(
            (acc, sp) => recordProfileDeletion(acc, 'savedPlans', sp.id, nowIso),
            prev,
          ),
        );
      }
    } else {
      const entry: SavedRoutePlan = {
        id: `plan-${Date.now()}`,
        name: `${plan.origin.label.split(',')[0]} → ${plan.destination.label.split(',')[0]}${plan.roundTrip ? localized(' (Hin & Zurück)', ' (round trip)') : ''}`,
        origin: plan.origin,
        destination: plan.destination,
        waypoints: plan.waypoints ?? [],
        roundTrip: plan.roundTrip,
        options,
        vehicleId: activeVehicle.id,
        locked: lockedChargerIds,
        lockedChargerTargets: { ...lockedChargerTargets },
        excluded: excludedChargerIds,
        savedAt: new Date().toISOString(),
      };
      const next = [entry, ...savedPlans];
      setSavedPlans(next);
      saveSavedPlans(next);
    }
  };

  const handleApplyCalibration = (m: Measurement) => {
    if (!plan || calibrationHistory.some((e) => e.tripId === plan.computedAt)) return;
    const rack = options.bikeRackMounted;
    const cargoMode = options.cargoMode ?? (rack ? 'bike_rack' : 'none');
    const planned = planningVehicle(
      calibrationHistory,
      drivenSegments,
      activeVehicle,
      rack,
      cargoMode,
    );
    const band = bandCalibration(
      plan,
      calibrationHistory,
      activeVehicle,
      rack,
      planned.vehicle,
      cargoMode,
    );
    const result = assessTrip(
      plan,
      activeVehicle.batteryUsableKwh,
      band.adjustment,
      m,
      band.history,
      band.basePct,
      band.multiplier,
    );
    if ('error' in result) return;
    const predicted = plan.summary.arrivalSocPct;
    const actualArrivalSocPct = m.arrival;
    const deltaSoc = m.arrival - predicted;
    const entry: CalibrationEntry = {
      id: `cal-${Date.now()}`,
      date: new Date().toISOString(),
      routeLabel: `${plan.origin.label.split(',')[0]} → ${plan.destination.label.split(',')[0]}`,
      distanceKm: plan.summary.totalDistanceKm,
      predictedArrivalSocPct: predicted,
      actualArrivalSocPct,
      deltaSocPct: Number(deltaSoc.toFixed(1)),
      bikeRackMounted: options.bikeRackMounted,
      cargoMode,
      avgTempC: plan.weather.avgTempC,
      appliedAdjustmentPct: result.next,
      impliedAdjustmentPct: Number(result.implied.toFixed(1)),
      baseAdjustmentPct: activeVehicle.consumptionAdjustmentPct,
      capacityKwh: activeVehicle.batteryUsableKwh,
      vehicleId: activeVehicle.id,
      tripId: plan.computedAt,
      measuredKwh: result.measured,
      errorPct: result.errorPct,
    };
    const nextHist = [entry, ...calibrationHistory].slice(0, 30);
    setCalibrationHistory(nextHist);
    saveCalibrationHistory(nextHist);
  };

  const handleSaveStationNote = (note: StationNote | null, stationId: string) => {
    const next = note
      ? [note, ...stationNotes.filter((n) => n.stationId !== stationId)].slice(0, 100)
      : stationNotes.filter((n) => n.stationId !== stationId);
    setStationNotes(next);
    saveStationNotes(next);
    if (!note) {
      setProfileDeletions((prev) => recordProfileDeletion(prev, 'stationNotes', stationId));
    }
  };

  const handleAllowCharger = (stationId: string) => {
    const note = stationNotes.find((n) => n.stationId === stationId);
    if (note) handleSaveStationNote(allowStation(note), stationId);
    // Marking a charger also excludes it from the current trip.
    setExcludedChargerIds((prev) => prev.filter((id) => id !== stationId));
  };

  const handleSendActiveRouteToCar = async (): Promise<CarHandoffResult> => {
    if (!plan) {
      return {
        status: 'error',
        error: localized('Keine aktive Route vorhanden.', 'No active route.'),
      };
    }
    if (stale) {
      return {
        status: 'error',
        error: localized(
          'Route ist veraltet — bitte zuerst neu berechnen.',
          'Route is outdated — please recalculate first.',
        ),
      };
    }
    return sendActiveRouteApi(buildActiveCarRoute(plan, tripOptions));
  };

  return {
    updateVehicle,
    removeVehicle,
    resetVehicles,
    isCurrentPlanSaved,
    toggleSaveCurrentPlan,
    handleApplyCalibration,
    handleSaveStationNote,
    handleAllowCharger,
    handleSendActiveRouteToCar,
  };
}
