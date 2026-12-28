import {
  AlertTriangle,
  BatteryCharging,
  CheckCircle2,
  Coffee,
  ExternalLink,
  Flame,
  Gauge,
  LocateFixed,
  Navigation,
  Radio,
  RefreshCw,
  SkipForward,
  Sparkles,
  Thermometer,
  X,
  Zap,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  backupChargers,
  breakCharger,
  chargersOnRoute,
  comparisonKm,
  estimateSoc,
  evaluateDynamicReplan,
  evaluateLiveChargingSession,
  projectArrivalSocPct,
  skippedStop,
  SWAP_RANGE_KM,
  upcomingChargers,
  type DynamicReplanDecision,
  type ManualSoc,
} from '../../shared/dynamicDrive';
import { itinerary } from '../../shared/journey';
import { expectedSoc, freshReading } from '../../shared/tracking';
import { useDrive } from '../lib/useDrive';
import { useTripRecorder, type RecorderVehicle } from '../lib/tripRecorder';
import type { TripSample } from '../../shared/tripLog';
import type {
  ChargerAvailability,
  ChargerStation,
  LiveSocReading,
  RoutePlanResponse,
  TripOptions,
  VehicleProfile,
} from '../../shared/types';
import { buildGoogleMapsUrl } from '../lib/exportRoute';
import { apiFetch, readJson } from '../lib/apiClient';
import { availabilityInfo } from '../lib/availability';
import { localeTag, useI18n } from '../lib/i18n';
import { serverText } from '../lib/serverTexts';

/** Charger to add to and to leave out of the new plan. */
interface ChargerChange {
  lock?: string;
  exclude?: string;
}

/** Live occupancy of one charger, null when nobody reports it. */
async function fetchAvailability(
  station: ChargerStation,
  tomtomKey: string | undefined,
  signal: AbortSignal,
): Promise<ChargerAvailability | null> {
  const res = await apiFetch('/api/chargers/availability', {
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      availabilityId: station.availabilityId,
      lat: station.lat,
      lng: station.lng,
      operator: station.operator,
      tomtomApiKey: tomtomKey || undefined,
    }),
  });
  const data = await readJson<{ ok: boolean; availability?: ChargerAvailability | null }>(res);
  return (data.ok && data.availability) || null;
}

/** Backups whose occupancy is checked every minute; each one is a request to the provider. */
const CHECKED_BACKUPS = 5;

type AutoReplan = Extract<DynamicReplanDecision, { action: 'auto_replan' }>;

interface LiveDriveOverlayProps {
  plan: RoutePlanResponse;
  tomtomKey?: string;
  liveSocReading: LiveSocReading | null;
  onRefreshLiveSoc: () => Promise<void>;
  onGpsUpdate: (pos: { lat: number; lng: number } | null) => void;
  /** Resolves to the new plan, null when planning failed, undefined when it was superseded. */
  onReplanFromHere: (
    pos: { lat: number; lng: number },
    currentSocPct: number,
    km: number,
    change?: ChargerChange & { manual?: boolean },
  ) => Promise<RoutePlanResponse | null | undefined>;
  /** Chargers the driver ruled out for this trip. */
  excludedChargerIds: string[];
  connected: boolean;
  pending: boolean;
  /** Car the drive is recorded for (shared/tripLog.ts). */
  vehicle: RecorderVehicle;
  /** Full vehicle profile for live charging-curve countdown. */
  vehicleProfile: VehicleProfile;
  /** Current trip options (reserve floors, max charge limit, preconditioning). */
  tripOptions: TripOptions;
  /** Model energy for a recorded stretch (shared/segmentModel.ts intervalModel). */
  model?: (prev: TripSample, next: TripSample) => TripSample['e'];
  onClose: () => void;
}

