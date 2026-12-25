import { Download, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../lib/i18n';
import {
  deleteOfflineMap,
  downloadOfflineMap,
  hasOfflineMap,
  type OfflineProgress,
} from '../lib/offlineMap';

type State = 'idle' | 'loading' | 'done' | 'partial' | 'failed';

/** Saves the map along the planned route; needs the installed service worker to show it later. */
export function OfflineMapButton({ geometry }: { geometry: Array<[number, number]> }) {
  const { t } = useI18n();
  const supported = 'serviceWorker' in navigator && 'caches' in window;
  const [state, setState] = useState<State>('idle');
  const [progress, setProgress] = useState<OfflineProgress | null>(null);
  const [saved, setSaved] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => {
    if (supported) void hasOfflineMap().then(setSaved);
    return () => request.current?.abort();
  }, [supported]);
  // Another route needs its own tiles.
  useEffect(() => {
    request.current?.abort();
    setState('idle');
  }, [geometry]);
  if (!supported) return null;

  const download = async () => {
    const controller = new AbortController();
    request.current = controller;
    setState('loading');
    setProgress(null);
    try {
      const complete = await downloadOfflineMap(geometry, setProgress, controller.signal);
      if (!controller.signal.aborted) setState(complete ? 'done' : 'partial');
    } catch {
      // Ends the other parallel downloads as well.
      if (!controller.signal.aborted) setState('failed');
      controller.abort();
    }
    setSaved(await hasOfflineMap());
  };

  const percent = progress ? Math.round((progress.done / progress.total) * 100) : 0;
  return (
    <div className="mt-2 space-y-1.5">
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => {
            if (state !== 'loading') return void download();
            request.current?.abort();
            setState('idle');
          }}
          className="flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-700/80 bg-slate-800/80 px-3 text-xs font-semibold text-slate-200 hover:bg-slate-700 transition cursor-pointer"
        >
          <Download className="h-4 w-4" />
          {state === 'loading'
            ? t(`Lädt ${percent} % · Abbrechen`, `Loading ${percent}% · Cancel`)
            : t('Karte offline speichern', 'Save map for offline use')}
        </button>
        {saved && state !== 'loading' && (
          <button
            type="button"
            onClick={() =>
              void deleteOfflineMap().then(() => {
                setSaved(false);
                setState('idle');
              })
            }
            aria-label={t('Offline-Karten löschen', 'Delete offline maps')}
            title={t('Offline-Karten löschen', 'Delete offline maps')}
            className="grid size-11 shrink-0 place-items-center rounded-xl border border-slate-700/80 bg-slate-800/80 text-slate-200 hover:bg-slate-700 transition cursor-pointer"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        )}
      </div>
      {state !== 'idle' && state !== 'loading' && (
        <p
          role={state === 'failed' ? 'alert' : 'status'}
          className={`text-xs ${state === 'failed' ? 'text-amber-200' : 'text-slate-300'}`}
        >
          {state === 'done' &&
            t(
              `Karte entlang der Route gespeichert (${((progress?.bytes ?? 0) / 1e6).toFixed(0)} MB neu).`,
              `Map along the route saved (${((progress?.bytes ?? 0) / 1e6).toFixed(0)} MB new).`,
            )}
          {state === 'partial' &&
            t(
              'Größenlimit erreicht, Details fehlen teilweise. Nochmal tippen lädt den Rest.',
              'Size limit reached, some detail is missing. Tap again to load the rest.',
            )}
          {state === 'failed' &&
            t(
              'Download unterbrochen. Nochmal tippen setzt ihn fort.',
              'Download interrupted. Tap again to continue.',
            )}
        </p>
      )}
    </div>
  );
}
