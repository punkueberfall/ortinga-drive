import { TripReview } from './TripReview';
import { OfflineMapButton } from './OfflineMapButton';
import { RouteComparison } from './RouteComparison';
import type { Measurement, TripCalibration } from '../../shared/calibration';
import type { LiveSocReading } from '../../shared/types';
import {
  estimateTripCostBreakdown,
  findAlpineDip,
  itinerary,
  routeStatus,
} from '../../shared/journey';
import { arrivalSocBand } from '../../shared/uncertainty';
import {
  Activity,
  AlertTriangle,
  Car,
  Check,
  CloudSun,
  Download,
  ExternalLink,
  Flag,
  Gauge,
  Loader2,
  Moon,
  Navigation,
  Play,
  Route as RouteIcon,
  Share2,
  Sparkles,
  Zap,
} from 'lucide-react';
import { useState } from 'react';
import type {
  CalibrationEntry,
  ChargerStation,
  RoutePlanResponse,
  StationNote,
} from '../../shared/types';
import type { CarHandoffResult } from '../lib/apiClient';
import {
  buildAppleMapsUrl,
  buildGoogleMapsUrl,
  buildShareRouteUrl,
  downloadGpxFile,
  formatDuration,
} from '../lib/exportRoute';
import { apiFetch, readJson } from '../lib/apiClient';
import { formatDecimal, localeTag, localized, useI18n } from '../lib/i18n';
import { serverText } from '../lib/serverTexts';
import { formatTripTime } from '../lib/tripSchedule';
import { MIN_OVERNIGHT_HOURS, OVERNIGHT_DEPARTURE_HOUR } from '../../shared/tripTimeline';
import { ChargingStopCard } from './trip/ChargingStopCard';
import { DestinationChargersSection } from './trip/DestinationChargersSection';
import { PhysicsWeatherTab } from './trip/PhysicsWeatherTab';

interface TripSummaryProps {
  status: ReturnType<typeof routeStatus>;
  outdated: boolean;
  onAdjust: () => void;
  onRetry: () => void;
  plan: RoutePlanResponse;
  minChargerSoc: number;
  currentCalibrationPct: number;
  /** Band, correction and plan multiplier the trip review calibrates (bandCalibration). */
  calibration?: TripCalibration;
  calibrationHistory?: CalibrationEntry[];
  stationNotes?: StationNote[];
  reading: LiveSocReading | null;
  capacity: number;
  reviewTrip: boolean;
  destinationReserve: number;
  bikeRackMounted?: boolean;
  departureTimeIso?: string;
  homeElectricityPriceEurPerKwh?: number;
  lockedChargerTargets?: Record<string, number>;
  tomtomKey?: string;
  econtrolKey?: string;
  onSwapCharger: (oldId: string, newId: string) => void;
  onExcludeCharger: (chargerId: string) => void;
  onSetStopTarget?: (chargerId: string, targetSocPct: number | null) => void;
  onSelectAlternative?: (altId: string) => void;
  maxHighwaySpeedKmh?: number;
  onSelectSpeed?: (speedKmh: number) => void;
  onStartLiveDrive?: () => void;
  onSendToCar?: () => Promise<CarHandoffResult>;
  onSaveStationNote?: (note: StationNote | null, stationId: string) => void;
  onApplyCalibration?: (m: Measurement) => void;
}

function socBadgeClass(soc: number): string {
  if (soc >= 40) return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35';
  if (soc >= 18) return 'bg-sky-500/15 text-sky-300 border-sky-500/35';
  if (soc >= 10) return 'bg-amber-500/15 text-amber-300 border-amber-500/35';
  return 'bg-rose-500/15 text-rose-300 border-rose-500/35';
}

