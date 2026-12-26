import {
  ArrowLeft,
  Bike,
  CalendarClock,
  Check,
  ChevronRight,
  CircleDollarSign,
  Disc,
  Gauge,
  Globe,
  PlugZap,
  RouteOff,
  Ship,
  Thermometer,
  TrafficCone,
  Utensils,
  Wind,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useState } from 'react';
import { CHARGING_NETWORKS } from '../../shared/networks';
import { resolveCargoMode } from '../../shared/physics';
import {
  DEFAULT_TIRE_PROFILE,
  TIRE_EFFICIENCY_CRR,
  TIRE_PRESETS,
  estimateTireConsumptionDeltaPct,
} from '../../shared/tires';
import type {
  CargoMode,
  ChargeStopStrategy,
  LatLng,
  TireEfficiencyClass,
  TireProfile,
  TireSeason,
  TripOptions,
  WeatherMode,
  WheelSizeDelta,
} from '../../shared/types';
import { PillSlider, Switch } from './Controls';
import { useDialog } from '../lib/useDialog';
import { formatDecimal, useI18n } from '../lib/i18n';
import { CHARGE_AT_DESTINATION_SOC_PCT, placeKey } from '../lib/tripOptions';

interface PlanOptionsModalProps {
  initialSection?: 'routing' | 'charging';
  options: TripOptions;
  origin: LatLng | null;
  destination: LatLng | null;
  excludedChargerCount: number;
  onClearExcludedChargers: () => void;
  onApply: (next: TripOptions) => void;
  onEditNetworks: () => void;
  onClose: () => void;
}

