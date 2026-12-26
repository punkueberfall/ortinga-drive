import { useMemo } from 'react';
import { bandCalibration, matchingHistory, planningVehicle } from '../../shared/calibration';
import { ChevronLeft, Heart, Home, Loader2, SlidersHorizontal } from 'lucide-react';
import { TripSummary } from '../components/TripSummary';
import { useI18n } from '../lib/i18n';
import { serverText } from '../lib/serverTexts';
import { useFields } from '../state/planner';
import { type Planner } from '../features/usePlanner';

export function ResultPanel({
  planner,
}: {
  planner: Pick<
    Planner,
    | 'activeVehicle'
    | 'plan'
    | 'planning'
    | 'adjustment'
    | 'cancel'
    | 'error'
    | 'stale'
    | 'status'
    | 'tripOptions'
    | 'runPlan'
    | 'handleExcludeCharger'
    | 'handleSetStopTarget'
    | 'handleSwapCharger'
    | 'handleSelectAlternative'
    | 'isCurrentPlanSaved'
    | 'toggleSaveCurrentPlan'
    | 'handleApplyCalibration'
    | 'handleSaveStationNote'
    | 'handleSendActiveRouteToCar'
    | 'openOptions'
    | 'activeAvoidCount'
  >;
}) {
  const { t } = useI18n();
  const {
    options,
    setOptions,
    tomtomKey,
    econtrolKey,
    calibrationHistory,
    drivenSegments,
    stationNotes,
    setCardView,
    setFocusDestInput,
    reviewTrip,
    setReviewTrip,
    setPanelOpen,
    liveSocReading,
    lockedChargerTargets,
  } = useFields(
    'options',
    'setOptions',
    'tomtomKey',
    'econtrolKey',
    'calibrationHistory',
    'drivenSegments',
    'stationNotes',
    'setCardView',
    'setFocusDestInput',
    'reviewTrip',
    'setReviewTrip',
    'setPanelOpen',
    'liveSocReading',
    'lockedChargerTargets',
  );
  const {
    activeVehicle,
    plan,
    planning,
    adjustment,
    cancel,
    error,
    stale,
    status,
    tripOptions,
    runPlan,
    handleExcludeCharger,
    handleSetStopTarget,
    handleSwapCharger,
    handleSelectAlternative,
    isCurrentPlanSaved,
    toggleSaveCurrentPlan,
    handleApplyCalibration,
    handleSaveStationNote,
    handleSendActiveRouteToCar,
    openOptions,
    activeAvoidCount,
  } = planner;
  const learning = useMemo(
    () =>
      planningVehicle(
        calibrationHistory,
        drivenSegments,
        activeVehicle,
        options.bikeRackMounted,
        options.cargoMode,
      ),
    [calibrationHistory, drivenSegments, activeVehicle, options.bikeRackMounted, options.cargoMode],
  );
  const tripCalibration = useMemo(
    () =>
      plan
        ? {
            ...bandCalibration(
              plan,
              calibrationHistory,
              activeVehicle,
              options.bikeRackMounted,
              learning.vehicle,
              options.cargoMode,
            ),
            learned: learning.fit,
          }
        : undefined,
    [
      plan,
      calibrationHistory,
      activeVehicle,
      options.bikeRackMounted,
      learning.vehicle,
      learning.fit,
      options.cargoMode,
    ],
  );
  const filteredCalibrationHistory = useMemo(
    () =>
      matchingHistory(
        calibrationHistory,
        activeVehicle,
        options.bikeRackMounted,
        options.cargoMode,
      ),
    [calibrationHistory, activeVehicle, options.bikeRackMounted, options.cargoMode],
  );
  if (!plan) return null;
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          aria-label={t('Zur Startseite', 'Back to start')}
          className="grid size-10 shrink-0 place-items-center rounded-full bg-card"
          onClick={() => {
            cancel();
            setReviewTrip(false);
            setCardView('home');
          }}
        >
          <Home size={18} />
        </button>
        <button
          type="button"
          onClick={() => {
            setFocusDestInput(false);
            setCardView('destinations');
          }}
          className="min-w-0 flex-1 truncate rounded-full bg-card px-3.5 py-2 text-center text-xs font-bold text-white hover:bg-card-hover transition cursor-pointer"
          title={t('Start/Ziel ändern', 'Change start/destination')}
        >
          {serverText(plan.origin.label.split(',')[0])} {plan.roundTrip ? '↔' : '→'}{' '}
          {serverText(plan.destination.label.split(',')[0])}
        </button>

        <button
          type="button"
          disabled={planning || stale || Boolean(error)}
          onClick={toggleSaveCurrentPlan}
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition cursor-pointer ${
            isCurrentPlanSaved
              ? 'bg-rose-500/20 text-rose-400'
              : 'bg-card-hover text-slate-200 hover:bg-raised'
          }`}
          title={
            isCurrentPlanSaved
              ? t('Aus Gespeicherten entfernen', 'Remove from saved')
              : t('Route speichern', 'Save route')
          }
          aria-label={t('Route als Favorit speichern', 'Save route as favorite')}
        >
          <Heart
            aria-hidden="true"
            className={`h-4 w-4 ${isCurrentPlanSaved ? 'fill-rose-400' : ''}`}
          />
        </button>

        <button
          type="button"
          onClick={() => openOptions('routing')}
          aria-label={t('Routing- & Ladeoptionen anpassen', 'Adjust routing & charging options')}
          className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-card-hover text-white hover:bg-raised transition cursor-pointer"
          title={t('Routing- & Ladeoptionen anpassen', 'Adjust routing & charging options')}
        >
          <SlidersHorizontal aria-hidden="true" className="h-4 w-4" />
          {activeAvoidCount > 0 && (
            <span className="absolute -right-0.5 -top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-brand-fill text-[10px] font-extrabold text-on-brand-fill">
              {activeAvoidCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setPanelOpen(false)}
          aria-label={t('Seitenleiste einklappen', 'Collapse side panel')}
          className="hidden lg:flex h-9 w-7 shrink-0 items-center justify-center rounded-full text-slate-400 hover:bg-card hover:text-white cursor-pointer"
          title={t('Seitenleiste einklappen', 'Collapse side panel')}
        >
          <ChevronLeft aria-hidden="true" className="h-4 w-4" />
        </button>
      </div>

      {planning && (
        <div className="flex items-center justify-center gap-2 rounded-2xl bg-card py-2.5 text-xs font-semibold text-brand">
          <Loader2 className="h-4 w-4 animate-spin" />
          {t(
            'Aktualisiere Route, Wetter & Ladestopps…',
            'Updating route, weather & charging stops…',
          )}
        </div>
      )}

      <TripSummary
        status={status}
        outdated={stale || planning || Boolean(error)}
        onAdjust={() => openOptions('charging')}
        onRetry={() => runPlan()}
        plan={plan}
        minChargerSoc={tripOptions.minChargerArrivalSocPct}
        currentCalibrationPct={adjustment}
        calibration={tripCalibration}
        capacity={activeVehicle.batteryUsableKwh}
        reviewTrip={reviewTrip}
        destinationReserve={tripOptions.minDestinationSocPct}
        calibrationHistory={filteredCalibrationHistory}
        stationNotes={stationNotes}
        reading={liveSocReading}
        bikeRackMounted={options.bikeRackMounted}
        departureTimeIso={options.departureTimeIso}
        homeElectricityPriceEurPerKwh={options.homeElectricityPriceEurPerKwh}
        lockedChargerTargets={lockedChargerTargets}
        tomtomKey={tomtomKey}
        econtrolKey={econtrolKey}
        onSwapCharger={handleSwapCharger}
        onExcludeCharger={handleExcludeCharger}
        onSetStopTarget={handleSetStopTarget}
        onSelectAlternative={handleSelectAlternative}
        maxHighwaySpeedKmh={options.maxHighwaySpeedKmh}
        onSelectSpeed={(speed) => {
          const next = { ...options, maxHighwaySpeedKmh: speed };
          setOptions(next);
          void runPlan({ options: next });
        }}
        onStartLiveDrive={() => {
          if (stale || planning || error) return;
          setReviewTrip(false);
          setCardView('drive');
        }}
        onSendToCar={handleSendActiveRouteToCar}
        onSaveStationNote={handleSaveStationNote}
        onApplyCalibration={handleApplyCalibration}
      />
    </>
  );
}
