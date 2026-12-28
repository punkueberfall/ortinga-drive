import type { Map } from 'maplibre-gl';
import { expectedSoc, roadPoints } from '../../../shared/tracking';
import type { RoutePlanResponse } from '../../../shared/types';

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

export function renderRouteLayers(map: Map, plan: RoutePlanResponse | null) {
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
}
