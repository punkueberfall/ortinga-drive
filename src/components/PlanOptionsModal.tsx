import { usePlanDraft } from './options/usePlanDraft';
import { ChargingPreferences } from './options/ChargingPreferences';
import { CargoAndTires } from './options/CargoAndTires';
import { DrivingPreferences } from './options/DrivingPreferences';
import { WeatherSettings } from './options/WeatherSettings';

import { ArrowLeft, Check } from 'lucide-react';
import { useState } from 'react';
import { useDialog } from '../lib/useDialog';
import { useI18n } from '../lib/i18n';
import type { PlanOptionsModalProps } from './options/types';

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
  const { draft, setDraft, handleSave } = usePlanDraft(options, onApply, onClose);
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
            <DrivingPreferences draft={draft} setDraft={setDraft} />
            <CargoAndTires draft={draft} setDraft={setDraft} />
            <WeatherSettings draft={draft} setDraft={setDraft} />
          </div>
        )}

        {/* SECTION 2: CHARGING */}
        {section === 'charging' && (
          <ChargingPreferences
            draft={draft}
            setDraft={setDraft}
            origin={origin}
            destination={destination}
            excludedChargerCount={excludedChargerCount}
            onClearExcludedChargers={onClearExcludedChargers}
            onEditNetworks={onEditNetworks}
          />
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
