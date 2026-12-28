import { DemoCockpit } from './DemoCockpit';
import { DemoDisplay } from './DemoDisplay';
import { DemoControls } from './DemoControls';
import { useAutoDemo } from './useAutoDemo';

import { Navigation, X } from 'lucide-react';
import { useDialog } from '../lib/useDialog';
import type { AndroidAutoDemoModalProps } from './demoTypes';

export function AndroidAutoDemoModal(props: AndroidAutoDemoModalProps) {
  const { onClose } = props;
  const model = useAutoDemo(props);
  const dialogRef = useDialog(onClose);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/90 p-2 sm:p-4 backdrop-blur-md">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Android-Auto-Vorschau"
        tabIndex={-1}
        className="max-h-[96vh] w-full max-w-6xl overflow-y-auto rounded-2xl border border-slate-700/90 bg-slate-900 shadow-2xl"
      >
        {/* Header */}
        <div className="sticky top-0 z-20 flex items-center justify-between border-b border-slate-800 bg-slate-900/95 px-5 py-3.5 backdrop-blur-md">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/15 border border-emerald-500/35 text-emerald-400">
              <Navigation className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-white">
                Android Auto &amp; AAPS 4.0 Bolus-Wizard Simulator
              </h2>
              <p className="text-[11px] text-slate-400">
                12,9&quot; Coolwalk Split-Screen • AAPS/Nightscout HUD • ICR/ISF/IOB Bolus-Wizard
                mit 2-Schritt-Bestätigung • ID.Cockpit-Sync
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            aria-label="Schließen"
          >
            <X aria-hidden="true" className="h-5 w-5" />
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-4">
          <DemoCockpit model={model} />
          <DemoDisplay model={model} />
          <DemoControls model={model} />
        </div>
      </div>
    </div>
  );
}
