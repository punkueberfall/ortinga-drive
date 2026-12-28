import { matchNetworkId } from '../../shared/networks.js';
import { haversineDistanceM } from '../../shared/physics.js';
import type {
  ChargerAvailability,
  ChargerStation,
  PlannedChargingStop,
} from '../../shared/types.js';
import { searchOcmAlongRoute } from './ocm.js';
import type { RawRoutePoint } from './routing.js';
import { providerFetch } from '../lib/http.js';
import { errorName, logEvent } from '../lib/log.js';
import { projectOntoRoute } from './routeGeometry.js';
import {
  findSparseStationIntervals,
  findUncoveredIntervals,
  mergeDistanceIntervals,
  planCorridorAnchors,
  sliceRoutePointsForIntervals,
  type CorridorAnchor,
  type DistanceInterval,
} from './corridorCoverage.js';

const FETCH_TIMEOUT_MS = 10000;
const CELL_CACHE_TTL_MS = 15 * 60 * 1000;
const CELL_CACHE_MAX_ENTRIES = 200;
const TOMTOM_MAX_ANCHORS = 18;
const TOMTOM_SNAP_STEP_DEG = 0.1;
const TOMTOM_BATCH_SIZE = 2;
const TOMTOM_BATCH_DELAY_MS = 460;
const TOMTOM_MAX_RETRIES = 1;
const OVERPASS_MAX_SLICES = 24;
const SUPPLEMENT_MAX_ANCHORS = 8;
const SUPPLEMENT_OVERPASS_MAX_SLICES = 12;

export type ChargerProviderName = 'tomtom' | 'overpass' | 'ocm';

export interface CorridorChargerResult {
  chargers: ChargerStation[];
  provider: 'tomtom' | 'overpass' | 'ocm' | 'mixed' | 'none';
  warnings: string[];
  partial: boolean;
  uncoveredIntervals: DistanceInterval[];
  providersTried?: ChargerProviderName[];
}

export interface MergeCorridorStationsOptions {
  lockedIds?: string[];
}

export interface SupplementCorridorChargersOptions {
  tomtomApiKey?: string;
  ocmApiKey?: string;
  excludeProviders?: ChargerProviderName[];
  existingChargers?: ChargerStation[];
  lockedIds?: string[];
  maxAnchorsPerProvider?: number;
  maxOverpassSlices?: number;
}

const tomtomCellCache = new Map<string, { expiresAt: number; results: TomTomSearchResult[] }>();

export function clearTomTomCellCache(): void {
  tomtomCellCache.clear();
}

function getMemoryCell(key: string): TomTomSearchResult[] | null {
  const entry = tomtomCellCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    tomtomCellCache.delete(key);
    return null;
  }
  return entry.results;
}

function setMemoryCell(key: string, results: TomTomSearchResult[]): void {
  if (tomtomCellCache.size >= CELL_CACHE_MAX_ENTRIES) {
    const oldest = tomtomCellCache.keys().next().value;
    if (oldest) tomtomCellCache.delete(oldest);
  }
  tomtomCellCache.set(key, { expiresAt: Date.now() + CELL_CACHE_TTL_MS, results });
}

