import { haversineDistanceM } from '../../shared/physics.js';
import type { NearbyAmenities, PlannedChargingStop } from '../../shared/types.js';
import type { TelemetryKVLike } from './liveSoc.js';
import { providerFetch } from '../lib/http.js';

const OVERPASS_URLS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

const AMENITIES_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_AMENITIES_CACHE = 300;
const amenitiesCache = new Map<string, { value: NearbyAmenities; expiresAtMs: number }>();

function getCachedAmenity(key: string): NearbyAmenities | null {
  const entry = amenitiesCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAtMs) {
    amenitiesCache.delete(key);
    return null;
  }
  return entry.value;
}

function setCachedAmenity(key: string, value: NearbyAmenities): void {
  if (amenitiesCache.size >= MAX_AMENITIES_CACHE) {
    const oldest = amenitiesCache.keys().next().value;
    if (oldest !== undefined) amenitiesCache.delete(oldest);
  }
  amenitiesCache.set(key, { value, expiresAtMs: Date.now() + AMENITIES_TTL_MS });
}

interface OsmPoiElement {
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

/**
 * Fetches real nearby amenities (WC, restaurant, cafe, fast food, supermarket, shelter/canopy)
 * within 250 m around the planned charging stops in a single batched Overpass query,
 * cached 24h in Cloudflare KV so repeat queries are instant.
 */
export async function enrichStopsWithNearbyAmenities(
  stops: PlannedChargingStop[],
  _kv?: TelemetryKVLike,
): Promise<void> {
  if (stops.length === 0) return;

  const missing: PlannedChargingStop[] = [];
  for (const stop of stops.slice(0, 6)) {
    const key = `amen:${stop.station.lat.toFixed(3)},${stop.station.lng.toFixed(3)}`;
    const cached = getCachedAmenity(key);
    if (cached) {
      stop.nearbyAmenities = cached;
    } else {
      missing.push(stop);
    }
  }

  if (missing.length === 0) return;

  const clauses = missing
    .map((s) => {
      const lat = s.station.lat.toFixed(5);
      const lng = s.station.lng.toFixed(5);
      return `nwr(around:250,${lat},${lng})["amenity"~"toilets|restaurant|cafe|fast_food|fuel"];
  nwr(around:250,${lat},${lng})["shop"~"supermarket|bakery|convenience"];
  nwr(around:80,${lat},${lng})["covered"="yes"];
  nwr(around:80,${lat},${lng})["lit"="yes"];
  nwr(around:120,${lat},${lng})["amenity"="charging_station"];`;
    })
    .join('\n  ');

  const query = `[out:json][timeout:6];
(
  ${clauses}
);
out center 120;`;

  let elements: OsmPoiElement[] = [];
  for (const url of OVERPASS_URLS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    try {
      const res = await providerFetch(url, {
        provider: 'overpass',
        timeoutMs: 4500,
        retries: 0,
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': 'OrtingaDrive/1.0',
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: controller.signal,
      });
      if (!res.ok) continue;
      const data = (await res.json()) as { elements?: OsmPoiElement[]; remark?: string };
      if (data.remark || !Array.isArray(data.elements)) continue;
      elements = data.elements;
      break;
    } catch {
      // Try next mirror
    } finally {
      clearTimeout(timer);
    }
  }
  if (elements.length === 0) return;

  for (const stop of missing) {
    const result: NearbyAmenities = {
      restroom: false,
      restaurant: false,
      cafe: false,
      fastFood: false,
      supermarket: false,
      shelter: false,
      open24_7: false,
      lit: false,
      pullThrough: stop.station.pullThrough ?? false,
      highlights: [],
    };
    const names = new Set<string>();

    for (const el of elements) {
      const lat = el.lat ?? el.center?.lat;
      const lng = el.lon ?? el.center?.lon;
      if (typeof lat !== 'number' || typeof lng !== 'number') continue;
      const dist = haversineDistanceM(stop.station, { lat, lng });
      if (dist > 260) continue;

      const tags = el.tags ?? {};
      const am = tags.amenity ?? '';
      const shop = tags.shop ?? '';

      if (am === 'toilets' || tags.toilets === 'yes' || am === 'fuel') result.restroom = true;
      if (am === 'restaurant') result.restaurant = true;
      if (am === 'cafe' || shop === 'bakery') result.cafe = true;
      if (am === 'fast_food') result.fastFood = true;
      if (shop === 'supermarket' || shop === 'convenience') result.supermarket = true;
      if (tags.covered === 'yes' || tags.roof === 'yes') result.shelter = true;
      if (tags.lit === 'yes' && dist <= 90) result.lit = true;
      if (tags.opening_hours && /24\s*\/\s*7/i.test(tags.opening_hours)) result.open24_7 = true;
      if (
        am === 'charging_station' &&
        dist <= 120 &&
        (tags.drive_through === 'yes' ||
          tags['parking:orientation'] === 'parallel' ||
          tags.trailer === 'yes' ||
          tags.caravan === 'yes' ||
          tags.motorhome === 'yes' ||
          tags.hgv === 'yes' ||
          tags['access:trailer'] === 'yes')
      ) {
        result.pullThrough = true;
      }

      if (tags.name && (am === 'restaurant' || am === 'cafe' || am === 'fast_food' || shop)) {
        names.add(tags.name);
      }
    }

    result.highlights = Array.from(names).slice(0, 3);
    stop.nearbyAmenities = result;
    if (result.pullThrough) stop.station.pullThrough = true;

    const key = `amen:${stop.station.lat.toFixed(3)},${stop.station.lng.toFixed(3)}`;
    setCachedAmenity(key, result);
  }
}
