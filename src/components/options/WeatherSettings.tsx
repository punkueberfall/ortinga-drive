import type { DraftProps } from './usePlanDraft';
import { SwitchRow } from './SwitchRow';

import { CalendarClock, PlugZap, Thermometer, Wind } from 'lucide-react';
import { useI18n } from '../../lib/i18n';
import type { TripOptions, WeatherMode } from '../../../shared/types';

function toDatetimeLocalValue(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function WeatherSettings({ draft, setDraft }: DraftProps) {
  const { t } = useI18n();
  const weatherModes: Array<{ id: WeatherMode; label: string }> = [
    { id: 'realtime', label: t('Echtzeit', 'Real-time') },
    { id: 'seasonal', label: t('Saisonal', 'Seasonal') },
    { id: 'manual', label: t('Manuell', 'Manual') },
  ];
  return (
    <>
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
                onChange={(e) => setDraft({ ...draft, manualWindKmh: Number(e.target.value) })}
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
    </>
  );
}
