import { type AutoDemoModel } from './useAutoDemo';
import { DemoMainTile } from './DemoMainTile';

import { Calculator, Music, Pause, Play, SkipForward, Zap } from 'lucide-react';

export function DemoDisplay({ model }: { model: AutoDemoModel }) {
  const { screenMode, setScreenMode, playing, setPlaying, simState } = model;
  return (
    <div className="rounded-[26px] border-4 border-slate-700 bg-black p-2.5 shadow-2xl">
      <div className="mb-1.5 flex items-center justify-between px-2 text-[11px] text-slate-400">
        <span>12,9&quot; Infotainment • Android Auto Coolwalk</span>
        <div className="flex items-center gap-3">
          <span className="text-sky-300">Simulation, nicht mit AAPS verbunden</span>
          <span>5G</span>
          <span>20:05</span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[60px_1fr_265px] gap-2.5 rounded-2xl bg-slate-950 p-2.5 min-h-[385px] border border-slate-800">
        {/* Coolwalk Left Dock */}
        <div className="hidden lg:flex flex-col items-center justify-between rounded-xl bg-slate-900/90 py-3 px-1.5 border border-slate-800">
          <div className="space-y-2.5 flex flex-col items-center">
            <button
              type="button"
              onClick={() => setScreenMode('navigation')}
              className={`flex h-10 w-10 items-center justify-center rounded-xl transition ${
                screenMode === 'navigation'
                  ? 'bg-emerald-500 text-slate-950 shadow-lg'
                  : 'bg-slate-800 text-emerald-400 hover:bg-slate-700'
              }`}
              title="EV-Navigation & BZ-HUD"
            >
              <Zap className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={() => setScreenMode('wizard')}
              className={`flex h-10 w-10 items-center justify-center rounded-xl transition ${
                screenMode !== 'navigation'
                  ? 'bg-sky-400 text-slate-950 shadow-lg'
                  : 'bg-slate-800 text-sky-400 hover:bg-slate-700'
              }`}
              title="AAPS Bolus-Wizard öffnen"
            >
              <Calculator className="h-5 w-5" />
            </button>
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-800 text-emerald-400">
              <Music className="h-5 w-5" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-1 p-1.5 opacity-60">
            <span className="h-1.5 w-1.5 rounded-full bg-slate-300" />
            <span className="h-1.5 w-1.5 rounded-full bg-slate-300" />
            <span className="h-1.5 w-1.5 rounded-full bg-slate-300" />
            <span className="h-1.5 w-1.5 rounded-full bg-slate-300" />
          </div>
        </div>

        <DemoMainTile model={model} />

        {/* RIGHT COOLWALK SPLIT-SCREEN TILE */}
        <div className="flex flex-col justify-between rounded-2xl border border-slate-800 bg-gradient-to-br from-slate-900 to-slate-950 p-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-bold text-emerald-400">
                <Music className="h-4 w-4" /> Medien / Radio (Split-Screen)
              </span>
              <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-300">
                Ungestört!
              </span>
            </div>
            <div className="rounded-xl bg-slate-800/80 p-3 border border-slate-700/60">
              <div className="text-sm font-bold text-white">Roadtrip Playlist</div>
              <div className="text-xs text-slate-400 mt-0.5">
                Läuft parallel zu EV-Navi &amp; Bolus-Wizard
              </div>
              <div className="mt-3 flex items-center justify-center gap-4 text-slate-200">
                <button
                  type="button"
                  onClick={() => setPlaying((p) => !p)}
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-slate-950"
                >
                  {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                </button>
                <SkipForward className="h-5 w-5 text-slate-400" />
              </div>
            </div>
          </div>

          <div className="mt-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs space-y-1">
            <div className="flex items-center gap-1.5 font-bold text-amber-300">
              <Zap className="h-3.5 w-3.5" /> Nächster Ladestopp
            </div>
            <div className="font-semibold text-white truncate">{simState.nextStopName}</div>
            <div className="text-slate-300">
              In {simState.distToNextStopKm.toFixed(0)} km • Ankunft ~{simState.nextStopArrivalSoc}%
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
