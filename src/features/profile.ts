import { useCallback, useEffect, useRef, useState } from 'react';
import {
  PROFILE_FIELDS,
  type ProfileField,
  type SyncedUserProfile,
  type TripOptions,
} from '../../shared/types';
import { fetchSyncedProfile, saveSyncedProfileApi, apiFetch } from '../lib/apiClient';
import { parseSharedRouteFromUrl } from '../lib/exportRoute';
import { preferencesOf, withPreferences } from '../lib/tripOptions';
import { mergeSegments } from '../../shared/segmentModel';
import {
  dedupeRecentPlaces,
  loadCalibrationHistory,
  loadFavorites,
  loadHomePlace,
  loadProfileChangedFields,
  loadProfileDirty,
  loadProfileRevision,
  loadProfileUpdatedAt,
  loadSavedPlans,
  loadTripOptions,
  loadWorkPlace,
  saveActiveVehicleId,
  saveCalibrationHistory,
  saveDrivenSegments,
  saveFavorites,
  saveHomePlace,
  saveProfileChangedFields,
  saveProfileDeletions,
  saveProfileDirty,
  saveProfileRevision,
  saveProfileUpdatedAt,
  saveRecentPlaces,
  saveSavedPlans,
  saveStationNotes,
  saveTripOptions,
  saveVehicles,
  saveWorkPlace,
} from '../lib/storage';
import { toSelectedPlace } from '../lib/places';
import { getPlannerStore, type PlannerState } from '../state/planner';
import type { usePlanning } from './planning';

