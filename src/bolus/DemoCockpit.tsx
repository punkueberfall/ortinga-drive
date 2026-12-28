import { type AutoDemoModel } from './useAutoDemo';
import { formatGlucose, formatDelta } from './demoFormat';

import { BatteryCharging } from 'lucide-react';

export function DemoCockpit({ model }: { model: AutoDemoModel }) {
  const {
    glucoseMgDl,
    unit,
    hudSyncEnabled,
    trend,
    simState,
    isHypo,
    isFallingFastNearLow,
    isHyper,
    vehicleName,
  } = model;
  return (
    <div className="mx-auto max-w-2xl rounded-2xl border-2 border-slate-700 bg-gradient-to-b from-slate-950 to-slate-900 p-3 shadow-xl">
      <div className="mb-1.5 flex items-center justify-between text-[10px] uppercase tracking-wider text-slate-500">
        <span>VW ID.Cockpit (Tacho) • NavigationManager.updateTrip()</span>
        <span
          className={`rounded-full px-2 py-0.5 font-semibold ${
            hudSyncEnabled ? 'bg-emerald-500/15 text-emerald-300' : 'bg-slate-800 text-slate-400'
          }`}
        >
          {hudSyncEnabled ? 'Cockpit/HUD-Sync AN' : 'Cockpit/HUD-Sync AUS'}
        </span>
      </div>

      <div className="grid grid-cols-3 items-center gap-3 rounded-xl bg-black/70 px-4 py-2.5 border border-slate-800">
        <div className="space-y-1">
          <div className="flex items-center gap-1.5 text-xs text-emerald-400 font-semibold">
            <BatteryCharging className="h-4 w-4" />
            {simState.currentSoc} %
          </div>
          <div className="text-[11px] text-slate-400">
            ~{Math.round(simState.currentSoc * 2.55)} km • {vehicleName.split('(')[0]}
          </div>
        </div>

        <div className="text-center">
          <div className="text-3xl font-black tracking-tight text-white tabular-nums">
            {simState.currentSpeedKmh}
          </div>
          <div className="text-[10px] uppercase tracking-widest text-slate-500">km/h • D</div>
        </div>

        <div className="rounded-lg border border-slate-800 bg-slate-900/90 px-2.5 py-1.5 text-right">
          {hudSyncEnabled ? (
            <>
              <div
                className={`text-sm font-extrabold tabular-nums ${
                  isHypo
                    ? 'text-rose-400'
                    : isFallingFastNearLow || isHyper
                      ? 'text-amber-300'
                      : 'text-emerald-300'
                }`}
              >
                BZ {formatGlucose(glucoseMgDl, unit)} {trend.arrow}{' '}
                <span className="text-[11px] font-semibold">
                  ({formatDelta(trend.deltaMgDl, unit)})
                </span>
              </div>
              <div className="truncate text-[10px] text-slate-300">
                ↱ {(simState.nextTurnDistM / 1000).toFixed(1)} km • {simState.roadLabel}
              </div>
            </>
          ) : (
            <>
              <div className="text-xs font-bold text-sky-300">
                ↱ {(simState.nextTurnDistM / 1000).toFixed(1)} km
              </div>
              <div className="truncate text-[10px] text-slate-400">{simState.roadLabel}</div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