function fetchWithTimeout(
  url: string,
  init?: RequestInit & { retries?: number },
): Promise<Response> {
  return providerFetch(url, { ...init, provider: 'chargers', timeoutMs: FETCH_TIMEOUT_MS });
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function inferPullThroughFromNameOrTags(nameOrOp: string, tags?: Record<string, string>): boolean {
  if (tags) {
    if (
      tags.drive_through === 'yes' ||
      tags['parking:orientation'] === 'parallel' ||
      tags.trailer === 'yes' ||
      tags.caravan === 'yes' ||
      tags.motorhome === 'yes' ||
      tags.hgv === 'yes' ||
      tags['access:trailer'] === 'yes'
    ) {
      return true;
    }
  }
  const lower = nameOrOp.toLowerCase();
  return lower.includes('fastned') || lower.includes('sortimo') || lower.includes('pull-through');
}

function inferPowerFromOperator(nameOrOp: string): number {
  const lower = nameOrOp.toLowerCase();
  if (lower.includes('ionity')) return 350;
  if (lower.includes('fastned')) return 300;
  if (lower.includes('tesla') || lower.includes('supercharger')) return 250;
  if (lower.includes('aral') || lower.includes('bp pulse')) return 300;
  if (lower.includes('smatrics') || lower.includes('enbw')) return 150;
  if (lower.includes('öamtc') || lower.includes('oeamtc')) return 150;
  if (lower.includes('omv')) return 150;
  if (lower.includes('shell')) return 150;
  if (lower.includes('ewe go')) return 150;
  if (lower.includes('da emobil') || lower.includes('moon')) return 150;
  return 50;
}

function parseOsmPowerKw(raw?: string): number | null {
  if (!raw) return null;
  const matches = raw.match(/(\d+(?:[.,]\d+)?)/g);
  if (!matches) return null;
  let maxVal = 0;
  for (const m of matches) {
    const num = Number(m.replace(',', '.'));
    if (Number.isFinite(num) && num > maxVal) maxVal = num;
  }
  return maxVal > 0 ? maxVal : null;
}

interface TomTomSearchResult {
  id: string;
  poi?: {
    name?: string;
    brands?: Array<{ name?: string }>;
  };
  address?: {
    freeformAddress?: string;
  };
  position: { lat: number; lon: number };
  chargingPark?: {
    connectors?: Array<{
      connectorType?: string;
      ratedPowerKW?: number;
      currentType?: string;
    }>;
  };
  dataSources?: {
    chargingAvailability?: { id?: string };
  };
}

export async function fetchTomTomAvailability(
  availabilityId: string,
  apiKey: string,
): Promise<ChargerAvailability | undefined> {
  try {
    const url = `https://api.tomtom.com/search/2/chargingAvailability.json?chargingAvailability=${encodeURIComponent(availabilityId)}&key=${encodeURIComponent(apiKey)}`;
    const res = await fetchWithTimeout(url, { retries: 0 });
    if (!res.ok) return undefined;
    const data = (await res.json()) as {
      connectors?: Array<{
        type?: string;
        total?: number;
        availability?: {
          current?: {
            available?: number;
            occupied?: number;
            outOfService?: number;
            unknown?: number;
          };
        };
      }>;
    };

    const ccs = (data.connectors ?? []).filter((c) => {
      const t = (c.type ?? '').toLowerCase();
      return t.includes('ccs') || t.includes('combo');
    });
    const list = ccs.length > 0 ? ccs : (data.connectors ?? []);
    if (list.length === 0) return undefined;

    let total = 0;
    let available = 0;
    let occupied = 0;
    let outOfService = 0;
    let unknown = 0;

    for (const c of list) {
      total += c.total ?? 0;
      available += c.availability?.current?.available ?? 0;
      occupied += c.availability?.current?.occupied ?? 0;
      outOfService += c.availability?.current?.outOfService ?? 0;
      unknown += c.availability?.current?.unknown ?? 0;
    }

    if (total === 0) return undefined;
    return {
      total,
      available,
      occupied,
      outOfService,
      unknown,
      updatedAt: new Date().toISOString(),
    };
  } catch {
    return undefined;
  }
}

/**
 * Enriches only the chosen planned charging stops (typically 1-4 stations) with live TomTom
 * stall availability, keeping subrequest count and TomTom QPS well within free-tier limits.
 */
export async function enrichStopsWithTomTomAvailability(
  stops: PlannedChargingStop[],
  apiKey?: string,
): Promise<void> {
  if (!apiKey || stops.length === 0) return;
  const targets = stops
    .filter((s) => s.station.availabilityId && !s.station.availability)
    .slice(0, 4);
  if (targets.length === 0) return;

  // Pace availability lookups (max 2 per ~350ms) so they never collide with TomTom's 5 QPS bucket.
  for (let i = 0; i < targets.length; i += 2) {
    if (i > 0) await sleep(350);
    await Promise.all(
      targets.slice(i, i + 2).map(async (stop) => {
        const availId = stop.station.availabilityId;
        if (!availId) return;
        const avail = await fetchTomTomAvailability(availId, apiKey);
        if (avail) {
          stop.station.availability = avail;
          if (avail.total > 0) stop.station.stallCount = avail.total;
        }
      }),
    );
  }
}

/**
 * Queries TomTom Nearby Search (`nearbySearch/.json?categorySet=7309&minPowerKW=50`)
 * along evenly spaced anchor points across the route corridor.
 * Uses quantized geographic cell caching (in memory) so route drags and
 * alternatives reuse 70–85% of corridor cells without hitting TomTom again, and paces
 * uncached calls in 2-wide batches (~460 ms apart, <= 4.3 QPS) to stay safely under
 * TomTom's 5 QPS free-tier ceiling.
 */
async function searchTomTomAlongRoute(
  routePoints: RawRoutePoint[],
  apiKey: string,
  options?: {
    targetIntervals?: DistanceInterval[];
    maxAnchors?: number;
  },
): Promise<{
  stations: ChargerStation[];
  debugError?: string;
  partialFailure: boolean;
  truncated: boolean;
  coveredAnchors: CorridorAnchor[];
  uncoveredIntervals: DistanceInterval[];
}> {
  if (routePoints.length < 2) {
    return {
      stations: [],
      partialFailure: false,
      truncated: false,
      coveredAnchors: [],
      uncoveredIntervals: [],
    };
  }

  const maxAnchors = Math.max(
    1,
    Math.min(TOMTOM_MAX_ANCHORS, options?.maxAnchors ?? TOMTOM_MAX_ANCHORS),
  );
  const slices =
    options?.targetIntervals && options.targetIntervals.length > 0
      ? sliceRoutePointsForIntervals(routePoints, options.targetIntervals, { padKm: 10 })
      : [routePoints];
  if (slices.length === 0) {
    return {
      stations: [],
      partialFailure: false,
      truncated: false,
      coveredAnchors: [],
      uncoveredIntervals: [],
    };
  }

  const totalKm = routePoints[routePoints.length - 1].distanceKm;
  const totalSliceKm = slices.reduce(
    (sum, s) => sum + Math.max(1, s[s.length - 1].distanceKm - s[0].distanceKm),
    0,
  );
  const quantizedRadiusM = totalSliceKm <= 60 ? 35000 : 50000;

  const plannedAnchors: CorridorAnchor[] = [];
  const seenCells = new Set<string>();
  let truncated = false;
  let remainingBudget = maxAnchors;
  for (let sIdx = 0; sIdx < slices.length && remainingBudget > 0; sIdx++) {
    const slice = slices[sIdx];
    const sliceKm = Math.max(1, slice[slice.length - 1].distanceKm - slice[0].distanceKm);
    const slicesLeft = slices.length - sIdx;
    const share =
      slicesLeft === 1
        ? remainingBudget
        : Math.max(
            1,
            Math.min(
              remainingBudget - (slicesLeft - 1),
              Math.round((sliceKm / totalSliceKm) * maxAnchors),
            ),
          );
    const plan = planCorridorAnchors(slice, {
      radiusM: quantizedRadiusM,
      maxAnchors: share,
      snapStepDeg: TOMTOM_SNAP_STEP_DEG,
    });
    if (plan.truncated) truncated = true;
    for (const anchor of plan.anchors) {
      const cellId =
        anchor.cellId ?? `${anchor.lat.toFixed(1)},${anchor.lng.toFixed(1)}:${anchor.radiusM}`;
      if (!seenCells.has(cellId) && plannedAnchors.length < maxAnchors) {
        seenCells.add(cellId);
        plannedAnchors.push(anchor);
      }
    }
    remainingBudget = Math.max(0, maxAnchors - plannedAnchors.length);
  }

  const rawStations = new Map<string, { station: ChargerStation; availabilityId?: string }>();
  const coveredAnchors: CorridorAnchor[] = [];
  let lastHttpError: string | undefined;
  let failedAnchors = 0;

  const ingestResults = (results: TomTomSearchResult[]) => {
    for (const r of results) {
      const connectors = r.chargingPark?.connectors ?? [];
      const dcConnectors = connectors.filter((cn) => {
        const ct = (cn.connectorType ?? '').toLowerCase();
        const cur = (cn.currentType ?? '').toUpperCase();
        if (ct.includes('chademo')) return false;
        return (
          ct.includes('ccs') ||
          ct.includes('combo') ||
          ct.includes('tesla') ||
          cur.includes('DC') ||
          (cn.ratedPowerKW ?? 0) >= 45
        );
      });

      if (connectors.length > 0 && dcConnectors.length === 0) continue;

      const relevant = dcConnectors.length > 0 ? dcConnectors : connectors;
      const maxKw = relevant.reduce((acc, cn) => Math.max(acc, cn.ratedPowerKW ?? 0), 0);
      const brand = r.poi?.brands?.[0]?.name || r.poi?.name || 'Schnelllader';
      const name = r.poi?.name || brand;
      const effectivePowerKw =
        maxKw >= 40 ? Math.round(maxKw) : inferPowerFromOperator(`${brand} ${name}`);

      const proj = projectOntoRoute(r.position.lat, r.position.lon, routePoints);
      if (proj.distanceFromRouteKm > 7.5) continue;

      const availId = r.dataSources?.chargingAvailability?.id;
      const station: ChargerStation = {
        id: `tt-${r.id}`,
        name,
        operator: brand,
        networkId: matchNetworkId(`${brand} ${name}`),
        lat: r.position.lat,
        lng: r.position.lon,
        address: r.address?.freeformAddress,
        maxPowerKw: effectivePowerKw,
        connectorTypes: ['CCS'],
        stallCount: relevant.length > 0 ? relevant.length : undefined,
        distanceFromRouteKm: proj.distanceFromRouteKm,
        routeKm: proj.routeKm,
        source: 'tomtom',
        availabilityId: availId,
        pullThrough: inferPullThroughFromNameOrTags(`${brand} ${name}`) || undefined,
      };

      rawStations.set(station.id, {
        station,
        availabilityId: availId,
      });
    }
  };

  // 1. Resolve cached cells first
  const uncachedCells: Array<{ anchor: CorridorAnchor; memKey: string }> = [];
  for (const anchor of plannedAnchors) {
    const cellId =
      anchor.cellId ?? `${anchor.lat.toFixed(1)},${anchor.lng.toFixed(1)}:${anchor.radiusM}`;
    const memKey = `${apiKey.slice(0, 6)}:${cellId}`;
    const memHit = getMemoryCell(memKey);
    if (memHit) {
      ingestResults(memHit);
      coveredAnchors.push(anchor);
      continue;
    }
    uncachedCells.push({ anchor, memKey });
  }

  // 2. Fetch remaining uncached cells in polite batches of 2 (~460 ms apart -> <= 4.3 QPS)
  for (let b = 0; b < uncachedCells.length; b += TOMTOM_BATCH_SIZE) {
    if (b > 0) await sleep(TOMTOM_BATCH_DELAY_MS);
    const batch = uncachedCells.slice(b, b + TOMTOM_BATCH_SIZE);
    await Promise.all(
      batch.map(async ({ anchor, memKey }) => {
        try {
          const params = new URLSearchParams({
            key: apiKey,
            lat: anchor.lat.toFixed(4),
            lon: anchor.lng.toFixed(4),
            radius: String(anchor.radiusM),
            limit: '50',
            categorySet: '7309',
            minPowerKW: '50',
          });
          const url = `https://api.tomtom.com/search/2/nearbySearch/.json?${params.toString()}`;
          const res = await fetchWithTimeout(url, { retries: TOMTOM_MAX_RETRIES });
          if (!res.ok) {
            failedAnchors += 1;
            const txt = await res.text().catch(() => '');
            lastHttpError = `HTTP ${res.status} ${txt.slice(0, 120)}`;
            return;
          }
          const data = (await res.json()) as { results?: TomTomSearchResult[] };
          const results = data.results ?? [];
          setMemoryCell(memKey, results);
          ingestResults(results);
          coveredAnchors.push(anchor);
        } catch (err) {
          failedAnchors += 1;
          lastHttpError = err instanceof Error ? err.message : 'Fetch error';
        }
      }),
    );
  }

  // Deduplicate & retain top stations stratified across routeKm buckets so dense high-power
  // hubs in one country cannot evict valid chargers in sparser regions on long corridors.
  const maxStations = Math.min(240, Math.max(110, Math.ceil(totalKm / 12)));
  const scoreEntry = (e: { station: ChargerStation }) =>
    e.station.maxPowerKw - e.station.distanceFromRouteKm * 20;
  const allEntries = Array.from(rawStations.values());
  let entries = allEntries;
  if (allEntries.length > maxStations) {
    const bucketSpanKm = Math.max(80, Math.ceil(totalKm / 24));
    const bucketCount = Math.max(1, Math.ceil(Math.max(1, totalKm) / bucketSpanKm));
    const buckets: Array<Array<{ station: ChargerStation; availabilityId?: string }>> = Array.from(
      { length: bucketCount },
      () => [],
    );
    for (const entry of allEntries) {
      const bIdx = Math.min(
        bucketCount - 1,
        Math.max(0, Math.floor(entry.station.routeKm / bucketSpanKm)),
      );
      buckets[bIdx].push(entry);
    }
    for (const bucket of buckets) {
      bucket.sort((a, b) => scoreEntry(b) - scoreEntry(a));
    }
    const perBucketQuota = Math.max(4, Math.floor(maxStations / bucketCount));
    const selectedIds = new Set<string>();
    const stratified: Array<{ station: ChargerStation; availabilityId?: string }> = [];
    for (const bucket of buckets) {
      for (const entry of bucket.slice(0, perBucketQuota)) {
        if (stratified.length >= maxStations) break;
        selectedIds.add(entry.station.id);
        stratified.push(entry);
      }
    }
    if (stratified.length < maxStations) {
      const remaining = allEntries
        .filter((e) => !selectedIds.has(e.station.id))
        .sort((a, b) => scoreEntry(b) - scoreEntry(a));
      for (const entry of remaining) {
        if (stratified.length >= maxStations) break;
        stratified.push(entry);
      }
    }
    entries = stratified;
  }

  const uncoveredIntervals = mergeDistanceIntervals(
    slices.flatMap((slice) => findUncoveredIntervals(slice, coveredAnchors)),
  );

  return {
    stations: mergeCorridorStations(
      [],
      entries.map((e) => e.station),
    ),
    debugError: rawStations.size === 0 ? lastHttpError : undefined,
    partialFailure: failedAnchors > 0,
    truncated,
    coveredAnchors,
    uncoveredIntervals,
  };
}

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://lz4.overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

/**
 * Free, zero-API-key fallback: races multiple OpenStreetMap Overpass mirrors in parallel
 * using fast bounding-box slices covering only the requested route slices.
 */
async function searchOverpassForRouteSlices(
  fullRoutePoints: RawRoutePoint[],
  slices: RawRoutePoint[][],
  maxSlices = OVERPASS_MAX_SLICES,
): Promise<{ stations: ChargerStation[]; unavailable: boolean }> {
  if (fullRoutePoints.length < 2 || slices.length === 0) {
    return { stations: [], unavailable: false };
  }

  const boundedMaxSlices = Math.max(1, Math.min(OVERPASS_MAX_SLICES, maxSlices));
  const totalSliceKm = slices.reduce(
    (sum, s) => sum + Math.max(1, s[s.length - 1].distanceKm - s[0].distanceKm),
    0,
  );
  const padDeg = 0.065;

  const bboxClauses: string[] = [];
  let remainingSlices = boundedMaxSlices;
  for (let i = 0; i < slices.length && remainingSlices > 0; i++) {
    const slice = slices[i];
    if (slice.length < 2) continue;
    const sliceKm = Math.max(1, slice[slice.length - 1].distanceKm - slice[0].distanceKm);
    const slicesLeft = slices.length - i;
    const desiredCount = Math.max(1, Math.ceil(sliceKm / 45));
    const maxForThisSlice =
      slicesLeft === 1
        ? remainingSlices
        : Math.max(
            1,
            Math.min(
              remainingSlices - (slicesLeft - 1),
              Math.round((sliceKm / totalSliceKm) * boundedMaxSlices),
            ),
          );
    const sliceCount = Math.max(1, Math.min(desiredCount, maxForThisSlice));
    const sliceLen = Math.ceil(slice.length / sliceCount);

    for (let s = 0; s < sliceCount; s++) {
      const part = slice.slice(
        Math.max(0, s * sliceLen - 1),
        Math.min(slice.length, (s + 1) * sliceLen + 1),
      );
      if (part.length === 0) continue;
      let minLat = Infinity;
      let maxLat = -Infinity;
      let minLng = Infinity;
      let maxLng = -Infinity;
      for (const p of part) {
        if (p.lat < minLat) minLat = p.lat;
        if (p.lat > maxLat) maxLat = p.lat;
        if (p.lng < minLng) minLng = p.lng;
        if (p.lng > maxLng) maxLng = p.lng;
      }
      // Account for shorter degrees of longitude at higher latitudes.
      const padLng =
        padDeg /
        Math.max(0.1, Math.cos((Math.max(Math.abs(minLat), Math.abs(maxLat)) * Math.PI) / 180));
      const bbox = `${(minLat - padDeg).toFixed(3)},${(minLng - padLng).toFixed(3)},${(maxLat + padDeg).toFixed(3)},${(maxLng + padLng).toFixed(3)}`;
      bboxClauses.push(`nw["amenity"="charging_station"]["socket:type2_combo"](${bbox});`);
    }
    remainingSlices = Math.max(0, boundedMaxSlices - bboxClauses.length);
  }

  if (bboxClauses.length === 0) return { stations: [], unavailable: false };

  const query = `[out:json][timeout:9];
(
  ${bboxClauses.join('\n  ')}
);
out body center;`;

  type OsmElement = {
    type?: string;
    center?: { lat: number; lon: number };
    id: number;
    lat: number;
    lon: number;
    tags?: Record<string, string>;
  };

  let elements: OsmElement[] = [];
  let receivedCompleteResponse = false;
  let lastError: unknown;

  // Query Overpass mirrors sequentially with failover instead of firing all 3 mirrors
  // simultaneously — uses 1 fetch subrequest when healthy instead of 3 (Cloudflare 50-cap).
  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      const res = await fetchWithTimeout(endpoint, {
        method: 'POST',
        retries: 0,
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': 'OrtingaDrive/1.0',
        },
        body: `data=${encodeURIComponent(query)}`,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { elements?: OsmElement[]; remark?: string };
      // Overpass can return a timeout with HTTP 200 and partial elements.
      if (data.remark || !Array.isArray(data.elements)) {
        throw new Error('Incomplete Overpass response');
      }
      receivedCompleteResponse = true;
      if (data.elements.length > 0) {
        elements = data.elements;
        break;
      }
      // Valid empty response from primary mirror: no need to burn extra subrequests on replicas.
      elements = [];
      break;
    } catch (err) {
      lastError = err;
    }
  }
  if (!receivedCompleteResponse) {
    logEvent('warn', 'overpass_chargers_failed', { error: errorName(lastError) });
    elements = [];
  }

  const stations: ChargerStation[] = [];
  for (const el of elements) {
    const { lat, lon } = el.center ?? el;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const tags = el.tags ?? {};
    if (['no', '0'].includes(tags['socket:type2_combo'] ?? '')) continue;
    const operator = tags.operator || tags.brand || tags.network || tags.name || 'CCS Schnelllader';
    const name = tags.name || `${operator} Schnelllader`;

    const parsedKw =
      parseOsmPowerKw(tags['socket:type2_combo:output']) ??
      parseOsmPowerKw(tags.output) ??
      parseOsmPowerKw(tags['charging_station:output']) ??
      inferPowerFromOperator(`${operator} ${name}`);

    if (parsedKw < 40) continue;

    const proj = projectOntoRoute(lat, lon, fullRoutePoints);
    if (proj.distanceFromRouteKm > 6.5) continue;

    const stallRaw = Number(tags['socket:type2_combo']) || Number(tags.capacity) || undefined;
    const addressParts = [
      [tags['addr:street'], tags['addr:housenumber']].filter(Boolean).join(' '),
      [tags['addr:postcode'], tags['addr:city']].filter(Boolean).join(' '),
    ].filter(Boolean);

    stations.push({
      id: el.type === 'way' ? `osm-way-${el.id}` : `osm-${el.id}`,
      name,
      operator,
      networkId: matchNetworkId(`${operator} ${tags.brand ?? ''} ${tags.network ?? ''} ${name}`),
      lat: lat,
      lng: lon,
      address: addressParts.join(', ') || undefined,
      maxPowerKw: Math.round(parsedKw),
      connectorTypes: ['CCS'],
      stallCount: stallRaw && Number.isFinite(stallRaw) ? stallRaw : undefined,
      distanceFromRouteKm: proj.distanceFromRouteKm,
      routeKm: proj.routeKm,
      source: 'overpass',
      pullThrough: inferPullThroughFromNameOrTags(`${operator} ${name}`, tags) || undefined,
    });
  }

  return { stations: mergeCorridorStations([], stations), unavailable: !receivedCompleteResponse };
}