export function LiveDriveOverlay({
  plan,
  tomtomKey,
  liveSocReading,
  onRefreshLiveSoc,
  onGpsUpdate,
  onReplanFromHere,
  connected,
  pending,
  vehicle,
  vehicleProfile,
  tripOptions,
  excludedChargerIds,
  model,
  onClose,
}: LiveDriveOverlayProps) {
  const { t } = useI18n();
  const {
    gpsPos,
    gpsError,
    km: currentRouteKm,
    expected: onRoadExpected,
    offRoute,
    offRouteKm,
    now,
  } = useDrive(plan, onGpsUpdate);
  const reading = freshReading(liveSocReading, now);
  const recorder = useTripRecorder({
    plan,
    vehicle,
    fix: gpsPos ?? null,
    km: currentRouteKm,
    offRoute,
    reading,
    model,
  });
  const actualSoc = reading?.socPct;
  const [manualText, setManualText] = useState('');
  const [manual, setManual] = useState<ManualSoc>();
  // A new plan starts with the level it was given, so an older entry must not shift it again.
  useEffect(() => setManual(undefined), [plan]);
  const commitManual = () => {
    if (!/^\d{1,3}$/.test(manualText) || Number(manualText) > 100) return;
    setManual({ socPct: Number(manualText), km: currentRouteKm });
    recorder.recordSoc(Number(manualText));
    setManualText('');
  };
  const estimatedSoc = estimateSoc(plan, currentRouteKm, offRouteKm, manual);
  /** Best known level for a new plan: measured, else typed in and aged, else as planned. */
  const currentSoc = actualSoc ?? estimatedSoc;
  /** Level that may differ from the plan; without reading or entry there is nothing to compare. */
  const knownSoc = actualSoc ?? (manual ? estimatedSoc : undefined);
  const atKm = comparisonKm(plan, currentRouteKm, knownSoc);
  const expected = onRoadExpected !== undefined ? expectedSoc(plan.profile, atKm) : undefined;
  const [availability, setAvailability] = useState<{ id: string; data: ChargerAvailability }>();
  const [checkingAvail, setCheckingAvail] = useState(false);
  const [availabilityError, setAvailabilityError] = useState(false);
  const [autoDynamic, setAutoDynamic] = useState(true);
  const [dynamicBanner, setDynamicBanner] = useState<{
    decision: AutoReplan;
    failed: boolean;
    at: string;
  } | null>(null);
  const lastAutoReplanMsRef = useRef(0);
  const readyVibratedRef = useRef<string | null>(null);
  const end = plan.roundTrip ? plan.origin : plan.destination;
  const visits = itinerary(plan).filter((v) => v.km > currentRouteKm);
  const remaining = gpsPos
    ? {
        ...plan,
        origin: { lat: gpsPos.lat, lng: gpsPos.lng, label: 'GPS' },
        destination: end,
        roundTrip: false,
        waypoints: visits.map((v) => v.place),
        chargingStops: [],
      }
    : plan;
  const remainingKm = Math.max(0, plan.summary.totalDistanceKm - currentRouteKm);
  const nextStop =
    plan.chargingStops.find(
      (s) => s.distanceFromStartKm > (atKm > currentRouteKm ? atKm : currentRouteKm - 1),
    ) ?? null;
  const kmToNextStop = nextStop ? Math.max(0, nextStop.distanceFromStartKm - currentRouteKm) : null;

  const socDelta =
    knownSoc !== undefined && expected !== undefined ? Math.round(knownSoc - expected) : null;
  const stationId = nextStop?.station.id;
  const currentAvail =
    !availabilityError && availability && availability.id === stationId
      ? availabilityInfo(availability.data, now)
      : null;
  const arrived = expected !== undefined && remainingKm < 0.25 && (gpsPos?.speedKmh ?? 0) < 5;
  const canReplan = gpsPos && currentSoc !== undefined && !pending;
  const replan = (change?: ChargerChange, socPct = currentSoc) => {
    if (gpsPos && socPct !== undefined && !pending) {
      setDynamicBanner(null);
      void onReplanFromHere(
        { lat: gpsPos.lat, lng: gpsPos.lng },
        Math.round(socPct),
        currentRouteKm,
        { ...change, manual: true },
      );
    }
  };
  const routeChargers = useMemo(() => chargersOnRoute(plan), [plan]);
  const ahead = upcomingChargers(
    plan,
    routeChargers,
    currentRouteKm,
    socDelta ?? 0,
    excludedChargerIds,
  );
  const wanted = ahead.filter(
    ({ station }) => tripOptions.networkPreferences[station.networkId ?? ''] !== 'avoid',
  );
  const nextBreak = breakCharger(wanted, tripOptions.minChargerArrivalSocPct);
  const skipped = skippedStop(plan, currentRouteKm, actualSoc);
  // Without a reading only the driver knows whether the last planned stop was used.
  const passedStop =
    actualSoc === undefined
      ? plan.chargingStops.find(
          (s) =>
            s.distanceFromStartKm < currentRouteKm - 1 &&
            s.distanceFromStartKm > currentRouteKm - 20 &&
            (!manual || comparisonKm(plan, manual.km, manual.socPct) < s.distanceFromStartKm),
        )
      : undefined;
  const liveText = (station: ChargerStation) => {
    const info = availabilityInfo(station.availability, now);
    return info && ` · ${info.text} (${info.detail})`;
  };
  const nextStopFull = Boolean(currentAvail?.full);
  const swapStop =
    nextStop &&
    nextStopFull &&
    kmToNextStop !== null &&
    kmToNextStop <= SWAP_RANGE_KM &&
    !pending &&
    !reading?.isCharging
      ? nextStop
      : null;
  // Waiting only helps where cars are charging, not where every stall is out of order.
  const outOfOrder = availability?.data.occupied === 0;
  const backups = swapStop
    ? backupChargers(plan, wanted, swapStop, currentRouteKm, socDelta ?? 0, {
        minArrivalSocPct: tripOptions.minChargerArrivalSocPct,
        maxDcPowerKw: vehicleProfile.maxDcPowerKw,
      }).slice(0, CHECKED_BACKUPS)
    : [];
  const [backupLive, setBackupLive] = useState<Record<string, ChargerAvailability | null>>({});
  const checkingBackups = backups.some((c) => backupLive[c.station.id] === undefined);
  const offers = backups
    .filter((c) => backupLive[c.station.id] !== undefined)
    .map((c) => ({ ...c, live: availabilityInfo(backupLive[c.station.id], now) }))
    .filter((c) => !c.live?.full)
    .sort((a, b) => Number(Boolean(b.live)) - Number(Boolean(a.live)))
    .slice(0, 3);
  const liveCharging = evaluateLiveChargingSession({
    reading,
    plan,
    currentRouteKm,
    vehicle: vehicleProfile,
    options: tripOptions,
  });
  const dynamicDecision = evaluateDynamicReplan({
    nowMs: now,
    lastReplanMs: lastAutoReplanMsRef.current,
    autoReplanEnabled: autoDynamic,
    pending,
    hasGps: Boolean(gpsPos),
    offRoute,
    remainingKm,
    actualSocPct: knownSoc,
    expectedSocPct: expected,
    skippedStopId: skipped?.station.id,
    isCharging: Boolean(reading?.isCharging),
    nextStop,
    kmToNextStop,
    nextStopFull,
    backup: offers[0]?.station,
    planArrivalSocPct: plan.summary.arrivalSocPct,
    hasPlannedStops: plan.chargingStops.length > 0,
    minChargerArrivalSocPct: tripOptions.minChargerArrivalSocPct,
    minDestinationSocPct: tripOptions.minDestinationSocPct,
  });
  const projectedNextStopArrivalSoc = nextStop
    ? Math.round(projectArrivalSocPct(nextStop.arrivalSocPct, knownSoc, expected))
    : null;
  const projectedDestArrivalSoc = Math.round(
    projectArrivalSocPct(plan.summary.arrivalSocPct, knownSoc, expected),
  );

  // Trigger seamless background auto-replan when dynamic thresholds fire (SoC drift / surplus / off-route)
  const replanRef = useRef(onReplanFromHere);
  replanRef.current = onReplanFromHere;
  useEffect(() => {
    if (dynamicDecision.action !== 'auto_replan' || !gpsPos || pending) return;
    if (currentSoc === undefined) return;

    lastAutoReplanMsRef.current = now;
    const change =
      dynamicDecision.reason === 'stop_skipped' ? { exclude: skipped?.station.id } : undefined;
    void replanRef
      .current({ lat: gpsPos.lat, lng: gpsPos.lng }, Math.round(currentSoc), currentRouteKm, change)
      .then((updated) => {
        if (updated === undefined) return;
        setDynamicBanner({
          decision: dynamicDecision,
          failed: updated === null,
          at: new Date().toLocaleTimeString(localeTag(), { hour: '2-digit', minute: '2-digit' }),
        });
      });
  }, [dynamicDecision, gpsPos, pending, currentSoc, skipped, now, currentRouteKm]);

  // Gentle haptic ping once when live charging reaches the target departure SoC
  useEffect(() => {
    if (!liveCharging?.readyToContinue) return;
    const key = `${liveCharging.stationName}:${liveCharging.targetSocPct}`;
    if (readyVibratedRef.current === key) return;
    readyVibratedRef.current = key;
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate([180, 90, 180]);
    }
  }, [liveCharging]);

  const availabilityRequest = useRef<AbortController | null>(null);
  const nextStation = useRef(nextStop?.station);
  nextStation.current = nextStop?.station;
  const checkNextStopAvailability = useCallback(async () => {
    const station = nextStation.current;
    if (!station || station.id !== stationId) return;
    availabilityRequest.current?.abort();
    const controller = new AbortController();
    availabilityRequest.current = controller;
    setAvailabilityError(false);
    setCheckingAvail(true);
    try {
      const data = await fetchAvailability(station, tomtomKey, controller.signal);
      if (controller.signal.aborted) return;
      if (data) setAvailability({ id: station.id, data });
      else setAvailabilityError(true);
    } catch {
      if (!controller.signal.aborted) setAvailabilityError(true);
    } finally {
      if (!controller.signal.aborted) setCheckingAvail(false);
    }
  }, [stationId, tomtomKey]);

  useEffect(() => {
    if (!connected) return;
    const poll = () => {
      void onRefreshLiveSoc().catch(() => {});
    };
    poll();
    const timer = setInterval(poll, 60000);
    return () => clearInterval(timer);
  }, [connected, onRefreshLiveSoc]);

  useEffect(() => {
    setAvailability(undefined);
    setCheckingAvail(false);
    setAvailabilityError(false);
    if (!stationId) return;
    void checkNextStopAvailability();
    const timer = setInterval(checkNextStopAvailability, 60000);
    return () => {
      clearInterval(timer);
      availabilityRequest.current?.abort();
    };
  }, [stationId, checkNextStopAvailability]);

  const backupStations = useRef<ChargerStation[]>([]);
  backupStations.current = backups.map((c) => c.station);
  const backupKey = backups
    .map((c) => c.station.id)
    .sort()
    .join();
  useEffect(() => {
    if (!backupKey) return;
    const controller = new AbortController();
    const check = async () => {
      // One after another: TomTom allows only a few requests per second.
      for (const station of backupStations.current) {
        const live = await fetchAvailability(station, tomtomKey, controller.signal).catch(
          () => null,
        );
        if (controller.signal.aborted) return;
        setBackupLive((prev) => ({ ...prev, [station.id]: live }));
      }
    };
    void check();
    const timer = setInterval(check, 60000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [backupKey, tomtomKey]);

  return (
    <div className="space-y-3">
      {/* Top Drive Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-brand-fill text-on-brand-fill">
            <Navigation className="h-4 w-4" />
          </span>
          <div>
            <div className="text-sm font-extrabold text-white">
              {t('Live-Fahrtmodus', 'Live Drive Mode')}
            </div>
            <div className="text-[11px] text-slate-400 truncate max-w-[230px]">
              {t('Ziel:', 'Dest:')} {serverText(end.label)}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setAutoDynamic((v) => !v)}
            className={`flex h-11 items-center gap-1 rounded-full px-3 text-xs font-bold transition cursor-pointer ${
              autoDynamic
                ? 'bg-brand-fill/20 text-brand border border-brand/35'
                : 'bg-card text-slate-400 border border-white/10'
            }`}
            title={t(
              'Automatische Hintergrund-Umplanung bei SoC-Abweichung oder Umweg',
              'Automatic background replanning on SoC drift or detour',
            )}
          >
            <Sparkles className="h-3.5 w-3.5" />
            {autoDynamic ? 'Auto' : t('Manuell', 'Manual')}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="flex h-11 items-center gap-1 rounded-full bg-rose-500/15 px-3.5 text-xs font-bold text-rose-300 hover:bg-rose-500/25 transition cursor-pointer"
          >
            <X className="h-4 w-4" /> {t('Beenden', 'End')}
          </button>
        </div>
      </div>

      {/* Live Charging Assistant (active whenever car reports isCharging = true) */}
      {liveCharging && (
        <div
          role="status"
          className={`rounded-2xl border p-3.5 space-y-2.5 ${
            liveCharging.readyToContinue
              ? 'border-emerald-400/60 bg-emerald-500/15'
              : 'border-amber-400/50 bg-amber-500/10'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-white">
              {liveCharging.readyToContinue ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-400" />
              ) : (
                <BatteryCharging className="h-4 w-4 animate-pulse text-amber-300" />
              )}
              <span>
                {liveCharging.readyToContinue
                  ? t('Genug geladen — Weiterfahren!', 'Ready to continue!')
                  : t('Live-Lade-Assistent', 'Live Charging Assistant')}
              </span>
            </div>
            {liveCharging.livePowerKw !== null && (
              <span className="rounded-full bg-slate-950/70 px-2.5 py-0.5 text-xs font-extrabold text-amber-300 num">
                {liveCharging.livePowerKw} kW
              </span>
            )}
          </div>
          <div className="text-xs text-slate-200 truncate">{liveCharging.stationName}</div>
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-950/80">
            <div
              className={`h-full rounded-full transition-all duration-500 ${
                liveCharging.readyToContinue ? 'bg-emerald-400' : 'bg-amber-400'
              }`}
              style={{ width: `${Math.max(6, liveCharging.progressPct)}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-xs font-bold num">
            <span className="text-white">
              {liveCharging.currentSocPct}% → {t('Ziel', 'Target')} {liveCharging.targetSocPct}%
            </span>
            <span className={liveCharging.readyToContinue ? 'text-emerald-300' : 'text-amber-200'}>
              {liveCharging.readyToContinue
                ? t('Ziel-SoC erreicht', 'Target SoC reached')
                : t(
                    `noch ~${liveCharging.estimatedRemainingMin} Min (+${liveCharging.remainingEnergyKwh} kWh)`,
                    `~${liveCharging.estimatedRemainingMin} min left (+${liveCharging.remainingEnergyKwh} kWh)`,
                  )}
            </span>
          </div>
          {liveCharging.slowCharger && (
            <div className="flex items-start gap-1.5 rounded-xl bg-amber-500/15 px-2.5 py-1.5 text-[11px] text-amber-200">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
              <span>
                {t(
                  `Säule lädt aktuell nur mit ${liveCharging.livePowerKw} kW (erwartet > 60 kW). Kalter Akku oder gedrosselte Säule.`,
                  `Charging at only ${liveCharging.livePowerKw} kW (expected > 60 kW). Cold battery or throttled station.`,
                )}
              </span>
            </div>
          )}
        </div>
      )}

      {/* Seamless Dynamic Replan Status Banner */}
      {(pending || dynamicBanner) && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-2xl border border-brand/30 bg-brand-fill/10 px-3 py-2 text-xs text-slate-100"
        >
          <div className="min-w-0">
            <div className="font-bold text-brand">
              {pending
                ? t(
                    'Aktualisiere Route & Ladestopps im Hintergrund…',
                    'Updating route & charging stops in the background…',
                  )
                : dynamicBanner?.failed
                  ? t(
                      `Umplanung fehlgeschlagen (${dynamicBanner.at})`,
                      `Replanning failed (${dynamicBanner.at})`,
                    )
                  : t(`Neu geplant (${dynamicBanner?.at})`, `Replanned (${dynamicBanner?.at})`)}
            </div>
            {!pending && dynamicBanner && (
              <div className="text-[11px] text-slate-300">
                {dynamicBanner.failed
                  ? t(
                      'Der alte Plan gilt weiter. Neuer Versuch in Kürze.',
                      'The old plan still applies. Trying again shortly.',
                    )
                  : replanReason(dynamicBanner.decision, t)}
              </div>
            )}
          </div>
          {!pending && (
            <button
              type="button"
              onClick={() => setDynamicBanner(null)}
              aria-label={t('Hinweis schließen', 'Dismiss notice')}
              className="shrink-0 text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}

      {/* The next charger reports 0 free stalls: offer others or advise to wait */}
      {swapStop && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-500/50 bg-rose-500/15 p-3 space-y-2 text-xs"
        >
          <div className="font-extrabold text-rose-200">
            {serverText(swapStop.station.name)}{' '}
            {outOfOrder ? t('ist außer Betrieb', 'is out of order') : t('ist voll', 'is full')}
          </div>
          <div className="text-rose-100/90">
            {offers.length > 0
              ? t('Stattdessen laden bei:', 'Charge here instead:')
              : checkingBackups
                ? t('Suche freie Lader in Reichweite …', 'Looking for free chargers in reach …')
                : outOfOrder
                  ? t(
                      'Kein freier Lader in Reichweite bekannt. Such früh nach einer anderen Lademöglichkeit, notfalls einer langsameren.',
                      'No free charger known in reach. Look early for another place to charge, a slower one if need be.',
                    )
                  : t(
                      'Kein freier Lader in Reichweite bekannt. Fahr hin und warte dort. Eine Warteschlange kann die App nicht sehen.',
                      'No free charger known in reach. Drive there and wait. The app cannot see a queue.',
                    )}
          </div>
          {offers.map(({ station, kmAhead, arrivalSocPct, live }) => (
            <button
              key={station.id}
              type="button"
              disabled={!canReplan}
              onClick={() => replan({ lock: station.id, exclude: swapStop.station.id })}
              className="min-h-11 w-full rounded-xl bg-inverse px-3 py-2 text-left text-on-inverse hover:bg-inverse-hover disabled:opacity-50 cursor-pointer"
            >
              <span className="block truncate text-sm font-extrabold">
                {serverText(station.name)}
              </span>
              <span className="block font-semibold num">
                {Math.round(kmAhead)} km · {t('Ankunft', 'arrive')} ≈{Math.round(arrivalSocPct)}% ·{' '}
                {station.maxPowerKw} kW ·{' '}
                {live ? live.text : t('Belegung unbekannt', 'occupancy unknown')}
              </span>
            </button>
          ))}
        </div>
      )}

      {/* Live Telemetry KPIs: Remaining Distance, Speed, Ist vs Soll SoC */}
      <div className="grid grid-cols-3 gap-2 num">
        <div className="rounded-2xl bg-card p-3">
          <div className="flex items-center gap-1 text-[10px] text-slate-400">
            <LocateFixed className="h-3 w-3 text-brand" /> {t('Reststrecke', 'Remaining')}
          </div>
          <div className="mt-1 text-lg font-extrabold text-white">{remainingKm.toFixed(0)} km</div>
          <div className="text-[10px] text-slate-400">
            {t('von', 'of')} {plan.summary.totalDistanceKm.toFixed(0)} km
          </div>
        </div>

        <div className="rounded-2xl bg-card p-3">
          <div className="flex items-center gap-1 text-[10px] text-slate-400">
            <Gauge className="h-3 w-3 text-sky-400" /> {t('Tempo', 'Speed')}
          </div>
          <div className="mt-1 text-lg font-extrabold text-white">
            {gpsPos?.speedKmh != null
              ? `${gpsPos.speedKmh} km/h`
              : reading?.speedKmh != null
                ? `${reading.speedKmh} km/h`
                : '—'}
          </div>
          <div className="text-[10px] text-slate-400">
            {gpsPos ? t('GPS aktiv', 'GPS active') : gpsError || t('Suche GPS…', 'Searching GPS…')}
          </div>
          <div
            className="text-[10px] text-slate-400"
            title={t('Fahrtaufzeichnung zum Lernen', 'Trip recording used for learning')}
          >
            {t('Aufzeichnung', 'Log')} · {recorder.samples} {t('Punkte', 'pts')},{' '}
            {recorder.readings} {t('Akkuwerte', 'SoC')}
          </div>
        </div>

        <div className="rounded-2xl bg-card p-3">
          <div className="flex items-center gap-1 text-[10px] text-slate-400">
            <BatteryCharging className="h-3 w-3 text-amber-400" />{' '}
            {t('Ist / Soll', 'Actual / Plan')}
          </div>
          <div className="mt-1 text-lg font-extrabold text-white">
            {typeof actualSoc === 'number'
              ? `${actualSoc}%`
              : knownSoc !== undefined
                ? `≈${Math.round(knownSoc)}%`
                : '—'}
          </div>
          <div
            className={`text-[10px] font-semibold ${
              socDelta === null
                ? 'text-slate-400'
                : socDelta >= 0
                  ? 'text-brand'
                  : socDelta <= -4
                    ? 'text-rose-300'
                    : 'text-amber-300'
            }`}
          >
            {socDelta === null
              ? expected === undefined
                ? t('Kein Vergleich', 'No baseline')
                : `${t('Soll', 'Plan')} ${Math.round(expected)}%`
              : `${socDelta >= 0 ? '+' : ''}${socDelta}% ${t('vs. Plan', 'vs. plan')}`}
          </div>
        </div>
      </div>

      {/* Live Battery Temperature (from WiCAN / CarConnectivity) */}
      {typeof reading?.batteryTempC === 'number' && (
        <div className="flex items-center justify-between rounded-xl bg-field px-3 py-2 text-xs text-slate-300 num">
          <span className="flex items-center gap-1.5">
            <Thermometer className="h-3.5 w-3.5 text-sky-400" />
            {t('HV-Akkutemperatur (Live)', 'HV battery temperature (live)')}
          </span>
          <span className="font-bold text-white">{reading.batteryTempC} °C</span>
        </div>
      )}

      {/* Battery Preconditioning Reminder */}
      {nextStop &&
        kmToNextStop !== null &&
        kmToNextStop <= 75 &&
        ((nextStop.preconditioningRecommendedMinBefore ?? 0) > 0 ||
          (typeof reading?.batteryTempC === 'number' && reading.batteryTempC < 15)) && (
          <div className="rounded-2xl border border-orange-500/45 bg-orange-500/12 p-3 space-y-1 text-xs">
            <div className="flex items-center gap-1.5 font-extrabold text-orange-300">
              <Flame className="h-4 w-4 shrink-0" />
              {t(
                'Jetzt im Fahrzeug Akku-Vorkonditionierung starten!',
                'Start battery preconditioning in your EV now!',
              )}
            </div>
            <div className="text-[11px] text-orange-100/90">
              {t('Noch ca.', 'About')} <strong>{Math.round(kmToNextStop)} km</strong>{' '}
              {t('bis', 'to')} <strong>{serverText(nextStop.station.name)}</strong> —{' '}
              {t(
                `dein Akku braucht bei Kälte ca. ${nextStop.preconditioningRecommendedMinBefore || 30} Min Vorlauf für volle DC-Power.`,
                `your battery needs ~${nextStop.preconditioningRecommendedMinBefore || 30} min of preheating in cold weather for full DC speed.`,
              )}
            </div>
          </div>
        )}

      {arrived ? (
        <div role="status" className="rounded-2xl bg-emerald-500/10 p-4 text-sm">
          <strong>{t('Ziel in der Nähe', 'Approaching destination')}</strong>
          <p>
            {t(
              'Nach dem Parken kannst du die Fahrt mit dem tatsächlichen Akkustand auswerten.',
              'After parking you can review the trip with your actual arrival SoC.',
            )}
          </p>
          <button type="button" className="mt-2 py-2 font-semibold underline" onClick={onClose}>
            {t('Fahrt beenden und auswerten', 'End drive & review')}
          </button>
        </div>
      ) : (
        <div className="space-y-2 rounded-2xl bg-card p-3 text-sm">
          {offRoute && (
            <p role="alert" className="text-amber-300">
              {t(
                'Du bist abseits der geplanten Strecke. Der letzte bestätigte Fortschritt bleibt erhalten.',
                'You are off the planned route. Your last confirmed progress is kept.',
              )}
            </p>
          )}
          {socDelta !== null && socDelta <= -4 && (
            <p role="alert" className="text-amber-300">
              {t(
                `Akku liegt ${Math.abs(socDelta)} Prozentpunkte unter Plan.`,
                `Battery is ${Math.abs(socDelta)} percentage points below plan.`,
              )}
            </p>
          )}
          {actualSoc === undefined && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                commitManual();
              }}
            >
              <label className="flex items-center justify-between gap-2">
                {passedStop
                  ? t(
                      `Akku nach ${serverText(passedStop.station.name)} (%)`,
                      `Battery after ${serverText(passedStop.station.name)} (%)`,
                    )
                  : liveSocReading
                    ? t('Veralteter Messwert. Akku jetzt (%)', 'Stale reading. Battery now (%)')
                    : t('Aktueller Akku (%)', 'Current battery (%)')}
                <input
                  className="w-20 rounded-lg bg-slate-950 p-2 text-center"
                  inputMode="numeric"
                  enterKeyHint="done"
                  value={manualText}
                  placeholder={
                    estimatedSoc === undefined ? '0–100' : `≈ ${Math.round(estimatedSoc)}`
                  }
                  onChange={(e) => setManualText(e.target.value)}
                  onBlur={commitManual}
                />
              </label>
              {passedStop && (
                <button
                  type="button"
                  disabled={!canReplan}
                  onClick={() =>
                    replan(
                      { exclude: passedStop.station.id },
                      Math.max(
                        0,
                        (estimatedSoc ?? 0) -
                          (passedStop.departureSocPct - passedStop.arrivalSocPct),
                      ),
                    )
                  }
                  className="mt-1 min-h-11 text-sm font-semibold text-slate-200 underline disabled:opacity-50"
                >
                  {t('Dort nicht geladen', 'Did not charge there')}
                </button>
              )}
            </form>
          )}
          <button
            type="button"
            disabled={!canReplan}
            onClick={() => replan()}
            className="w-full rounded-xl bg-brand-fill p-3 font-bold text-on-brand-fill disabled:opacity-50"
          >
            {pending
              ? t('Berechne …', 'Calculating…')
              : !gpsPos
                ? t('Warte auf GPS', 'Waiting for GPS')
                : t('Ab hier neu planen', 'Replan from here')}
          </button>
        </div>
      )}

      {/* Next Charging Stop Card with Live Availability Check */}
      {nextStop ? (
        <div
          className={`rounded-2xl border p-3.5 space-y-2.5 ${
            nextStopFull ? 'border-rose-500/50 bg-rose-500/10' : 'border-amber-500/30 bg-card'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-amber-300">
                <Zap className="h-3.5 w-3.5" />{' '}
                {t('Nächster Ladestopp (in', 'Next charging stop (in')}{' '}
                {Math.round(kmToNextStop ?? 0)} km)
              </div>
              <div className="mt-0.5 truncate text-sm font-bold text-white">
                {serverText(nextStop.station.name)}
              </div>
              <div className="text-xs text-slate-400 num">
                {nextStop.station.operator} • {nextStop.station.maxPowerKw} kW •{' '}
                {t('Laden', 'Charge')}{' '}
                {projectedNextStopArrivalSoc !== null &&
                socDelta !== null &&
                Math.abs(socDelta) >= 2
                  ? `≈${projectedNextStopArrivalSoc}%`
                  : `${Math.round(nextStop.arrivalSocPct)}%`}{' '}
                → {Math.round(nextStop.departureSocPct)}% (~{Math.round(nextStop.chargeTimeMin)}{' '}
                {t('Min', 'min')})
              </div>
            </div>

            <button
              type="button"
              onClick={checkNextStopAvailability}
              disabled={checkingAvail}
              className="flex min-h-10 shrink-0 items-center gap-1.5 rounded-full bg-white/8 px-3 text-xs font-semibold text-slate-200 hover:bg-white/15 disabled:opacity-40 cursor-pointer"
              title={t('Live-Belegung jetzt aktualisieren', 'Refresh live availability now')}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${checkingAvail ? 'animate-spin' : ''}`} />
              {t('Belegung', 'Status')}
            </button>
          </div>

          {!checkingAvail && !currentAvail && (
            <p role="status" className="text-xs text-slate-300">
              {t('Belegung derzeit unbekannt.', 'Availability currently unknown.')}
            </p>
          )}
          {currentAvail && (
            <div
              className={`flex items-center justify-between rounded-xl px-3 py-2 text-xs font-bold num ${
                nextStopFull ? 'bg-rose-500/20 text-rose-200' : 'bg-brand-fill/15 text-brand'
              }`}
            >
              <span>
                {nextStopFull
                  ? outOfOrder
                    ? t('⚠️ Alle Säulen außer Betrieb!', '⚠️ All stalls out of order!')
                    : t('⚠️ Alle Säulen aktuell belegt!', '⚠️ All stalls currently occupied!')
                  : `✓ CCS: ${currentAvail.text}`}
              </span>
              <span className="text-[11px] font-medium opacity-90">{currentAvail.detail}</span>
            </div>
          )}

          <button
            type="button"
            disabled={!canReplan}
            onClick={() => replan({ exclude: nextStop.station.id })}
            className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-white/8 text-sm font-semibold text-slate-100 hover:bg-white/15 disabled:opacity-50 cursor-pointer"
          >
            <SkipForward className="h-4 w-4" />
            {t('Diesen Lader überspringen', 'Skip this charger')}
          </button>
        </div>
      ) : (
        <div className="rounded-2xl bg-card p-3.5 text-xs text-slate-300">
          {socDelta !== null && Math.abs(socDelta) >= 2
            ? t('Prognose', 'Projected SoC')
            : t('Geplanter Akkustand', 'Planned arrival SoC')}{' '}
          {t('bei', 'at')} <strong>{serverText(end.label)}</strong> ·{' '}
          <strong
            className={
              projectedDestArrivalSoc < tripOptions.minDestinationSocPct
                ? 'text-amber-300'
                : 'text-brand'
            }
          >
            {projectedDestArrivalSoc} %
          </strong>
        </div>
      )}

      {!arrived && (
        <div className="space-y-2">
          <button
            type="button"
            disabled={!canReplan || !nextBreak}
            onClick={() => nextBreak && replan({ lock: nextBreak.station.id })}
            className="flex min-h-12 w-full items-center gap-3 rounded-2xl bg-card px-3.5 py-2 text-left hover:bg-card-hover disabled:opacity-50 cursor-pointer"
          >
            <Coffee className="h-5 w-5 shrink-0 text-amber-300" />
            <span className="min-w-0 text-sm font-bold text-white">
              {t('Pause am nächsten Lader', 'Break at the next charger')}
              <span className="block truncate text-xs font-normal text-slate-300 num">
                {nextBreak
                  ? `${serverText(nextBreak.station.name)} · ${Math.round(nextBreak.kmAhead)} km`
                  : t('Kein erreichbarer Lader voraus bekannt', 'No reachable charger known ahead')}
              </span>
            </span>
          </button>

          {ahead.length > 0 && (
            <details className="rounded-2xl bg-card px-3.5">
              <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold text-slate-100">
                {t('Nächste Lader', 'Upcoming chargers')} ({ahead.length})
              </summary>
              <ul className="divide-y divide-white/8 pb-2 num">
                {ahead.slice(0, 12).map(({ station, kmAhead, arrivalSocPct, planned }) => (
                  <li
                    key={`${station.id}@${Math.round(kmAhead + currentRouteKm)}`}
                    className="flex items-center justify-between gap-2 py-2"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-white">
                        {serverText(station.name)}
                      </div>
                      <div className="text-xs text-slate-300">
                        {Math.round(kmAhead)} km · {t('Ankunft', 'arrive')} ≈
                        {Math.round(arrivalSocPct)}% · {station.maxPowerKw} kW
                        {liveText(station)}
                      </div>
                    </div>
                    {planned ? (
                      <span className="shrink-0 text-xs font-bold text-brand">
                        {t('Geplant', 'Planned')}
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={!canReplan}
                        onClick={() => replan({ lock: station.id })}
                        className="min-h-11 shrink-0 rounded-xl bg-white/8 px-3 text-xs font-bold text-slate-100 hover:bg-white/15 disabled:opacity-50 cursor-pointer"
                      >
                        {t('Hier laden', 'Charge here')}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}

      {/* Action Footer */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => onRefreshLiveSoc()}
          className="flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-card text-xs font-semibold text-slate-200 hover:bg-card-hover transition cursor-pointer"
        >
          <Radio className="h-3.5 w-3.5 text-brand" />
          {connected
            ? t('Live-SoC aktualisieren', 'Refresh Live SoC')
            : t('Live-SoC einrichten', 'Set up Live SoC')}
        </button>
        {visits.length <= 9 && gpsPos && (
          <a
            href={buildGoogleMapsUrl(remaining)}
            target="_blank"
            rel="noopener noreferrer"
            className="flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-inverse text-xs font-bold text-on-inverse hover:bg-inverse-hover transition"
          >
            Google Maps <ExternalLink className="h-3.5 w-3.5" />
          </a>
        )}
      </div>
    </div>
  );
}

function replanReason(decision: AutoReplan, t: (de: string, en: string) => string): string {
  const delta = Math.abs(decision.socDeltaPct ?? 0);
  switch (decision.reason) {
    case 'off_route':
      return t('Du warst abseits der geplanten Strecke.', 'You were off the planned route.');
    case 'stop_skipped':
      return t(
        'Der ausgelassene Lader wird nicht mehr vorgeschlagen.',
        'The skipped charger will not be suggested again.',
      );
    case 'soc_low':
      return t(`Akku lag ${delta} % unter Plan.`, `Battery was ${delta}% below plan.`);
    case 'soc_surplus':
      return t(`Akku lag ${delta} % über Plan.`, `Battery was ${delta}% above plan.`);
  }
}
