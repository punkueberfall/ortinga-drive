import maplibregl from 'maplibre-gl';
import { useEffect, useRef, useState } from 'react';
import { softenDarkStyle } from '../../lib/mapStyle';

function getMapStyleUrl(theme: 'dark' | 'light'): string {
  return theme === 'dark'
    ? 'https://tiles.openfreemap.org/styles/dark'
    : 'https://tiles.openfreemap.org/styles/liberty';
}

export function mountRouteMap(
  container: HTMLElement,
  onDragStart: () => void,
  onStyleLoad: () => void,
  install: (map: maplibregl.Map) => () => void,
) {
  const map = new maplibregl.Map({
    container,
    style: { version: 8, sources: {}, layers: [] },
    center: [13.85, 47.65],
    zoom: 6.5,
    attributionControl: { compact: true },
  });
  map.addControl(new maplibregl.NavigationControl({ showCompass: true }), 'bottom-right');
  map.on('dragstart', onDragStart);
  map.on('style.load', onStyleLoad);
  const cleanup = install(map);
  return {
    map,
    dispose() {
      cleanup();
      map.off('dragstart', onDragStart);
      map.off('style.load', onStyleLoad);
      map.remove();
    },
  };
}

export function useMapLifecycle(
  theme: 'dark' | 'light',
  install: (map: maplibregl.Map) => () => void,
  onDragStart: () => void,
) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [styleVersion, setStyleVersion] = useState(0);
  const [offline, setOffline] = useState(false);
  const [retry, setRetry] = useState(0);
  const callbacks = useRef({ install, onDragStart });
  callbacks.current = { install, onDragStart };

  useEffect(() => {
    if (!containerRef.current) return;
    const instance = mountRouteMap(
      containerRef.current,
      () => callbacks.current.onDragStart(),
      () => setStyleVersion((version) => version + 1),
      callbacks.current.install,
    );
    mapRef.current = instance.map;
    return () => {
      instance.dispose();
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

  return {
    containerRef,
    mapRef,
    offline,
    retryMap: () => setRetry((value) => value + 1),
    styleVersion,
  };
}