async function searchOverpassAlongRoute(routePoints: RawRoutePoint[]) {
  return searchOverpassForRouteSlices(routePoints, [routePoints], OVERPASS_MAX_SLICES);
}

function cloneStation(s: ChargerStation): ChargerStation {
  return {
    ...s,
    connectorTypes: [...(s.connectorTypes ?? [])],
  };
}

function mergeStationPair(primary: ChargerStation, secondary: ChargerStation): ChargerStation {
  const connectorTypes = Array.from(
    new Set([...(primary.connectorTypes ?? []), ...(secondary.connectorTypes ?? [])]),
  );
  const stallCount =
    primary.stallCount !== undefined && secondary.stallCount !== undefined
      ? Math.max(primary.stallCount, secondary.stallCount)
      : (primary.stallCount ?? secondary.stallCount);

  return {
    ...primary,
    name: primary.name || secondary.name,
    operator: primary.operator || secondary.operator,
    networkId: primary.networkId ?? secondary.networkId,
    address: primary.address ?? secondary.address,
    maxPowerKw: Math.max(primary.maxPowerKw, secondary.maxPowerKw),
    connectorTypes,
    stallCount,
    distanceFromRouteKm: Number.isFinite(primary.distanceFromRouteKm)
      ? primary.distanceFromRouteKm
      : secondary.distanceFromRouteKm,
    routeKm: Number.isFinite(primary.routeKm) ? primary.routeKm : secondary.routeKm,
    availabilityId: primary.availabilityId ?? secondary.availabilityId,
    availability: primary.availability ?? secondary.availability,
    pullThrough: primary.pullThrough || secondary.pullThrough ? true : undefined,
    congestionRisk: primary.congestionRisk ?? secondary.congestionRisk,
    adHocPrice: primary.adHocPrice ?? secondary.adHocPrice,
    amenitiesText: primary.amenitiesText ?? secondary.amenitiesText,
  };
}