export function TripSummary({
  status,
  outdated,
  onAdjust,
  onRetry,
  plan,
  minChargerSoc,
  currentCalibrationPct,
  calibration,
  calibrationHistory = [],
  stationNotes = [],
  reading,
  capacity,
  reviewTrip,
  destinationReserve,
  bikeRackMounted,
  departureTimeIso,
  homeElectricityPriceEurPerKwh,
  lockedChargerTargets,
  tomtomKey,
  econtrolKey,
  onSwapCharger,
  onExcludeCharger,
  onSetStopTarget,
  onSelectAlternative,
  maxHighwaySpeedKmh,
  onSelectSpeed,
  onStartLiveDrive,
  onSendToCar,
  onSaveStationNote,
  onApplyCalibration,
}: TripSummaryProps) {
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<'timeline' | 'physics'>('timeline');
  const [shareCopied, setShareCopied] = useState(false);
  const [sendingToCar, setSendingToCar] = useState(false);
  const [carHandoff, setCarHandoff] = useState<CarHandoffResult | null>(null);
  const [editingNoteStationId, setEditingNoteStationId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [expandedTollId, setExpandedTollId] = useState<string | null>(null);
  const [showCostBreakdown, setShowCostBreakdown] = useState(false);
  const [destChargers, setDestChargers] = useState<ChargerStation[] | null>(null);
  const [loadingDestChargers, setLoadingDestChargers] = useState(false);
  const [destChargersError, setDestChargersError] = useState<string | null>(null);
  // The summary stays mounted across re-plans (tab and note editing survive); results that
  // belong to the previous plan are reset when a new plan arrives.
  const [shownPlan, setShownPlan] = useState(plan);
  if (shownPlan !== plan) {
    setShownPlan(plan);
    setCarHandoff(null);
    setShareCopied(false);
    const d0 = shownPlan.destination;
    const d1 = plan.destination;
    if (d0.lat !== d1.lat || d0.lng !== d1.lng) {
      setDestChargers(null);
      setDestChargersError(null);
    }
  }
  const { summary, weather } = plan;

  const findNote = (stationId: string) =>
    stationNotes.find((n) => n.stationId === stationId) ?? null;

  const handleSendToCarClick = async () => {
    if (!onSendToCar || sendingToCar) return;
    setCarHandoff(null);
    setSendingToCar(true);
    try {
      const result = await onSendToCar();
      setCarHandoff(result);
    } finally {
      setSendingToCar(false);
    }
  };

  const handleLoadDestChargers = async () => {
    if (destChargers !== null) {
      setDestChargers(null);
      return;
    }
    setLoadingDestChargers(true);
    try {
      const res = await apiFetch('/api/chargers/nearby', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lat: (plan.roundTrip ? plan.origin : plan.destination).lat,
          lng: (plan.roundTrip ? plan.origin : plan.destination).lng,
          radiusM: 1600,
          tomtomApiKey: tomtomKey || undefined,
          econtrolApiKey: econtrolKey || undefined,
        }),
      });
      const data = await readJson<{ chargers?: ChargerStation[] }>(res);
      setDestChargersError(null);
      setDestChargers(data.chargers ?? []);
    } catch (e) {
      // An error must not read as "no chargers nearby".
      setDestChargersError(
        e instanceof Error
          ? e.message
          : localized(
              'Ladestationen konnten nicht geladen werden.',
              'Could not load charging stations.',
            ),
      );
      setDestChargers(null);
    } finally {
      setLoadingDestChargers(false);
    }
  };

  const handleCopyShareLink = async () => {
    const url = buildShareRouteUrl(plan, {
      startSocPct: summary.startSocPct,
      bikeRackMounted,
      departureTimeIso,
    });
    try {
      await navigator.clipboard.writeText(url);
      setShareCopied(true);
      setTimeout(() => setShareCopied(false), 2200);
    } catch {
      window.prompt(t('Routen-Link kopieren:', 'Copy route link:'), url);
    }
  };

  const speedOptions = outdated ? [] : (plan.speedOptions ?? []);
  const readySpeeds = speedOptions.filter((opt) => opt.status === 'ready' && opt.reachable);
  const fastestTime = Math.min(...readySpeeds.map((opt) => opt.totalTripTimeMin));
  const visits = itinerary(plan);
  const arrivalBand = arrivalSocBand(plan);
  const alpineDip = findAlpineDip(plan.profile);
  const costBreakdown = estimateTripCostBreakdown(
    plan,
    capacity,
    homeElectricityPriceEurPerKwh ?? 0.22,
  );
  const showCostPill =
    plan.chargingStops.length > 0 ||
    costBreakdown.homeCostEur > 0.1 ||
    costBreakdown.estimatedTollsEur > 0;
  const finalLegKm = Math.max(0, summary.totalDistanceKm - (visits.at(-1)?.km ?? 0));
  const [accepted, setAccepted] = useState<RoutePlanResponse | null>(null);
  const missingChargers =
    status === 'unreachable' && plan.chargerProvider === 'none' && plan.chargingStops.length === 0;
  const canStart = !outdated && (status === 'ready' || (status === 'reserve' && accepted === plan));
  const schedule = plan.schedule;
  const departure = new Date(schedule?.departureTimeIso ?? (departureTimeIso || plan.computedAt));
  const eta = schedule
    ? new Date(schedule.arrivalTimeIso)
    : new Date(departure.getTime() + summary.totalTripTimeMin * 60_000);
  const arrivalLabel = formatTripTime(eta, departure, localeTag());
  const overnightTimeMin = schedule?.overnightTimeMin ?? 0;
  const scheduledTime = (iso: string) => formatTripTime(new Date(iso), departure, localeTag());
  return (
    <div className="space-y-4">
      {/* Hero Summary Card */}
      <div className="rounded-2xl border border-white/10 bg-field p-4 space-y-3 shadow-sm">
        {outdated ? (
          <p role="status" className="text-sm text-amber-200">
            {t('Bisheriger Plan • noch nicht aktualisiert', 'Previous plan • not yet updated')}
          </p>
        ) : (
          status !== 'ready' && (
            <div role="alert" className={status === 'reserve' ? 'text-amber-200' : 'text-rose-200'}>
              <h2 className="font-bold text-lg">
                {missingChargers
                  ? t('Ladestopp erforderlich', 'Charging stop required')
                  : status === 'reserve'
                    ? t('Reserve unterschritten', 'Below reserve target')
                    : status === 'unreachable'
                      ? t('Ziel nicht erreichbar', 'Destination unreachable')
                      : t('Route unvollständig', 'Route incomplete')}
              </h2>
              <p className="text-sm">
                {missingChargers
                  ? t(
                      'Die Reichweite reicht nicht bis zum Ziel. Für diese Strecke liegen keine passenden Ladestationen vor.',
                      'Range is not sufficient to reach the destination. No matching chargers were found along this route.',
                    )
                  : status === 'unreachable'
                    ? t(
                        'Der Akku reicht für mindestens eine Etappe nicht aus. Prüfe Startladung, Tempo oder Ladefilter.',
                        'Battery is not sufficient for at least one leg. Check start SoC, speed, or charger filters.',
                      )
                    : status === 'reserve'
                      ? t(
                          'Der berechnete Ladestand fällt unter deine Vorgabe.',
                          'Projected arrival SoC falls below your configured minimum.',
                        )
                      : t(
                          'Strecke, Zufahrt oder ein festgelegter Ladestopp konnte nicht bestätigt werden.',
                          'Route, approach, or a pinned charging stop could not be confirmed.',
                        )}
              </p>
              {missingChargers && (
                <button
                  type="button"
                  className="mt-3 min-h-11 w-full rounded-xl bg-brand-fill px-3 py-2 font-bold text-on-brand-fill"
                  onClick={onRetry}
                >
                  {t('Ladestationen erneut suchen', 'Search chargers again')}
                </button>
              )}
            </div>
          )
        )}
        {/* Top headline: Total Time + Distance + Arrival SoC */}
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
              <span className="num text-2xl max-[359px]:text-lg font-extrabold tracking-tight text-white">
                {formatDuration(schedule?.elapsedTimeMin ?? summary.totalTripTimeMin)}
              </span>
              <span className="num text-sm font-semibold text-slate-300">
                {summary.totalDistanceKm.toFixed(0)} km
              </span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-300 num">
              {(plan.chargingStops.length > 0 || overnightTimeMin > 0) && (
                <span>
                  {t('Fahrt', 'Drive')} {formatDuration(summary.drivingTimeMin)}
                </span>
              )}
              {overnightTimeMin > 0 && (
                <span>
                  {t('Übernachtung', 'Overnight')} {formatDuration(overnightTimeMin)}
                </span>
              )}
              {summary.trafficDelayMin >= 2 && (
                <span className="font-semibold text-amber-300">
                  {t(
                    `davon ${Math.round(summary.trafficDelayMin)} min Stau`,
                    `incl. ${Math.round(summary.trafficDelayMin)} min traffic`,
                  )}
                </span>
              )}

              {plan.chargingStops.length === 0 ? (
                <span className={status === 'ready' ? 'text-emerald-300' : 'text-amber-200'}>
                  {status === 'ready'
                    ? t('Ohne Ladestopp', 'No charging stop')
                    : t('Kein Ladestopp geplant', 'No charging stop planned')}
                </span>
              ) : (
                <span className="text-amber-300 font-medium">
                  {plan.chargingStops.length}× {t('Laden', 'Charging')} (
                  {formatDuration(summary.chargingTimeMin)})
                </span>
              )}
            </div>
          </div>

          <div
            className={`flex shrink-0 flex-col items-end rounded-xl border px-2.5 py-1.5 num ${socBadgeClass(
              summary.arrivalSocPct,
            )}`}
          >
            <span className="text-[10px] font-semibold uppercase tracking-wider opacity-80 max-[359px]:max-w-16 max-[359px]:text-right">
              {canStart ? `${t('Ankunft', 'Arrival')} ${arrivalLabel}` : t('Ziel', 'Arrival')}
            </span>
            <span className="text-base font-extrabold leading-tight">
              {summary.arrivalSocPct < 0 ? '—' : Math.round(summary.arrivalSocPct) + ' %'}
            </span>
            {arrivalBand && summary.arrivalSocPct >= 0 && (
              <span
                className="text-[10px] font-semibold opacity-80"
                title={t(
                  'In 8 von 10 Fahrten liegt der Ankunfts-Akkustand in diesem Bereich (P10–P90).',
                  'In 8 of 10 trips the arrival SoC falls within this range (P10–P90).',
                )}
              >
                {Math.round(arrivalBand.p10)}–{Math.round(arrivalBand.p90)} %
              </span>
            )}
          </div>
        </div>

        {overnightTimeMin > 0 && (
          <p className="text-xs text-slate-400">
            {t(
              `Weiterfahrt gegen ${OVERNIGHT_DEPARTURE_HOUR}:00 Uhr Sonnenzeit nach mindestens ${MIN_OVERNIGHT_HOURS} Stunden Pause.`,
              `Resume around ${OVERNIGHT_DEPARTURE_HOUR}:00 a.m. local solar time after at least ${MIN_OVERNIGHT_HOURS} hours of rest.`,
            )}
          </p>
        )}

        {/* Compact At-a-Glance Strip (Consumption, Cost, Live Weather) */}
        <div className="flex flex-wrap items-center gap-2 border-t border-slate-800/90 pt-2.5 text-xs text-slate-300 num">
          <span className="flex items-center gap-1 rounded-lg bg-slate-950/70 px-2 py-1">
            <Gauge className="h-3.5 w-3.5 text-sky-400" />
            <strong className="text-slate-100">
              {formatDecimal(summary.avgConsumptionKwh100, 1)}
            </strong>{' '}
            kWh/100
          </span>
          {showCostPill && (
            <button
              type="button"
              aria-expanded={showCostBreakdown}
              onClick={() => setShowCostBreakdown((prev) => !prev)}
              className="flex items-center gap-1 rounded-lg bg-slate-950/70 px-2 py-1 hover:bg-slate-800 transition cursor-pointer"
              title={t('Gesamtkosten-Aufschlüsselung anzeigen', 'Show total trip cost breakdown')}
            >
              <Zap className="h-3.5 w-3.5 text-amber-400" />
              <strong className="text-emerald-300">
                ~{formatDecimal(costBreakdown.totalCostEur, 2)} €
              </strong>
            </button>
          )}
          <button
            type="button"
            onClick={() => setActiveTab('physics')}
            className="flex items-center gap-1 rounded-lg bg-slate-950/70 px-2 py-1 hover:bg-slate-800 transition cursor-pointer"
            title={t(
              'Details zu Wetter, Wind & Physik anzeigen',
              'Show weather, wind & physics details',
            )}
          >
            <CloudSun className="h-3.5 w-3.5 text-sky-400" />
            <span>{weather.avgTempC.toFixed(0)} °C</span>
            {Math.abs(weather.avgHeadwindKmh) >= 3 && (
              <span className={weather.avgHeadwindKmh > 0 ? 'text-amber-300' : 'text-emerald-300'}>
                {weather.avgHeadwindKmh > 0
                  ? t('↗ Gegenwind', '↗ Headwind')
                  : t('↘ Rückenwind', '↘ Tailwind')}{' '}
                {Math.round(Math.abs(weather.avgHeadwindKmh))}
              </span>
            )}
          </button>
        </div>

        {showCostPill && showCostBreakdown && (
          <div className="rounded-xl border border-white/10 bg-slate-950/70 px-3 py-2 text-[11px] text-slate-300 num">
            {t('Zuhause (Start-Akku)', 'Home (start battery)')}{' '}
            <strong className="text-slate-100">
              ~{formatDecimal(costBreakdown.homeCostEur, 2)} €
            </strong>{' '}
            ({formatDecimal(costBreakdown.homeKwh, 1)} kWh) + {t('Unterwegs (DC)', 'En-route (DC)')}{' '}
            <strong className="text-slate-100">
              ~{formatDecimal(costBreakdown.dcCostEur, 2)} €
            </strong>
            {costBreakdown.estimatedTollsEur > 0 && (
              <>
                {' '}
                + {t('Streckenmaut', 'Section tolls')}{' '}
                <strong className="text-slate-100">
                  ~{formatDecimal(costBreakdown.estimatedTollsEur, 2)} €
                </strong>
              </>
            )}{' '}
            = {t('Gesamt', 'Total')}{' '}
            <strong className="text-emerald-300">
              ~{formatDecimal(costBreakdown.totalCostEur, 2)} €
            </strong>
          </div>
        )}

        {/* Warnings (only if present) */}
        {plan.warnings.length > 0 && (
          <details open={!missingChargers} className="space-y-1.5">
            <summary className="cursor-pointer text-sm text-amber-200">
              {t('Hinweise zur Route', 'Route notes')} ({plan.warnings.length})
            </summary>
            {plan.warnings.map((w, i) => (
              <div
                key={i}
                className="flex items-start gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
              >
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                <span>{serverText(w)}</span>
              </div>
            ))}
          </details>
        )}

        {!outdated && status !== 'ready' && (
          <div className="space-y-2">
            {status === 'reserve' && (
              <label className="flex items-center gap-3 py-2 text-sm text-amber-200">
                <input
                  type="checkbox"
                  className="size-5"
                  checked={accepted === plan}
                  onChange={(e) => setAccepted(e.target.checked ? plan : null)}
                />
                {t('Mit reduzierter Reserve fortfahren', 'Continue with reduced reserve')}
              </label>
            )}
            <div className="flex gap-2 text-sm font-bold">
              <button
                type="button"
                className="flex-1 rounded-xl p-3 bg-white text-slate-950"
                onClick={onAdjust}
              >
                {t('Ladefilter ändern', 'Change charger filters')}
              </button>
              {!missingChargers && (
                <button
                  type="button"
                  className="flex-1 rounded-xl bg-slate-800 p-3"
                  onClick={onRetry}
                >
                  {t('Neu berechnen', 'Recalculate')}
                </button>
              )}
            </div>
          </div>
        )}
        {canStart && (
          <div className="space-y-2 pt-0.5">
            <div className="flex items-center gap-2">
              {onStartLiveDrive && (
                <button
                  type="button"
                  onClick={onStartLiveDrive}
                  className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-brand-fill px-3 text-xs sm:text-sm font-extrabold text-on-brand-fill shadow-lg shadow-brand/20 hover:bg-brand-fill-hover transition cursor-pointer"
                >
                  <Play className="h-4 w-4 fill-current shrink-0" />
                  {t('Fahrt starten', 'Start drive')}
                </button>
              )}
              {onSendToCar && (
                <button
                  type="button"
                  onClick={handleSendToCarClick}
                  disabled={sendingToCar}
                  className={`flex h-11 items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition cursor-pointer ${
                    carHandoff?.status === 'stored_in_kv'
                      ? 'border-emerald-500/60 bg-emerald-500/20 text-emerald-200'
                      : carHandoff?.status === 'stored_in_memory'
                        ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                        : 'border-sky-500/40 bg-sky-500/15 text-sky-200 hover:bg-sky-500/25'
                  }`}
                  title={t(
                    'Route auf dem Server (Cloudflare KV) ablegen — Android Auto holt sie beim nächsten Sync ab',
                    'Store route on the server (Cloudflare KV) — Android Auto fetches it on the next sync',
                  )}
                >
                  {sendingToCar ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : carHandoff?.status === 'stored_in_kv' ? (
                    <Check className="h-4 w-4" />
                  ) : (
                    <Car className="h-4 w-4" />
                  )}
                  <span>
                    {carHandoff?.status === 'stored_in_kv'
                      ? t('Am Server bereit', 'Ready on server')
                      : carHandoff?.status === 'stored_in_memory'
                        ? t('Nur lokal', 'Local only')
                        : t('An Auto', 'Send to car')}
                  </span>
                </button>
              )}
            </div>
            {carHandoff?.status === 'stored_in_kv' && (
              <p role="status" className="text-xs text-emerald-200/90">
                {t(
                  'In Cloudflare KV gespeichert — Android Auto übernimmt die Route beim nächsten Sync (noch nicht vom Fahrzeug bestätigt).',
                  'Saved in Cloudflare KV — Android Auto takes over the route on the next sync (not yet confirmed by the car).',
                )}
              </p>
            )}
            {carHandoff?.status === 'stored_in_memory' && (
              <p role="status" className="text-xs text-amber-200/90">
                {t(
                  'Nur im lokalen Server-Speicher abgelegt (Cloudflare KV ist in dieser Umgebung nicht aktiv).',
                  'Stored in local server memory only (Cloudflare KV is not active in this environment).',
                )}
              </p>
            )}
            {carHandoff?.status === 'error' && (
              <p role="alert" className="text-xs text-rose-200">
                {t('Übergabe fehlgeschlagen:', 'Handoff failed:')} {carHandoff.error}
              </p>
            )}
            <details>
              <summary className="cursor-pointer text-center py-2 text-sm font-medium text-slate-300">
                {t('Karten, Teilen & GPX', 'Maps, Share & GPX')}
              </summary>
              <div className="flex items-center gap-2">
                {visits.length > 9 ? (
                  <span className="text-xs text-amber-200">
                    {t(
                      'Zu viele Stopps für Google Maps. GPX verwenden.',
                      'Too many stops for Google Maps. Use GPX instead.',
                    )}
                  </span>
                ) : (
                  <a
                    href={buildGoogleMapsUrl(plan)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 text-xs font-bold text-emerald-200 hover:bg-emerald-500/25 transition"
                  >
                    <Navigation className="h-3.5 w-3.5" />
                    Google Maps
                    <ExternalLink className="h-3 w-3 opacity-70" />
                  </a>
                )}
                <a
                  href={buildAppleMapsUrl(plan)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex h-10 items-center justify-center rounded-xl border border-slate-700/80 bg-slate-800/80 px-3 text-xs font-semibold text-slate-200 hover:bg-slate-700 transition"
                  title={t('In Apple Maps öffnen', 'Open in Apple Maps')}
                >
                  Apple
                </a>
                <button
                  type="button"
                  onClick={handleCopyShareLink}
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition cursor-pointer ${
                    shareCopied
                      ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-300'
                      : 'border-slate-700/80 bg-slate-800/80 text-slate-200 hover:bg-slate-700'
                  }`}
                  title={t('Routen-Link kopieren & teilen', 'Copy & share route link')}
                >
                  {shareCopied ? <Check className="h-4 w-4" /> : <Share2 className="h-4 w-4" />}
                </button>
                <button
                  type="button"
                  onClick={() => downloadGpxFile(plan)}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-700/80 bg-slate-800/80 text-slate-200 hover:bg-slate-700 transition cursor-pointer"
                  title={t('Route als GPX herunterladen', 'Download route as GPX')}
                >
                  <Download className="h-4 w-4" />
                </button>
              </div>
              <OfflineMapButton geometry={plan.geometry} />
            </details>
          </div>
        )}
      </div>

      {alpineDip && (
        <div className="flex items-start gap-2 rounded-2xl border border-sky-500/35 bg-sky-500/10 px-3.5 py-2.5 text-xs text-sky-100 num">
          <span aria-hidden="true" className="shrink-0">
            ⛰️
          </span>
          <span>
            {t(
              `Pass-Tiefpunkt bei km ${Math.round(alpineDip.distanceKm)} (${alpineDip.elevationM.toLocaleString('de-AT')} m): ~${Math.round(alpineDip.socPct)} % Akku — danach +${Math.round(alpineDip.regenGainAfterPct)} % Rekuperation bergab`,
              `Pass low point at km ${Math.round(alpineDip.distanceKm)} (${alpineDip.elevationM.toLocaleString('en-US')} m): ~${Math.round(alpineDip.socPct)}% battery — then +${Math.round(alpineDip.regenGainAfterPct)}% regen downhill`,
            )}
          </span>
        </div>
      )}

      {!outdated && onSelectAlternative && (
        <RouteComparison
          plan={plan}
          select={onSelectAlternative}
          minDestinationSocPct={destinationReserve}
          minChargerArrivalSocPct={minChargerSoc}
        />
      )}

      {/* Physics-Backed Highway Speed Sweet-Spot Advisor */}
      {speedOptions.length >= 2 && (
        <section
          aria-label={t('Tempo-Vergleich', 'Speed comparison')}
          className="rounded-2xl border border-white/10 bg-field p-3 space-y-2"
        >
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-1.5 font-bold text-white">
              <Gauge className="h-3.5 w-3.5 text-sky-400" />
              {t('Tempo-Sweet-Spot (Autobahn)', 'Highway speed sweet-spot')}
            </span>
            <span className="text-[11px] text-slate-400">
              {t('Zeit · Stopps · Kosten', 'Time · Stops · Cost')}
            </span>
          </div>
          <div
            className={`grid gap-1.5 ${
              speedOptions.length >= 4 ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'
            }`}
          >
            {speedOptions.map((opt) => {
              const isCurrent =
                maxHighwaySpeedKmh !== undefined &&
                Math.abs(opt.maxHighwaySpeedKmh - maxHighwaySpeedKmh) <= 2;
              const isFastest = readySpeeds.includes(opt) && opt.totalTripTimeMin === fastestTime;
              const selectable =
                opt.reachable && (opt.status === 'ready' || opt.status === 'reserve');
              return (
                <button
                  key={opt.maxHighwaySpeedKmh}
                  type="button"
                  disabled={!onSelectSpeed || isCurrent || !selectable}
                  onClick={() => onSelectSpeed?.(opt.maxHighwaySpeedKmh)}
                  className={`rounded-xl border p-2 text-left transition num ${
                    isCurrent
                      ? 'border-brand/60 bg-brand-fill/15 text-white'
                      : 'border-white/10 bg-card text-slate-200 enabled:hover:border-sky-400/60 enabled:cursor-pointer'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-extrabold">{opt.maxHighwaySpeedKmh} km/h</span>
                    {isFastest && (
                      <span className="rounded bg-emerald-500/20 px-1 py-0.5 text-[9px] font-bold text-emerald-300">
                        {t('Top', 'Best')}
                      </span>
                    )}
                  </div>
                  {opt.status !== 'ready' && (
                    <div className="mt-1 text-[11px] font-semibold text-amber-300">
                      {opt.status === 'reserve'
                        ? t('Unter Reserve', 'Below reserve')
                        : opt.status === 'unreachable'
                          ? t('Nicht erreichbar', 'Unreachable')
                          : t('Nicht bestätigt', 'Unconfirmed')}
                    </div>
                  )}
                  <div className="mt-1 text-sm font-bold text-white">
                    {formatDuration(opt.totalTripTimeMin)}
                  </div>
                  <div className="text-[10px] text-slate-400">
                    {opt.stopCount}× ⚡ · ~{formatDecimal(opt.estimatedChargingCostEur, 2)} €
                  </div>
                </button>
              );
            })}
          </div>
          {readySpeeds.length === 0 && (
            <p className="text-xs text-amber-300">
              {t(
                'Kein vorgeschlagenes Tempo erfüllt alle Vorgaben.',
                'None of these speeds meets all trip requirements.',
              )}
            </p>
          )}
        </section>
      )}

      {/* AT/EU Toll, Section Toll & IG-L Advisories (tap-expandable for mobile touch) */}
      {plan.tollAdvisories && plan.tollAdvisories.length > 0 && (
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {plan.tollAdvisories.map((toll) => {
              const expanded = expandedTollId === toll.id;
              return (
                <button
                  key={toll.id}
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => setExpandedTollId(expanded ? null : toll.id)}
                  title={serverText(toll.detail)}
                  className={`inline-flex min-h-8 items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer ${
                    toll.kind === 'igl'
                      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                      : toll.kind === 'section-toll'
                        ? 'border-amber-500/35 bg-amber-500/10 text-amber-200'
                        : 'border-slate-700 bg-card text-slate-300'
                  } ${expanded ? 'ring-2 ring-brand/50' : ''}`}
                >
                  <span>{toll.country}</span>
                  <span>•</span>
                  <span>{serverText(toll.label)}</span>
                </button>
              );
            })}
          </div>
          {expandedTollId &&
            (() => {
              const activeToll = plan.tollAdvisories.find((x) => x.id === expandedTollId);
              if (!activeToll) return null;
              return (
                <div className="rounded-xl border border-white/10 bg-card px-3 py-2 text-xs text-slate-200">
                  <span className="font-bold text-white">
                    {activeToll.country} · {serverText(activeToll.label)}:
                  </span>{' '}
                  {serverText(activeToll.detail)}
                </div>
              );
            })()}
        </div>
      )}

      {/* Holiday Subscription Break-Even Advice ("Lohnt sich ein 1-Monats-Abo?") */}
      {plan.subscriptionAdvice && plan.subscriptionAdvice.length > 0 && (
        <div className="flex items-start gap-2 rounded-2xl border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-200">
          <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
          <div>
            <div className="font-bold text-emerald-100">
              {t('Urlaubs-Abo-Tipp', 'Holiday subscription tip')}
            </div>
            <div className="text-[11px] text-emerald-200/90">
              {serverText(plan.subscriptionAdvice[0].summary)}
            </div>
          </div>
        </div>
      )}

      {/* Post-trip calibration sits above the timeline ONLY right after finishing a drive */}
      {canStart && onApplyCalibration && reviewTrip && (
        <details open className="rounded-xl border border-slate-700">
          <summary className="cursor-pointer p-3 text-sm font-bold text-slate-200">
            {t('Verbrauch nach der Fahrt auswerten', 'Calibrate consumption after drive')}
          </summary>
          <TripReview
            plan={plan}
            history={calibrationHistory}
            capacity={capacity}
            rack={!!bikeRackMounted}
            adjustment={calibration?.adjustment ?? currentCalibrationPct}
            calibration={calibration}
            reading={reading}
            save={onApplyCalibration}
          />
        </details>
      )}

      {/* Clean Segmented Tabs: Route & Laden | Physik & Wetter (Hick's Law / Progressive Disclosure) */}
      <div className="grid grid-cols-2 rounded-xl border border-slate-800 bg-slate-900/80 p-1">
        <button
          type="button"
          onClick={() => setActiveTab('timeline')}
          className={`flex h-9 items-center justify-center gap-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
            activeTab === 'timeline'
              ? 'bg-slate-800 text-white shadow'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <RouteIcon className="h-3.5 w-3.5 text-emerald-400" />
          {t('Route & Laden', 'Route & Charging')}{' '}
          {plan.chargingStops.length > 0 ? `(${plan.chargingStops.length})` : ''}
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('physics')}
          className={`flex h-9 items-center justify-center gap-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
            activeTab === 'physics'
              ? 'bg-slate-800 text-white shadow'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Activity className="h-3.5 w-3.5 text-sky-400" />
          {t('Physik & Wetter', 'Physics & Weather')}
        </button>
      </div>

      {/* TAB 1: Vertical Route Timeline */}
      {activeTab === 'timeline' && (
        <div className="relative pl-5 space-y-3 before:absolute before:left-[9px] before:top-3 before:bottom-3 before:w-[2px] before:bg-slate-800">
          {/* Start Node */}
          <div className="relative flex items-center justify-between gap-2 rounded-xl border border-slate-800/90 bg-slate-900/70 px-3.5 py-2.5">
            <span className="absolute -left-5 flex h-5 w-5 items-center justify-center rounded-full border-2 border-slate-950 bg-emerald-500 text-[10px] font-black text-slate-950">
              A
            </span>
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold text-white">
                {serverText(plan.origin.label)}
              </div>
              <div className="text-[11px] text-slate-400">
                {t('Abfahrt', 'Departure')} {schedule && scheduledTime(schedule.departureTimeIso)}
              </div>
            </div>
            <span
              className={`num shrink-0 rounded-lg border px-2 py-0.5 text-xs font-bold ${socBadgeClass(
                summary.startSocPct,
              )}`}
            >
              {summary.startSocPct} %
            </span>
          </div>

          {/* Charging Stops */}
          {visits.map(({ place, stopIndex: idx, km }, i) => {
            const legKm = Math.max(0, km - (visits[i - 1]?.km ?? 0));
            if (idx < 0) {
              const depSoc =
                'departureSocPct' in place && typeof place.departureSocPct === 'number'
                  ? place.departureSocPct
                  : undefined;
              const waypointIndex = plan.waypoints.indexOf(place);
              const overnight = schedule?.stops.find(
                (stop) => stop.kind === 'overnight' && stop.index === waypointIndex,
              );
              return (
                <div key={'via-' + i} className="space-y-2">
                  <div className="text-xs text-slate-400">
                    ↓ {Math.round(legKm)} km {t('fahren', 'drive')}
                  </div>
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-violet-400/30 bg-violet-400/10 px-3 py-2 text-sm">
                    <div className="min-w-0">
                      <div className="text-xs text-violet-200">
                        {t('Zwischenziel', 'Waypoint')} · km {Math.round(km)}
                      </div>
                      <strong className="block truncate">{serverText(place.label)}</strong>
                      {overnight && (
                        <div className="text-xs text-slate-300 num">
                          {t('Ankunft', 'Arrival')} {scheduledTime(overnight.arrivalTimeIso)} ·{' '}
                          {t('Weiterfahrt', 'Resume')} {scheduledTime(overnight.departureTimeIso)}
                        </div>
                      )}
                    </div>
                    {depSoc !== undefined && (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-violet-400/40 bg-violet-500/20 px-2.5 py-0.5 text-[11px] font-bold text-violet-100 num">
                        <Moon className="h-3 w-3" /> {t('Abfahrt', 'Depart')} {depSoc} %
                      </span>
                    )}
                  </div>
                </div>
              );
            }
            const stop = plan.chargingStops[idx];
            const stNote = findNote(stop.station.id);
            const timing = schedule?.stops.find(
              (item) => item.kind === 'charging' && item.index === idx,
            );
            return (
              <ChargingStopCard
                key={i}
                stop={stop}
                legKm={legKm}
                scheduledArrival={timing && scheduledTime(timing.arrivalTimeIso)}
                stNote={stNote}
                isEditingNote={editingNoteStationId === stop.station.id}
                noteDraft={noteDraft}
                onNoteDraftChange={setNoteDraft}
                onStartEditNote={() => {
                  setEditingNoteStationId(stop.station.id);
                  setNoteDraft(stNote?.note ?? '');
                }}
                onCloseEditNote={() => setEditingNoteStationId(null)}
                onSwapCharger={onSwapCharger}
                onExcludeCharger={onExcludeCharger}
                lockedTargetSocPct={lockedChargerTargets?.[stop.station.id]}
                onSetStopTarget={onSetStopTarget}
                onSaveStationNote={onSaveStationNote}
              />
            );
          })}

          {/* Final Leg & Destination Node */}
          <div className="pl-1 text-[11px] font-medium text-slate-400 num">
            ↓ {finalLegKm.toFixed(0)} km {t('fahren', 'drive')}
          </div>
          <div className="relative rounded-xl border border-slate-800/90 bg-slate-900/70 px-3.5 py-2.5 space-y-2.5">
            <span className="absolute -left-5 top-3.5 flex h-5 w-5 items-center justify-center rounded-full border-2 border-slate-950 bg-sky-400 text-[10px] font-black text-slate-950">
              <Flag className="h-2.5 w-2.5" />
            </span>
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold text-white">
                  {plan.roundTrip
                    ? `${serverText(plan.origin.label)} (${t('über', 'via')} ${serverText(plan.destination.label)})`
                    : serverText(plan.destination.label)}
                </div>
                <div className="text-[11px] text-slate-400 num">
                  {t('Gesamt', 'Total')} {summary.totalEnergyConsumedKwh.toFixed(1)} kWh{' '}
                  {t('verbraucht', 'used')}
                </div>
              </div>
              <span
                className={`num shrink-0 rounded-lg border px-2 py-0.5 text-xs font-bold ${socBadgeClass(
                  summary.arrivalSocPct,
                )}`}
              >
                {summary.arrivalSocPct < 0 ? '—' : Math.round(summary.arrivalSocPct) + ' %'}
              </span>
            </div>

            <DestinationChargersSection
              chargers={destChargers}
              loading={loadingDestChargers}
              error={destChargersError}
              onToggleLoad={handleLoadDestChargers}
            />
          </div>
        </div>
      )}

      {/* TAB 2: Full Physics, Elevation, Weather & Energy Breakdown */}
      {activeTab === 'physics' && <PhysicsWeatherTab plan={plan} minChargerSoc={minChargerSoc} />}

      {/* Pre-drive calibration sits neatly below the timeline so Charging Stop #1 stays above the fold */}
      {canStart && onApplyCalibration && !reviewTrip && (
        <details className="rounded-xl border border-slate-700">
          <summary className="cursor-pointer p-3 text-sm font-bold text-slate-200">
            {t('Verbrauch nach der Fahrt auswerten', 'Calibrate consumption after drive')}
          </summary>
          <TripReview
            plan={plan}
            history={calibrationHistory}
            capacity={capacity}
            rack={!!bikeRackMounted}
            adjustment={calibration?.adjustment ?? currentCalibrationPct}
            calibration={calibration}
            reading={reading}
            save={onApplyCalibration}
          />
        </details>
      )}
    </div>
  );
}
