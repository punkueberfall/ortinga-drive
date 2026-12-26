import {
  BatteryCharging,
  Briefcase,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Heart,
  Home,
  Pencil,
  Search,
  SlidersHorizontal,
  Star,
  X,
  Zap,
} from 'lucide-react';
import { recordProfileDeletion, saveRecentPlaces } from '../lib/storage';
import { useI18n } from '../lib/i18n';
import { toSelectedPlace, QUICK_ROUTES } from '../lib/places';
import { useFields } from '../state/planner';
import { type Planner } from '../features/usePlanner';
import { VehicleCard } from './VehicleCard';

export function HomePanel({
  planner,
}: {
  planner: Pick<
    Planner,
    | 'activeVehicle'
    | 'runPlan'
    | 'openPlacesView'
    | 'routeDirectlyTo'
    | 'openOptions'
    | 'hasTomTom'
    | 'activeAvoidCount'
  >;
}) {
  const { t } = useI18n();
  const {
    options,
    homePlace,
    workPlace,
    favorites,
    recentPlaces,
    setRecentPlaces,
    setProfileDeletions,
    savedPlans,
    setOrigin,
    setDestination,
    setWaypoints,
    setCardView,
    setFocusDestInput,
    setPlaceEditor,
    setLockedChargerIds,
    setLockedChargerTargets,
    setExcludedChargerIds,
    setPanelOpen,
  } = useFields(
    'options',
    'homePlace',
    'workPlace',
    'favorites',
    'recentPlaces',
    'setRecentPlaces',
    'setProfileDeletions',
    'savedPlans',
    'setOrigin',
    'setDestination',
    'setWaypoints',
    'setCardView',
    'setFocusDestInput',
    'setPlaceEditor',
    'setLockedChargerIds',
    'setLockedChargerTargets',
    'setExcludedChargerIds',
    'setPanelOpen',
  );
  const {
    activeVehicle,
    runPlan,
    openPlacesView,
    routeDirectlyTo,
    openOptions,
    hasTomTom,
    activeAvoidCount,
  } = planner;

  return (
    <>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => {
            setFocusDestInput(true);
            setCardView('destinations');
          }}
          className="flex h-12 flex-1 items-center gap-3 rounded-full bg-card px-3.5 text-left hover:bg-card-hover transition cursor-pointer"
        >
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-fill text-on-brand-fill">
            <Zap className="h-4 w-4 fill-current" />
          </span>
          <span className="truncate text-sm font-medium text-slate-300">
            {t('Wohin möchtest du fahren?', 'Where would you like to drive?')}
          </span>
          <Search className="ml-auto h-4 w-4 text-slate-400" />
        </button>

        <button
          type="button"
          onClick={() => openOptions('routing')}
          className="relative flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-card text-white hover:bg-card-hover transition cursor-pointer"
          title={t('Planungsoptionen (Routing & Laden)', 'Planning options (routing & charging)')}
        >
          <SlidersHorizontal className="h-5 w-5" />
          {activeAvoidCount > 0 && (
            <span className="absolute -right-0.5 -top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-brand-fill text-[10px] font-extrabold text-on-brand-fill num">
              {activeAvoidCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setPanelOpen(false)}
          className="hidden lg:flex h-10 w-8 shrink-0 items-center justify-center rounded-full text-slate-400 hover:bg-card hover:text-white transition cursor-pointer"
          title={t('Karte im Vollbild anzeigen', 'Show map full screen')}
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
      </div>

      {/* Quick Access Row: Zuhause | Arbeit | Favoriten */}
      <div className="grid grid-cols-3 gap-2">
        {/* Zuhause */}
        <div className="relative">
          <button
            type="button"
            onClick={() => {
              if (!homePlace) {
                setPlaceEditor({ mode: 'home', initialPlace: null });
              } else {
                routeDirectlyTo(homePlace);
              }
            }}
            className="flex w-full flex-col items-start gap-1 rounded-[18px] bg-card p-3 text-left hover:bg-card-hover transition cursor-pointer border border-white/5"
            title={
              homePlace
                ? t(
                    `Nach Hause routen (${homePlace.address || homePlace.label})`,
                    `Route home (${homePlace.address || homePlace.label})`,
                  )
                : t('Heimatadresse festlegen', 'Set home address')
            }
          >
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-brand-fill/15 text-brand">
              <Home className="h-3.5 w-3.5" />
            </span>
            <span className="text-xs font-bold text-white">{t('Zuhause', 'Home')}</span>
            <span className="w-full truncate text-[10px] text-slate-400">
              {homePlace
                ? (homePlace.address || homePlace.label).split(',')[0]
                : t('Festlegen', 'Set address')}
            </span>
          </button>
          {homePlace && (
            <button
              type="button"
              aria-label={t('Heimatadresse ändern', 'Change home address')}
              onClick={(e) => {
                e.stopPropagation();
                setPlaceEditor({ mode: 'home', initialPlace: homePlace });
              }}
              className="absolute right-1 top-1 flex h-10 w-10 items-center justify-center rounded-full bg-white/5 text-slate-400 hover:bg-white/15 hover:text-white transition cursor-pointer"
              title={t('Heimatadresse ändern', 'Change home address')}
            >
              <Pencil aria-hidden="true" className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {/* Arbeit */}
        <div className="relative">
          <button
            type="button"
            onClick={() => {
              if (!workPlace) {
                setPlaceEditor({ mode: 'work', initialPlace: null });
              } else {
                routeDirectlyTo(workPlace);
              }
            }}
            className="flex w-full flex-col items-start gap-1 rounded-[18px] bg-card p-3 text-left hover:bg-card-hover transition cursor-pointer border border-white/5"
            title={
              workPlace
                ? t(
                    `Zur Arbeit routen (${workPlace.address || workPlace.label})`,
                    `Route to work (${workPlace.address || workPlace.label})`,
                  )
                : t('Arbeitsadresse festlegen', 'Set work address')
            }
          >
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-sky-400/15 text-sky-400">
              <Briefcase className="h-3.5 w-3.5" />
            </span>
            <span className="text-xs font-bold text-white">{t('Arbeit', 'Work')}</span>
            <span className="w-full truncate text-[10px] text-slate-400">
              {workPlace
                ? (workPlace.address || workPlace.label).split(',')[0]
                : t('Festlegen', 'Set address')}
            </span>
          </button>
          {workPlace && (
            <button
              type="button"
              aria-label={t('Arbeitsadresse ändern', 'Change work address')}
              onClick={(e) => {
                e.stopPropagation();
                setPlaceEditor({ mode: 'work', initialPlace: workPlace });
              }}
              className="absolute right-1 top-1 flex h-10 w-10 items-center justify-center rounded-full bg-white/5 text-slate-400 hover:bg-white/15 hover:text-white transition cursor-pointer"
              title={t('Arbeitsadresse ändern', 'Change work address')}
            >
              <Pencil aria-hidden="true" className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {/* Favoriten & Orte */}
        <button
          type="button"
          onClick={() => openPlacesView('home')}
          className="flex w-full flex-col items-start gap-1 rounded-[18px] bg-card p-3 text-left hover:bg-card-hover transition cursor-pointer border border-white/5"
          title={t(
            'Favoriten, Heimatadresse & Verlauf verwalten',
            'Manage favorites, home address & history',
          )}
        >
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-amber-400/15 text-amber-400">
            <Star className="h-3.5 w-3.5 fill-current" />
          </span>
          <span className="text-xs font-bold text-white">{t('Favoriten', 'Favorites')}</span>
          <span className="w-full truncate text-[10px] text-slate-400">
            {favorites.length > 0
              ? `${favorites.length} ${favorites.length === 1 ? t('Ort', 'place') : t('Orte', 'places')}`
              : t('Verwalten', 'Manage')}
          </span>
        </button>
      </div>

      {/* Signature VW ID.3 Vehicle Card */}
      <details className="rounded-2xl bg-card">
        <summary className="cursor-pointer p-3 flex items-center gap-2 text-sm">
          <BatteryCharging className="w-5 text-emerald-300" />
          <strong className="truncate">{activeVehicle.name.split('(')[0]}</strong>
          <span className="ml-auto whitespace-nowrap">{activeVehicle.batteryUsableKwh} kWh</span>
          <strong className="text-emerald-300">{options.startSocPct}%</strong>
          <ChevronDown className="w-4" />
        </summary>
        <VehicleCard planner={planner} />
      </details>

      {/* Recent Destinations (or Quick Start AT/DACH when empty) */}
      {recentPlaces.length > 0 ? (
        <div className="space-y-2 pt-0.5">
          <div className="flex items-center justify-between px-1 text-[11px] text-slate-400">
            <span className="font-semibold uppercase tracking-wider">
              {t('Letzte Ziele', 'Recent destinations')}
            </span>
            <button
              type="button"
              onClick={() => openPlacesView('home')}
              className="font-semibold text-brand hover:underline cursor-pointer"
            >
              {t('Alle', 'All')} ({recentPlaces.length})
            </button>
          </div>
          <div className="divide-y divide-white/5 rounded-[20px] bg-card border border-white/5 overflow-hidden">
            {recentPlaces.slice(0, 4).map((rp) => (
              <div key={rp.id} className="flex items-center gap-2 px-3 py-2.5">
                <button
                  type="button"
                  onClick={() => routeDirectlyTo(rp)}
                  className="flex min-w-0 flex-1 items-center gap-2.5 text-left hover:text-brand transition cursor-pointer"
                >
                  <Clock className="h-4 w-4 shrink-0 text-slate-400" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-semibold text-white">{rp.label}</div>
                    {rp.address && rp.address !== rp.label && (
                      <div className="truncate text-[10px] text-slate-400">{rp.address}</div>
                    )}
                  </div>
                </button>
                <button
                  type="button"
                  aria-label={t(
                    `${rp.label} aus Verlauf entfernen`,
                    `Remove ${rp.label} from history`,
                  )}
                  onClick={() => {
                    const next = recentPlaces.filter((item) => item.id !== rp.id);
                    setRecentPlaces(next);
                    saveRecentPlaces(next);
                    setProfileDeletions((prev) =>
                      recordProfileDeletion(prev, 'recentPlaces', rp.id),
                    );
                  }}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-slate-500 hover:bg-white/10 hover:text-slate-200 transition cursor-pointer"
                  title={t('Aus Verlauf entfernen', 'Remove from history')}
                >
                  <X aria-hidden="true" className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-2 pt-0.5">
          <div className="flex items-center justify-between px-1 text-[11px] text-slate-400">
            <span className="font-semibold uppercase tracking-wider">
              {t('Schnellstart', 'Quick start')}
            </span>
            <span>
              {hasTomTom ? t('TomTom Live aktiv', 'TomTom Live active') : 'OSRM / Open-Meteo'}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {QUICK_ROUTES.map((qr) => {
              const useOrigin = homePlace ? toSelectedPlace(homePlace) : qr.origin;
              const label = homePlace
                ? `${t('Zuhause', 'Home')} → ${qr.destination.label}`
                : qr.label;
              return (
                <button
                  key={qr.label}
                  type="button"
                  onClick={() => {
                    setOrigin(useOrigin);
                    setDestination(qr.destination);
                    setWaypoints([]);
                    setLockedChargerIds([]);
                    setLockedChargerTargets({});
                    setExcludedChargerIds([]);
                    runPlan({
                      origin: useOrigin,
                      destination: qr.destination,
                      waypoints: [],
                      locked: [],
                      lockedTargets: {},
                      excluded: [],
                    });
                  }}
                  className="flex h-10 items-center justify-between rounded-2xl bg-field px-3 text-xs font-semibold text-slate-200 hover:bg-card transition cursor-pointer"
                >
                  <span className="truncate">{label}</span>
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Saved Plans Full-Width Pill */}
      <button
        type="button"
        onClick={() => setCardView('saved')}
        className="flex h-12 w-full items-center justify-center gap-2 rounded-full bg-card text-sm font-semibold text-white hover:bg-card-hover transition cursor-pointer"
      >
        <Heart className="h-4 w-4 text-slate-300" />
        <span>
          {t('Gespeicherte Routen', 'Saved routes')}{' '}
          {savedPlans.length > 0 ? `(${savedPlans.length})` : ''}
        </span>
      </button>
    </>
  );
}
