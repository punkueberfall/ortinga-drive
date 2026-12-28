import maplibregl from 'maplibre-gl';
import {
  Flag,
  Loader2,
  LocateFixed,
  MapPin,
  Maximize2,
  Navigation,
  Plus,
  Star,
  X,
  Zap,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { RoutePlanResponse } from '../../shared/types';
import { hasSidePanel } from '../lib/sidePanel';
import { useI18n } from '../lib/i18n';
import { markerElement } from './map/markerElement';
import { useMapLifecycle } from './map/useMapLifecycle';
import { installPinInteraction } from './map/pinInteraction';
import { renderRouteLayers } from './map/routeLayers';
import { renderRouteMarkers } from './map/routeMarkers';
import { installRouteInteractions } from './map/routeInteractions';
import type { DroppedPinState, RouteMapProps } from './map/types';
export type { MapPinAction, MapSelectedPlace } from './map/types';

export function RouteMap({
  plan,
  theme,
  sheetLevel,
  driving,
  panelOpen = true,
  liveGpsPos = null,
  tomtomKey,
  onExcludeCharger,
  onLockCharger,
  onSelectAlternative,
  onMapSelectPlace,
  onDragRouteWaypoint,
}: RouteMapProps) {
  const { t, lang } = useI18n();
  const gpsMarkerRef = useRef<maplibregl.Marker | null>(null);
  const droppedPinMarkerRef = useRef<maplibregl.Marker | null>(null);
  const routeCleanupRef = useRef<(() => void) | null>(null);
  const lastDragEndRef = useRef(0);
  const [following, setFollowing] = useState(true);
  const [showCorridorChargers, setShowCorridorChargers] = useState(true);
  const [droppedPin, setDroppedPin] = useState<DroppedPinState | null>(null);
  const [draggingRoute, setDraggingRoute] = useState(false);
  const { containerRef, mapRef, offline, retryMap, styleVersion } = useMapLifecycle(
    theme,
    (map) => {
      const removePinInteraction = installPinInteraction(
        map,
        () => latest.current,
        () => lastDragEndRef.current,
        setDroppedPin,
      );
      return () => {
        removePinInteraction();
        routeCleanupRef.current?.();
        droppedPinMarkerRef.current?.remove();
        droppedPinMarkerRef.current = null;
        gpsMarkerRef.current?.remove();
        gpsMarkerRef.current = null;
      };
    },
    () => setFollowing(false),
  );

  const fitRouteBounds = (targetPlan: RoutePlanResponse | null) => {
    const map = mapRef.current;
    if (!map || !targetPlan || targetPlan.geometry.length < 2) return;
    const bounds = new maplibregl.LngLatBounds();
    for (const [lng, lat] of targetPlan.geometry) {
      bounds.extend([lng, lat]);
    }
    const isDesktop = hasSidePanel();
    map.fitBounds(bounds, {
      padding: {
        top: 84,
        right: 72,
        bottom: isDesktop
          ? 72
          : sheetLevel === 1
            ? Math.round(window.innerHeight * 0.48) + 16
            : 108,
        left: isDesktop && panelOpen ? 448 : 64,
      },
      maxZoom: 12,
      duration: 700,
    });
  };

  // Latest props for map callbacks and popup buttons. The map effects deliberately run only
  // when the route or style changes; reading callbacks through this ref keeps them current
  // without rebuilding every marker on each GPS update or parent render.
  const latest = useRef({
    plan,
    driving,
    liveGpsPos,
    tomtomKey,
    fitRouteBounds,
    onLockCharger,
    onExcludeCharger,
    onSelectAlternative,
    onMapSelectPlace,
    onDragRouteWaypoint,
  });
  latest.current = {
    plan,
    driving,
    liveGpsPos,
    tomtomKey,
    fitRouteBounds,
    onLockCharger,
    onExcludeCharger,
    onSelectAlternative,
    onMapSelectPlace,
    onDragRouteWaypoint,
  };

  useEffect(() => {
    const { driving: isDriving, fitRouteBounds: fit, plan: current } = latest.current;
    if (sheetLevel < 2 && !isDriving) fit(current);
  }, [sheetLevel, panelOpen]);

  useEffect(() => {
    setFollowing(true);
  }, [driving]);
  useEffect(() => {
    if (!liveGpsPos || !following || !driving) return;
    const map = mapRef.current;
    if (!map) return;
    map.easeTo({
      center: [liveGpsPos.lng, liveGpsPos.lat],
      zoom: Math.max(13, map.getZoom()),
      padding: {
        top: 65,
        bottom: hasSidePanel() ? 30 : sheetLevel === 0 ? 85 : window.innerHeight * 0.48,
        left: hasSidePanel() && panelOpen ? 430 : 0,
        right: 0,
      },
      duration: 600,
    });
  }, [liveGpsPos, following, driving, sheetLevel, panelOpen, styleVersion, mapRef]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleVersion || !map.getStyle()) return;

    renderRouteLayers(map, plan);
    if (!plan || plan.geometry.length < 2) return;

    const removeMarkers = renderRouteMarkers(
      map,
      plan,
      showCorridorChargers,
      lang === 'en',
      () => latest.current,
    );
    const removeInteractions = installRouteInteractions(
      map,
      plan,
      driving,
      () => latest.current,
      setDraggingRoute,
      () => {
        lastDragEndRef.current = Date.now();
      },
    );
    if (!driving || !latest.current.liveGpsPos) latest.current.fitRouteBounds(plan);

    const dispose = () => {
      if (routeCleanupRef.current !== dispose) return;
      routeCleanupRef.current = null;
      removeInteractions();
      removeMarkers();
    };
    routeCleanupRef.current = dispose;
    return dispose;
  }, [plan, showCorridorChargers, styleVersion, driving, lang, mapRef]);

  // Clear dropped pin when entering drive mode
  useEffect(() => {
    if (driving) setDroppedPin(null);
  }, [driving]);

  // Sync dropped-pin marker on the map
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!droppedPin) {
      droppedPinMarkerRef.current?.remove();
      droppedPinMarkerRef.current = null;
      return;
    }
    if (!droppedPinMarkerRef.current) {
      const el = markerElement(
        'flex items-center justify-center w-8 h-8 rounded-full bg-brand-fill text-on-brand-fill shadow-2xl border-2 border-slate-950 ring-4 ring-brand/35 animate-bounce',
      );
      el.firstElementChild!.textContent = '📍';
      droppedPinMarkerRef.current = new maplibregl.Marker({ element: el })
        .setLngLat([droppedPin.lng, droppedPin.lat])
        .addTo(map);
    } else {
      droppedPinMarkerRef.current.setLngLat([droppedPin.lng, droppedPin.lat]);
    }
  }, [droppedPin, mapRef]);

  // Live GPS Blue-Dot marker during Live Drive Mode
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!liveGpsPos) {
      if (gpsMarkerRef.current) {
        gpsMarkerRef.current.remove();
        gpsMarkerRef.current = null;
      }
      return;
    }

    if (!gpsMarkerRef.current) {
      const el = document.createElement('div');
      el.className =
        'w-5 h-5 rounded-full bg-sky-400 border-[3px] border-white shadow-2xl ring-8 ring-sky-400/30 animate-pulse';
      gpsMarkerRef.current = new maplibregl.Marker({ element: el })
        .setLngLat([liveGpsPos.lng, liveGpsPos.lat])
        .addTo(map);
    } else {
      gpsMarkerRef.current.setLngLat([liveGpsPos.lng, liveGpsPos.lat]);
    }
  }, [liveGpsPos, mapRef]);

  return (
    <div className="relative h-full w-full">
      <div ref={containerRef} className="h-full w-full" />

      {offline && (
        <button
          type="button"
          onClick={retryMap}
          className="absolute left-3 top-[56px] z-10 rounded-xl bg-slate-900 px-3 py-1.5 text-xs text-amber-200 shadow-lg sm:top-20 lg:left-auto lg:right-4"
        >
          {t('Karte fehlt · Neu laden', 'Map offline · Reload')}
        </button>
      )}
      <div
        className={`absolute right-4 top-20 lg:top-auto lg:bottom-48 z-10 flex-col gap-2 ${sheetLevel === 2 ? 'hidden lg:flex' : 'flex'}`}
      >
        {driving && (
          <button
            type="button"
            onClick={() => setFollowing((v) => !v)}
            aria-pressed={following}
            aria-label={t('GPS folgen', 'Follow GPS')}
            className="grid size-11 place-items-center rounded-xl border border-white/10 bg-surface/92 shadow-lg backdrop-blur-xl aria-pressed:text-emerald-300 cursor-pointer"
          >
            <LocateFixed size={18} />
          </button>
        )}
        {plan && (
          <>
            <button
              type="button"
              onClick={() => setShowCorridorChargers((v) => !v)}
              className={`flex h-11 w-11 items-center justify-center rounded-xl border shadow-lg backdrop-blur-xl transition cursor-pointer ${
                showCorridorChargers
                  ? 'border-emerald-500/60 bg-emerald-950/90 text-emerald-300'
                  : 'border-white/10 bg-surface/92 text-slate-400 hover:text-slate-200'
              }`}
              title={t(
                `Korridor-Lader ein-/ausblenden (${plan.corridorChargers.length})`,
                `Toggle corridor chargers (${plan.corridorChargers.length})`,
              )}
            >
              <Zap className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                setFollowing(false);
                fitRouteBounds(plan);
              }}
              className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/10 bg-surface/92 text-slate-200 shadow-lg backdrop-blur-xl hover:bg-field transition cursor-pointer"
              title={t('Gesamte Route zentrieren', 'Fit entire route')}
            >
              <Maximize2 className="h-4 w-4" />
            </button>
          </>
        )}
      </div>

      {/* Live Drag-Route Banner */}
      {draggingRoute && (
        <div className="pointer-events-none absolute top-20 left-1/2 -translate-x-1/2 lg:left-[calc(50%+206px)] z-30 rounded-full border border-violet-400/50 bg-surface/95 px-4 py-2 text-xs font-semibold text-violet-200 shadow-2xl backdrop-blur-md">
          {t(
            'Loslassen, um Route über diesen Punkt zu ziehen',
            'Release to reshape route via this point',
          )}
        </div>
      )}

      {/* Click-on-Map Pin Floating Action Bar */}
      {droppedPin && onMapSelectPlace && !driving && (
        <div
          role="dialog"
          aria-label={t('Kartenpunkt', 'Map pin')}
          className={`fixed z-30 left-3 right-3 sm:left-auto sm:right-auto sm:w-[400px] sm:-translate-x-1/2 sm:left-1/2 ${
            panelOpen ? 'lg:left-[calc(50%+210px)]' : 'lg:left-1/2'
          } bottom-[calc(var(--map-inset,84px)+12px)] lg:bottom-14 rounded-2xl border border-white/12 bg-surface/96 p-3.5 shadow-2xl backdrop-blur-xl space-y-3`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2 min-w-0">
              <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-brand-fill/15 text-brand">
                {droppedPin.loading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <MapPin className="h-4 w-4" />
                )}
              </span>
              <div className="min-w-0">
                <div className="truncate text-sm font-bold tracking-tight text-white">
                  {droppedPin.label}
                </div>
                <div className="text-[11px] text-slate-400 num">
                  {droppedPin.lat.toFixed(4)}, {droppedPin.lng.toFixed(4)}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setDroppedPin(null)}
              aria-label={t('Pin schließen', 'Dismiss pin')}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-card text-slate-300 hover:bg-card-hover hover:text-white transition cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            <button
              type="button"
              onClick={() => {
                onMapSelectPlace(
                  { lat: droppedPin.lat, lng: droppedPin.lng, label: droppedPin.label },
                  'destination',
                );
                setDroppedPin(null);
              }}
              className="flex h-10 items-center justify-center gap-1.5 rounded-xl bg-brand-fill px-2.5 text-xs font-bold text-on-brand-fill hover:brightness-110 transition cursor-pointer"
            >
              <Flag className="h-3.5 w-3.5" />
              {t('Als Ziel', 'Destination')}
            </button>
            <button
              type="button"
              onClick={() => {
                onMapSelectPlace(
                  { lat: droppedPin.lat, lng: droppedPin.lng, label: droppedPin.label },
                  'waypoint',
                );
                setDroppedPin(null);
              }}
              className="flex h-10 items-center justify-center gap-1.5 rounded-xl bg-violet-500/20 border border-violet-400/35 px-2.5 text-xs font-semibold text-violet-200 hover:bg-violet-500/30 transition cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              {t('+ Stopp', '+ Stop')}
            </button>
            <button
              type="button"
              onClick={() => {
                onMapSelectPlace(
                  { lat: droppedPin.lat, lng: droppedPin.lng, label: droppedPin.label },
                  'origin',
                );
                setDroppedPin(null);
              }}
              className="flex h-10 items-center justify-center gap-1.5 rounded-xl bg-card px-2.5 text-xs font-semibold text-slate-100 hover:bg-card-hover transition cursor-pointer"
            >
              <Navigation className="h-3.5 w-3.5 text-emerald-400" />
              {t('Als Start', 'Start')}
            </button>
            <button
              type="button"
              onClick={() => {
                onMapSelectPlace(
                  { lat: droppedPin.lat, lng: droppedPin.lng, label: droppedPin.label },
                  'favorite',
                );
                setDroppedPin(null);
              }}
              className="flex h-10 items-center justify-center gap-1.5 rounded-xl bg-amber-400/15 border border-amber-400/30 px-2.5 text-xs font-semibold text-amber-200 hover:bg-amber-400/25 transition cursor-pointer"
            >
              <Star className="h-3.5 w-3.5" />
              {t('Favorit', 'Favorite')}
            </button>
          </div>
        </div>
      )}

      {/* Subtle Floating SoC Legend (Bottom Center-Right, clear of floating sidebar) */}
      {plan && (
        <div className="pointer-events-none absolute bottom-14 right-20 z-10 hidden min-[1000px]:flex items-center gap-3 rounded-full border border-white/10 bg-surface/90 px-3.5 py-1.5 text-[11px] font-medium text-slate-200 shadow-lg backdrop-blur-xl">
          <span className="text-slate-400">SoC</span>
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-emerald-500" /> &gt;45%
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-sky-400" /> 25–45%
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-amber-500" /> 12–25%
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-rose-500" /> &lt;12%
          </span>
          {!driving && onDragRouteWaypoint && (
            <span className="border-l border-slate-700/80 pl-2.5 text-slate-400">
              {t('Route ziehen = Zwischenstopp', 'Drag route = waypoint')}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
