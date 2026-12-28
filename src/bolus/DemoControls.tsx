import { type AutoDemoModel, TRENDS } from './useAutoDemo';
import { formatGlucose } from './demoFormat';

import { Droplets, Gauge, Pause, Play, RotateCcw, Sliders } from 'lucide-react';

export function DemoControls({ model }: { model: AutoDemoModel }) {
  const {
    glucoseMgDl,
    setGlucoseMgDl,
    trendKey,
    setTrendKey,
    unit,
    setUnit,
    iobUnits,
    setIobUnits,
    lowThresholdMgDl,
    setLowThresholdMgDl,
    icrGramsPerUnit,
    setIcrGramsPerUnit,
    isfMgDlPerUnit,
    setIsfMgDlPerUnit,
    targetBgMgDl,
    setTargetBgMgDl,
    maxBolusUnits,
    setMaxBolusUnits,
    directInsulinEnabled,
    setDirectInsulinEnabled,
    hudSyncEnabled,
    setHudSyncEnabled,
    playing,
    setPlaying,
    progressPct,
    setProgressPct,
    nightscoutUrl,
    setNightscoutUrl,
    nsStatus,
    simState,
    fetchNightscoutLive,
  } = model;
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 rounded-2xl border border-slate-800 bg-slate-950/80 p-4 text-xs">
      {/* Glucose & AAPS Profile Controls */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 font-bold text-slate-200">
            <Droplets className="h-4 w-4 text-emerald-400" />
            AAPS CGM &amp; Profil-Parameter (ICR / ISF / IOB)
          </span>
          <div className="flex rounded-lg border border-slate-800 bg-slate-900 p-0.5">
            {(['mg/dL', 'mmol/L'] as const).map((u) => (
              <button
                key={u}
                type="button"
                onClick={() => setUnit(u)}
                className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                  unit === u ? 'bg-emerald-500 text-slate-950' : 'text-slate-400'
                }`}
              >
                {u}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-slate-400">Blutzucker testen (≤75 sperrt Insulin-Bolus):</span>
            <span className="font-bold text-white">
              {formatGlucose(glucoseMgDl, unit)} {unit}
            </span>
          </div>
          <input
            type="range"
            min={45}
            max={280}
            step={1}
            value={glucoseMgDl}
            onChange={(e) => setGlucoseMgDl(Number(e.target.value))}
            className="w-full accent-emerald-500"
          />
        </div>

        <div className="grid grid-cols-7 gap-1">
          {TRENDS.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setTrendKey(t.key)}
              className={`rounded-lg border py-1 text-center text-sm font-bold transition ${
                trendKey === t.key
                  ? 'border-emerald-400 bg-emerald-500/20 text-emerald-300'
                  : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
              }`}
            >
              {t.arrow}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
          <label className="space-y-1">
            <span className="text-slate-400">ICR (g/U)</span>
            <input
              type="number"
              min="2"
              max="40"
              value={icrGramsPerUnit}
              onChange={(e) => setIcrGramsPerUnit(Number(e.target.value) || 10)}
              className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">ISF</span>
            <input
              type="number"
              min="10"
              max="150"
              value={isfMgDlPerUnit}
              onChange={(e) => setIsfMgDlPerUnit(Number(e.target.value) || 40)}
              className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">Ziel-BZ</span>
            <input
              type="number"
              min="80"
              max="160"
              value={targetBgMgDl}
              onChange={(e) => setTargetBgMgDl(Number(e.target.value) || 110)}
              className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">IOB (U)</span>
            <input
              type="number"
              step="0.1"
              min="0"
              max="15"
              value={iobUnits}
              onChange={(e) => setIobUnits(Number(e.target.value) || 0)}
              className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">Max U</span>
            <input
              type="number"
              step="0.5"
              min="1"
              max="20"
              value={maxBolusUnits}
              onChange={(e) => setMaxBolusUnits(Number(e.target.value) || 8)}
              className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">Hypo</span>
            <input
              type="number"
              min="55"
              max="100"
              value={lowThresholdMgDl}
              onChange={(e) => setLowThresholdMgDl(Number(e.target.value) || 75)}
              className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
            />
          </label>
        </div>
      </div>

      {/* Drive Playback, HUD Sync & Nightscout Live Test */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 font-bold text-slate-200">
            <Sliders className="h-4 w-4 text-sky-400" />
            Fahrt-Simulation &amp; Nightscout Live-Profil
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setPlaying((p) => !p)}
              className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 font-semibold text-slate-200 hover:bg-slate-800"
            >
              {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              {playing ? 'Pause' : 'Start'}
            </button>
            <button
              type="button"
              onClick={() => setProgressPct(0)}
              aria-label="Simulation zurücksetzen"
              className="rounded-lg border border-slate-700 bg-slate-900 p-1 text-slate-400 hover:text-white"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className="space-y-1">
          <div className="flex justify-between text-slate-400">
            <span className="flex items-center gap-1">
              <Gauge className="h-3.5 w-3.5" /> Routenfortschritt
            </span>
            <span className="font-semibold text-white">
              km {simState.currentKm.toFixed(0)} / {simState.totalKm.toFixed(0)} (
              {Math.round(progressPct)}%)
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={progressPct}
            aria-label="Routenfortschritt"
            onChange={(e) => setProgressPct(Number(e.target.value))}
            className="w-full accent-sky-400"
          />
        </div>

        <label className="flex items-center justify-between rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 cursor-pointer">
          <div>
            <div className="font-semibold text-amber-200">
              Bolus-Einträge im Auto erlauben (Opt-in)
            </div>
            <div className="text-[11px] text-slate-300">
              {directInsulinEnabled
                ? 'AKTIV: Bolus-Wizard trägt Bolus + KH nach 2-Schritt-Bestätigung ein. Keine Pumpen-Abgabe.'
                : 'Standardmäßig AUS — im Auto werden nur KH erfasst, Vorschlag ist reine Info.'}
            </div>
          </div>
          <input
            type="checkbox"
            checked={directInsulinEnabled}
            onChange={(e) => setDirectInsulinEnabled(e.target.checked)}
            className="h-4 w-4 accent-amber-400"
          />
        </label>

        <label className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/90 px-3 py-2 cursor-pointer">
          <div>
            <div className="font-semibold text-slate-200">
              Experimenteller ID.Cockpit / HUD-Sync
            </div>
            <div className="text-[11px] text-slate-400">
              Schreibt BZ + Trendpfeil über NavigationManager.updateTrip() ins VW-Tacho-Display
            </div>
          </div>
          <input
            type="checkbox"
            checked={hudSyncEnabled}
            onChange={(e) => setHudSyncEnabled(e.target.checked)}
            className="h-4 w-4 accent-emerald-500"
          />
        </label>

        <div className="space-y-1.5">
          <span className="text-slate-400">
            Optional: Nightscout-URL (lädt BZ + aktives AAPS-Profil ICR/ISF)
          </span>
          <div className="flex gap-1.5">
            <input
              type="url"
              placeholder="https://your-nightscout.example.com"
              value={nightscoutUrl}
              onChange={(e) => setNightscoutUrl(e.target.value)}
              className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-100"
            />
            <button
              type="button"
              onClick={fetchNightscoutLive}
              disabled={!nightscoutUrl.trim()}
              className="rounded-lg bg-sky-500 px-3 py-1.5 font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-50"
            >
              Live laden
            </button>
          </div>
          {nsStatus && <div className="text-[11px] text-sky-300">{nsStatus}</div>}
        </div>
      </div>
    </div>
  );
}
