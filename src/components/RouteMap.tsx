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
import { apiFetch, readJson } from '../lib/apiClient';
import { availabilityInfo } from '../lib/availability';
import { softenDarkStyle } from '../lib/mapStyle';

function domEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
import { serverText } from '../lib/serverTexts';
import { hasSidePanel } from '../lib/sidePanel';
import { useI18n } from '../lib/i18n';
import { expectedSoc, roadPoints } from '../../shared/tracking';
import { haversineDistanceM } from '../../shared/physics';

export type MapPinAction = 'destination' | 'waypoint' | 'origin' | 'favorite';

export interface MapSelectedPlace {
  lat: number;
  lng: number;
  label: string;
}

interface DroppedPinState {
  lat: number;
  lng: number;
  label: string;
  loading: boolean;
}

interface RouteMapProps {
  theme: 'light' | 'dark';
  sheetLevel: number;
  driving: boolean;
  plan: RoutePlanResponse | null;
  panelOpen?: boolean;
  liveGpsPos?: { lat: number; lng: number } | null;
  tomtomKey?: string;
  onExcludeCharger?: (chargerId: string) => void;
  onLockCharger?: (chargerId: string) => void;
  onSelectAlternative?: (altId: string) => void;
  onMapSelectPlace?: (place: MapSelectedPlace, action: MapPinAction) => void;
  onDragRouteWaypoint?: (pos: { lat: number; lng: number; insertIndex: number }) => void;
}

function getMapStyleUrl(theme: 'dark' | 'light'): string {
  return theme === 'dark'
    ? 'https://tiles.openfreemap.org/styles/dark'
    : 'https://tiles.openfreemap.org/styles/liberty';
}

function socToColor(soc: number): string {
  if (soc >= 45) return '#10b981'; // emerald
  if (soc >= 25) return '#38bdf8'; // sky
  if (soc >= 12) return '#f59e0b'; // amber
  return '#f43f5e'; // rose
}