function stationsMatch(a: ChargerStation, b: ChargerStation): boolean {
  if (a.id === b.id) return true;
  return (
    haversineDistanceM(a, b) < 250 && (a.networkId === b.networkId || !a.networkId || !b.networkId)
  );
}

/**
 * Losslessly merges `incoming` stations into `base`, deduplicating identical IDs or nearby
 * (< 250 m) stations on compatible networks without losing connectors, power, stall counts,
 * availability metadata, amenities, pull-through flags, or locked station identity.
 */
export function mergeCorridorStations(
  base: ChargerStation[],
  incoming: ChargerStation[],
  options?: MergeCorridorStationsOptions,
): ChargerStation[] {
  const lockedSet = new Set(options?.lockedIds ?? []);
  const kept: ChargerStation[] = [];

  const insert = (candidate: ChargerStation) => {
    // Always check exact ID first so two distinct locked stations within 250 m never collide
    // and duplicate when an incoming supplement re-emits the second locked station.
    const exactIdx = kept.findIndex((existing) => existing.id === candidate.id);
    if (exactIdx !== -1) {
      kept[exactIdx] = mergeStationPair(kept[exactIdx], candidate);
      return;
    }

    const matchIdx = kept.findIndex(
      (existing) =>
        !(lockedSet.has(existing.id) && lockedSet.has(candidate.id)) &&
        stationsMatch(existing, candidate),
    );
    if (matchIdx === -1) {
      kept.push(cloneStation(candidate));
      return;
    }

    const existing = kept[matchIdx];
    if (lockedSet.has(candidate.id) && !lockedSet.has(existing.id)) {
      kept[matchIdx] = mergeStationPair(cloneStation(candidate), existing);
    } else {
      kept[matchIdx] = mergeStationPair(existing, candidate);
    }
  };

  for (const s of base) insert(s);
  for (const s of incoming) insert(s);

  return kept.sort((a, b) => a.routeKm - b.routeKm);
}

