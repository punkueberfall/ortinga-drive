import type { DraftProps } from './usePlanDraft';

import { Bike, Disc } from 'lucide-react';
import { resolveCargoMode } from '../../../shared/physics';
import {
  DEFAULT_TIRE_PROFILE,
  TIRE_EFFICIENCY_CRR,
  TIRE_PRESETS,
  estimateTireConsumptionDeltaPct,
} from '../../../shared/tires';
import { PillSlider } from '../Controls';
import { formatDecimal, useI18n } from '../../lib/i18n';
import type {
  CargoMode,
  TireEfficiencyClass,
  TireProfile,
  TireSeason,
  WheelSizeDelta,
} from '../../../shared/types';

export function CargoAndTires({ draft, setDraft }: DraftProps) {
  const { t } = useI18n();
  return (
    <>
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
                    active ? 'bg-inverse text-on-inverse shadow' : 'text-slate-300 hover:text-white'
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
                  deltaPct > 0 ? 'bg-amber-500/15 text-amber-300' : 'bg-brand-fill/15 text-brand'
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
                  <option value="custom">{t('Benutzerdefiniert', 'Custom tire setup')}</option>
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
                <span className="text-[11px] text-slate-400 num">C_rr {formatDecimal(crr, 4)}</span>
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
                        active ? `${activeColors[cls]} shadow` : 'text-slate-300 hover:text-white'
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
                <span className="text-slate-300 font-medium">{t('Felgengröße', 'Wheel size')}</span>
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
    </>
  );
}
