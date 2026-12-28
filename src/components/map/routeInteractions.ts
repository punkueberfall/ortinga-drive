import maplibregl from 'maplibre-gl';
import type { RoutePlanResponse } from '../../../shared/types';
import { roadPoints } from '../../../shared/tracking';
import { haversineDistanceM } from '../../../shared/physics';
import type { RouteMapProps } from './types';

type RouteActions = Pick<RouteMapProps, 'onSelectAlternative' | 'onDragRouteWaypoint'>;

export function installRouteInteractions(
  map: maplibregl.Map,
  plan: RoutePlanResponse,
  driving: boolean,
  actions: () => RouteActions,
  setDraggingRoute: (dragging: boolean) => void,
  onDragEnd: () => void,
) {
  const cleanups: Array<() => void> = [];

  if (actions().onSelectAlternative && map.getLayer('alt-routes-line')) {
    const select = (e: maplibregl.MapLayerMouseEvent) => {
      const id = e.features?.[0]?.properties?.altId;
      if (id) actions().onSelectAlternative?.(id);
    };
    map.on('click', 'alt-routes-line', select);
    cleanups.push(() => map.off('click', 'alt-routes-line', select));
  }

  // Drag-route-to-shape: hover over active route line -> grab handle -> drag to insert waypoint
  if (!driving && actions().onDragRouteWaypoint && map.getLayer('route-drag-hit')) {
    let dragHandle: maplibregl.Marker | null = null;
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
      if (!dragHandle) {
        const handleEl = document.createElement('div');
        handleEl.className =
          'pointer-events-none h-4 w-4 rounded-full bg-white border-[3px] border-violet-500 shadow-lg ring-4 ring-violet-500/30';
        dragHandle = new maplibregl.Marker({ element: handleEl }).setLngLat(lngLat).addTo(map);
      } else {
        dragHandle.setLngLat(lngLat);
      }
    };

    const clearDragVisuals = () => {
      dragHandle?.remove();
      dragHandle = null;
      const preview = map.getSource('drag-preview-source') as maplibregl.GeoJSONSource | undefined;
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
      dragHandle?.remove();
      dragHandle = null;
      map.getCanvas().style.cursor = '';
    };

    const onDragMove = (e: maplibregl.MapMouseEvent) => {
      if (!isDragging) return;
      lastLngLat = { lat: e.lngLat.lat, lng: e.lngLat.lng };
      ensureDragHandle(e.lngLat);
      const preview = map.getSource('drag-preview-source') as maplibregl.GeoJSONSource | undefined;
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
      onDragEnd();

      const movedPx = Math.hypot(ev.clientX - startPx.x, ev.clientY - startPx.y);
      if (movedPx >= 10 && lastLngLat) {
        actions().onDragRouteWaypoint?.({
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
}
