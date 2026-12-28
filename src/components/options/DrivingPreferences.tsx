import type { DraftProps } from './usePlanDraft';

import {
  CircleDollarSign,
  Gauge,
  Globe,
  RouteOff,
  Ship,
  TrafficCone,
  Utensils,
} from 'lucide-react';
import { Switch } from '../Controls';
import { useI18n } from '../../lib/i18n';
import type { ChargeStopStrategy } from '../../../shared/types';

export function DrivingPreferences({ draft, setDraft }: DraftProps) {
  const { t } = useI18n();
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
  const activeStrategy = strategies.find((s) => s.id === draft.chargeStopStrategy) ?? strategies[0];
  return (
    <>
      <section className="space-y-2">
        <h3 className="text-sm font-bold">{t('Fahrprofil übernehmen', 'Apply driving profile')}</h3>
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
        <div className="text-sm font-semibold text-white">{t('Ladestopps', 'Charging stops')}</div>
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
            <div key={key} className="flex min-h-[54px] items-center justify-between gap-3 py-2">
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
                ariaLabel={t('Essens- oder Pausen-Stopp einplanen', 'Plan meal / coffee break')}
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
                    <option value={1.5}>{t('1,5 Std. (~155 km)', '1.5 hrs (~155 km)')}</option>
                    <option value={2}>{t('2,0 Std. (~210 km)', '2.0 hrs (~210 km)')}</option>
                    <option value={2.5}>{t('2,5 Std. (~260 km)', '2.5 hrs (~260 km)')}</option>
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
    </>
  );
}