function deriveProviderLabel(
  chargers: ChargerStation[],
  contributingProviders: Set<ChargerProviderName>,
): CorridorChargerResult['provider'] {
  if (chargers.length === 0) return 'none';
  if (contributingProviders.size > 1) return 'mixed';
  const only = contributingProviders.values().next().value;
  if (only) return only;
  const sources = new Set(chargers.map((c) => c.source));
  if (sources.size > 1) return 'mixed';
  const src = sources.values().next().value;
  if (src === 'tomtom') return 'tomtom';
  if (src === 'overpass') return 'overpass';
  if (src === 'openchargemap') return 'ocm';
  return 'none';
}

const INCOMPLETE_CHARGER_DATA_WARNING =
  'Die Ladesuche konnte keine vollständigen Daten abrufen. Bitte erneut versuchen.';

/**
 * Targeted cross-provider supplementary query for specific `[startKm, endKm]` route intervals.
 * Respects configured credentials (`tomtomApiKey`, `ocmApiKey`), bounded request/slice limits,
 * and `excludeProviders`, and losslessly merges results into `existingChargers`.
 */
export async function supplementCorridorChargers(
  routePoints: RawRoutePoint[],
  intervals: DistanceInterval[],
  options: SupplementCorridorChargersOptions = {},
): Promise<CorridorChargerResult> {
  const existing = options.existingChargers ?? [];
  const normalizedIntervals = mergeDistanceIntervals(intervals);
  if (routePoints.length < 2 || normalizedIntervals.length === 0) {
    const chargers = mergeCorridorStations([], existing, { lockedIds: options.lockedIds });
    return {
      chargers,
      provider: deriveProviderLabel(chargers, new Set()),
      warnings: [],
      partial: false,
      uncoveredIntervals: [],
      providersTried: [],
    };
  }

  const slices = sliceRoutePointsForIntervals(routePoints, normalizedIntervals, { padKm: 12 });
  if (slices.length === 0) {
    const chargers = mergeCorridorStations([], existing, { lockedIds: options.lockedIds });
    return {
      chargers,
      provider: deriveProviderLabel(chargers, new Set()),
      warnings: [],
      partial: false,
      uncoveredIntervals: [],
      providersTried: [],
    };
  }

  const excluded = new Set<ChargerProviderName>(options.excludeProviders ?? []);
  const canTomTom = Boolean(options.tomtomApiKey) && !excluded.has('tomtom');
  const canOverpass = !excluded.has('overpass');
  const canOcm = Boolean(options.ocmApiKey) && !excluded.has('ocm');

  const providersTried: ChargerProviderName[] = [];
  if (canTomTom) providersTried.push('tomtom');
  if (canOverpass) providersTried.push('overpass');
  if (canOcm) providersTried.push('ocm');

  if (providersTried.length === 0) {
    const chargers = mergeCorridorStations([], existing, { lockedIds: options.lockedIds });
    return {
      chargers,
      provider: deriveProviderLabel(chargers, new Set()),
      warnings: [INCOMPLETE_CHARGER_DATA_WARNING],
      partial: true,
      uncoveredIntervals: normalizedIntervals,
      providersTried: [],
    };
  }

  const maxAnchors = options.maxAnchorsPerProvider ?? SUPPLEMENT_MAX_ANCHORS;
  const maxOverpassSlices = options.maxOverpassSlices ?? SUPPLEMENT_OVERPASS_MAX_SLICES;

  const [tomtom, osm, ocm] = await Promise.all([
    canTomTom
      ? searchTomTomAlongRoute(routePoints, options.tomtomApiKey!, {
          targetIntervals: normalizedIntervals,
          maxAnchors,
        })
      : Promise.resolve(undefined),
    canOverpass
      ? searchOverpassForRouteSlices(routePoints, slices, maxOverpassSlices)
      : Promise.resolve(undefined),
    canOcm
      ? searchOcmAlongRoute(routePoints, options.ocmApiKey, {
          targetIntervals: normalizedIntervals,
          maxAnchors,
        })
      : Promise.resolve(undefined),
  ]);

  let merged = mergeCorridorStations([], existing, { lockedIds: options.lockedIds });
  const contributing = new Set<ChargerProviderName>();
  for (const s of existing) {
    contributing.add(s.source === 'openchargemap' ? 'ocm' : s.source);
  }
  if (tomtom?.stations.length) {
    merged = mergeCorridorStations(merged, tomtom.stations, { lockedIds: options.lockedIds });
    contributing.add('tomtom');
  }
  if (osm?.stations.length) {
    merged = mergeCorridorStations(merged, osm.stations, { lockedIds: options.lockedIds });
    contributing.add('overpass');
  }
  if (ocm?.stations.length) {
    merged = mergeCorridorStations(merged, ocm.stations, { lockedIds: options.lockedIds });
    contributing.add('ocm');
  }

  const coveredAnchors: CorridorAnchor[] = [
    ...(tomtom?.coveredAnchors ?? []),
    ...(ocm?.coveredAnchors ?? []),
  ];
  const remainingUncovered =
    osm && !osm.unavailable
      ? []
      : mergeDistanceIntervals(
          slices.flatMap((slice) => findUncoveredIntervals(slice, coveredAnchors)),
        );

  const partial = remainingUncovered.length > 0;
  const warnings = partial ? [INCOMPLETE_CHARGER_DATA_WARNING] : [];

  return {
    chargers: merged,
    provider: deriveProviderLabel(merged, contributing),
    warnings,
    partial,
    uncoveredIntervals: remainingUncovered,
    providersTried,
  };
}

