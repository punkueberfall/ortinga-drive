import {
  AlertTriangle,
  ArrowRight,
  Ban,
  ExternalLink,
  Flame,
  MessageSquare,
  RefreshCw,
  ThumbsUp,
  Utensils,
} from 'lucide-react';
import { getNetworkById } from '../../../shared/networks';
import { AVOIDED_NOTE, toggleStationHealth } from '../../lib/stationNotes';
import type { PlannedChargingStop, StationHealthStatus, StationNote } from '../../../shared/types';
import { availabilityInfo } from '../../lib/availability';
import { formatDecimal, useI18n } from '../../lib/i18n';
import { serverText } from '../../lib/serverTexts';

interface ChargingStopCardProps {
  stop: PlannedChargingStop;
  legKm: number;
  scheduledArrival?: string;
  stNote: StationNote | null;
  isEditingNote: boolean;
  noteDraft: string;
  onNoteDraftChange: (val: string) => void;
  onStartEditNote: () => void;
  onCloseEditNote: () => void;
  onSwapCharger: (oldId: string, newId: string) => void;
  onExcludeCharger: (chargerId: string) => void;
  lockedTargetSocPct?: number;
  onSetStopTarget?: (chargerId: string, targetSocPct: number | null) => void;
  onSaveStationNote?: (note: StationNote | null, stationId: string) => void;
}