export function useProfileSync(runPlan: ReturnType<typeof usePlanning>['runPlan']) {
  const uploadRef = useRef<(() => Promise<void>) | null>(null);
  const [startupOrigin] = useState(() => getPlannerStore().getState().origin);

  useEffect(() => {
    const controller = new AbortController();
    const store = getPlannerStore();
    const {
      setCloudSyncStatus,
      setCloudSyncError,
      setOrigin,
      setDestination,
      setWaypoints,
      setOptions,
      setServerTomTomActive,
      setServerEControlActive,
      setServerOcmActive,
    } = store.getState();
    let hydrated = false;
    let applyingRemote = false;
    let dirty = loadProfileDirty();
    let changedFields = loadProfileChangedFields();
    let inFlightEdits: Set<ProfileField> | null = null;
    let uploadAgain = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    function applyRemote(remote: SyncedUserProfile, allowOriginUpdate: boolean) {
      applyingRemote = true;
      try {
        applyRemoteProfile(remote, allowOriginUpdate);
      } finally {
        applyingRemote = false;
      }
    }

    async function uploadProfile() {
      if (!hydrated) return;
      if (inFlightEdits) {
        uploadAgain = true;
        return;
      }
      clearTimeout(timer);
      inFlightEdits = new Set();
      setCloudSyncStatus('saving');
      setCloudSyncError(null);
      const state = store.getState();
      const payload: SyncedUserProfile = {
        vehicles: state.vehicles,
        activeVehicleId: state.activeVehicleId,
        options: preferencesOf(state.options),
        homePlace: state.homePlace,
        workPlace: state.workPlace,
        favorites: state.favorites,
        recentPlaces: state.recentPlaces,
        savedPlans: state.savedPlans,
        calibrationHistory: state.calibrationHistory,
        drivenSegments: state.drivenSegments,
        stationNotes: state.stationNotes,
        deleted: state.profileDeletions,
        updatedAt: new Date().toISOString(),
        baseRevision: loadProfileRevision(),
        ...(changedFields !== null && { changedFields }),
      };
      const res = await saveSyncedProfileApi(payload, { signal: controller.signal });
      if (controller.signal.aborted) return;
      if (res.status === 'synced') {
        // Retain edits made after this request started. The next upload still merges them
        // against the server state using the last revision this browser has applied.
        const clean = !profileChanged(store.getState(), state);
        changedFields = clean ? [] : [...inFlightEdits];
        dirty = !clean;
        if (clean) applyRemote(res.profile, false);
        saveProfileChangedFields(changedFields);
        saveProfileDirty(dirty);
        setCloudSyncStatus(clean ? 'synced' : 'pending');
      } else if (res.status === 'local_only') {
        setCloudSyncStatus('local');
      } else {
        setCloudSyncError(res.error);
        setCloudSyncStatus('error');
      }
      inFlightEdits = null;
      if (uploadAgain) {
        uploadAgain = false;
        void uploadProfile();
      }
    }
    uploadRef.current = uploadProfile;

    apiFetch('/api/health', { signal: controller.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (
          data: {
            serverTomTomConfigured?: boolean;
            serverEControlConfigured?: boolean;
            serverOcmConfigured?: boolean;
          } | null,
        ) => {
          if (data?.serverTomTomConfigured) setServerTomTomActive(true);
          if (data?.serverEControlConfigured) setServerEControlActive(true);
          if (data?.serverOcmConfigured) setServerOcmActive(true);
        },
      )
      .catch(() => {});

    // Check if opened via shared route link (?o=...&d=...)
    const shared = parseSharedRouteFromUrl(window.location.search);
    if (shared) {
      setOrigin(shared.origin);
      setDestination(shared.destination);
      setWaypoints(shared.waypoints);
      const loaded = loadTripOptions();
      const bikeRackMounted = shared.bikeRackMounted ?? loaded.bikeRackMounted;
      const nextOpts: TripOptions = {
        ...loaded,
        roundTrip: Boolean(shared.roundTrip),
        startSocPct: shared.startSocPct ?? loaded.startSocPct,
        bikeRackMounted,
        cargoMode: shared.bikeRackMounted
          ? 'bike_rack'
          : shared.bikeRackMounted === false && loaded.cargoMode === 'bike_rack'
            ? 'none'
            : loaded.cargoMode,
        departureTimeIso: shared.departureTimeIso ?? loaded.departureTimeIso,
      };
      setOptions(nextOpts);
      saveTripOptions(nextOpts);
      runPlan({
        origin: shared.origin,
        destination: shared.destination,
        waypoints: shared.waypoints,
        options: nextOpts,
      });
    }

    // Zustand delivers edits immediately, even when React has not rendered again and
    // the initial GET is still outstanding. Applying a server response is not a local edit.
    const unsubscribe = store.subscribe((state, previous) => {
      if (applyingRemote) return;
      if (state.options !== previous.options) saveTripOptions(state.options);
      if (!profileChanged(state, previous)) return;
      const fields = PROFILE_FIELDS.filter((field) => profileFieldChanged(state, previous, field));
      fields.forEach((field) => inFlightEdits?.add(field));
      if (changedFields !== null || dirty !== true) {
        changedFields = [...new Set([...(changedFields ?? []), ...fields])];
        saveProfileChangedFields(changedFields);
      }
      dirty = true;
      saveProfileDirty(true);
      if (hydrated) {
        setCloudSyncStatus('pending');
        clearTimeout(timer);
        timer = setTimeout(() => void uploadProfile(), 1200);
      }
    });

    void fetchSyncedProfile({ signal: controller.signal }).then((res) => {
      if (controller.signal.aborted) return;
      hydrated = true;
      if (res.status === 'error') {
        setCloudSyncStatus('error');
        setCloudSyncError(res.error);
      } else {
        const remote = res.profile;
        if (remote && Array.isArray(remote.vehicles)) {
          if (dirty === null && !shouldApplyLegacy(remote)) {
            dirty = true;
            saveProfileDirty(true);
          }
          if (dirty !== true) {
            applyRemote(remote, store.getState().origin === startupOrigin);
            dirty = false;
            changedFields = [];
            saveProfileChangedFields(changedFields);
            saveProfileDirty(dirty);
          }
        }
        setCloudSyncError(null);
        setCloudSyncStatus(res.kvEnabled ? 'synced' : 'local');
      }
      if (dirty === true) void uploadProfile();
    });

    return () => {
      controller.abort();
      unsubscribe();
      clearTimeout(timer);
      uploadRef.current = null;
    };
    // Startup only: shared-link import, health check and first profile hydration run once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const retryProfileSync = useCallback(async () => uploadRef.current?.(), []);
  return { retryProfileSync };
}

function applyRemoteProfile(remote: SyncedUserProfile, allowOriginUpdate: boolean) {
  const state = getPlannerStore().getState();
  if (remote.vehicles.length > 0) {
    state.setVehicles(remote.vehicles);
    saveVehicles(remote.vehicles);
  }
  if (remote.activeVehicleId) {
    state.setActiveVehicleId(remote.activeVehicleId);
    saveActiveVehicleId(remote.activeVehicleId);
  }
  if (remote.options) {
    const options = withPreferences(state.options, remote.options);
    state.setOptions(options);
    saveTripOptions(options);
  }
  if (remote.homePlace !== undefined) {
    state.setHomePlace(remote.homePlace);
    saveHomePlace(remote.homePlace);
    if (remote.homePlace && allowOriginUpdate) state.setOrigin(toSelectedPlace(remote.homePlace));
  }
  if (remote.workPlace !== undefined) {
    state.setWorkPlace(remote.workPlace);
    saveWorkPlace(remote.workPlace);
  }
  if (Array.isArray(remote.favorites)) {
    state.setFavorites(remote.favorites);
    saveFavorites(remote.favorites);
  }
  if (Array.isArray(remote.recentPlaces)) {
    state.setRecentPlaces(dedupeRecentPlaces(remote.recentPlaces));
    saveRecentPlaces(remote.recentPlaces);
  }
  if (Array.isArray(remote.savedPlans)) {
    state.setSavedPlans(remote.savedPlans);
    saveSavedPlans(remote.savedPlans);
  }
  if (Array.isArray(remote.calibrationHistory)) {
    state.setCalibrationHistory(remote.calibrationHistory);
    saveCalibrationHistory(remote.calibrationHistory);
  }
  if (Array.isArray(remote.drivenSegments)) {
    const merged = mergeSegments(state.drivenSegments, remote.drivenSegments);
    state.setDrivenSegments(merged);
    saveDrivenSegments(merged);
  }
  if (Array.isArray(remote.stationNotes)) {
    state.setStationNotes(remote.stationNotes);
    saveStationNotes(remote.stationNotes);
  }
  const deletions = remote.deleted ?? {};
  state.setProfileDeletions(deletions);
  saveProfileDeletions(deletions);
  if (remote.updatedAt) saveProfileUpdatedAt(remote.updatedAt);
  saveProfileRevision(remote.revision);
}

function profileFieldChanged(state: PlannerState, previous: PlannerState, field: ProfileField) {
  if (state[field] === previous[field]) return false;
  return (
    field !== 'options' ||
    JSON.stringify(preferencesOf(state.options)) !== JSON.stringify(preferencesOf(previous.options))
  );
}

function profileChanged(state: PlannerState, previous: PlannerState) {
  return (
    PROFILE_FIELDS.some((field) => profileFieldChanged(state, previous, field)) ||
    state.favorites !== previous.favorites ||
    state.recentPlaces !== previous.recentPlaces ||
    state.savedPlans !== previous.savedPlans ||
    state.calibrationHistory !== previous.calibrationHistory ||
    state.drivenSegments !== previous.drivenSegments ||
    state.stationNotes !== previous.stationNotes ||
    state.profileDeletions !== previous.profileDeletions
  );
}

/** Installs from before the dirty flag: keep the previous timestamp heuristic once. */
function shouldApplyLegacy(remote: SyncedUserProfile): boolean {
  const localUpdatedMs = Date.parse(loadProfileUpdatedAt() || '0') || 0;
  const remoteUpdatedMs = Date.parse(remote.updatedAt || '0') || 0;
  const localHasData = Boolean(
    loadHomePlace() ||
    loadWorkPlace() ||
    loadFavorites().length > 0 ||
    loadCalibrationHistory().length > 0 ||
    loadSavedPlans().length > 0,
  );
  return remoteUpdatedMs >= localUpdatedMs || !localHasData;
}