export async function findCorridorChargers(
  routePoints: RawRoutePoint[],
  _minPowerKw: number,
  tomtomApiKey?: string,
  ocmApiKey?: string,
): Promise<CorridorChargerResult> {
  const warnings: string[] = [];
  const providersTried: ChargerProviderName[] = [];

  const tomtom = tomtomApiKey ? await searchTomTomAlongRoute(routePoints, tomtomApiKey) : undefined;
  if (tomtomApiKey) providersTried.push('tomtom');

  if (tomtom?.stations.length && !tomtom.partialFailure) {
    const contributing = new Set<ChargerProviderName>(['tomtom']);
    const initialChargers = tomtom.stations;
    const geometricUncovered = findUncoveredIntervals(routePoints, tomtom.coveredAnchors);
    const sparseIntervals = findSparseStationIntervals(routePoints, initialChargers);
    const supplementTargets = mergeDistanceIntervals([...geometricUncovered, ...sparseIntervals]);

    if (supplementTargets.length === 0) {
      return {
        chargers: initialChargers,
        provider: deriveProviderLabel(initialChargers, contributing),
        warnings,
        partial: false,
        uncoveredIntervals: [],
        providersTried,
      };
    }

    // Even after TomTom HTTP 200, supplement missing/sparse corridor sections via Overpass
    // (and targeted OCM anchors only if Overpass is unavailable, preserving the Workers 50-subrequest budget).
    const supplement = await supplementCorridorChargers(routePoints, supplementTargets, {
      existingChargers: initialChargers,
      excludeProviders: ['tomtom', 'ocm'],
    });
    providersTried.push(...(supplement.providersTried ?? []));
    if (supplement.chargers.some((c) => c.source === 'overpass')) {
      contributing.add('overpass');
    }

    let finalChargers = supplement.chargers;
    let remainingUncovered = supplement.partial ? supplementTargets : [];
    let partial = supplement.partial || remainingUncovered.length > 0;

    if (partial && ocmApiKey) {
      const ocmSupplement = await supplementCorridorChargers(routePoints, supplementTargets, {
        ocmApiKey,
        existingChargers: finalChargers,
        excludeProviders: ['tomtom', 'overpass'],
        maxAnchorsPerProvider: 6,
      });
      providersTried.push(...(ocmSupplement.providersTried ?? []));
      finalChargers = ocmSupplement.chargers;
      if (finalChargers.some((c) => c.source === 'openchargemap')) {
        contributing.add('ocm');
      }
      remainingUncovered = ocmSupplement.uncoveredIntervals;
      partial = ocmSupplement.partial || remainingUncovered.length > 0;
    }

    if (partial) {
      warnings.push(INCOMPLETE_CHARGER_DATA_WARNING);
    }

    return {
      chargers: finalChargers,
      provider: deriveProviderLabel(finalChargers, contributing),
      warnings,
      partial,
      uncoveredIntervals: remainingUncovered,
      providersTried,
    };
  }

  const ocmTargets =
    tomtom?.stations.length && tomtom.uncoveredIntervals.length > 0
      ? tomtom.uncoveredIntervals
      : undefined;
  const [osm, ocm] = await Promise.all([
    searchOverpassAlongRoute(routePoints),
    ocmApiKey
      ? searchOcmAlongRoute(routePoints, ocmApiKey, {
          targetIntervals: ocmTargets,
          maxAnchors: tomtom?.stations.length ? 6 : undefined,
        })
      : Promise.resolve({
          stations: [] as ChargerStation[],
          warning: undefined,
          partialFailure: false,
          uncoveredIntervals: [] as DistanceInterval[],
          coveredAnchors: [] as CorridorAnchor[],
        }),
  ]);
  providersTried.push('overpass');
  if (ocmApiKey) providersTried.push('ocm');

  const uncoveredIntervals = !osm.unavailable
    ? []
    : findUncoveredIntervals(routePoints, [
        ...(tomtom?.coveredAnchors ?? []),
        ...ocm.coveredAnchors,
      ]);

  if (tomtom?.stations.length) {
    // Some TomTom anchors hit 429/error: fill any corridor gaps seamlessly with OSM + OCM!
    const contributing = new Set<ChargerProviderName>(['tomtom']);
    if (osm.stations.length) contributing.add('overpass');
    if (ocm.stations.length) contributing.add('ocm');

    let merged = mergeCorridorStations(tomtom.stations, osm.stations);
    merged = mergeCorridorStations(merged, ocm.stations);

    const partial = osm.unavailable && (uncoveredIntervals.length > 0 || tomtom.partialFailure);
    if (partial || uncoveredIntervals.length > 0) {
      warnings.push(INCOMPLETE_CHARGER_DATA_WARNING);
    }
    return {
      chargers: merged,
      provider: deriveProviderLabel(merged, contributing),
      warnings,
      partial,
      uncoveredIntervals,
      providersTried,
    };
  }

  const contributing = new Set<ChargerProviderName>();
  if (osm.stations.length) contributing.add('overpass');
  if (ocm.stations.length) contributing.add('ocm');

  const chargers = mergeCorridorStations(osm.stations, ocm.stations);
  if (chargers.length) {
    if (tomtom)
      warnings.push('TomTom lieferte keine Stationen. Andere Ladedaten wurden verwendet.');
    const partial = osm.unavailable || uncoveredIntervals.length > 0;
    if (partial) {
      warnings.push(INCOMPLETE_CHARGER_DATA_WARNING);
    }
    return {
      chargers,
      provider: deriveProviderLabel(chargers, contributing),
      warnings,
      partial,
      uncoveredIntervals,
      providersTried,
    };
  }

  const partial =
    osm.unavailable || Boolean(tomtom?.partialFailure) || uncoveredIntervals.length > 0;
  warnings.push(
    osm.unavailable
      ? INCOMPLETE_CHARGER_DATA_WARNING
      : 'Entlang der Strecke wurden keine passenden CCS-Schnelllader gefunden.',
  );
  return {
    chargers: [],
    provider: 'none',
    warnings,
    partial,
    uncoveredIntervals,
    providersTried,
  };
}

