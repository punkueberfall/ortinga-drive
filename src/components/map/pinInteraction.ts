import type maplibregl from 'maplibre-gl';
import { apiFetch, readJson } from '../../lib/apiClient';
import type { Dispatch, SetStateAction } from 'react';
import type { DroppedPinState, RouteMapProps } from './types';

type PinOptions = Pick<RouteMapProps, 'driving' | 'onMapSelectPlace' | 'tomtomKey'>;

export function installPinInteraction(
  map: maplibregl.Map,
  options: () => PinOptions,
  lastDragEnd: () => number,
  setDroppedPin: Dispatch<SetStateAction<DroppedPinState | null>>,
) {
  let reverseRequest: AbortController | undefined;
  // Click anywhere on empty map to drop an interactive destination/waypoint pin
  const onClick = (e: maplibregl.MapMouseEvent) => {
    const { driving, onMapSelectPlace, tomtomKey } = options();
    if (driving || !onMapSelectPlace) return;
    if (Date.now() - lastDragEnd() < 250) return;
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

    reverseRequest?.abort();
    const ctrl = new AbortController();
    reverseRequest = ctrl;
    const headers: Record<string, string> = {};
    if (tomtomKey) headers['x-tomtom-key'] = tomtomKey;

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
  };

  map.on('click', onClick);
  return () => {
    map.off('click', onClick);
    reverseRequest?.abort();
  };
}
