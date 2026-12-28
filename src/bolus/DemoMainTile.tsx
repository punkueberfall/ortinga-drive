import { type AutoDemoModel } from './useAutoDemo';
import { formatGlucose, formatDelta } from './demoFormat';

import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  Droplets,
  Navigation,
  ShieldCheck,
  Smartphone,
  Zap,
} from 'lucide-react';

export function DemoMainTile({ model }: { model: AutoDemoModel }) {
  const {
    screenMode,
    setScreenMode,
    glucoseMgDl,
    unit,
    iobUnits,
    cobGrams,
    minutesAgo,
    icrGramsPerUnit,
    isfMgDlPerUnit,
    targetBgMgDl,
    wizardCarbs,
    setWizardCarbs,
    includeBgCorr,
    setIncludeBgCorr,
    includeIob,
    setIncludeIob,
    includeCob,
    setIncludeCob,
    setManualAdjustU,
    sentFeedback,
    setSentFeedback,
    directInsulinEnabled,
    trend,
    wizardCalc,
    simState,
    isHypo,
    glucoseTheme,
    showCarAlert,
    handleConfirmSendAaps,
    surfaceRoutePath,
  } = model;
  return (
    <div className="relative overflow-hidden rounded-2xl border border-slate-700/80 bg-app min-h-[355px] flex flex-col">
      {screenMode === 'navigation' && (
        <>
          {/* Simulated Map Canvas */}
          <svg
            viewBox="0 0 540 310"
            className="absolute inset-0 h-full w-full object-cover opacity-90"
          >
            <defs>
              <pattern id="mapGrid" width="36" height="36" patternUnits="userSpaceOnUse">
                <path
                  d="M 36 0 L 0 0 0 36"
                  fill="none"
                  stroke="rgba(51,65,85,0.28)"
                  strokeWidth="1"
                />
              </pattern>
            </defs>
            <rect width="540" height="310" fill="url(#mapGrid)" />
            <path
              d={surfaceRoutePath}
              fill="none"
              stroke="#10b981"
              strokeOpacity="0.24"
              strokeWidth="14"
              strokeLinecap="round"
            />
            <path
              d={surfaceRoutePath}
              fill="none"
              stroke="#10b981"
              strokeWidth="5"
              strokeLinecap="round"
            />
            <circle cx="295" cy="155" r="10" fill="#f59e0b" stroke="#020617" strokeWidth="2.5" />
            <text
              x="295"
              y="159"
              textAnchor="middle"
              fontSize="11"
              fontWeight="bold"
              fill="#020617"
            >
              ⚡
            </text>
            <circle cx="155" cy="205" r="14" fill="#38bdf8" fillOpacity="0.22" />
            <circle cx="155" cy="205" r="6" fill="#38bdf8" stroke="#ffffff" strokeWidth="2" />
          </svg>

          {/* Top Row: Turn Card + Live CGM HUD */}
          <div className="relative z-10 flex items-start justify-between gap-2 p-3">
            <div className="rounded-xl bg-emerald-950/95 border border-emerald-500/50 px-3.5 py-2.5 shadow-xl max-w-[245px]">
              <div className="flex items-center gap-2 text-emerald-300">
                <Navigation className="h-5 w-5 shrink-0" />
                <span className="text-lg font-extrabold tabular-nums text-white">
                  {(simState.nextTurnDistM / 1000).toFixed(1)} km
                </span>
              </div>
              <div className="mt-0.5 truncate text-xs font-medium text-emerald-100">
                {simState.roadLabel}
              </div>
              <div className="mt-1 flex items-center gap-1.5 text-[11px] text-amber-300">
                <Zap className="h-3 w-3" />
                <span className="truncate">
                  {simState.nextStopName} ({simState.distToNextStopKm.toFixed(0)} km)
                </span>
              </div>
            </div>

            {/* Clickable CGM HUD -> opens Bolus Wizard! */}
            <div className="flex flex-col items-end gap-2">
              <div
                className={`rounded-2xl border-2 px-3.5 py-2.5 shadow-2xl min-w-[168px] ${glucoseTheme.bg} ${glucoseTheme.border} ${glucoseTheme.text}`}
              >
                <div className="flex items-center justify-between gap-2 text-[10px] font-bold uppercase tracking-wider opacity-90">
                  <span className="flex items-center gap-1">
                    <Droplets className="h-3 w-3" /> AAPS / CGM
                  </span>
                  <span>vor {minutesAgo}m</span>
                </div>
                <div className="mt-0.5 flex items-baseline justify-between gap-2">
                  <div className="text-3xl font-black tracking-tight tabular-nums leading-none">
                    {formatGlucose(glucoseMgDl, unit)}
                  </div>
                  <div className="text-2xl font-black leading-none">{trend.arrow}</div>
                </div>
                <div className="mt-1 flex items-center justify-between text-[11px] font-semibold opacity-95">
                  <span>
                    {formatDelta(trend.deltaMgDl, unit)} {unit}
                  </span>
                  <span>
                    IOB {iobUnits.toFixed(1)}U • {cobGrams}g
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setScreenMode('wizard')}
                className="flex items-center gap-1.5 rounded-xl bg-sky-400 px-3.5 py-2 text-xs font-extrabold text-slate-950 shadow-xl hover:bg-sky-300 transition cursor-pointer"
              >
                <Calculator className="h-4 w-4" />
                Bolus-Wizard öffnen
              </button>
            </div>
          </div>

          {/* Sent Confirmation Toast */}
          {sentFeedback && (
            <div className="relative z-10 mx-3 flex items-center gap-2 rounded-xl border border-emerald-400 bg-emerald-950/95 px-3.5 py-2.5 text-xs font-semibold text-emerald-200 shadow-2xl">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
              <span>{sentFeedback}</span>
            </div>
          )}

          {/* Hypo Alert */}
          {showCarAlert && (
            <div className="relative z-10 mx-3 mt-1 flex items-center justify-between gap-3 rounded-xl border-2 border-rose-300 bg-rose-700/95 px-3.5 py-2 text-white shadow-2xl">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-5 w-5 shrink-0 text-amber-200" />
                <div>
                  <div className="text-xs font-extrabold uppercase">
                    {isHypo
                      ? `Hypo: ${formatGlucose(glucoseMgDl, unit)} ${unit}`
                      : `Fällt schnell: ${formatGlucose(glucoseMgDl, unit)} ${trend.arrow}`}
                  </div>
                  <div className="text-[11px] text-rose-100">
                    Rast-/Ladestopp in {simState.distToNextStopKm.toFixed(0)} km
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setWizardCarbs(15);
                  setScreenMode('wizard');
                }}
                className="rounded-lg bg-white px-2.5 py-1.5 text-[11px] font-extrabold text-rose-800 shrink-0"
              >
                +15g KH
              </button>
            </div>
          )}

          {/* Bottom TravelEstimate Bar */}
          <div className="mt-auto relative z-10 m-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-700/90 bg-slate-950/92 px-3.5 py-2 backdrop-blur-md">
            <div className="text-xs">
              <span className="text-base font-extrabold text-white">
                {Math.floor(simState.etaMin / 60)}h {String(simState.etaMin % 60).padStart(2, '0')}m
              </span>
              <span className="ml-2 text-slate-400">{simState.remainingKm.toFixed(0)} km Rest</span>
            </div>
            <div className="flex items-center gap-2 text-xs">
              <span className="rounded-lg bg-emerald-500/15 border border-emerald-500/40 px-2 py-1 font-bold text-emerald-300">
                Akku {simState.currentSoc}%
              </span>
              <span className="rounded-lg bg-amber-500/15 border border-amber-500/40 px-2 py-1 font-semibold text-amber-300">
                Lader @{simState.nextStopArrivalSoc}%
              </span>
            </div>
          </div>
        </>
      )}

      {screenMode === 'wizard' && (
        <div className="flex flex-1 flex-col justify-between p-4 space-y-3 bg-slate-950">
          <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
            <div className="flex items-center gap-2">
              <Calculator className="h-5 w-5 text-sky-400" />
              <div>
                <div className="text-sm font-extrabold text-white">
                  AAPS Bolus-Wizard (ICR 1:{icrGramsPerUnit} • ISF {isfMgDlPerUnit})
                </div>
                <div className="text-[11px] text-slate-400">
                  BZ {formatGlucose(glucoseMgDl, unit)} {unit} {trend.arrow} • IOB{' '}
                  {iobUnits.toFixed(1)} U • COB {cobGrams} g • Ziel {targetBgMgDl}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setScreenMode('navigation')}
              className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-300 hover:text-white"
            >
              Zur Karte
            </button>
          </div>

          {/* Large Car-Friendly KH Buttons */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-400">Kohlenhydrate eingeben:</span>
              <span className="text-lg font-black text-amber-300 tabular-nums">
                {wizardCarbs} g KH
              </span>
            </div>
            <div className="grid grid-cols-4 sm:grid-cols-7 gap-1.5">
              {[
                { lbl: '-5g', d: -5 },
                { lbl: '+5g', d: 5 },
                { lbl: '+10g', d: 10 },
                { lbl: '+15g', d: 15 },
                { lbl: '+20g', d: 20 },
                { lbl: '+30g', d: 30 },
              ].map((b) => (
                <button
                  key={b.lbl}
                  type="button"
                  onClick={() => setWizardCarbs((c) => Math.max(0, Math.min(200, c + b.d)))}
                  className="rounded-xl border border-slate-700 bg-slate-900 py-2.5 text-xs font-extrabold text-white hover:border-sky-400 hover:bg-slate-800 transition cursor-pointer"
                >
                  {b.lbl}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  setWizardCarbs(0);
                  setManualAdjustU(0);
                }}
                className="rounded-xl border border-rose-500/40 bg-rose-500/10 py-2.5 text-xs font-bold text-rose-300 hover:bg-rose-500/20 cursor-pointer"
              >
                Reset
              </button>
            </div>
          </div>

          {/* Transparent ICR / ISF / IOB Calculation Breakdown */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
            <div className="rounded-xl border border-slate-800 bg-slate-900/90 p-2.5">
              <div className="text-[10px] text-slate-400">KH / ICR (1:{icrGramsPerUnit})</div>
              <div className="mt-0.5 text-sm font-bold text-emerald-300">
                +{wizardCalc.carbsBolusUnits.toFixed(2)} U
              </div>
            </div>
            <button
              type="button"
              onClick={() => setIncludeBgCorr((v) => !v)}
              className={`rounded-xl border p-2.5 text-left transition ${
                includeBgCorr
                  ? 'border-sky-500/50 bg-sky-500/10'
                  : 'border-slate-800 bg-slate-900/50 opacity-50'
              }`}
            >
              <div className="text-[10px] text-slate-400">BZ-Korrektur (ISF)</div>
              <div className="mt-0.5 text-sm font-bold text-sky-300">
                {wizardCalc.bgCorrectionUnits >= 0 ? '+' : ''}
                {wizardCalc.bgCorrectionUnits.toFixed(2)} U
              </div>
            </button>
            <button
              type="button"
              onClick={() => setIncludeIob((v) => !v)}
              className={`rounded-xl border p-2.5 text-left transition ${
                includeIob
                  ? 'border-amber-500/50 bg-amber-500/10'
                  : 'border-slate-800 bg-slate-900/50 opacity-50'
              }`}
            >
              <div className="text-[10px] text-slate-400">IOB-Abzug</div>
              <div className="mt-0.5 text-sm font-bold text-amber-300">
                {wizardCalc.iobDeductionUnits.toFixed(2)} U
              </div>
            </button>
            <button
              type="button"
              onClick={() => setIncludeCob((v) => !v)}
              className={`rounded-xl border p-2.5 text-left transition ${
                includeCob
                  ? 'border-purple-500/50 bg-purple-500/10'
                  : 'border-slate-800 bg-slate-900/50 opacity-60'
              }`}
            >
              <div className="text-[10px] text-slate-400">COB ({cobGrams}g)</div>
              <div className="mt-0.5 text-sm font-bold text-purple-300">
                +{wizardCalc.cobBolusUnits.toFixed(2)} U
              </div>
            </button>
          </div>

          {wizardCalc.warnings.length > 0 && (
            <div className="rounded-xl border border-rose-500/50 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
              {wizardCalc.warnings[0]}
            </div>
          )}

          {/* Result & Action Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900 p-3">
            <div className="flex items-center gap-2">
              <div>
                <div className="text-[10px] uppercase tracking-wider text-slate-400">
                  {directInsulinEnabled
                    ? 'Bolus-Vorschlag (Eintrag möglich)'
                    : 'Bolus-Vorschlag (nur Info)'}
                </div>
                <div
                  className={`text-2xl font-black tabular-nums leading-none ${
                    directInsulinEnabled ? 'text-emerald-400' : 'text-slate-400'
                  }`}
                >
                  {wizardCalc.recommendedUnits.toFixed(2)} U
                </div>
              </div>
              {directInsulinEnabled && !wizardCalc.blockedByHypoGuard && (
                <div className="flex gap-1 ml-2">
                  <button
                    type="button"
                    onClick={() => setManualAdjustU((a) => Number((a - 0.25).toFixed(2)))}
                    className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs font-bold text-slate-200 hover:bg-slate-800"
                  >
                    -0,25
                  </button>
                  <button
                    type="button"
                    onClick={() => setManualAdjustU((a) => Number((a + 0.25).toFixed(2)))}
                    className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs font-bold text-slate-200 hover:bg-slate-800"
                  >
                    +0,25
                  </button>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setSentFeedback(
                    'Parkmodus-Intent: Originaler AAPS Bolus-Wizard am Smartphone geöffnet.',
                  );
                  setScreenMode('navigation');
                  setTimeout(() => setSentFeedback(null), 5000);
                }}
                className="flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-xs font-semibold text-slate-300 hover:text-white"
                title="Öffnet im Stand das normale AAPS-Fenster am Handy"
              >
                <Smartphone className="h-3.5 w-3.5" />
                Am Handy
              </button>
              <button
                type="button"
                disabled={
                  wizardCarbs === 0 && (!directInsulinEnabled || wizardCalc.recommendedUnits === 0)
                }
                onClick={() => setScreenMode('confirm')}
                className="rounded-xl bg-emerald-500 px-4 py-2.5 text-xs font-extrabold text-slate-950 hover:bg-emerald-400 disabled:opacity-40 cursor-pointer"
              >
                {directInsulinEnabled ? 'Weiter →' : 'KH prüfen →'}
              </button>
            </div>
          </div>
        </div>
      )}

      {screenMode === 'confirm' && (
        <div className="flex flex-1 flex-col items-center justify-center p-5 text-center space-y-4 bg-slate-950">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-400">
            <ShieldCheck className="h-7 w-7" />
          </div>
          <div className="space-y-1">
            <div className="text-xs font-bold uppercase tracking-wider text-sky-400">
              {directInsulinEnabled
                ? '2-Schritt-Bestätigung • Bolus-Eintrag AKTIV'
                : '2-Schritt-Bestätigung • Nur Kohlenhydrate'}
            </div>
            <div className="text-2xl font-black text-white">
              {directInsulinEnabled
                ? `${wizardCalc.recommendedUnits.toFixed(2)} U Bolus + ${wizardCarbs} g KH`
                : `${wizardCarbs} g KH (kein Bolus)`}
            </div>
            <div className="text-xs text-slate-400">
              BZ {formatGlucose(glucoseMgDl, unit)} {unit} {trend.arrow} • IOB {iobUnits.toFixed(1)}{' '}
              U • ICR 1:{icrGramsPerUnit} • ISF {isfMgDlPerUnit}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => setScreenMode('wizard')}
              className="rounded-xl border border-slate-700 bg-slate-900 px-5 py-3 text-xs font-bold text-slate-300 hover:bg-slate-800 cursor-pointer"
            >
              Abbrechen
            </button>
            <button
              type="button"
              onClick={handleConfirmSendAaps}
              className={`rounded-xl px-6 py-3 text-sm font-black text-slate-950 shadow-xl cursor-pointer ${
                directInsulinEnabled
                  ? 'bg-amber-400 shadow-amber-400/20 hover:bg-amber-300'
                  : 'bg-emerald-500 shadow-emerald-500/20 hover:bg-emerald-400'
              }`}
            >
              {directInsulinEnabled ? '✓ Bolus & KH eintragen' : '✓ Nur KH eintragen'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