/**
 * Searches for AC (11/22 kW) and DC chargers within `radiusM` around a destination point
 * ("Lader am Ziel suchen": hotels, ski areas, city parking, shopping centers).
 */
export async function findNearbyDestinationChargers(
  lat: number,
  lng: number,
  radiusM = 1600,
  tomtomApiKey?: string,
): Promise<ChargerStation[]> {
  const results: ChargerStation[] = [];

  if (tomtomApiKey) {
    try {
      const params = new URLSearchParams({
        key: tomtomApiKey,
        lat: lat.toFixed(5),
        lon: lng.toFixed(5),
        radius: String(Math.min(5000, Math.max(400, radiusM))),
        limit: '20',
        categorySet: '7309',
      });
      const res = await fetchWithTimeout(
        `https://api.tomtom.com/search/2/nearbySearch/.json?${params.toString()}`,
      );
      if (res.ok) {
        const data = (await res.json()) as { results?: TomTomSearchResult[] };
        for (const r of data.results ?? []) {
          const connectors = r.chargingPark?.connectors ?? [];
          const maxKw = connectors.reduce((acc, cn) => Math.max(acc, cn.ratedPowerKW ?? 0), 0);
          const brand = r.poi?.brands?.[0]?.name || r.poi?.name || 'Ladestation';
          const name = r.poi?.name || brand;
          const distKm = Number(
            (
              haversineDistanceM({ lat, lng }, { lat: r.position.lat, lng: r.position.lon }) / 1000
            ).toFixed(2),
          );
          const hasDc = connectors.some(
            (cn) =>
              (cn.currentType ?? '').toUpperCase().includes('DC') || (cn.ratedPowerKW ?? 0) >= 45,
          );
          results.push({
            id: `dest-tt-${r.id}`,
            name,
            operator: brand,
            networkId: matchNetworkId(`${brand} ${name}`),
            lat: r.position.lat,
            lng: r.position.lon,
            address: r.address?.freeformAddress,
            maxPowerKw: maxKw > 0 ? Math.round(maxKw) : 11,
            connectorTypes: hasDc ? ['CCS', 'Typ 2'] : ['Typ 2 AC'],
            stallCount: connectors.length > 0 ? connectors.length : undefined,
            distanceFromRouteKm: distKm,
            routeKm: distKm,
            source: 'tomtom',
            availabilityId: r.dataSources?.chargingAvailability?.id,
          });
        }
      }
    } catch {
      // Fallback to Overpass below
    }
  }

  if (results.length === 0) {
    const query = `[out:json][timeout:6];
node(around:${Math.min(3000, radiusM)},${lat.toFixed(5)},${lng.toFixed(5)})["amenity"="charging_station"];
out body 25;`;
    try {
      const elements = await Promise.any(
        OVERPASS_ENDPOINTS.map(async (endpoint) => {
          const res = await fetchWithTimeout(endpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded',
              'User-Agent': 'OrtingaDrive/1.0',
            },
            body: `data=${encodeURIComponent(query)}`,
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const d = (await res.json()) as {
            elements?: Array<{
              id: number;
              lat: number;
              lon: number;
              tags?: Record<string, string>;
            }>;
          };
          return d.elements ?? [];
        }),
      );
      for (const el of elements) {
        const tags = el.tags ?? {};
        const op = tags.operator || tags.brand || tags.network || tags.name || 'Ladestation';
        const kw =
          parseOsmPowerKw(tags['socket:type2_combo:output']) ??
          parseOsmPowerKw(tags['socket:type2:output']) ??
          parseOsmPowerKw(tags.output) ??
          11;
        const distKm = Number(
          (haversineDistanceM({ lat, lng }, { lat: el.lat, lng: el.lon }) / 1000).toFixed(2),
        );
        results.push({
          id: `dest-osm-${el.id}`,
          name: tags.name || `${op} Lader`,
          operator: op,
          networkId: matchNetworkId(`${op} ${tags.name ?? ''}`),
          lat: el.lat,
          lng: el.lon,
          maxPowerKw: Math.round(kw),
          connectorTypes: tags['socket:type2_combo'] ? ['CCS', 'Typ 2'] : ['Typ 2 AC'],
          stallCount: Number(tags.capacity) || undefined,
          distanceFromRouteKm: distKm,
          routeKm: distKm,
          source: 'overpass',
        });
      }
    } catch {
      // Return empty
    }
  }

  return results.sort((a, b) => a.distanceFromRouteKm - b.distanceFromRouteKm).slice(0, 12);
}
