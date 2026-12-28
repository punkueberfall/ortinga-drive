import { matchNetworkId } from '../../shared/networks.js';
import { haversineDistanceM } from '../../shared/physics.js';
import type {
  ChargerAvailability,
  ChargerStation,
  PlannedChargingStop,
} from '../../shared/types.js';
import { mergeOcmStations, searchOcmAlongRoute } from './ocm.js';
import type { RawRoutePoint } from './routing.js';
import { providerFetch } from '../lib/http.js';
import { errorName, logEvent } from '../lib/log.js';
import { projectOntoRoute } from './routeGeometry.js';
import {
  findUncoveredIntervals,
  planCorridorAnchors,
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

  const totalKm = routePoints[routePoints.length - 1].distanceKm;
  const quantizedRadiusM = totalKm <= 60 ? 35000 : 50000;
  const plan = planCorridorAnchors(routePoints, {
    radiusM: quantizedRadiusM,
    maxAnchors: TOMTOM_MAX_ANCHORS,
    snapStepDeg: TOMTOM_SNAP_STEP_DEG,
  });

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
  for (const anchor of plan.anchors) {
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

  // Deduplicate & keep top highway stations; live availability is fetched after optimization
  // only for the actually planned charging stops (saves 13-45 subrequests per trip!).
  const maxStations = Math.min(240, Math.max(110, Math.ceil(totalKm / 12)));
  const entries = Array.from(rawStations.values())
    .sort((a, b) => {
      const aScore = a.station.maxPowerKw - a.station.distanceFromRouteKm * 20;
      const bScore = b.station.maxPowerKw - b.station.distanceFromRouteKm * 20;
      return bScore - aScore;
    })
    .slice(0, maxStations);

  const uncoveredIntervals = findUncoveredIntervals(routePoints, coveredAnchors);

  return {
    stations: deduplicateChargers(entries.map((e) => e.station)),
    debugError: rawStations.size === 0 ? lastHttpError : undefined,
    partialFailure: failedAnchors > 0,
    truncated: plan.truncated,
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
 * using fast bounding-box slices along the route corridor.
 */
async function searchOverpassAlongRoute(routePoints: RawRoutePoint[]) {
  if (routePoints.length < 2) return { stations: [], unavailable: false };

  const totalKm = routePoints[routePoints.length - 1].distanceKm;
  const sliceCount = Math.max(1, Math.min(OVERPASS_MAX_SLICES, Math.ceil(totalKm / 45)));
  const sliceLen = Math.ceil(routePoints.length / sliceCount);
  const padDeg = 0.065;

  const bboxClauses: string[] = [];
  for (let s = 0; s < sliceCount; s++) {
    const part = routePoints.slice(
      Math.max(0, s * sliceLen - 1),
      Math.min(routePoints.length, (s + 1) * sliceLen + 1),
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

  try {
    elements = await Promise.any(
      OVERPASS_ENDPOINTS.map(async (endpoint) => {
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
        if (data.remark || !Array.isArray(data.elements))
          throw new Error('Incomplete Overpass response');
        receivedCompleteResponse = true;
        if (!data.elements.length) {
          throw new Error('Empty');
        }
        return data.elements;
      }),
    );
  } catch (err) {
    if (!receivedCompleteResponse)
      logEvent('warn', 'overpass_chargers_failed', { error: errorName(err) });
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

    const proj = projectOntoRoute(lat, lon, routePoints);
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

  return { stations: deduplicateChargers(stations), unavailable: !receivedCompleteResponse };
}

/**
 * Deduplicates nearby charging stations within ~250m, keeping the richer entry
 * (preferring TomTom availability or higher reported kW).
 */
function deduplicateChargers(stations: ChargerStation[]): ChargerStation[] {
  const sorted = [...stations].sort((a, b) => {
    const aScore = (a.availability ? 1000 : 0) + a.maxPowerKw;
    const bScore = (b.availability ? 1000 : 0) + b.maxPowerKw;
    return bScore - aScore;
  });

  const kept: ChargerStation[] = [];
  for (const s of sorted) {
    const match = kept.find(
      (k) =>
        haversineDistanceM(k, s) < 250 &&
        (k.networkId === s.networkId || !k.networkId || !s.networkId),
    );
    if (!match) {
      kept.push(s);
    } else if (s.pullThrough && !match.pullThrough) {
      match.pullThrough = true;
    }
  }

  return kept.sort((a, b) => a.routeKm - b.routeKm);
}

const INCOMPLETE_CHARGER_DATA_WARNING =
  'Die Ladesuche konnte keine vollständigen Daten abrufen. Bitte erneut versuchen.';

export async function findCorridorChargers(
  routePoints: RawRoutePoint[],
  _minPowerKw: number,
  tomtomApiKey?: string,
  ocmApiKey?: string,
): Promise<{
  chargers: ChargerStation[];
  provider: 'tomtom' | 'overpass' | 'ocm' | 'mixed' | 'none';
  warnings: string[];
  uncoveredIntervals?: DistanceInterval[];
}> {
  const warnings: string[] = [];

  const ocmPromise = ocmApiKey
    ? searchOcmAlongRoute(routePoints, ocmApiKey)
    : Promise.resolve({
        stations: [] as ChargerStation[],
        warning: undefined,
        uncoveredIntervals: [] as DistanceInterval[],
        coveredAnchors: [] as CorridorAnchor[],
      });

  const tomtom = tomtomApiKey ? await searchTomTomAlongRoute(routePoints, tomtomApiKey) : undefined;
  if (tomtom?.stations.length && !tomtom.partialFailure) {
    const ocm = await ocmPromise;
    const uncoveredIntervals = findUncoveredIntervals(routePoints, [
      ...tomtom.coveredAnchors,
      ...ocm.coveredAnchors,
    ]);
    if (uncoveredIntervals.length > 0) {
      warnings.push(INCOMPLETE_CHARGER_DATA_WARNING);
    }
    return {
      chargers: mergeOcmStations(tomtom.stations, ocm.stations),
      provider: ocm.stations.length ? 'mixed' : 'tomtom',
      warnings,
      uncoveredIntervals,
    };
  }
  const [osm, ocm] = await Promise.all([searchOverpassAlongRoute(routePoints), ocmPromise]);
  const uncoveredIntervals = !osm.unavailable
    ? []
    : findUncoveredIntervals(routePoints, [
        ...(tomtom?.coveredAnchors ?? []),
        ...ocm.coveredAnchors,
      ]);

  if (tomtom?.stations.length) {
    // Some TomTom anchors hit 429/error: fill any corridor gaps seamlessly with OSM + OCM!
    const merged = deduplicateChargers(
      mergeOcmStations([...tomtom.stations, ...osm.stations], ocm.stations),
    );
    if (uncoveredIntervals.length > 0) {
      warnings.push(INCOMPLETE_CHARGER_DATA_WARNING);
    }
    return {
      chargers: merged,
      provider: osm.stations.length || ocm.stations.length ? 'mixed' : 'tomtom',
      warnings,
      uncoveredIntervals,
    };
  }
  const chargers = mergeOcmStations(osm.stations, ocm.stations);
  if (chargers.length) {
    if (tomtom)
      warnings.push('TomTom lieferte keine Stationen. Andere Ladedaten wurden verwendet.');
    if (uncoveredIntervals.length > 0) {
      warnings.push(INCOMPLETE_CHARGER_DATA_WARNING);
    }
    return {
      chargers,
      provider:
        ocm.stations.length && osm.stations.length
          ? 'mixed'
          : ocm.stations.length
            ? 'ocm'
            : 'overpass',
      warnings,
      uncoveredIntervals,
    };
  }
  warnings.push(
    osm.unavailable
      ? INCOMPLETE_CHARGER_DATA_WARNING
      : 'Entlang der Strecke wurden keine passenden CCS-Schnelllader gefunden.',
  );
  return { chargers: [], provider: 'none', warnings, uncoveredIntervals };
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
