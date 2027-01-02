import { ExternalLink, Sparkles } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { DEMO_CORRIDORS, type DemoCorridor } from '../lib/demoCorridors';
import { useI18n } from '../lib/i18n';
import { useFields } from '../state/planner';
import type { Planner } from '../features/usePlanner';

const REPO_URL = 'https://github.com/punkueberfall/ortinga-drive';

/**
 * Interactive demo header & 1-click EU showcase route pills.
 * Rendered exclusively when built with `VITE_DEMO_MODE=1` (tree-shaken out of production builds).
 */
export function DemoBanner({
  runPlan,
  hasPlan,
}: {
  runPlan: Planner['runPlan'];
  hasPlan: boolean;
}) {
  const { t, lang } = useI18n();
  const {
    origin,
    destination,
    setOrigin,
    setDestination,
    setWaypoints,
    setLockedChargerIds,
    setLockedChargerTargets,
    setExcludedChargerIds,
  } = useFields(
    'origin',
    'destination',
    'setOrigin',
    'setDestination',
    'setWaypoints',
    'setLockedChargerIds',
    'setLockedChargerTargets',
    'setExcludedChargerIds',
  );

  const selectCorridor = (corridor: DemoCorridor) => {
    const nextOrigin = {
      label: corridor.origin.label,
      lat: corridor.origin.lat,
      lng: corridor.origin.lng,
    };
    const nextDest = {
      label: corridor.destination.label,
      lat: corridor.destination.lat,
      lng: corridor.destination.lng,
    };
    setOrigin(nextOrigin);
    setDestination(nextDest);
    setWaypoints([]);
    setLockedChargerIds([]);
    setLockedChargerTargets({});
    setExcludedChargerIds([]);
    void runPlan({
      origin: nextOrigin,
      destination: nextDest,
      waypoints: [],
      locked: [],
      lockedTargets: {},
      excluded: [],
    });
  };

  // Auto-plan the flagship Graz -> Siena Tuscany showcase route on first demo load
  // (unless the visitor arrived via a shared route URL or already has a session plan).
  const autoBootedRef = useRef(false);
  useEffect(() => {
    if (autoBootedRef.current) return;
    autoBootedRef.current = true;
    if (hasPlan || (origin && destination)) return;
    if (typeof window !== 'undefined' && window.location.search.includes('o=')) return;
    selectCorridor(DEMO_CORRIDORS[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      data-testid="demo-banner"
      className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-3 space-y-2.5"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-extrabold text-emerald-300">
            <Sparkles className="h-3.5 w-3.5 shrink-0" />
            <span>{t('Interaktive Browser-Demo', 'Interactive Browser Demo')}</span>
          </div>
          <p className="mt-0.5 text-[11px] leading-snug text-slate-300">
            {t(
              '100 % echte EV-Physik & Lade-Optimierung direkt im Browser — teste alle 31 EVs, Reifen, Fahrradträger, Tempo & Ladekarten live.',
              '100% real EV physics & charging optimizer right in your browser — test all 31 EVs, tires, bike rack, speed & charging cards live.',
            )}
          </p>
        </div>
        <a
          href={REPO_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-400/35 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-bold text-emerald-200 hover:bg-emerald-500/25 transition"
        >
          <span>GitHub</span>
          <ExternalLink className="h-3 w-3" />
        </a>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {DEMO_CORRIDORS.map((corridor) => {
          const active =
            origin?.label === corridor.origin.label &&
            destination?.label === corridor.destination.label;
          return (
            <button
              key={corridor.id}
              type="button"
              onClick={() => selectCorridor(corridor)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer ${
                active
                  ? 'border-emerald-400/60 bg-emerald-500/25 text-white'
                  : 'border-white/10 bg-card/80 text-slate-200 hover:border-emerald-400/40 hover:bg-card'
              }`}
              title={lang === 'en' ? corridor.subtitleEn : corridor.subtitleDe}
            >
              <span aria-hidden="true">{corridor.badge}</span>
              <span>{lang === 'en' ? corridor.titleEn : corridor.titleDe}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
