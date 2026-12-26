import { lazy, Suspense } from 'react';
import { buildActiveCarRoute } from '../../shared/activeRoute';
import { itinerary } from '../../shared/journey';
import { sendActiveRouteApi } from '../lib/apiClient';
import { localized } from '../lib/i18n';
import { useFields } from '../state/planner';

const LiveDriveOverlay = lazy(() =>
  import('../components/LiveDriveOverlay').then((m) => ({ default: m.LiveDriveOverlay })),
);
import { effectiveOptions } from '../lib/tripOptions';
import { useWakeLock } from '../lib/useWakeLock';
import { endTripLog, takeTripSegments } from '../lib/tripRecorder';
import { intervalModel, mergeSegments } from '../../shared/segmentModel';
import { saveDrivenSegments } from '../lib/storage';
import { type Planner } from '../features/usePlanner';

export function DrivePanel({
  planner,
}: {
  planner: Pick<
    Planner,
    'plan' | 'planning' | 'cancel' | 'runPlan' | 'handleFetchLiveSoc' | 'activeVehicle'
  >;
}) {
  // The panel is mounted only in drive mode: keep the screen on for navigation.
  useWakeLock(true);
  const {
    options,
    setOptions,
    tomtomKey,
    liveSocConfig,
    setLiveGpsPos,
    setOrigin,
    setDestination,
    setWaypoints,
    setCardView,
    setReviewTrip,
    lockedChargerIds,
    setLockedChargerIds,
    lockedChargerTargets,
    setLockedChargerTargets,
    excludedChargerIds,
    setExcludedChargerIds,
    liveSocReading,
    drivenSegments,
    setDrivenSegments,
  } = useFields(
    'options',
    'setOptions',
    'tomtomKey',
    'liveSocConfig',
    'setLiveGpsPos',
    'setOrigin',
    'setDestination',
    'setWaypoints',
    'setCardView',
    'setReviewTrip',
    'lockedChargerIds',
    'setLockedChargerIds',
    'lockedChargerTargets',
    'setLockedChargerTargets',
    'excludedChargerIds',
    'setExcludedChargerIds',
    'liveSocReading',
    'drivenSegments',
    'setDrivenSegments',
  );
  const { plan, planning, cancel, runPlan, handleFetchLiveSoc, activeVehicle } = planner;
  if (!plan) return null;
  const end = plan.roundTrip ? plan.origin : plan.destination;
  return (
    <Suspense
      fallback={
        <div role="status" className="rounded-2xl bg-card p-4 text-center text-sm text-slate-300">
          {localized('Lade Fahrmodus …', 'Loading drive mode …')}
        </div>
      }
    >
      <LiveDriveOverlay
        plan={plan}
        tomtomKey={tomtomKey}
        liveSocReading={liveSocReading}
        connected={liveSocConfig.provider !== 'none'}
        pending={planning}
        onRefreshLiveSoc={handleFetchLiveSoc}
        vehicle={{
          vehicleId: activeVehicle.id,
          capacityKwh: activeVehicle.batteryUsableKwh,
          bikeRackMounted: options.bikeRackMounted,
          cargoMode: options.cargoMode ?? (options.bikeRackMounted ? 'bike_rack' : 'none'),
        }}
        vehicleProfile={activeVehicle}
        tripOptions={effectiveOptions(options, end)}
        excludedChargerIds={excludedChargerIds}
        model={(prev, next) => intervalModel(prev, next, plan, activeVehicle, options)}
        onGpsUpdate={setLiveGpsPos}
        onReplanFromHere={async (pos, currentSocPct, km, { lock, exclude } = {}) => {
          const nextOrigin = { label: 'Aktuelle Position', lat: pos.lat, lng: pos.lng };
          const nextOpts = {
            ...options,
            roundTrip: false,
            departureTimeIso: undefined,
            startSocPct: currentSocPct,
            liveBatteryTempC:
              typeof liveSocReading?.batteryTempC === 'number'
                ? liveSocReading.batteryTempC
                : options.liveBatteryTempC,
          };
          const remaining = itinerary(plan)
            .filter((v) => v.stopIndex < 0 && v.km > km)
            .map((v) => v.place);
          const locked = lockedChargerIds.filter(
            (id) =>
              id !== exclude &&
              plan.chargingStops.some((s) => s.station.id === id && s.distanceFromStartKm > km),
          );
          const excluded = excludedChargerIds.filter((id) => id !== lock);
          if (lock && !locked.includes(lock)) locked.push(lock);
          if (exclude && !excluded.includes(exclude)) excluded.push(exclude);
          const nextTargets = Object.fromEntries(
            Object.entries(lockedChargerTargets).filter(([id]) => locked.includes(id)),
          );
          setExcludedChargerIds(excluded);
          setOrigin(nextOrigin);
          setDestination(end);
          setOptions(nextOpts);
          setWaypoints(remaining);
          setLockedChargerIds(locked);
          setLockedChargerTargets(nextTargets);
          const updated = await runPlan({
            origin: nextOrigin,
            destination: end,
            waypoints: remaining,
            options: nextOpts,
            locked,
            lockedTargets: nextTargets,
            excluded,
            stayInDrive: true,
          });
          if (updated) {
            void sendActiveRouteApi(buildActiveCarRoute(updated, effectiveOptions(nextOpts, end)));
          }
          return updated;
        }}
        onClose={() => {
          endTripLog();
          const segments = takeTripSegments();
          if (segments.length) {
            const next = mergeSegments(drivenSegments, segments);
            setDrivenSegments(next);
            saveDrivenSegments(next);
          }
          cancel();
          setReviewTrip(true);
          setLiveGpsPos(null);
          setCardView('result');
        }}
      />
    </Suspense>
  );
}
