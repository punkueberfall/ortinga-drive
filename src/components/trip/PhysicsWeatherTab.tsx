import { BatteryCharging, CloudRain, CloudSun, Thermometer, Wind } from 'lucide-react';
import type { RoutePlanResponse } from '../../../shared/types';
import { useI18n } from '../../lib/i18n';
import { ElevationSocChart } from '../ElevationSocChart';

interface PhysicsWeatherTabProps {
  plan: RoutePlanResponse;
  minChargerSoc: number;
}

export function PhysicsWeatherTab({ plan, minChargerSoc }: PhysicsWeatherTabProps) {
  const { t } = useI18n();
  const { summary, energyBreakdown, weather } = plan;

  const totalPosEnergy = Math.max(
    0.1,
    energyBreakdown.aerodynamicKwh +
      energyBreakdown.rollingKwh +
      Math.max(0, energyBreakdown.elevationNetKwh) +
      energyBreakdown.hvacAndAuxKwh,
  );
  const pct = (val: number) => Math.max(0, Math.min(100, (val / totalPosEnergy) * 100));

  return (
    <div className="space-y-3">
      {/* Interactive Elevation & SoC Sawtooth Chart */}
      <ElevationSocChart profile={plan.profile} minChargerSoc={minChargerSoc} />

      {/* Weather & Wind Detail Card */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-3.5 space-y-2.5">
        <div className="flex items-center justify-between text-xs">
          <span className="flex items-center gap-1.5 font-bold text-slate-100">
            <CloudSun className="h-4 w-4 text-sky-400" />
            {t('Wetter & Wind entlang der Route', 'Weather & Wind Along Route')}
          </span>
          <span className="rounded-full border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[10px] font-semibold text-sky-300">
            {weather.source === 'open-meteo'
              ? t('Open-Meteo Stündlich', 'Open-Meteo Hourly')
              : t('Manuell simuliert', 'Manual simulation')}
          </span>
        </div>

        <div className="grid grid-cols-3 gap-2 text-xs num">
          <div className="rounded-xl bg-slate-950/80 p-2.5">
            <div className="flex items-center gap-1 text-[11px] text-slate-400">
              <Thermometer className="h-3 w-3 text-rose-400" /> {t('Temperatur', 'Temperature')}
            </div>
            <div className="mt-0.5 font-bold text-white">Ø {weather.avgTempC.toFixed(0)} °C</div>
            <div className="text-[10px] text-slate-400">
              {weather.minTempC.toFixed(0)}° {t('bis', 'to')} {weather.maxTempC.toFixed(0)}°
            </div>
          </div>

          <div className="rounded-xl bg-slate-950/80 p-2.5">
            <div className="flex items-center gap-1 text-[11px] text-slate-400">
              <Wind className="h-3 w-3 text-sky-400" /> {t('Windvektor', 'Wind vector')}
            </div>
            <div
              className={`mt-0.5 font-bold ${
                weather.avgHeadwindKmh > 4
                  ? 'text-amber-300'
                  : weather.avgHeadwindKmh < -4
                    ? 'text-emerald-300'
                    : 'text-white'
              }`}
            >
              {Math.abs(weather.avgHeadwindKmh) < 3
                ? t('Windstill', 'Calm')
                : weather.avgHeadwindKmh > 0
                  ? `+${Math.round(weather.avgHeadwindKmh)} km/h`
                  : `-${Math.round(Math.abs(weather.avgHeadwindKmh))} km/h`}
            </div>
            <div className="text-[10px] text-slate-400">
              {weather.avgHeadwindKmh >= 3
                ? t('Gegenwind', 'Headwind')
                : weather.avgHeadwindKmh <= -3
                  ? t('Rückenwind', 'Tailwind')
                  : `Max ${Math.round(weather.maxWindKmh)} km/h`}
            </div>
          </div>

          <div className="rounded-xl bg-slate-950/80 p-2.5">
            <div className="flex items-center gap-1 text-[11px] text-slate-400">
              <CloudRain className="h-3 w-3 text-indigo-400" /> {t('Fahrbahn', 'Road')}
            </div>
            <div className="mt-0.5 font-bold text-white">
              {weather.precipitationMm > 0.2 ? t('Nass', 'Wet') : t('Trocken', 'Dry')}
            </div>
            <div className="text-[10px] text-slate-400">
              {weather.precipitationMm.toFixed(1)} mm/h
            </div>
          </div>
        </div>
      </div>

      {/* Physics Energy Breakdown */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-3.5 space-y-2.5">
        <div className="flex items-center justify-between text-xs num">
          <span className="flex items-center gap-1.5 font-bold text-slate-100">
            <BatteryCharging className="h-4 w-4 text-emerald-400" />
            {t('Physik-Energiebilanz', 'Physics Energy Breakdown')} (
            {summary.totalEnergyConsumedKwh.toFixed(1)} kWh)
          </span>
          <span className="text-emerald-400 font-semibold">
            {t('Reku', 'Regen')} -{energyBreakdown.regenRecoveredKwh.toFixed(1)} kWh
          </span>
        </div>

        <div className="flex h-3 w-full overflow-hidden rounded-full bg-slate-800">
          <div
            style={{ width: `${pct(energyBreakdown.aerodynamicKwh)}%` }}
            className="bg-sky-500"
            title={`Luftwiderstand inkl. Wind: ${energyBreakdown.aerodynamicKwh.toFixed(1)} kWh`}
          />
          <div
            style={{ width: `${pct(energyBreakdown.rollingKwh)}%` }}
            className="bg-indigo-400"
            title={`Rollwiderstand: ${energyBreakdown.rollingKwh.toFixed(1)} kWh`}
          />
          <div
            style={{ width: `${pct(Math.max(0, energyBreakdown.elevationNetKwh))}%` }}
            className="bg-amber-400"
            title={t(
              `Höhenprofil (netto): ${energyBreakdown.elevationNetKwh.toFixed(1)} kWh`,
              `Elevation profile (net): ${energyBreakdown.elevationNetKwh.toFixed(1)} kWh`,
            )}
          />
          <div
            style={{ width: `${pct(energyBreakdown.hvacAndAuxKwh)}%` }}
            className="bg-rose-400"
            title={t(
              `Wärmepumpe / Klima / Bordelektronik: ${energyBreakdown.hvacAndAuxKwh.toFixed(1)} kWh`,
              `Heat pump / HVAC / auxiliaries: ${energyBreakdown.hvacAndAuxKwh.toFixed(1)} kWh`,
            )}
          />
        </div>

        <div className="grid grid-cols-2 gap-2 text-xs text-slate-300 num">
          <div className="flex items-center justify-between rounded-xl bg-slate-950/75 px-2.5 py-1.5">
            <span className="flex items-center gap-1.5 text-slate-400">
              <span className="h-2.5 w-2.5 rounded-full bg-sky-500" />{' '}
              {t('Luft & Wind', 'Aero & Wind')}
            </span>
            <span className="font-bold">
              {energyBreakdown.aerodynamicKwh.toFixed(1)} kWh
              {Math.abs(energyBreakdown.windImpactKwh) >= 0.4 && (
                <span
                  className={`ml-1 text-[10px] ${
                    energyBreakdown.windImpactKwh > 0 ? 'text-amber-300' : 'text-emerald-300'
                  }`}
                >
                  ({energyBreakdown.windImpactKwh > 0 ? '+' : ''}
                  {energyBreakdown.windImpactKwh.toFixed(1)})
                </span>
              )}
            </span>
          </div>
          <div className="flex items-center justify-between rounded-xl bg-slate-950/75 px-2.5 py-1.5">
            <span className="flex items-center gap-1.5 text-slate-400">
              <span className="h-2.5 w-2.5 rounded-full bg-indigo-400" />{' '}
              {t('Rollwiderstand', 'Rolling')}
            </span>
            <span className="font-bold">{energyBreakdown.rollingKwh.toFixed(1)} kWh</span>
          </div>
          <div className="flex items-center justify-between rounded-xl bg-slate-950/75 px-2.5 py-1.5">
            <span className="flex items-center gap-1.5 text-slate-400">
              <span className="h-2.5 w-2.5 rounded-full bg-amber-400" />{' '}
              {t('Höhe (netto)', 'Elevation (net)')}
            </span>
            <span className="font-bold">
              {energyBreakdown.elevationNetKwh >= 0 ? '+' : ''}
              {energyBreakdown.elevationNetKwh.toFixed(1)} kWh
            </span>
          </div>
          <div className="flex items-center justify-between rounded-xl bg-slate-950/75 px-2.5 py-1.5">
            <span className="flex items-center gap-1.5 text-slate-400">
              <span className="h-2.5 w-2.5 rounded-full bg-rose-400" />{' '}
              {t('Wärmepumpe/Aux', 'HVAC / Aux')}
            </span>
            <span className="font-bold">{energyBreakdown.hvacAndAuxKwh.toFixed(1)} kWh</span>
          </div>
        </div>
      </div>

      {/* Data Sources Footer */}
      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
        <span className="rounded-full border border-slate-700/80 bg-slate-900 px-2.5 py-0.5 text-slate-300">
          Routing: {plan.routingProvider === 'tomtom' ? 'TomTom Live-Traffic' : 'OSRM'}
        </span>
        <span className="rounded-full border border-slate-700/80 bg-slate-900 px-2.5 py-0.5 text-slate-300">
          {t('Lader:', 'Chargers:')}{' '}
          {plan.chargerProvider === 'mixed'
            ? t('Mehrere Quellen', 'Multiple sources')
            : plan.chargerProvider === 'tomtom'
              ? t('TomTom Live-Belegung', 'TomTom live status')
              : plan.chargerProvider === 'none'
                ? t('Keine Daten', 'No data')
                : plan.chargerProvider === 'ocm'
                  ? 'Open Charge Map'
                  : 'OpenStreetMap'}
        </span>
        {plan.reroutedThroughChargers && (
          <span className="rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-0.5 text-emerald-300">
            {t('Re-Routing inkl. Lader aktiv', 'Charger-aware routing active')}
          </span>
        )}
      </div>
    </div>
  );
}