function toDatetimeLocalValue(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function PlanOptionsModal({
  initialSection = 'routing',
  options,
  origin,
  destination,
  excludedChargerCount,
  onClearExcludedChargers,
  onApply,
  onEditNetworks,
  onClose,
}: PlanOptionsModalProps) {
  const dialogRef = useDialog(onClose);
  const { t } = useI18n();
  const [section, setSection] = useState<'routing' | 'charging'>(initialSection);
  const [draft, setDraft] = useState<TripOptions>({
    ...options,
    avoid: { ...options.avoid },
    amenities: { ...options.amenities },
  });

  const tripEnd = draft.roundTrip ? origin : destination;
  const chargeAtDestination = Boolean(tripEnd && draft.chargeAtDestination === placeKey(tripEnd));
  const preferServiceAreas = Object.values(draft.amenities).some(Boolean);
  const preferredCount = CHARGING_NETWORKS.filter(
    (n) => draft.networkPreferences[n.id] === 'prefer',
  ).length;
  const activeCardsCount = (draft.chargingCards ?? []).filter((c) => c.enabled).length;
  const strategies: Array<{ id: ChargeStopStrategy; label: string; hint: string }> = [
    {
      id: 'optimal',
      label: 'Optimal',
      hint: t(
        'Beste Balance zwischen schnellster Ankunft (10–80 % Ladefenster) und deinen Präferenzen.',
        'Best balance between fastest arrival (10–80% charging window) and your preferences.',
      ),
    },
    {
      id: 'fewer',
      label: t('Weniger', 'Fewer'),
      hint: t(
        'Lädt etwas höher (~88 %), um kurze Zwischenstopps einzusparen.',
        'Charges slightly higher (~88%) to avoid short extra stops.',
      ),
    },
    {
      id: 'fewest',
      label: t('Minimal', 'Fewest'),
      hint: t(
        'So wenige Ladestopps wie möglich — nutzt den Akku bis ans Ladelimit aus.',
        'As few charging stops as possible — uses your battery up to the charge limit.',
      ),
    },
  ];
  const weatherModes: Array<{ id: WeatherMode; label: string }> = [
    { id: 'realtime', label: t('Echtzeit', 'Real-time') },
    { id: 'seasonal', label: t('Saisonal', 'Seasonal') },
    { id: 'manual', label: t('Manuell', 'Manual') },
  ];
  const activeStrategy = strategies.find((s) => s.id === draft.chargeStopStrategy) ?? strategies[0];

  const handleSave = () => {
    const synced: TripOptions = {
      ...draft,
      useLiveWeather: draft.weatherMode === 'realtime',
    };
    onApply(synced);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 p-0 sm:p-4 backdrop-blur-sm">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={t('Routenoptionen', 'Route options')}
        tabIndex={-1}
        className="max-h-[calc(92dvh-env(safe-area-inset-top))] w-full sm:max-w-[460px] overflow-y-auto rounded-t-[28px] sm:rounded-[28px] border border-white/10 bg-surface shadow-2xl"
      >
        {/* Top Header: Round Back/Close — Title — Round Apply Check */}
        <div className="sticky top-0 z-10 flex items-center justify-between bg-surface/95 px-5 py-4 backdrop-blur-md">
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-card-hover text-slate-200 hover:bg-raised transition cursor-pointer"
            title={t('Zurück', 'Back')}
            aria-label={t('Zurück', 'Back')}
          >
            <ArrowLeft aria-hidden="true" className="h-5 w-5" />
          </button>

          <h2 className="text-lg font-bold text-white tracking-tight">
            {section === 'routing' ? 'Routing' : t('Laden', 'Charging')}
          </h2>

          <button
            type="button"
            onClick={handleSave}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-brand-fill text-on-brand-fill hover:bg-brand-fill-hover transition cursor-pointer shadow-lg"
            title={t('Übernehmen', 'Apply')}
            aria-label={t('Übernehmen', 'Apply')}
          >
            <Check aria-hidden="true" className="h-5 w-5 stroke-[2.5]" />
          </button>
        </div>

        {/* Clean 2-Segment Section Switcher: Routing | Laden */}
        <div className="px-5 pb-4">
          <div className="grid grid-cols-2 rounded-full bg-card p-1">
            <button
              type="button"
              onClick={() => setSection('routing')}
              className={`h-9 rounded-full text-sm font-semibold transition cursor-pointer ${
                section === 'routing'
                  ? 'bg-inverse text-on-inverse shadow'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              {t('Routing & Wetter', 'Routing & Weather')}
            </button>
            <button
              type="button"
              onClick={() => setSection('charging')}
              className={`h-9 rounded-full text-sm font-semibold transition cursor-pointer ${
                section === 'charging'
                  ? 'bg-inverse text-on-inverse shadow'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              {t('Laden & Akku', 'Charging & Battery')}
            </button>
          </div>
        </div>

        {/* SECTION 1: ROUTING */}
        {section === 'routing' && (
          <div className="space-y-6 px-5 pb-6">
            <section className="space-y-2">
              <h3 className="text-sm font-bold">
                {t('Fahrprofil übernehmen', 'Apply driving profile')}
              </h3>
              <p className="text-xs text-slate-300">
                {t(
                  'Ändert Tempo, Fahrradträger und Zielreserve. Danach einzeln anpassbar.',
                  'Sets highway speed, bike rack, and arrival reserve. Adjustable individually afterwards.',
                )}
              </p>
              <div className="grid grid-cols-2 gap-2">
                {[
                  { label: t('Alltag', 'Daily'), speed: 130, rack: false, reserve: 15 },
                  { label: 'Eco', speed: 110, rack: false, reserve: 15 },
                  { label: t('Fahrradträger', 'Bike rack'), speed: 120, rack: true, reserve: 20 },
                  { label: 'Winter', speed: 115, rack: false, reserve: 20 },
                ].map(({ label, speed, rack, reserve }) => (
                  <button
                    type="button"
                    key={label}
                    aria-pressed={
                      draft.maxHighwaySpeedKmh === speed &&
                      draft.bikeRackMounted === rack &&
                      draft.minDestinationSocPct === reserve
                    }
                    onClick={() =>
                      setDraft({
                        ...draft,
                        maxHighwaySpeedKmh: speed,
                        bikeRackMounted: rack,
                        cargoMode: rack ? 'bike_rack' : 'none',
                        minDestinationSocPct: reserve,
                      })
                    }
                    className="rounded-xl bg-card border border-transparent aria-pressed:border-emerald-300 px-3 py-2 text-left"
                  >
                    <strong className="text-sm">{label}</strong>
                    <span className="block text-xs text-slate-300">
                      {speed} km/h · {t('Ziel', 'Arrival')} {reserve} %
                    </span>
                  </button>
                ))}
              </div>
            </section>
            {/* Optimization Goal: Fastest vs Cheapest vs Scenic */}
            <div className="space-y-2">
              <div className="text-sm font-semibold text-white">
                {t('Optimierungsziel', 'Optimization goal')}
              </div>
              <div className="grid grid-cols-3 rounded-full bg-raised p-1 gap-0.5">
                <button
                  type="button"
                  onClick={() => setDraft({ ...draft, routeOptimizationGoal: 'fastest' })}
                  className={`h-10 rounded-full text-xs sm:text-sm font-semibold transition cursor-pointer ${
                    (draft.routeOptimizationGoal ?? 'fastest') === 'fastest'
                      ? 'bg-inverse text-on-inverse shadow'
                      : 'text-slate-200 hover:text-white'
                  }`}
                >
                  ⚡ {t('Schnellste', 'Fastest')}
                </button>
                <button
                  type="button"
                  onClick={() => setDraft({ ...draft, routeOptimizationGoal: 'cheapest' })}
                  className={`h-10 rounded-full text-xs sm:text-sm font-semibold transition cursor-pointer ${
                    draft.routeOptimizationGoal === 'cheapest'
                      ? 'bg-brand-fill text-on-brand-fill shadow'
                      : 'text-slate-200 hover:text-white'
                  }`}
                >
                  💶 {t('Günstigste', 'Cheapest')}
                </button>
                <button
                  type="button"
                  onClick={() => setDraft({ ...draft, routeOptimizationGoal: 'scenic' })}
                  className={`h-10 rounded-full text-xs sm:text-sm font-semibold transition cursor-pointer ${
                    draft.routeOptimizationGoal === 'scenic'
                      ? 'bg-sky-400 text-slate-950 shadow'
                      : 'text-slate-200 hover:text-white'
                  }`}
                >
                  🏔️ {t('Scenic', 'Scenic')}
                </button>
              </div>
              <p className="text-xs leading-relaxed text-slate-400">
                {draft.routeOptimizationGoal === 'cheapest'
                  ? t(
                      'Minimiert deine gesamten Ladekosten (€) anhand deiner Ladekarten & E-Control-Live-Preise.',
                      'Minimizes total charging cost (€) using your charging cards & live ad-hoc tariffs.',
                    )
                  : draft.routeOptimizationGoal === 'scenic'
                    ? t(
                        'Panoramaroute abseits der Autobahn: bevorzugt kurvige & hügelige Nebenstraßen (mit TomTom-Key inkl. Thrilling-Routing).',
                        'Scenic route off the highway: favors winding & hilly secondary roads (uses TomTom Thrilling routing when available).',
                      )
                    : t(
                        'Minimiert die gesamte Reisezeit (Fahrt + Ladezeit + Umwege) über alle Stopp-Kombinationen.',
                        'Minimizes total trip time (driving + charging + detours) across stop combinations.',
                      )}
              </p>
            </div>

            {/* Charge stops 3-way pill */}
            <div className="space-y-2.5">
              <div className="text-sm font-semibold text-white">
                {t('Ladestopps', 'Charging stops')}
              </div>
              <div className="grid grid-cols-3 rounded-full bg-raised p-1">
                {strategies.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setDraft({ ...draft, chargeStopStrategy: s.id })}
                    className={`h-10 rounded-full text-sm font-semibold transition cursor-pointer ${
                      draft.chargeStopStrategy === s.id
                        ? 'bg-inverse text-on-inverse shadow'
                        : 'text-slate-200 hover:text-white'
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
              <p className="text-xs leading-relaxed text-slate-400">{activeStrategy.hint}</p>
            </div>

            {/* Avoid on route — Grouped Card with Toggle Switches */}
            <div className="space-y-2.5">
              <div className="text-sm font-semibold text-white">
                {t('Auf Route vermeiden', 'Avoid on route')}
              </div>
              <div className="divide-y divide-white/8 rounded-2xl bg-card px-4">
                {(
                  [
                    {
                      key: 'tolls',
                      label: t('Maut vermeiden', 'Avoid tolls'),
                      icon: CircleDollarSign,
                    },
                    { key: 'borders', label: t('Grenzen vermeiden', 'Avoid borders'), icon: Globe },
                    {
                      key: 'highways',
                      label: t('Autobahnen vermeiden', 'Avoid highways'),
                      icon: RouteOff,
                    },
                    {
                      key: 'ferriesAndCarTrains',
                      label: t('Fähren & Autozüge vermeiden', 'Avoid ferries & car trains'),
                      icon: Ship,
                    },
                  ] as const
                ).map(({ key, label, icon: Icon }) => (
                  <div
                    key={key}
                    className="flex min-h-[54px] items-center justify-between gap-3 py-2"
                  >
                    <span className="flex items-center gap-3 text-sm font-medium text-slate-100">
                      <Icon className="h-5 w-5 text-slate-300" />
                      {label}
                    </span>
                    <Switch
                      checked={draft.avoid[key]}
                      ariaLabel={label}
                      onChange={(checked) =>
                        setDraft({
                          ...draft,
                          avoid: { ...draft.avoid, [key]: checked },
                        })
                      }
                    />
                  </div>
                ))}
              </div>
            </div>

            {/* Route optimization — Live traffic & Adjust speed + Bike Rack */}
            <div className="space-y-2.5">
              <div className="text-sm font-semibold text-white">
                {t('Routenoptimierung', 'Route optimization')}
              </div>
              <div className="divide-y divide-white/8 rounded-2xl bg-card px-4">
                <div className="flex min-h-[54px] items-center justify-between gap-3 py-2">
                  <span className="flex items-center gap-3 text-sm font-medium text-slate-100">
                    <TrafficCone className="h-5 w-5 text-slate-300" />
                    {t('Live-Verkehr (TomTom)', 'Live traffic (TomTom)')}
                  </span>
                  <Switch
                    checked={draft.useLiveTraffic}
                    ariaLabel={t('Live-Verkehr', 'Live traffic')}
                    onChange={(checked) => setDraft({ ...draft, useLiveTraffic: checked })}
                  />
                </div>

                <div className="flex min-h-[60px] items-center justify-between gap-3 py-2.5">
                  <div className="flex items-start gap-3">
                    <Gauge className="mt-0.5 h-5 w-5 shrink-0 text-slate-300" />
                    <div>
                      <div className="text-sm font-medium text-slate-100">
                        {t('Geschwindigkeit anpassen', 'Allow speed adjustment')}
                      </div>
                      <div className="text-xs text-slate-400">
                        {t(
                          'Erlaubt geringeres Tempo, um das Ziel ohne Zusatzstopp zu erreichen.',
                          'Allows lower highway speed to reach the destination without an extra stop.',
                        )}
                      </div>
                    </div>
                  </div>
                  <Switch
                    checked={draft.allowSpeedAdjustment}
                    ariaLabel={t('Geschwindigkeit anpassen', 'Allow speed adjustment')}
                    onChange={(checked) => setDraft({ ...draft, allowSpeedAdjustment: checked })}
                  />
                </div>

                {/* Meal / Coffee Break Stop Planner */}
                <div className="py-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <Utensils className="mt-0.5 h-5 w-5 shrink-0 text-brand" />
                      <div>
                        <div className="text-sm font-medium text-slate-100">
                          {t('Essens- / Pausen-Stopp einplanen', 'Plan meal / coffee break')}
                        </div>
                        <div className="text-xs text-slate-400">
                          {t(
                            'Bevorzugt einen entspannten Autohof-/Gastro-Stopp im Pausenfenster.',
                            'Prefers a service area with food & restrooms in your break window.',
                          )}
                        </div>
                      </div>
                    </div>
                    <Switch
                      checked={Boolean(draft.mealBreak?.enabled)}
                      ariaLabel={t(
                        'Essens- oder Pausen-Stopp einplanen',
                        'Plan meal / coffee break',
                      )}
                      onChange={(checked) =>
                        setDraft({
                          ...draft,
                          mealBreak: {
                            enabled: checked,
                            afterHours: draft.mealBreak?.afterHours ?? 2.0,
                            durationMin: draft.mealBreak?.durationMin ?? 35,
                          },
                        })
                      }
                    />
                  </div>
                  {draft.mealBreak?.enabled && (
                    <div className="grid grid-cols-2 gap-2 pt-1 pl-8 text-xs">
                      <label className="space-y-1">
                        <span className="text-slate-400">
                          {t('Nach ca. (Std.)', 'After approx. (hrs)')}
                        </span>
                        <select
                          value={draft.mealBreak.afterHours}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              mealBreak: {
                                ...draft.mealBreak!,
                                afterHours: Number(e.target.value),
                              },
                            })
                          }
                          className="h-9 w-full rounded-xl border border-white/10 bg-field px-2.5 text-slate-100"
                        >
                          <option value={1.5}>
                            {t('1,5 Std. (~155 km)', '1.5 hrs (~155 km)')}
                          </option>
                          <option value={2}>{t('2,0 Std. (~210 km)', '2.0 hrs (~210 km)')}</option>
                          <option value={2.5}>
                            {t('2,5 Std. (~260 km)', '2.5 hrs (~260 km)')}
                          </option>
                          <option value={3}>{t('3,0 Std. (~315 km)', '3.0 hrs (~315 km)')}</option>
                        </select>
                      </label>
                      <label className="space-y-1">
                        <span className="text-slate-400">{t('Pausendauer', 'Break duration')}</span>
                        <select
                          value={draft.mealBreak.durationMin}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              mealBreak: {
                                ...draft.mealBreak!,
                                durationMin: Number(e.target.value),
                              },
                            })
                          }
                          className="h-9 w-full rounded-xl border border-white/10 bg-field px-2.5 text-slate-100"
                        >
                          <option value={25}>{t('25 Min (Kaffee)', '25 min (Coffee)')}</option>
                          <option value={35}>{t('35 Min (Essen)', '35 min (Meal)')}</option>
                          <option value={45}>{t('45 Min (Entspannt)', '45 min (Relaxed)')}</option>
                        </select>
                      </label>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Max Highway Speed + Aerodynamic Cargo / Towing Profile */}
            <div className="rounded-2xl bg-card p-4 space-y-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between text-sm">
                  <span className="flex items-center gap-1.5 font-semibold text-white">
                    <Bike className="h-4 w-4 text-amber-300" />
                    {t('Beladung & Anhänger', 'Cargo & towing')}
                  </span>
                  <span className="text-[11px] text-slate-400">
                    {(() => {
                      const cm = resolveCargoMode(draft);
                      if (cm === 'roof_box')
                        return t('+16 % Luftwiderstand · +45 kg', '+16% drag · +45 kg');
                      if (cm === 'trailer_small')
                        return t(
                          '+45 % Drag · +550 kg · max. 100 km/h',
                          '+45% drag · +550 kg · max 100 km/h',
                        );
                      if (cm === 'caravan')
                        return t(
                          '+85 % Drag · +1200 kg · max. 90 km/h',
                          '+85% drag · +1200 kg · max 90 km/h',
                        );
                      if (cm === 'bike_rack')
                        return t('+18 % Luftwiderstand · +42 kg', '+18% drag · +42 kg');
                      return t('Standard-Aerodynamik', 'Standard aerodynamics');
                    })()}
                  </span>
                </div>
                <div className="grid grid-cols-5 gap-1 rounded-2xl bg-field p-1 text-[11px] font-semibold">
                  {(
                    [
                      { id: 'none', label: t('Keine', 'None') },
                      { id: 'bike_rack', label: t('Fahrrad', 'Bike rack') },
                      { id: 'roof_box', label: t('Dachbox', 'Roof box') },
                      { id: 'trailer_small', label: t('Anhänger', 'Trailer') },
                      { id: 'caravan', label: t('Wohnw.', 'Caravan') },
                    ] as Array<{ id: CargoMode; label: string }>
                  ).map((item) => {
                    const active = resolveCargoMode(draft) === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() =>
                          setDraft({
                            ...draft,
                            cargoMode: item.id,
                            bikeRackMounted: item.id === 'bike_rack',
                          })
                        }
                        className={`h-9 rounded-xl px-1 transition cursor-pointer ${
                          active
                            ? 'bg-inverse text-on-inverse shadow'
                            : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        {item.label}
                      </button>
                    );
                  })}
                </div>
              </div>
              <PillSlider
                label={t('Max. Autobahntempo', 'Max highway speed')}
                value={draft.maxHighwaySpeedKmh}
                min={95}
                max={150}
                step={5}
                unit=" km/h"
                accent="sky"
                onChange={(val) => setDraft({ ...draft, maxHighwaySpeedKmh: val })}
              />
              <PillSlider
                label={t('Zuladung / Gepäck', 'Extra payload / luggage')}
                value={draft.extraWeightKg}
                min={0}
                max={450}
                step={15}
                unit=" kg"
                accent="sky"
                compact
                onChange={(val) => setDraft({ ...draft, extraWeightKg: val })}
              />
            </div>

            {/* Tires & Wheels (EU Tire Label 2020/740 Rolling Resistance + Wheel Aero) */}
            {(() => {
              const activeTire: TireProfile = draft.tireProfile ?? DEFAULT_TIRE_PROFILE;
              const deltaPct = estimateTireConsumptionDeltaPct(activeTire);
              const crr = TIRE_EFFICIENCY_CRR[activeTire.efficiencyClass];
              const setTire = (patch: Partial<TireProfile>) =>
                setDraft({
                  ...draft,
                  tireProfile: { ...activeTire, ...patch },
                });
              return (
                <div className="rounded-2xl bg-card p-4 space-y-3.5">
                  <div className="flex items-center justify-between gap-2 text-sm">
                    <span className="flex items-center gap-1.5 font-semibold text-white">
                      <Disc className="h-4 w-4 text-sky-400" />
                      {t('Reifen & Felgen', 'Tires & wheels')}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-bold num ${
                        deltaPct > 0
                          ? 'bg-amber-500/15 text-amber-300'
                          : 'bg-brand-fill/15 text-brand'
                      }`}
                    >
                      {deltaPct > 0
                        ? t(`ca. +${deltaPct} % Verbrauch`, `approx. +${deltaPct}% cons.`)
                        : t('EV-Referenz (±0 %)', 'EV baseline (±0%)')}
                    </span>
                  </div>

                  {/* Quick EV Tire Preset Dropdown */}
                  <label className="block space-y-1 text-xs">
                    <span className="text-slate-400">
                      {t('Reifen-Preset (EU-Label)', 'Tire preset (EU label)')}
                    </span>
                    <select
                      aria-label={t('Reifen-Preset wählen', 'Select tire preset')}
                      value={activeTire.presetId ?? 'custom'}
                      onChange={(e) => {
                        const preset = TIRE_PRESETS.find((p) => p.id === e.target.value);
                        if (!preset) return;
                        setTire({
                          season: preset.season,
                          efficiencyClass: preset.efficiencyClass,
                          presetId: preset.id,
                        });
                      }}
                      className="h-10 w-full rounded-xl border border-white/10 bg-field px-2.5 text-xs font-medium text-slate-100"
                    >
                      {TIRE_PRESETS.map((preset) => (
                        <option key={preset.id} value={preset.id}>
                          {t(preset.labelDe, preset.labelEn)}
                        </option>
                      ))}
                      {!activeTire.presetId && (
                        <option value="custom">
                          {t('Benutzerdefiniert', 'Custom tire setup')}
                        </option>
                      )}
                    </select>
                  </label>

                  {/* Tire Season 3-Way Pill */}
                  <div className="grid grid-cols-3 gap-1 rounded-2xl bg-field p-1 text-xs font-semibold">
                    {(
                      [
                        { id: 'summer', label: t('☀️ Sommer', '☀️ Summer') },
                        { id: 'all_season', label: t('🌦️ Ganzjahr', '🌦️ All-season') },
                        { id: 'winter', label: t('❄️ Winter', '❄️ Winter') },
                      ] as Array<{ id: TireSeason; label: string }>
                    ).map((s) => {
                      const active = activeTire.season === s.id;
                      return (
                        <button
                          key={s.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setTire({ season: s.id, presetId: undefined })}
                          className={`h-9 rounded-xl transition cursor-pointer ${
                            active
                              ? 'bg-inverse text-on-inverse shadow'
                              : 'text-slate-300 hover:text-white'
                          }`}
                        >
                          {s.label}
                        </button>
                      );
                    })}
                  </div>

                  {/* EU Rolling Resistance Label A-E */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-300 font-medium">
                        {t('EU-Rollwiderstandslabel', 'EU rolling resistance label')}
                      </span>
                      <span className="text-[11px] text-slate-400 num">
                        C_rr {formatDecimal(crr, 4)}
                      </span>
                    </div>
                    <div className="grid grid-cols-5 gap-1 rounded-2xl bg-field p-1 text-xs font-extrabold">
                      {(['A', 'B', 'C', 'D', 'E'] as TireEfficiencyClass[]).map((cls) => {
                        const active = activeTire.efficiencyClass === cls;
                        const activeColors: Record<TireEfficiencyClass, string> = {
                          A: 'bg-brand-fill text-on-brand-fill',
                          B: 'bg-emerald-400 text-slate-950',
                          C: 'bg-amber-400 text-slate-950',
                          D: 'bg-orange-400 text-slate-950',
                          E: 'bg-rose-500 text-always-white',
                        };
                        return (
                          <button
                            key={cls}
                            type="button"
                            aria-pressed={active}
                            aria-label={t(`EU-Label Klasse ${cls}`, `EU label class ${cls}`)}
                            onClick={() => setTire({ efficiencyClass: cls, presetId: undefined })}
                            className={`h-9 rounded-xl transition cursor-pointer ${
                              active
                                ? `${activeColors[cls]} shadow`
                                : 'text-slate-300 hover:text-white'
                            }`}
                          >
                            {cls}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Wheel Rim Diameter Delta */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-300 font-medium">
                        {t('Felgengröße', 'Wheel size')}
                      </span>
                      <span className="text-[11px] text-slate-400">
                        {activeTire.wheelSizeDelta === 0
                          ? t('Standard-Aero', 'Standard aero')
                          : activeTire.wheelSizeDelta === 1
                            ? t('+0,009 cw · +10 kg', '+0.009 Cd · +10 kg')
                            : t('+0,018 cw · +22 kg', '+0.018 Cd · +22 kg')}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-1 rounded-2xl bg-field p-1 text-xs font-semibold">
                      {(
                        [
                          { id: 0, label: t('Serie (Aero)', 'OEM Aero') },
                          { id: 1, label: t('+1" Felge', '+1" Rim') },
                          { id: 2, label: t('+2" Sport', '+2" Sport') },
                        ] as Array<{ id: WheelSizeDelta; label: string }>
                      ).map((w) => {
                        const active = activeTire.wheelSizeDelta === w.id;
                        return (
                          <button
                            key={w.id}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setTire({ wheelSizeDelta: w.id })}
                            className={`h-9 rounded-xl transition cursor-pointer ${
                              active
                                ? 'bg-inverse text-on-inverse shadow'
                                : 'text-slate-300 hover:text-white'
                            }`}
                          >
                            {w.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Weather 3-Way Pill: Real-time | Seasonal | Manual */}
            <div className="space-y-3">
              <div className="text-sm font-semibold text-white">{t('Wetter', 'Weather')}</div>
              <div className="grid grid-cols-3 rounded-full bg-raised p-1">
                {weatherModes.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() =>
                      setDraft({
                        ...draft,
                        weatherMode: m.id,
                        useLiveWeather: m.id === 'realtime',
                      })
                    }
                    className={`h-10 rounded-full text-sm font-semibold transition cursor-pointer ${
                      draft.weatherMode === m.id
                        ? 'bg-inverse text-on-inverse shadow'
                        : 'text-slate-200 hover:text-white'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              {draft.weatherMode === 'realtime' && (
                <div className="rounded-2xl bg-card p-3.5 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between text-slate-300">
                    <span className="flex items-center gap-1.5 font-medium">
                      <CalendarClock className="h-4 w-4 text-sky-400" />
                      {t('Abfahrtszeit (stündliche Prognose)', 'Departure time (hourly forecast)')}
                    </span>
                    {draft.departureTimeIso && (
                      <button
                        type="button"
                        onClick={() => setDraft({ ...draft, departureTimeIso: undefined })}
                        className="text-emerald-400 font-semibold hover:underline"
                      >
                        {t('Jetzt', 'Now')}
                      </button>
                    )}
                  </div>
                  <input
                    type="datetime-local"
                    value={toDatetimeLocalValue(draft.departureTimeIso)}
                    onChange={(e) => {
                      const val = e.target.value;
                      setDraft({
                        ...draft,
                        departureTimeIso: val ? new Date(val).toISOString() : undefined,
                      });
                    }}
                    className="h-10 w-full rounded-xl border border-white/10 bg-field px-3 text-slate-100"
                  />
                </div>
              )}

              {draft.weatherMode === 'seasonal' && (
                <p className="text-xs text-slate-400">
                  {t(
                    'Nutzt typische monatliche Durchschnittswerte für Temperatur & leichten Wind.',
                    'Uses typical monthly average temperatures & light wind.',
                  )}
                </p>
              )}

              {draft.weatherMode === 'manual' && (
                <div className="grid grid-cols-3 gap-2 rounded-2xl bg-card p-3.5 text-xs">
                  <label className="space-y-1">
                    <span className="flex items-center gap-1 text-slate-300">
                      <Thermometer className="h-3.5 w-3.5" /> Temp (°C)
                    </span>
                    <input
                      type="number"
                      min={-20}
                      max={42}
                      value={draft.manualTempC}
                      onChange={(e) => setDraft({ ...draft, manualTempC: Number(e.target.value) })}
                      className="h-10 w-full rounded-xl border border-white/10 bg-field px-2.5 text-slate-100"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="flex items-center gap-1 text-slate-300">
                      <Wind className="h-3.5 w-3.5" /> {t('Wind (km/h)', 'Wind (km/h)')}
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={80}
                      value={draft.manualWindKmh}
                      onChange={(e) =>
                        setDraft({ ...draft, manualWindKmh: Number(e.target.value) })
                      }
                      className="h-10 w-full rounded-xl border border-white/10 bg-field px-2.5 text-slate-100"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-300">{t('Richtung', 'Direction')}</span>
                    <select
                      value={draft.manualHeadwindMode}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          manualHeadwindMode: e.target.value as TripOptions['manualHeadwindMode'],
                        })
                      }
                      className="h-10 w-full rounded-xl border border-white/10 bg-field px-2 text-slate-100"
                    >
                      <option value="calm">{t('Still', 'Calm')}</option>
                      <option value="headwind">{t('Gegenwind', 'Headwind')}</option>
                      <option value="tailwind">{t('Rückenwind', 'Tailwind')}</option>
                    </select>
                  </label>
                </div>
              )}

              <div className="rounded-2xl bg-card px-4">
                <SwitchRow
                  icon={PlugZap}
                  label={t('Garage / an Wallbox vorgeheizt', 'Preheated in garage / wallbox')}
                  hint={t(
                    'Warmer Innenraum & vorgeheizter LFP/NMC-Akku bei Abfahrt an kalten Tagen (weniger Heizverbrauch auf den ersten 25 km & volle Ladeleistung).',
                    'Warm cabin & preheated LFP/NMC battery at departure on cold days (lower heating draw for the first 25 km & full fast-charge speed).',
                  )}
                  checked={Boolean(draft.preheatedAtDeparture)}
                  onChange={(checked) => setDraft({ ...draft, preheatedAtDeparture: checked })}
                />
              </div>
            </div>
          </div>
        )}

        {/* SECTION 2: CHARGING */}
        {section === 'charging' && (
          <div className="space-y-6 px-5 pb-6">
            {/* Charger preferences grouped list */}
            <div className="space-y-2.5">
              <div className="text-sm font-semibold text-white">
                {t('Ladepräferenzen', 'Charger preferences')}
              </div>
              <div className="divide-y divide-white/8 rounded-2xl bg-card px-4">
                <button
                  type="button"
                  onClick={() => onEditNetworks()}
                  className="flex min-h-[54px] w-full items-center justify-between gap-2 text-sm text-slate-100 hover:text-emerald-300 transition cursor-pointer"
                >
                  <span>{t('Ladekarten & Ladenetzwerke', 'Charging cards & networks')}</span>
                  <span className="flex items-center gap-1.5 text-xs text-slate-400 num">
                    {activeCardsCount} {t('Karten', 'cards')} · {preferredCount}{' '}
                    {t('Netze', 'networks')} <ChevronRight className="h-4 w-4" />
                  </span>
                </button>

                <div className="flex min-h-[58px] items-center justify-between gap-3 py-2">
                  <div>
                    <div className="text-sm font-medium text-slate-100">
                      {t('Nur meine Ladekarten-Netze', 'My charging cards only')}
                    </div>
                    <div className="text-xs text-slate-400">
                      {t(
                        'Plant strikt über Partner-Netze deiner aktiven Karten (Fallback nur wenn sonst unerreichbar).',
                        'Strictly plans on partner networks from your active cards (falls back only if unreachable).',
                      )}
                    </div>
                  </div>
                  <Switch
                    checked={Boolean(draft.preferWalletNetworksOnly)}
                    ariaLabel={t('Nur meine Ladekarten-Netze', 'My charging cards only')}
                    onChange={(checked) =>
                      setDraft({ ...draft, preferWalletNetworksOnly: checked })
                    }
                  />
                </div>

                <div className="flex min-h-[54px] items-center justify-between text-sm text-slate-100">
                  <span>{t('Ausgeschlossene Lader', 'Excluded chargers')}</span>
                  <div className="flex items-center gap-2">
                    <span className="text-slate-400 num">{excludedChargerCount}</span>
                    {excludedChargerCount > 0 && (
                      <button
                        type="button"
                        onClick={onClearExcludedChargers}
                        className="flex items-center gap-1 rounded-full bg-rose-500/15 px-2.5 py-1 text-xs font-semibold text-rose-300 hover:bg-rose-500/25 cursor-pointer"
                      >
                        <X className="h-3 w-3" /> {t('Zurücksetzen', 'Reset')}
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex min-h-[54px] items-center justify-between gap-2 text-sm text-slate-100">
                  <span>{t('Min. Ladepunkte (Stalls)', 'Min. charger stalls')}</span>
                  <div className="flex items-center gap-1">
                    {[1, 2, 4, 6, 8].map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setDraft({ ...draft, minChargerStalls: n })}
                        className={`h-8 w-8 rounded-full text-xs font-bold transition cursor-pointer num ${
                          draft.minChargerStalls === n
                            ? 'bg-inverse text-on-inverse'
                            : 'bg-card-hover text-slate-300 hover:text-white'
                        }`}
                      >
                        {n}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex min-h-[54px] items-center justify-between gap-2 text-sm text-slate-100">
                  <span>{t('Min. Ladeleistung', 'Min. charger power')}</span>
                  <div className="flex items-center gap-1">
                    {[50, 100, 150].map((kw) => (
                      <button
                        key={kw}
                        type="button"
                        onClick={() => setDraft({ ...draft, minChargerPowerKw: kw })}
                        className={`h-8 rounded-full px-2.5 text-xs font-bold transition cursor-pointer num ${
                          draft.minChargerPowerKw === kw
                            ? 'bg-inverse text-on-inverse'
                            : 'bg-card-hover text-slate-300 hover:text-white'
                        }`}
                      >
                        {kw} kW
                      </button>
                    ))}
                  </div>
                </div>

                <div className="py-3.5">
                  <PillSlider
                    label={t('Max. Ladelimit', 'Max charge limit')}
                    value={draft.maxChargeTargetSocPct}
                    min={60}
                    max={100}
                    step={5}
                    unit="%"
                    compact
                    onChange={(val) => setDraft({ ...draft, maxChargeTargetSocPct: val })}
                  />
                </div>
              </div>
            </div>

            <div className="rounded-2xl bg-card px-4">
              <SwitchRow
                icon={Utensils}
                label={t('Raststätten bevorzugen', 'Prefer service areas')}
                hint={t(
                  'Wahrscheinlich mit WC und Essen. Durchfahrt mit Anhänger wird nicht geprüft.',
                  'Likely with restrooms and food. Drive-through with a trailer is not checked.',
                )}
                checked={preferServiceAreas}
                onChange={(restroom) =>
                  setDraft({
                    ...draft,
                    amenities: {
                      restroom,
                      trailerFriendly: false,
                      dogFriendly: false,
                      familyFriendly: false,
                    },
                  })
                }
              />
            </div>

            {/* Preferred min. arrival battery (Charger & Destination) */}
            <div className="space-y-2.5">
              <div className="text-sm font-semibold text-white">
                {t('Bevorzugter min. Akku bei Ankunft', 'Preferred min. arrival battery')}
              </div>
              <div className="divide-y divide-white/8 rounded-2xl bg-card px-4">
                <div className="py-3.5">
                  <PillSlider
                    label={t('Am Ladestopp', 'At charger')}
                    value={draft.minChargerArrivalSocPct}
                    min={5}
                    max={40}
                    step={1}
                    unit="%"
                    compact
                    onChange={(val) => setDraft({ ...draft, minChargerArrivalSocPct: val })}
                  />
                </div>
                <SwitchRow
                  icon={PlugZap}
                  label={t('Ich lade am Ziel', 'I charge at the destination')}
                  hint={
                    tripEnd
                      ? t(
                          `Nur für dieses Ziel: Ankunft ab ${CHARGE_AT_DESTINATION_SOC_PCT} % reicht.`,
                          `This destination only: arriving with ${CHARGE_AT_DESTINATION_SOC_PCT}% is enough.`,
                        )
                      : t('Zuerst ein Ziel wählen.', 'Choose a destination first.')
                  }
                  checked={chargeAtDestination}
                  disabled={!tripEnd}
                  onChange={(on) =>
                    setDraft({
                      ...draft,
                      chargeAtDestination: on && tripEnd ? placeKey(tripEnd) : undefined,
                    })
                  }
                />
                <div className="py-3.5 space-y-2.5">
                  {chargeAtDestination && (
                    <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[11px] font-medium text-amber-200">
                      {t(
                        `Aktiv für dieses Ziel: plant mit ${CHARGE_AT_DESTINATION_SOC_PCT} % Ankunft (Regler unten schaltet die Option automatisch aus).`,
                        `Active for this destination: plans for ${CHARGE_AT_DESTINATION_SOC_PCT}% arrival (adjusting below turns this off automatically).`,
                      )}
                    </div>
                  )}
                  <PillSlider
                    label={t('Am Ziel', 'At destination')}
                    value={draft.minDestinationSocPct}
                    min={5}
                    max={80}
                    step={5}
                    unit="%"
                    compact
                    onChange={(val) =>
                      setDraft({
                        ...draft,
                        minDestinationSocPct: val,
                        chargeAtDestination: undefined,
                      })
                    }
                  />
                  <div className="flex flex-wrap gap-1.5 text-[11px]">
                    {[
                      { label: t('Lader am Ziel (15%)', 'Charger at dest. (15%)'), val: 15 },
                      { label: t('Puffer (25%)', 'Buffer (25%)'), val: 25 },
                      {
                        label: t('Kein Lader am Ziel (40%)', 'No charger at dest. (40%)'),
                        val: 40,
                      },
                    ].map((preset) => (
                      <button
                        key={preset.val}
                        type="button"
                        onClick={() =>
                          setDraft({
                            ...draft,
                            minDestinationSocPct: preset.val,
                            chargeAtDestination: undefined,
                          })
                        }
                        className={`rounded-full px-2.5 py-1 font-semibold transition cursor-pointer ${
                          !chargeAtDestination && draft.minDestinationSocPct === preset.val
                            ? 'bg-brand-fill text-on-brand-fill'
                            : 'bg-card-hover text-slate-300 hover:text-white'
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Sticky Bottom Apply Bar for thumb-friendly mobile reach */}
        <div className="sticky bottom-0 z-10 border-t border-white/10 bg-surface/95 px-5 py-3 backdrop-blur-md">
          <button
            type="button"
            onClick={handleSave}
            className="flex h-11 w-full items-center justify-center gap-2 rounded-2xl bg-brand-fill text-sm font-bold text-on-brand-fill hover:bg-brand-fill-hover transition cursor-pointer shadow-lg"
          >
            <Check className="h-4 w-4 stroke-[2.5]" />
            {t('Einstellungen übernehmen', 'Apply settings')}
          </button>
        </div>
      </div>
    </div>
  );
}

function SwitchRow({
  icon: Icon,
  label,
  hint,
  checked,
  disabled = false,
  onChange,
}: {
  icon: LucideIcon;
  label: string;
  hint: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex min-h-[54px] items-center justify-between gap-3 py-2">
      <span className="flex items-center gap-3 text-sm font-medium text-slate-100">
        <Icon className="h-5 w-5 shrink-0 text-slate-300" />
        <span>
          {label}
          <span className="block text-xs text-slate-400">{hint}</span>
        </span>
      </span>
      <Switch checked={checked} disabled={disabled} ariaLabel={label} onChange={onChange} />
    </div>
  );
}