function buildSocColoredGeoJson(plan: RoutePlanResponse) {
  const features: Array<{
    type: 'Feature';
    properties: { color: string; soc: number };
    geometry: { type: 'LineString'; coordinates: Array<[number, number]> };
  }> = [];

  const geom = plan.geometry;
  const road = roadPoints(plan);
  if (geom.length < 2) {
    return { type: 'FeatureCollection' as const, features };
  }

  const chunkCount = Math.min(60, Math.max(8, plan.profile.length - 1));
  const ptsPerChunk = Math.max(2, Math.ceil(geom.length / chunkCount));

  for (let i = 0; i < geom.length - 1; i += ptsPerChunk - 1) {
    const end = Math.min(geom.length, i + ptsPerChunk);
    const slice = geom.slice(i, end);
    if (slice.length < 2) continue;

    const km = road[Math.floor((i + end - 1) / 2)]?.km ?? 0;
    const soc = expectedSoc(plan.profile, km) ?? 50;

    features.push({
      type: 'Feature',
      properties: { color: socToColor(soc), soc },
      geometry: { type: 'LineString', coordinates: slice },
    });
  }

  return { type: 'FeatureCollection' as const, features };
}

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
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const gpsMarkerRef = useRef<maplibregl.Marker | null>(null);
  const droppedPinMarkerRef = useRef<maplibregl.Marker | null>(null);
  const dragHandleMarkerRef = useRef<maplibregl.Marker | null>(null);
  const lastDragEndRef = useRef(0);
  const reverseAbortRef = useRef<AbortController | null>(null);
  const [following, setFollowing] = useState(true);
  const [offline, setOffline] = useState(false);
  const [retry, setRetry] = useState(0);
  const [showCorridorChargers, setShowCorridorChargers] = useState(true);
  const [styleVersion, setStyleVersion] = useState(0);
  const [droppedPin, setDroppedPin] = useState<DroppedPinState | null>(null);
  const [draggingRoute, setDraggingRoute] = useState(false);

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
    lang,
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
    lang,
    fitRouteBounds,
    onLockCharger,
    onExcludeCharger,
    onSelectAlternative,
    onMapSelectPlace,
    onDragRouteWaypoint,
  };

  useEffect(() => {
    if (!containerRef.current) return;
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: { version: 8, sources: {}, layers: [] },
      center: [13.85, 47.65],
      zoom: 6.5,
      attributionControl: { compact: true },
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: true }), 'bottom-right');
    map.on('dragstart', () => setFollowing(false));
    map.on('style.load', () => setStyleVersion((v) => v + 1));

    // Click anywhere on empty map to drop an interactive destination/waypoint pin
    map.on('click', (e) => {
      if (latest.current.driving || !latest.current.onMapSelectPlace) return;
      if (Date.now() - lastDragEndRef.current < 250) return;
      const origTarget = e.originalEvent?.target as HTMLElement | null;
      if (origTarget?.closest('.maplibregl-marker, .maplibregl-popup, .maplibregl-ctrl')) return;

      const interactiveLayers = ['alt-routes-line', 'route-drag-hit'].filter((id) =>
        Boolean(map.getLayer(id)),
      );
      if (interactiveLayers.length > 0) {
        const hit = map.queryRenderedFeatures(e.point, { layers: interactiveLayers });
        if (hit.length > 0) return;
      }

      const lat = e.lngLat.lat;
      const lng = e.lngLat.lng;
      const fallbackLabel = `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
      setDroppedPin({ lat, lng, label: fallbackLabel, loading: true });

      reverseAbortRef.current?.abort();
      const ctrl = new AbortController();
      reverseAbortRef.current = ctrl;
      const headers: Record<string, string> = {};
      if (latest.current.tomtomKey) headers['x-tomtom-key'] = latest.current.tomtomKey;

      apiFetch(`/api/reverse-geocode?lat=${lat.toFixed(6)}&lng=${lng.toFixed(6)}`, {
        headers,
        signal: ctrl.signal,
      })
        .then((res) => readJson<{ ok: boolean; place?: { label?: string } }>(res))
        .then((data) => {
          if (ctrl.signal.aborted) return;
          setDroppedPin((cur) =>
            cur && cur.lat === lat && cur.lng === lng
              ? { ...cur, label: data.place?.label || fallbackLabel, loading: false }
              : cur,
          );
        })
        .catch(() => {
          if (ctrl.signal.aborted) return;
          setDroppedPin((cur) =>
            cur && cur.lat === lat && cur.lng === lng ? { ...cur, loading: false } : cur,
          );
        });
    });

    mapRef.current = map;

    return () => {
      reverseAbortRef.current?.abort();
      droppedPinMarkerRef.current?.remove();
      droppedPinMarkerRef.current = null;
      dragHandleMarkerRef.current?.remove();
      dragHandleMarkerRef.current = null;
      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    let disposed = false;
    setOffline(false);
    fetch(getMapStyleUrl(theme), { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error();
        const style = await res.json();
        if (!style || style.version !== 8 || !style.sources || !Array.isArray(style.layers))
          throw new Error();
        if (!disposed)
          map.setStyle(theme === 'dark' ? softenDarkStyle(style) : style, { diff: false });
      })
      .catch(() => {
        if (disposed) return;
        setOffline(true);
        map.setStyle(
          {
            version: 8,
            sources: {},
            layers: [
              {
                id: 'empty',
                type: 'background',
                paint: { 'background-color': theme === 'dark' ? '#2e3033' : '#e5edf1' },
              },
            ],
          },
          { diff: false },
        );
      })
      .finally(() => clearTimeout(timeout));
    return () => {
      disposed = true;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [theme, retry]);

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
  }, [liveGpsPos, following, driving, sheetLevel, panelOpen, styleVersion]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleVersion || !map.getStyle()) return;

    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];

    for (const id of [
      'drag-preview-layer',
      'route-drag-hit',
      'route-line',
      'route-casing',
      'route-glow',
      'alt-routes-line',
    ]) {
      if (map.getLayer(id)) map.removeLayer(id);
    }
    if (map.getSource('drag-preview-source')) map.removeSource('drag-preview-source');
    if (map.getSource('route-source')) map.removeSource('route-source');
    if (map.getSource('alt-routes-source')) map.removeSource('alt-routes-source');

    if (!plan || plan.geometry.length < 2) return;

    // Render alternative routes subtly underneath the active route
    if (plan.alternatives && plan.alternatives.length > 0) {
      const altFeatures = plan.alternatives
        .filter((a) => a.geometry.length >= 2)
        .map((a) => ({
          type: 'Feature' as const,
          properties: { altId: a.id, label: a.label },
          geometry: { type: 'LineString' as const, coordinates: a.geometry },
        }));

      if (altFeatures.length > 0) {
        map.addSource('alt-routes-source', {
          type: 'geojson',
          data: { type: 'FeatureCollection', features: altFeatures },
        });
        map.addLayer({
          id: 'alt-routes-line',
          type: 'line',
          source: 'alt-routes-source',
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: {
            'line-color': '#94a3b8',
            'line-width': 4.5,
            'line-opacity': 0.55,
            'line-dasharray': [2, 1.5],
          },
        });
      }
    }

    const geojson = buildSocColoredGeoJson(plan);
    map.addSource('route-source', {
      type: 'geojson',
      data: geojson,
    });

    map.addLayer({
      id: 'route-glow',
      type: 'line',
      source: 'route-source',
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': 13,
        'line-opacity': 0.2,
      },
    });

    map.addLayer({
      id: 'route-casing',
      type: 'line',
      source: 'route-source',
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': '#020617',
        'line-width': 7.5,
        'line-opacity': 0.85,
      },
    });

    map.addLayer({
      id: 'route-line',
      type: 'line',
      source: 'route-source',
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': 5,
        'line-opacity': 0.98,
      },
    });

    // Wide invisible hit layer + rubber-band preview for drag-route-to-shape
    map.addLayer({
      id: 'route-drag-hit',
      type: 'line',
      source: 'route-source',
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': '#ffffff',
        'line-width': 20,
        'line-opacity': 0,
      },
    });

    map.addSource('drag-preview-source', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
    });
    map.addLayer({
      id: 'drag-preview-layer',
      type: 'line',
      source: 'drag-preview-source',
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: {
        'line-color': '#c084fc',
        'line-width': 4,
        'line-opacity': 0.9,
        'line-dasharray': [2, 1.5],
      },
    });

    const createDotMarker = (
      lng: number,
      lat: number,
      bg: string,
      label: string,
      title: string,
    ) => {
      const el = document.createElement('div');
      el.className =
        'flex items-center justify-center w-8 h-8 rounded-full text-xs font-extrabold text-white shadow-xl border-2 border-slate-950 cursor-pointer ring-4 ring-black/20';
      el.style.backgroundColor = bg;
      el.textContent = label;
      const popupEl = domEl('div', 'text-xs');
      popupEl.appendChild(domEl('div', 'font-semibold text-slate-100', title));
      const popup = new maplibregl.Popup({ offset: 16 }).setDOMContent(popupEl);
      const marker = new maplibregl.Marker({ element: el })
        .setLngLat([lng, lat])
        .setPopup(popup)
        .addTo(map);
      markersRef.current.push(marker);
    };

    const en = latest.current.lang === 'en';
    createDotMarker(
      plan.origin.lng,
      plan.origin.lat,
      '#10b981',
      'A',
      `${en ? 'Start' : 'Start'}: ${serverText(plan.origin.label)} (${plan.summary.startSocPct}%)`,
    );
    createDotMarker(
      plan.destination.lng,
      plan.destination.lat,
      '#38bdf8',
      'B',
      `${en ? 'Destination' : 'Ziel'}: ${serverText(plan.destination.label)}${
        plan.roundTrip
          ? en
            ? ' (Turnaround)'
            : ' (Wendepunkt)'
          : ` (${en ? 'Arrival' : 'Ankunft'} ~${Math.round(plan.summary.arrivalSocPct)}%)`
      }`,
    );

    (plan.waypoints ?? []).forEach((wp, idx) => {
      createDotMarker(
        wp.lng,
        wp.lat,
        '#a855f7',
        `${idx + 1}`,
        `${en ? 'Via stop' : 'Via-Stopp'} ${idx + 1}: ${serverText(wp.label ?? '')}`,
      );
    });

    const plannedIds = new Set(plan.chargingStops.map((s) => s.station.id));

    if (showCorridorChargers) {
      for (const ch of plan.corridorChargers) {
        if (plannedIds.has(ch.id)) continue;
        // MapLibre moves markers with `transform` on this element; a CSS transition here makes
        // pins slide around whenever the map pans (e.g. when a popup opens). Effects go inside.
        const el = markerElement(
          'w-3 h-3 rounded-full bg-slate-800/95 border-2 border-emerald-400/80 hover:scale-150 transition cursor-pointer shadow',
        );
        el.title = `${serverText(ch.name)} (${ch.maxPowerKw} kW)`;

        const live = availabilityInfo(ch.availability);
        const popupEl = domEl('div', 'text-xs min-w-[190px]');
        popupEl.appendChild(domEl('div', 'font-semibold text-slate-100', serverText(ch.name)));
        popupEl.appendChild(
          domEl('div', 'text-slate-300 mt-0.5', `${ch.operator} • ${ch.maxPowerKw} kW CCS`),
        );
        popupEl.appendChild(
          domEl(
            'div',
            'text-slate-400',
            `km ${Math.round(ch.routeKm)} • ${ch.distanceFromRouteKm.toFixed(1)} km ${en ? 'off route' : 'abseits'}`,
          ),
        );
        if (live) {
          popupEl.appendChild(
            domEl(
              'div',
              `mt-1 text-[11px] font-medium ${live.full ? 'text-rose-400' : 'text-emerald-400'}`,
              `${live.text} · ${live.detail}`,
            ),
          );
        }

        if (latest.current.onLockCharger) {
          const btn = document.createElement('button');
          btn.className =
            'mt-2.5 w-full rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 border border-emerald-500/40 px-2.5 py-1.5 text-xs font-semibold cursor-pointer';
          btn.textContent = en ? 'Plan as charging stop' : 'Als Ladestopp einplanen';
          btn.onclick = () => latest.current.onLockCharger?.(ch.id);
          popupEl.appendChild(btn);
        }

        const popup = new maplibregl.Popup({ offset: 10 }).setDOMContent(popupEl);
        const marker = new maplibregl.Marker({ element: el })
          .setLngLat([ch.lng, ch.lat])
          .setPopup(popup)
          .addTo(map);
        markersRef.current.push(marker);
      }
    }

    // Prominent charging stop pins
    plan.chargingStops.forEach((stop, idx) => {
      const el = markerElement(
        'flex items-center gap-1 rounded-full bg-amber-400 text-slate-950 font-extrabold text-xs px-3 py-1.5 shadow-2xl border-2 border-slate-950 cursor-pointer hover:scale-105 transition ring-4 ring-amber-400/20',
      );
      const pinInner = el.firstElementChild!;
      pinInner.appendChild(domEl('span', undefined, `⚡${idx + 1}`));
      pinInner.appendChild(domEl('span', undefined, `${Math.round(stop.chargeTimeMin)}m`));

      const avail = availabilityInfo(stop.station.availability);
      const popupEl = domEl('div', 'text-xs w-[248px] max-w-full space-y-1.5');

      const headerRow = domEl('div', 'flex items-center justify-between gap-2 pr-5');
      headerRow.appendChild(
        domEl(
          'span',
          'font-bold text-amber-400',
          `${en ? 'Charging stop' : 'Ladestopp'} #${idx + 1}`,
        ),
      );
      if (avail) {
        headerRow.appendChild(
          domEl(
            'span',
            `inline-block rounded-full px-2 py-0.5 text-[10px] font-bold ${
              avail.full ? 'bg-rose-500/20 text-rose-300' : 'bg-emerald-500/20 text-emerald-300'
            }`,
            avail.text,
          ),
        );
      }
      popupEl.appendChild(headerRow);
      popupEl.appendChild(
        domEl('div', 'font-bold text-white text-sm leading-snug', serverText(stop.station.name)),
      );
      popupEl.appendChild(
        domEl(
          'div',
          'text-slate-300',
          `${stop.station.operator} • max. ${stop.station.maxPowerKw} kW`,
        ),
      );

      const hasPullThrough = Boolean(stop.station.pullThrough || stop.nearbyAmenities?.pullThrough);
      const busyPct =
        stop.station.congestionRisk && Number.isFinite(stop.station.congestionRisk.busyPct)
          ? Math.round(stop.station.congestionRisk.busyPct)
          : null;
      if (hasPullThrough || (busyPct !== null && busyPct >= 65)) {
        const badgesRow = domEl('div', 'flex flex-wrap gap-1');
        if (hasPullThrough) {
          badgesRow.appendChild(
            domEl(
              'span',
              'inline-block rounded-full bg-sky-500/15 text-sky-300 px-2 py-0.5 text-[10px] font-semibold',
              `🚐 ${en ? 'Pull-through' : 'Durchfahrt'}`,
            ),
          );
        }
        if (busyPct !== null && busyPct >= 65) {
          badgesRow.appendChild(
            domEl(
              'span',
              'inline-block rounded-full bg-amber-500/15 text-amber-300 px-2 py-0.5 text-[10px] font-semibold',
              `📊 ${en ? 'Often busy' : 'Oft belegt'} (${busyPct}%)`,
            ),
          );
        }
        popupEl.appendChild(badgesRow);
      }

      const statsGrid = domEl('div', 'grid grid-cols-2 gap-2 pt-1 text-[11px]');
      const battBox = domEl('div', 'min-w-0 rounded-xl bg-slate-800/90 px-2.5 py-1.5');
      battBox.appendChild(domEl('div', 'text-slate-400', en ? 'Battery' : 'Akku'));
      battBox.appendChild(
        domEl(
          'div',
          'font-bold text-emerald-300',
          `${Math.round(stop.arrivalSocPct)}% → ${Math.round(stop.departureSocPct)}%`,
        ),
      );
      statsGrid.appendChild(battBox);

      const timeBox = domEl('div', 'min-w-0 rounded-xl bg-slate-800/90 px-2.5 py-1.5');
      timeBox.appendChild(domEl('div', 'text-slate-400', en ? 'Charging time' : 'Ladedauer'));
      timeBox.appendChild(
        domEl(
          'div',
          'font-bold text-amber-300',
          `~${Math.round(stop.chargeTimeMin)} ${en ? 'min' : 'Min'}`,
        ),
      );
      timeBox.appendChild(
        domEl(
          'div',
          'text-slate-300',
          `~${en ? `€${stop.estimatedCostEur.toFixed(2)}` : `${stop.estimatedCostEur.toFixed(2).replace('.', ',')} €`}`,
        ),
      );
      statsGrid.appendChild(timeBox);
      popupEl.appendChild(statsGrid);

      if (latest.current.onExcludeCharger) {
        const btn = document.createElement('button');
        btn.className =
          'mt-1 w-full rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 border border-rose-500/35 px-2.5 py-1.5 text-xs font-semibold cursor-pointer';
        btn.textContent = en
          ? 'Avoid this charger & replan'
          : 'Diesen Lader meiden & neu berechnen';
        btn.onclick = () => latest.current.onExcludeCharger?.(stop.station.id);
        popupEl.appendChild(btn);
      }

      // MapLibre caps popups at 240px by default, narrower than this content plus padding.
      const popup = new maplibregl.Popup({ offset: 16, maxWidth: '300px' }).setDOMContent(popupEl);
      const marker = new maplibregl.Marker({ element: el })
        .setLngLat([stop.station.lng, stop.station.lat])
        .setPopup(popup)
        .addTo(map);
      markersRef.current.push(marker);
    });

    if (!driving || !latest.current.liveGpsPos) latest.current.fitRouteBounds(plan);

    const cleanups: Array<() => void> = [];

    if (latest.current.onSelectAlternative && map.getLayer('alt-routes-line')) {
      const select = (e: maplibregl.MapLayerMouseEvent) => {
        const id = e.features?.[0]?.properties?.altId;
        if (id) latest.current.onSelectAlternative?.(id);
      };
      map.on('click', 'alt-routes-line', select);
      cleanups.push(() => map.off('click', 'alt-routes-line', select));
    }

    // Drag-route-to-shape: hover over active route line -> grab handle -> drag to insert waypoint
    if (!driving && latest.current.onDragRouteWaypoint && map.getLayer('route-drag-hit')) {
      const road = roadPoints(plan);
      const existingWps = plan.waypoints ?? [];
      const nearestRoadKm = (pt: { lat: number; lng: number }) => {
        let bestDist = Infinity;
        let bestKm = 0;
        for (const r of road) {
          const d = haversineDistanceM(pt, r);
          if (d < bestDist) {
            bestDist = d;
            bestKm = r.km;
          }
        }
        return bestKm;
      };
      const wpKms = existingWps.map((w) => nearestRoadKm(w));

      const ensureDragHandle = (lngLat: maplibregl.LngLatLike) => {
        if (!dragHandleMarkerRef.current) {
          const handleEl = document.createElement('div');
          handleEl.className =
            'pointer-events-none h-4 w-4 rounded-full bg-white border-[3px] border-violet-500 shadow-lg ring-4 ring-violet-500/30';
          dragHandleMarkerRef.current = new maplibregl.Marker({ element: handleEl })
            .setLngLat(lngLat)
            .addTo(map);
        } else {
          dragHandleMarkerRef.current.setLngLat(lngLat);
        }
      };

      const clearDragVisuals = () => {
        dragHandleMarkerRef.current?.remove();
        dragHandleMarkerRef.current = null;
        const preview = map.getSource('drag-preview-source') as
          maplibregl.GeoJSONSource | undefined;
        preview?.setData({ type: 'FeatureCollection', features: [] });
        map.getCanvas().style.cursor = '';
      };

      let isDragging = false;
      let startPx = { x: 0, y: 0 };
      let activeInsertIndex = 0;
      let prevAnchor: [number, number] = [plan.origin.lng, plan.origin.lat];
      let nextAnchor: [number, number] = [plan.destination.lng, plan.destination.lat];
      let lastLngLat: { lat: number; lng: number } | null = null;

      const onRouteHover = (e: maplibregl.MapLayerMouseEvent) => {
        if (isDragging) return;
        map.getCanvas().style.cursor = 'grab';
        ensureDragHandle(e.lngLat);
      };

      const onRouteLeave = () => {
        if (isDragging) return;
        dragHandleMarkerRef.current?.remove();
        dragHandleMarkerRef.current = null;
        map.getCanvas().style.cursor = '';
      };

      const onDragMove = (e: maplibregl.MapMouseEvent) => {
        if (!isDragging) return;
        lastLngLat = { lat: e.lngLat.lat, lng: e.lngLat.lng };
        ensureDragHandle(e.lngLat);
        const preview = map.getSource('drag-preview-source') as
          maplibregl.GeoJSONSource | undefined;
        preview?.setData({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              properties: {},
              geometry: {
                type: 'LineString',
                coordinates: [prevAnchor, [e.lngLat.lng, e.lngLat.lat], nextAnchor],
              },
            },
          ],
        });
      };

      const finishDrag = (ev: MouseEvent) => {
        if (!isDragging) return;
        isDragging = false;
        setDraggingRoute(false);
        map.dragPan.enable();
        map.off('mousemove', onDragMove);
        window.removeEventListener('mouseup', finishDrag);
        clearDragVisuals();
        lastDragEndRef.current = Date.now();

        const movedPx = Math.hypot(ev.clientX - startPx.x, ev.clientY - startPx.y);
        if (movedPx >= 10 && lastLngLat) {
          latest.current.onDragRouteWaypoint?.({
            lat: lastLngLat.lat,
            lng: lastLngLat.lng,
            insertIndex: activeInsertIndex,
          });
        }
      };

      const onRouteDown = (e: maplibregl.MapLayerMouseEvent) => {
        if (e.originalEvent.button !== 0) return;
        e.preventDefault();
        isDragging = true;
        setDraggingRoute(true);
        startPx = { x: e.originalEvent.clientX, y: e.originalEvent.clientY };
        lastLngLat = { lat: e.lngLat.lat, lng: e.lngLat.lng };

        const km = nearestRoadKm({ lat: e.lngLat.lat, lng: e.lngLat.lng });
        let idx = wpKms.findIndex((wk) => km < wk);
        if (idx === -1) idx = existingWps.length;
        activeInsertIndex = idx;
        prevAnchor =
          idx > 0
            ? [existingWps[idx - 1].lng, existingWps[idx - 1].lat]
            : [plan.origin.lng, plan.origin.lat];
        nextAnchor =
          idx < existingWps.length
            ? [existingWps[idx].lng, existingWps[idx].lat]
            : [plan.destination.lng, plan.destination.lat];

        map.dragPan.disable();
        map.getCanvas().style.cursor = 'grabbing';
        ensureDragHandle(e.lngLat);
        map.on('mousemove', onDragMove);
        window.addEventListener('mouseup', finishDrag);
      };

      map.on('mousemove', 'route-drag-hit', onRouteHover);
      map.on('mouseleave', 'route-drag-hit', onRouteLeave);
      map.on('mousedown', 'route-drag-hit', onRouteDown);

      cleanups.push(() => {
        map.off('mousemove', 'route-drag-hit', onRouteHover);
        map.off('mouseleave', 'route-drag-hit', onRouteLeave);
        map.off('mousedown', 'route-drag-hit', onRouteDown);
        map.off('mousemove', onDragMove);
        window.removeEventListener('mouseup', finishDrag);
        if (isDragging) {
          map.dragPan.enable();
          setDraggingRoute(false);
        }
        clearDragVisuals();
      });
    }

    return () => {
      cleanups.forEach((fn) => fn());
    };
  }, [plan, showCorridorChargers, styleVersion, driving, lang]);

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
  }, [droppedPin]);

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
  }, [liveGpsPos]);

  return (
    <div className="relative h-full w-full">
      <div ref={containerRef} className="h-full w-full" />

      {offline && (
        <button
          type="button"
          onClick={() => setRetry((r) => r + 1)}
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

/**
 * Marker root for MapLibre. MapLibre positions it via `transform`, so it must not carry
 * transitions or transforms of its own; the visible pin is the inner element.
 */
function markerElement(pinClassName: string): HTMLDivElement {
  const el = document.createElement('div');
  const pin = document.createElement('div');
  pin.className = pinClassName;
  el.appendChild(pin);
  return el;
}