export function ChargingStopCard({
  stop,
  legKm,
  scheduledArrival,
  stNote,
  isEditingNote,
  noteDraft,
  onNoteDraftChange,
  onStartEditNote,
  onCloseEditNote,
  onSwapCharger,
  onExcludeCharger,
  lockedTargetSocPct,
  onSetStopTarget,
  onSaveStationNote,
}: ChargingStopCardProps) {
  const { t } = useI18n();
  const net = getNetworkById(stop.station.networkId);
  const avail = availabilityInfo(stop.station.availability);
  const am = stop.nearbyAmenities;
  const pullThrough = Boolean(stop.station.pullThrough || am?.pullThrough);
  const congestion = stop.station.congestionRisk;

  const amenityPills = [
    pullThrough ? t('🚐 Durchfahrt', '🚐 Pull-through') : null,
    am?.open24_7 ? '🕒 24/7' : null,
    am?.lit ? t('💡 Beleuchtet', '💡 Lit') : null,
    am?.restroom ? t('🚻 WC', '🚻 Restroom') : null,
    am?.restaurant ? t('🍽️ Essen', '🍽️ Food') : null,
    am?.fastFood && !am?.restaurant ? t('🍔 Imbiss', '🍔 Fast food') : null,
    am?.cafe ? t('☕ Kaffee', '☕ Coffee') : null,
    am?.supermarket ? t('🛒 Markt', '🛒 Market') : null,
    am?.shelter ? t('⛱️ Dach', '⛱️ Canopy') : null,
  ].filter((x): x is string => Boolean(x));

  const setHealth = (status: StationHealthStatus) => {
    if (!onSaveStationNote) return;
    const next = toggleStationHealth(stNote, stop.station, status);
    onSaveStationNote(next, stop.station.id);
    if (next.healthStatus === 'broken') {
      onExcludeCharger(stop.station.id);
    }
  };

  return (
    <div className="space-y-2">
      <div className="pl-1 text-[11px] font-medium text-slate-400 num">
        ↓ {legKm.toFixed(0)} km {t('fahren', 'drive')}
      </div>

      <div className="relative rounded-2xl border border-amber-500/25 bg-field p-3.5 space-y-2.5 shadow-sm">
        <span className="absolute -left-5 top-4 flex h-5 w-5 items-center justify-center rounded-full border-2 border-slate-950 bg-amber-400 text-[10px] font-black text-slate-950">
          ⚡
        </span>

        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="truncate text-sm font-bold text-white">
                {serverText(stop.station.name)}
              </span>
              {net && (
                <span
                  className="rounded-md px-1.5 py-0.5 text-[10px] font-bold text-always-white"
                  style={{ backgroundColor: `${net.color}dd` }}
                >
                  {net.name}
                </span>
              )}
              {stop.isMealBreakStop && (
                <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300">
                  <Utensils className="h-2.5 w-2.5" /> {t('Pause', 'Break')}
                </span>
              )}
              {stNote?.rating === 'favorite' && (
                <span className="rounded-md bg-amber-400/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                  ★ {t('Favorit', 'Favorite')}
                </span>
              )}
              {stNote?.healthStatus === 'working' && (
                <span className="rounded-md bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300">
                  ✓ {t('Verifiziert', 'Verified')}
                </span>
              )}
              {stNote?.healthStatus === 'throttled' && (
                <span className="rounded-md bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                  🐢 {t('Gedrosselt', 'Throttled')}
                </span>
              )}
              {stNote?.healthStatus === 'broken' && (
                <span className="rounded-md bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-bold text-rose-300">
                  ⚠ {t('Defekt gemeldet', 'Reported broken')}
                </span>
              )}
            </div>
            {scheduledArrival && (
              <div className="mt-0.5 text-xs text-slate-300 num">
                {t('Ankunft', 'Arrival')} {scheduledArrival}
              </div>
            )}
            <div className="mt-0.5 text-xs text-slate-400 num">
              {stop.station.operator} • max. {stop.station.maxPowerKw} kW CCS • km{' '}
              {Math.round(stop.distanceFromStartKm)}
              {stop.detourKm > 0.5 && ` (+${stop.detourKm.toFixed(1)} km)`}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {avail && (
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-bold num ${
                  avail.full
                    ? 'bg-rose-500/15 text-rose-300 border border-rose-500/35'
                    : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/35'
                }`}
              >
                {avail.text} · {avail.detail}
              </span>
            )}
            <button
              type="button"
              onClick={() => onExcludeCharger(stop.station.id)}
              aria-label={t(
                'Diesen Lader ausschließen & neu planen',
                'Exclude this charger & replan',
              )}
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-700/80 text-slate-400 hover:border-rose-500/50 hover:text-rose-300 transition cursor-pointer"
              title={t('Diesen Lader ausschließen & neu planen', 'Exclude this charger & replan')}
            >
              <Ban className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Charge Progress Row */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-card px-3 py-2 text-xs num">
          <div className="flex items-center gap-1.5 font-bold">
            <span className="text-amber-300">{Math.round(stop.arrivalSocPct)} %</span>
            <ArrowRight className="h-3.5 w-3.5 text-slate-500" />
            <span className="text-emerald-400">{Math.round(stop.departureSocPct)} %</span>
            <span className="font-normal text-slate-400">
              (+{stop.energyAddedKwh.toFixed(1)} kWh)
            </span>
          </div>
          <div className="flex items-center gap-2.5">
            <span className="font-bold text-amber-300">
              ~{Math.round(stop.chargeTimeMin)} {t('Min', 'min')}
            </span>
            <span className="font-semibold text-emerald-300">
              ~{formatDecimal(stop.estimatedCostEur, 2)} €
            </span>
            <span className="hidden sm:flex items-center gap-1 text-slate-400">
              <Flame className="h-3 w-3 text-orange-400" /> Ø {Math.round(stop.avgChargePowerKw)} kW
            </span>
          </div>
        </div>

        {/* 1-Tap "Charge Longer Here" Per-Stop Target Override */}
        {onSetStopTarget && (
          <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] num">
            <span className="text-slate-400 font-medium">
              {t('Hier länger laden:', 'Charge longer here:')}
            </span>
            <div className="flex items-center gap-1.5">
              {[
                { pct: 90, labelDe: 'Auf 90 %', labelEn: 'To 90%' },
                { pct: 100, labelDe: 'Voll (100 %)', labelEn: 'Full (100%)' },
              ].map((opt) => {
                const active = lockedTargetSocPct === opt.pct;
                return (
                  <button
                    key={opt.pct}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onSetStopTarget(stop.station.id, active ? null : opt.pct)}
                    className={`min-h-8 rounded-lg border px-2.5 py-1 font-semibold transition cursor-pointer ${
                      active
                        ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-200'
                        : 'border-white/10 bg-card text-slate-300 hover:border-emerald-500/40 hover:text-white'
                    }`}
                  >
                    {t(opt.labelDe, opt.labelEn)}
                  </button>
                );
              })}
              {lockedTargetSocPct !== undefined && (
                <button
                  type="button"
                  onClick={() => onSetStopTarget(stop.station.id, null)}
                  className="min-h-8 rounded-lg border border-slate-700/80 bg-slate-800/70 px-2 py-1 font-semibold text-slate-300 hover:text-white transition cursor-pointer"
                  title={t('Automatisches Ladeziel wiederherstellen', 'Restore automatic target')}
                >
                  Auto
                </button>
              )}
            </div>
          </div>
        )}

        {/* Historical Congestion Hint (from KV anonymous stall snapshots) */}
        {congestion && congestion.busyPct >= 65 && (
          <div className="flex items-center gap-1.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200 num">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
            <span>
              {t(
                `Auslastungs-Hinweis: Station ist historisch oft belegt (Ø ${congestion.busyPct} %, ${congestion.sampleCount} Messungen).`,
                `Congestion risk: station is frequently busy (avg ${congestion.busyPct}%, ${congestion.sampleCount} snapshots).`,
              )}
            </span>
          </div>
        )}

        {/* Real Nearby Amenities (250m OSM) + Pull-Through */}
        {(amenityPills.length > 0 || (am?.highlights?.length ?? 0) > 0) && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            {amenityPills.map((pill) => (
              <span key={pill} className="rounded-full bg-slate-800/90 px-2 py-0.5 text-slate-200">
                {pill}
              </span>
            ))}
            {am?.highlights && am.highlights.length > 0 && (
              <span className="truncate text-[10px] text-slate-400">
                ({am.highlights.join(', ')})
              </span>
            )}
          </div>
        )}

        {(stop.preconditioningRecommendedMinBefore ?? 0) > 0 && (
          <div className="flex items-start gap-1.5 rounded-xl border border-orange-500/30 bg-orange-500/10 px-2.5 py-1.5 text-[11px] text-orange-200">
            <Flame className="mt-0.5 h-3.5 w-3.5 shrink-0 text-orange-400" />
            <span>
              {serverText(stop.coldBatteryWarning ?? '') ||
                t(
                  `Winter-Tipp: Akku ca. ${stop.preconditioningRecommendedMinBefore} Min vorher vorheizen${stop.preconditioningEnergyKwh ? ` (~${stop.preconditioningEnergyKwh.toFixed(1)} kWh)` : ''}.`,
                  `Winter tip: precondition the battery for about ${stop.preconditioningRecommendedMinBefore} min beforehand${stop.preconditioningEnergyKwh ? ` (~${stop.preconditioningEnergyKwh.toFixed(1)} kWh)` : ''}.`,
                )}
            </span>
          </div>
        )}

        {stop.bestCardQuote?.idleFeeWarning && (
          <div className="flex items-center gap-1.5 rounded-xl border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
            <span>{serverText(stop.bestCardQuote.idleFeeWarning)}</span>
          </div>
        )}

        {/* Best Card Recommendation + 1-Click Verification Links */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-1.5">
            {stop.bestCardQuote && (
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/12 px-2 py-0.5 font-semibold text-emerald-200">
                {t('Beste Karte:', 'Best card:')} {serverText(stop.bestCardQuote.cardName)} (
                {serverText(stop.bestCardQuote.billingLabel)})
              </span>
            )}
            {stop.adHocQuote &&
              stop.bestCardQuote &&
              !stop.bestCardQuote.isAdHoc &&
              stop.adHocQuote.estimatedCostEur > stop.bestCardQuote.estimatedCostEur + 0.5 && (
                <span className="text-slate-400 num">
                  Ad-hoc {formatDecimal(stop.adHocQuote.estimatedCostEur, 2)} €
                </span>
              )}
          </div>
          <div className="flex items-center gap-2.5">
            <a
              href={`https://www.chargeprice.app/?poi_lat=${stop.station.lat.toFixed(5)}&poi_lng=${stop.station.lng.toFixed(5)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-0.5 text-sky-400 hover:text-sky-300 font-semibold"
              title={t('Alle Ladekarten-Tarife vergleichen', 'Compare all charging card tariffs')}
            >
              Chargeprice <ExternalLink className="h-2.5 w-2.5" />
            </a>
            <a
              href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${stop.station.name} ${stop.station.lat.toFixed(5)},${stop.station.lng.toFixed(5)}`)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-0.5 text-slate-300 hover:text-white font-semibold"
              title={t(
                'Google Maps Bewertungen & StreetView prüfen',
                'Check Google Maps reviews & Street View',
              )}
            >
              {t('Bewertungen', 'Reviews')} <ExternalLink className="h-2.5 w-2.5" />
            </a>
            <a
              href={`https://www.plugshare.com/?latitude=${stop.station.lat.toFixed(5)}&longitude=${stop.station.lng.toFixed(5)}&spanLat=0.02&spanLng=0.02`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-0.5 text-emerald-400 hover:text-emerald-300 font-semibold"
              title={t('Station auf PlugShare prüfen', 'Check station on PlugShare')}
            >
              PlugShare <ExternalLink className="h-2.5 w-2.5" />
            </a>
          </div>
        </div>

        <details>
          <summary className="cursor-pointer py-2 text-sm text-slate-200">
            {stop.alternatives.length > 0
              ? `${t('Tarife, Status & Alternativen', 'Tariffs, health & backups')} (${stop.alternatives.length})`
              : t('Tarife & Stationsstatus', 'Tariffs & station health')}
          </summary>

          {/* All-Card Tariff Comparison Table */}
          {stop.allQuotes && stop.allQuotes.length > 1 && (
            <div className="mb-2 space-y-1 rounded-xl bg-card p-2.5 text-[11px] num">
              <div className="font-semibold text-slate-300">
                {t('Ladekarten-Vergleich an diesem Stopp', 'Card tariff comparison here')}
              </div>
              {stop.allQuotes.slice(0, 5).map((q, qi) => (
                <div
                  key={`${q.cardId}-${qi}`}
                  className={`flex items-center justify-between gap-2 ${
                    qi === 0 ? 'font-bold text-emerald-300' : 'text-slate-300'
                  }`}
                >
                  <span className="truncate">
                    {qi === 0 ? '✓ ' : ''}
                    {serverText(q.cardName)}
                  </span>
                  <span className="shrink-0">
                    {formatDecimal(q.estimatedCostEur, 2)} € ({serverText(q.billingLabel)})
                  </span>
                </div>
              ))}
            </div>
          )}

          {/* 1-Tap Station Health Status + Personal Note / Blacklist */}
          {onSaveStationNote && (
            <div className="space-y-2 pt-1 border-t border-slate-800/80">
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="text-slate-400 font-semibold">{t('Status:', 'Health:')}</span>
                {(
                  [
                    {
                      id: 'working',
                      label: t('✓ Läuft', '✓ Working'),
                      activeCls: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
                    },
                    {
                      id: 'throttled',
                      label: t('🐢 Gedrosselt', '🐢 Throttled'),
                      activeCls: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
                    },
                    {
                      id: 'broken',
                      label: t('⚠ Defekt', '⚠ Broken'),
                      activeCls: 'bg-rose-500/20 text-rose-300 border-rose-500/40',
                    },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setHealth(item.id)}
                    className={`rounded-lg border px-2 py-1 font-semibold transition cursor-pointer ${
                      stNote?.healthStatus === item.id
                        ? item.activeCls
                        : 'border-slate-700/80 bg-slate-800/70 text-slate-300 hover:text-white'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              {stNote?.note && !isEditingNote && (
                <div className="rounded-lg bg-card px-2.5 py-1.5 text-[11px] text-slate-300">
                  📝 {stNote.note}
                </div>
              )}
              {isEditingNote ? (
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={noteDraft}
                    onChange={(e) => onNoteDraftChange(e.target.value)}
                    placeholder={t(
                      'z. B. Gute Bäckerei, gut mit Fahrradträger...',
                      'e.g. good bakery, fits with bike rack...',
                    )}
                    className="h-8 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 text-xs text-white outline-none focus:border-emerald-400"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      onSaveStationNote(
                        {
                          stationId: stop.station.id,
                          name: stop.station.name,
                          rating: stNote?.rating ?? 'note',
                          healthStatus: stNote?.healthStatus,
                          note: noteDraft.trim(),
                          updatedAt: new Date().toISOString(),
                        },
                        stop.station.id,
                      );
                      onCloseEditNote();
                    }}
                    className="h-8 rounded-lg bg-brand-fill px-2.5 text-xs font-bold text-on-brand-fill cursor-pointer"
                  >
                    OK
                  </button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() =>
                      onSaveStationNote(
                        stNote?.rating === 'favorite'
                          ? null
                          : {
                              stationId: stop.station.id,
                              name: stop.station.name,
                              rating: 'favorite',
                              healthStatus: stNote?.healthStatus,
                              note: stNote?.note ?? '',
                              updatedAt: new Date().toISOString(),
                            },
                        stop.station.id,
                      )
                    }
                    className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 font-semibold transition cursor-pointer ${
                      stNote?.rating === 'favorite'
                        ? 'bg-amber-400/20 text-amber-300'
                        : 'bg-slate-800/70 text-slate-300 hover:text-amber-300'
                    }`}
                  >
                    <ThumbsUp className="h-3 w-3" />
                    {stNote?.rating === 'favorite'
                      ? t('Lieblingslader', 'Favorite')
                      : t('Merken', 'Save')}
                  </button>
                  <button
                    type="button"
                    onClick={onStartEditNote}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-800/70 px-2 py-1 text-slate-300 hover:text-white transition cursor-pointer"
                  >
                    <MessageSquare className="h-3 w-3" />
                    {stNote?.note ? t('Notiz ändern', 'Edit note') : t('Notiz', 'Note')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onSaveStationNote(
                        {
                          stationId: stop.station.id,
                          name: stop.station.name,
                          rating: 'avoid',
                          healthStatus: stNote?.healthStatus,
                          note: stNote?.note || t(AVOIDED_NOTE.de, AVOIDED_NOTE.en),
                          updatedAt: new Date().toISOString(),
                        },
                        stop.station.id,
                      );
                      onExcludeCharger(stop.station.id);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-800/70 px-2 py-1 text-slate-400 hover:bg-rose-500/15 hover:text-rose-300 transition cursor-pointer"
                    title={t(
                      'Dauerhaft meiden, auf allen Geräten. Rückgängig: Einstellungen → Ladekarten & Netze',
                      'Always avoid, on all devices. Undo: Settings → Charging Cards & Networks',
                    )}
                  >
                    <Ban className="h-3 w-3" /> {t('Nie wieder', 'Never again')}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Nearby 1-Click Alternatives */}
          {stop.alternatives.length > 0 && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="flex items-center gap-1 text-slate-400">
                <RefreshCw className="h-3 w-3" /> {t('Tauschen:', 'Swap:')}
              </span>
              {stop.alternatives.slice(0, 3).map((alt) => (
                <button
                  key={alt.id}
                  type="button"
                  onClick={() => onSwapCharger(stop.station.id, alt.id)}
                  className="rounded-lg border border-slate-700/80 bg-slate-800/70 px-2 py-1 text-slate-200 hover:border-emerald-500/50 hover:text-emerald-300 transition cursor-pointer"
                >
                  {alt.operator} ({alt.maxPowerKw} kW)
                </button>
              ))}
            </div>
          )}
        </details>
      </div>
    </div>
  );
}
