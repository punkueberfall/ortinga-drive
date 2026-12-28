import { haversineDistanceM } from '../../shared/physics';
import type {
  ChargerStation,
  LatLng,
  RoutePlanRequest,
  TripOptions,
  VehicleProfile,
} from '../../shared/types';
import { DEFAULT_VEHICLES } from '../../shared/vehicles';
import type { PlanningProviders } from '../../server/planning/providers';
import {
  enrichStopsWithTomTomAvailability,
  findCorridorChargers,
  supplementCorridorChargers,
} from '../../server/services/chargers';
import type { RawRoutePoint, RawRouteResult } from '../../server/services/routing';
import {
  enrichRouteWithElevationAndWeather,
  MAX_ELEVATION_BATCH_COORDS,
  MAX_OPEN_METEO_URL_LENGTH,
  MAX_WEATHER_ANCHORS_PER_BATCH,
} from '../../server/services/weatherElevation';
import { DEFAULT_TRIP_OPTIONS } from '../../src/lib/storage';

const HOUR_MS = 3_600_000;

/** Fixed deterministic UTC departure timestamp for repeatable offline CI runs. */
export const SYNTHETIC_DEPARTURE_ISO = '2026-06-15T07:00:00.000Z';
export const SYNTHETIC_DEPARTURE_MS = Date.parse(SYNTHETIC_DEPARTURE_ISO);

export interface SyntheticCorridorSpec {
  id: string;
  label: string;
  originLabel: string;
  destinationLabel: string;
  /** Exact target corridor length in kilometres. */
  targetDistanceKm: number;
  /** Distance spacing between sampled route points (matches routing.ts resampling). */
  stepKm?: number;
  /** Nominal highway cruise speed on sampled points. */
  speedKmh?: number;
  /**
   * Coarse, purely synthetic control anchors (rounded to >= 0.05 deg grid; zero private
   * addresses or recorded GPS traces). Must span at least `targetDistanceKm`.
   */
  controlAnchors: LatLng[];
  /** Deterministic elevation profile (m above sea level) as a function of route km. */
  elevationAtKm?: (distanceKm: number) => number;
}

export interface SyntheticCorridorFixture {
  id: string;
  label: string;
  totalDistanceKm: number;
  origin: LatLng & { label: string };
  destination: LatLng & { label: string };
  rawRoute: RawRouteResult;
  pointAtKm: (distanceKm: number) => { lat: number; lng: number; distanceKm: number };
  elevationAtKm: (distanceKm: number) => number;
  elevationAtCoord: (lat: number, lng: number) => number;
}

function defaultSyntheticElevationM(distanceKm: number, totalDistanceKm: number): number {
  const progress = totalDistanceKm > 0 ? distanceKm / totalDistanceKm : 0;
  // Smooth continental profile: lowland start -> synthetic alpine ridge -> coast -> plateau
  const base = 180 + 140 * Math.sin(progress * Math.PI * 3);
  const alpinePass = 920 * Math.exp(-(((distanceKm - 880) / 140) ** 2));
  const iberianPlateau =
    distanceKm > 2100 ? 320 * Math.sin(((distanceKm - 2100) / 1150) * Math.PI) : 0;
  return Math.round(Math.max(40, base + alpinePass + Math.max(0, iberianPlateau)));
}

/**
 * Builds a deterministic, anonymized synthetic corridor polyline whose true cumulative
 * haversine distance matches `spec.targetDistanceKm`.
 */
export function buildSyntheticCorridor(spec: SyntheticCorridorSpec): SyntheticCorridorFixture {
  const {
    id,
    label,
    originLabel,
    destinationLabel,
    targetDistanceKm,
    stepKm = targetDistanceKm > 600 ? 8 : 4,
    speedKmh = 115,
    controlAnchors,
  } = spec;

  if (controlAnchors.length < 2) {
    throw new Error(`Corridor ${id} requires at least 2 control anchors`);
  }

  // Fine polyline subdivision so arc-length parameterization matches haversine distance tightly.
  const fineTrack: Array<{ lat: number; lng: number; cumKm: number }> = [
    { lat: controlAnchors[0].lat, lng: controlAnchors[0].lng, cumKm: 0 },
  ];
  const subStepsPerSegment = 240;
  let runningKm = 0;

  for (let seg = 0; seg < controlAnchors.length - 1; seg++) {
    const a = controlAnchors[seg];
    const b = controlAnchors[seg + 1];
    for (let s = 1; s <= subStepsPerSegment; s++) {
      const t = s / subStepsPerSegment;
      const lat = a.lat + (b.lat - a.lat) * t;
      const lng = a.lng + (b.lng - a.lng) * t;
      const prev = fineTrack[fineTrack.length - 1];
      runningKm += haversineDistanceM(prev, { lat, lng }) / 1000;
      fineTrack.push({ lat, lng, cumKm: runningKm });
    }
  }

  if (runningKm < targetDistanceKm) {
    throw new Error(
      `Synthetic control anchors for ${id} span only ${runningKm.toFixed(1)} km (< ${targetDistanceKm} km)`,
    );
  }

  const interpolateAtRawKm = (km: number): { lat: number; lng: number } => {
    const clamped = Math.max(0, Math.min(runningKm, km));
    let lo = 0;
    let hi = fineTrack.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (fineTrack[mid].cumKm < clamped) lo = mid + 1;
      else hi = mid;
    }
    if (lo === 0) return { lat: fineTrack[0].lat, lng: fineTrack[0].lng };
    const prev = fineTrack[lo - 1];
    const curr = fineTrack[lo];
    const span = curr.cumKm - prev.cumKm;
    const ratio = span > 0 ? (clamped - prev.cumKm) / span : 0;
    return {
      lat: Number((prev.lat + (curr.lat - prev.lat) * ratio).toFixed(6)),
      lng: Number((prev.lng + (curr.lng - prev.lng) * ratio).toFixed(6)),
    };
  };

  // Walk fineTrack advancing by chord haversine stepKm so cumulative sampled chord distance
  // equals targetDistanceKm accurately even across multi-bend continental polylines.
  const sampledPoints: RawRoutePoint[] = [
    {
      lat: Number(fineTrack[0].lat.toFixed(6)),
      lng: Number(fineTrack[0].lng.toFixed(6)),
      distanceKm: 0,
      speedKmh,
    },
  ];
  let exactCumKm = 0;
  let cursorRawKm = 0;
  while (exactCumKm < targetDistanceKm - 1e-3 && cursorRawKm < runningKm) {
    const remainingKm = targetDistanceKm - exactCumKm;
    const desiredStepKm = Math.min(stepKm, remainingKm);
    const prevPt = sampledPoints[sampledPoints.length - 1];
    // Binary search on raw track distance so haversine chord equals desiredStepKm.
    let lo = cursorRawKm;
    let hi = Math.min(runningKm, cursorRawKm + desiredStepKm * 1.25 + 2);
    for (let iter = 0; iter < 22; iter++) {
      const mid = (lo + hi) / 2;
      const cand = interpolateAtRawKm(mid);
      const chordKm = haversineDistanceM(prevPt, cand) / 1000;
      if (chordKm < desiredStepKm) lo = mid;
      else hi = mid;
    }
    cursorRawKm = (lo + hi) / 2;
    const pt = interpolateAtRawKm(cursorRawKm);
    const stepChordKm = haversineDistanceM(prevPt, pt) / 1000;
    if (stepChordKm <= 1e-6) break;
    exactCumKm += stepChordKm;
    sampledPoints.push({
      lat: pt.lat,
      lng: pt.lng,
      distanceKm: Number(exactCumKm.toFixed(2)),
      speedKmh,
    });
  }

  const actualTotalKm = Number(exactCumKm.toFixed(1));
  const originCoord = sampledPoints[0];
  const destCoord = sampledPoints[sampledPoints.length - 1];
  const elevFn =
    spec.elevationAtKm ?? ((km: number) => defaultSyntheticElevationM(km, actualTotalKm));

  const pointAtKm = (distanceKm: number) => {
    const clamped = Math.max(0, Math.min(actualTotalKm, distanceKm));
    for (let i = 1; i < sampledPoints.length; i++) {
      const prev = sampledPoints[i - 1];
      const curr = sampledPoints[i];
      if (clamped <= curr.distanceKm || i === sampledPoints.length - 1) {
        const span = curr.distanceKm - prev.distanceKm;
        const t = span > 0 ? (clamped - prev.distanceKm) / span : 0;
        return {
          lat: Number((prev.lat + (curr.lat - prev.lat) * t).toFixed(6)),
          lng: Number((prev.lng + (curr.lng - prev.lng) * t).toFixed(6)),
          distanceKm: Number(clamped.toFixed(2)),
        };
      }
    }
    return { lat: originCoord.lat, lng: originCoord.lng, distanceKm: 0 };
  };

  const elevationAtCoord = (lat: number, lng: number): number => {
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < sampledPoints.length; i++) {
      const d = haversineDistanceM({ lat, lng }, sampledPoints[i]);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    return elevFn(sampledPoints[bestIdx].distanceKm);
  };

  const rawRoute: RawRouteResult = {
    provider: 'osrm',
    geometry: sampledPoints.map((p) => [p.lng, p.lat]),
    sampledPoints,
    totalDistanceKm: actualTotalKm,
    travelTimeMin: Number(((actualTotalKm / speedKmh) * 60).toFixed(1)),
    trafficDelayMin: 0,
    warnings: [],
  };

  return {
    id,
    label,
    totalDistanceKm: actualTotalKm,
    origin: { lat: originCoord.lat, lng: originCoord.lng, label: originLabel },
    destination: { lat: destCoord.lat, lng: destCoord.lng, label: destinationLabel },
    rawRoute,
    pointAtKm,
    elevationAtKm: elevFn,
    elevationAtCoord,
  };
}

/** ~180 km regional short-trip control corridor (synthetic coarse 0.05 deg grid). */
export const SHORT_CONTROL_CORRIDOR = buildSyntheticCorridor({
  id: 'short-control-180km',
  label: 'Synthetic Regional Control 180 km',
  originLabel: 'Synthetic Control Origin',
  destinationLabel: 'Synthetic Control Destination',
  targetDistanceKm: 180,
  stepKm: 4,
  speedKmh: 115,
  controlAnchors: [
    { lat: 48.2, lng: 14.1 },
    { lat: 48.15, lng: 15.4 },
    { lat: 48.2, lng: 16.8 },
  ],
});

/** 2,700 km synthetic continental corridor (coarse 0.05 deg grid, zero private coordinates). */
export const CORRIDOR_2700KM = buildSyntheticCorridor({
  id: 'synthetic-corridor-2700km',
  label: 'Synthetic Continental Corridor 2,700 km',
  originLabel: 'Synthetic North Terminal',
  destinationLabel: 'Synthetic South Terminal',
  targetDistanceKm: 2700,
  stepKm: 8,
  speedKmh: 115,
  controlAnchors: [
    { lat: 53.5, lng: 10.0 },
    { lat: 51.2, lng: 9.5 },
    { lat: 48.8, lng: 8.2 },
    { lat: 47.5, lng: 7.6 },
    { lat: 45.75, lng: 4.85 },
    { lat: 43.6, lng: 3.9 },
    { lat: 41.4, lng: 2.15 },
    { lat: 39.45, lng: -0.4 },
    { lat: 37.95, lng: -1.15 },
    { lat: 37.2, lng: -3.6 },
    { lat: 37.4, lng: -6.0 },
    { lat: 38.7, lng: -9.15 },
  ],
});

/**
 * 3,250 km (> 3,000 km) cross-border international corridor traversing synthetic
 * DE -> AT -> IT -> FR -> ES latitude/longitude bands (including Prime Meridian 0 deg
 * crossing from +13.4 deg E to -9.15 deg W) with zero private coordinates.
 */
export const INTERNATIONAL_CORRIDOR_3250KM = buildSyntheticCorridor({
  id: 'international-corridor-3250km',
  label: 'Synthetic International Corridor 3,250 km (DE-AT-IT-FR-ES)',
  originLabel: 'Synthetic Baltic Hub (DE)',
  destinationLabel: 'Synthetic Atlantic Hub (ES)',
  targetDistanceKm: 3250,
  stepKm: 8,
  speedKmh: 115,
  controlAnchors: [
    { lat: 54.3, lng: 10.1 },
    { lat: 52.5, lng: 13.4 },
    { lat: 50.1, lng: 11.6 },
    { lat: 48.15, lng: 11.55 },
    { lat: 47.25, lng: 11.4 },
    { lat: 45.45, lng: 10.95 },
    { lat: 44.4, lng: 8.95 },
    { lat: 43.7, lng: 7.25 },
    { lat: 43.55, lng: 5.4 },
    { lat: 43.3, lng: 3.2 },
    { lat: 41.4, lng: 2.15 },
    { lat: 39.45, lng: -0.4 },
    { lat: 37.95, lng: -1.15 },
    { lat: 36.7, lng: -4.45 },
    { lat: 37.4, lng: -6.0 },
    { lat: 38.75, lng: -9.15 },
    { lat: 41.15, lng: -8.6 },
  ],
});

export interface SyntheticCatalogStation {
  key: string;
  numericId: number;
  name: string;
  operator: string;
  lat: number;
  lng: number;
  routeKm: number;
  powerKw: number;
  stallCount: number;
}

const SYNTHETIC_OPERATORS = ['IONITY', 'Fastned', 'EnBW', 'IONITY'] as const;

export interface BuildSyntheticStationCatalogOptions {
  everyKm?: number;
  firstKm?: number;
  endMarginKm?: number;
  powerKw?: number;
  stallCount?: number;
  idPrefix?: string;
  transform?: (station: SyntheticCatalogStation, index: number) => SyntheticCatalogStation | null;
}

/**
 * Places deterministic highway DC stations (~200 m off the synthetic corridor centerline)
 * for consumption by the synthetic TomTom, Overpass, and Open Charge Map HTTP handlers.
 */
export function buildSyntheticStationCatalog(
  corridor: SyntheticCorridorFixture,
  options: BuildSyntheticStationCatalogOptions = {},
): SyntheticCatalogStation[] {
  const everyKm = options.everyKm ?? 65;
  const firstKm = options.firstKm ?? 65;
  const endMarginKm = options.endMarginKm ?? 30;
  const defaultPowerKw = options.powerKw ?? 300;
  const defaultStalls = options.stallCount ?? 6;
  const prefix = options.idPrefix ?? 'syn';

  const stations: SyntheticCatalogStation[] = [];
  let idx = 0;
  for (let km = firstKm; km <= corridor.totalDistanceKm - endMarginKm; km += everyKm) {
    const pt = corridor.pointAtKm(km);
    const operator = SYNTHETIC_OPERATORS[idx % SYNTHETIC_OPERATORS.length];
    const base: SyntheticCatalogStation = {
      key: `${prefix}-${Math.round(km)}`,
      numericId: 10_000 + Math.round(km),
      name: `${operator} Synthetic Park km ${Math.round(km)}`,
      operator,
      // ~200 m offset from corridor centerline
      lat: Number((pt.lat + 0.0018).toFixed(6)),
      lng: pt.lng,
      routeKm: Number(pt.distanceKm.toFixed(1)),
      powerKw: defaultPowerKw,
      stallCount: defaultStalls,
    };
    const next = options.transform ? options.transform(base, idx) : base;
    if (next) stations.push(next);
    idx += 1;
  }
  return stations;
}

export type SyntheticWeatherEndpointMode = 'normal' | 'http_500' | 'partial_http_503';
export type SyntheticOverpassMode = 'normal' | 'http_504';
export type SyntheticTomTomMode = 'normal' | 'http_503';

export interface SyntheticProviderFetchState {
  tomtomStations: SyntheticCatalogStation[];
  overpassStations: SyntheticCatalogStation[];
  ocmStations: SyntheticCatalogStation[];
  tomtomMode: SyntheticTomTomMode;
  overpassMode: SyntheticOverpassMode;
  elevationMode: SyntheticWeatherEndpointMode;
  forecastMode: SyntheticWeatherEndpointMode;
}

export interface ProviderRequestCounts {
  total: number;
  tomtomNearby: number;
  tomtomAvailability: number;
  overpassHttp: number;
  overpassLogicalQueries: number;
  ocm: number;
  openMeteoElevation: number;
  openMeteoForecast: number;
  urls: string[];
  overpassQueries: string[];
}

export interface CreateSyntheticProviderFetchOptions {
  corridor: SyntheticCorridorFixture;
  tomtomStations?: SyntheticCatalogStation[];
  overpassStations?: SyntheticCatalogStation[];
  ocmStations?: SyntheticCatalogStation[];
  tomtomMode?: SyntheticTomTomMode;
  overpassMode?: SyntheticOverpassMode;
  elevationMode?: SyntheticWeatherEndpointMode;
  forecastMode?: SyntheticWeatherEndpointMode;
  referenceTimeMs?: number;
}

function parseOverpassBboxes(
  query: string,
): Array<{ south: number; west: number; north: number; east: number }> {
  const boxes: Array<{ south: number; west: number; north: number; east: number }> = [];
  const regex =
    /\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(query)) !== null) {
    boxes.push({
      south: Number(match[1]),
      west: Number(match[2]),
      north: Number(match[3]),
      east: Number(match[4]),
    });
  }
  return boxes;
}

function buildHourlyForecastEntry(startUtcHourMs: number, hoursCount: number, seedIdx: number) {
  const time: string[] = [];
  const temperature_2m: number[] = [];
  const wind_speed_10m: number[] = [];
  const wind_direction_10m: number[] = [];
  const precipitation: number[] = [];

  for (let h = 0; h < hoursCount; h++) {
    time.push(new Date(startUtcHourMs + h * HOUR_MS).toISOString().slice(0, 16));
    temperature_2m.push(16 + (seedIdx % 6) + Math.round(2 * Math.sin(h / 4)));
    wind_speed_10m.push(10 + (seedIdx % 5));
    wind_direction_10m.push(240);
    precipitation.push(0);
  }

  return {
    hourly: {
      time,
      temperature_2m,
      wind_speed_10m,
      wind_direction_10m,
      precipitation,
    },
  };
}

/**
 * Deterministic 100% offline `fetch` router for TomTom, Overpass, Open Charge Map,
 * Open-Meteo Elevation, and Open-Meteo Forecast. Rejects any unexpected URL immediately.
 */
export function createSyntheticProviderFetch(options: CreateSyntheticProviderFetchOptions) {
  const { corridor, referenceTimeMs = SYNTHETIC_DEPARTURE_MS } = options;
  const state: SyntheticProviderFetchState = {
    tomtomStations: options.tomtomStations ?? [],
    overpassStations: options.overpassStations ?? [],
    ocmStations: options.ocmStations ?? [],
    tomtomMode: options.tomtomMode ?? 'normal',
    overpassMode: options.overpassMode ?? 'normal',
    elevationMode: options.elevationMode ?? 'normal',
    forecastMode: options.forecastMode ?? 'normal',
  };

  const counts: ProviderRequestCounts = {
    total: 0,
    tomtomNearby: 0,
    tomtomAvailability: 0,
    overpassHttp: 0,
    overpassLogicalQueries: 0,
    ocm: 0,
    openMeteoElevation: 0,
    openMeteoForecast: 0,
    urls: [],
    overpassQueries: [],
  };

  let elevationCallSeq = 0;
  let forecastCallSeq = 0;

  const resetCounts = () => {
    counts.total = 0;
    counts.tomtomNearby = 0;
    counts.tomtomAvailability = 0;
    counts.overpassHttp = 0;
    counts.overpassLogicalQueries = 0;
    counts.ocm = 0;
    counts.openMeteoElevation = 0;
    counts.openMeteoForecast = 0;
    counts.urls.length = 0;
    counts.overpassQueries.length = 0;
    elevationCallSeq = 0;
    forecastCallSeq = 0;
  };

  const fetchImpl: typeof fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    counts.total += 1;
    counts.urls.push(url);
    const parsed = new URL(url);

    // 1. TomTom Nearby Search
    if (parsed.hostname === 'api.tomtom.com' && parsed.pathname.includes('/nearbySearch/')) {
      counts.tomtomNearby += 1;
      if (state.tomtomMode === 'http_503') {
        return new Response('TomTom Synthetic Outage', { status: 503 });
      }
      const lat = Number(parsed.searchParams.get('lat'));
      const lon = Number(parsed.searchParams.get('lon'));
      const radiusM = Number(parsed.searchParams.get('radius') ?? '50000');
      const minPowerKw = Number(parsed.searchParams.get('minPowerKW') ?? '50');

      const matched = state.tomtomStations.filter(
        (s) =>
          s.powerKw >= minPowerKw &&
          haversineDistanceM({ lat, lng: lon }, { lat: s.lat, lng: s.lng }) <= radiusM,
      );

      return Response.json({
        results: matched.map((s) => ({
          id: s.key,
          poi: {
            name: s.name,
            brands: [{ name: s.operator }],
          },
          address: { freeformAddress: `Synthetic Corridor Sector km ${Math.round(s.routeKm)}` },
          position: { lat: s.lat, lon: s.lng },
          chargingPark: {
            connectors: Array.from({ length: s.stallCount }, () => ({
              connectorType: 'IEC62196Type2CCS',
              ratedPowerKW: s.powerKw,
              currentType: 'DC',
            })),
          },
          dataSources: {
            chargingAvailability: { id: `avail-${s.key}` },
          },
        })),
      });
    }

    // 2. TomTom Charging Availability
    if (
      parsed.hostname === 'api.tomtom.com' &&
      parsed.pathname.includes('/chargingAvailability.json')
    ) {
      counts.tomtomAvailability += 1;
      return Response.json({
        connectors: [
          {
            type: 'IEC62196Type2CCS',
            total: 6,
            availability: {
              current: { available: 5, occupied: 1, outOfService: 0, unknown: 0 },
            },
          },
        ],
      });
    }

    // 3. Overpass API mirrors
    if (
      parsed.hostname === 'overpass-api.de' ||
      parsed.hostname === 'lz4.overpass-api.de' ||
      parsed.hostname === 'overpass.kumi.systems'
    ) {
      counts.overpassHttp += 1;
      const bodyStr = typeof init?.body === 'string' ? init.body : String(init?.body ?? '');
      const query = new URLSearchParams(bodyStr).get('data') ?? '';
      if (parsed.hostname === 'overpass-api.de') {
        counts.overpassLogicalQueries += 1;
        counts.overpassQueries.push(query);
      }
      if (state.overpassMode === 'http_504') {
        return new Response('Overpass Gateway Timeout', { status: 504 });
      }
      const boxes = parseOverpassBboxes(query);
      const matched = state.overpassStations.filter((s) =>
        boxes.some(
          (b) => s.lat >= b.south && s.lat <= b.north && s.lng >= b.west && s.lng <= b.east,
        ),
      );

      return Response.json({
        elements: matched.map((s) => ({
          type: 'node',
          id: s.numericId,
          lat: s.lat,
          lon: s.lng,
          tags: {
            amenity: 'charging_station',
            name: s.name,
            operator: s.operator,
            'socket:type2_combo': String(s.stallCount),
            'socket:type2_combo:output': `${s.powerKw} kW`,
          },
        })),
      });
    }

    // 4. Open Charge Map v3
    if (parsed.hostname === 'api.openchargemap.io' && parsed.pathname.includes('/v3/poi')) {
      counts.ocm += 1;
      const lat = Number(parsed.searchParams.get('latitude'));
      const lng = Number(parsed.searchParams.get('longitude'));
      const distanceKm = Number(parsed.searchParams.get('distance') ?? '70');
      const minPowerKw = Number(parsed.searchParams.get('minpowerkw') ?? '50');

      const matched = state.ocmStations.filter(
        (s) =>
          s.powerKw >= minPowerKw &&
          haversineDistanceM({ lat, lng }, { lat: s.lat, lng: s.lng }) <= distanceKm * 1000,
      );

      return Response.json(
        matched.map((s) => ({
          ID: s.numericId,
          AddressInfo: {
            Title: s.name,
            AddressLine1: `Synthetic Interchange km ${Math.round(s.routeKm)}`,
            Latitude: s.lat,
            Longitude: s.lng,
          },
          OperatorInfo: { Title: s.operator },
          NumberOfPoints: s.stallCount,
          Connections: [
            {
              ConnectionTypeID: 33,
              CurrentTypeID: 30,
              PowerKW: s.powerKw,
              Quantity: s.stallCount,
            },
          ],
        })),
      );
    }

    // 5. Open-Meteo Elevation API
    if (parsed.hostname === 'api.open-meteo.com' && parsed.pathname === '/v1/elevation') {
      counts.openMeteoElevation += 1;
      elevationCallSeq += 1;
      if (url.length > MAX_OPEN_METEO_URL_LENGTH) {
        throw new Error(`Open-Meteo elevation URL exceeded limit: ${url.length}`);
      }
      const lats = (parsed.searchParams.get('latitude') ?? '')
        .split(',')
        .filter(Boolean)
        .map(Number);
      const lngs = (parsed.searchParams.get('longitude') ?? '')
        .split(',')
        .filter(Boolean)
        .map(Number);
      if (lats.length !== lngs.length || lats.length > MAX_ELEVATION_BATCH_COORDS) {
        throw new Error(`Invalid Open-Meteo elevation coordinate count: ${lats.length}`);
      }

      if (state.elevationMode === 'http_500') {
        return new Response('Open-Meteo Elevation Outage', { status: 500 });
      }
      if (state.elevationMode === 'partial_http_503' && elevationCallSeq % 3 === 2) {
        return new Response('Open-Meteo Elevation Batch Unavailable', { status: 500 });
      }

      return Response.json({
        elevation: lats.map((lat, i) => corridor.elevationAtCoord(lat, lngs[i])),
      });
    }

    // 6. Open-Meteo Forecast API
    if (parsed.hostname === 'api.open-meteo.com' && parsed.pathname === '/v1/forecast') {
      counts.openMeteoForecast += 1;
      forecastCallSeq += 1;
      if (url.length > MAX_OPEN_METEO_URL_LENGTH) {
        throw new Error(`Open-Meteo forecast URL exceeded limit: ${url.length}`);
      }
      const lats = (parsed.searchParams.get('latitude') ?? '')
        .split(',')
        .filter(Boolean)
        .map(Number);
      const lngs = (parsed.searchParams.get('longitude') ?? '')
        .split(',')
        .filter(Boolean)
        .map(Number);
      const forecastDays = Number(parsed.searchParams.get('forecast_days') ?? '7');
      if (lats.length !== lngs.length || lats.length > MAX_WEATHER_ANCHORS_PER_BATCH) {
        throw new Error(`Invalid Open-Meteo forecast anchor count: ${lats.length}`);
      }

      if (state.forecastMode === 'http_500') {
        return new Response('Open-Meteo Forecast Outage', { status: 500 });
      }
      if (state.forecastMode === 'partial_http_503' && forecastCallSeq % 2 === 0) {
        return new Response('Open-Meteo Forecast Chunk Unavailable', { status: 500 });
      }

      const startUtcHourMs = Math.floor(referenceTimeMs / HOUR_MS) * HOUR_MS - 12 * HOUR_MS;
      const hoursCount = Math.max(24 * 7, (forecastDays + 2) * 24);
      const entries = lats.map((_, idx) =>
        buildHourlyForecastEntry(startUtcHourMs, hoursCount, idx),
      );
      return Response.json(entries.length === 1 ? entries[0] : entries);
    }

    throw new Error(`Offline violation: unexpected live/unhandled fetch to ${url}`);
  };

  return {
    fetchImpl,
    state,
    counts,
    resetCounts,
  };
}

export function createMemoryPlanCache() {
  const store = new Map<string, string>();
  return {
    store,
    cache: {
      get: async <T>(key: string): Promise<T | null> => {
        const raw = store.get(key);
        return raw ? (JSON.parse(raw) as T) : null;
      },
      put: async <T>(key: string, value: T): Promise<void> => {
        store.set(key, JSON.stringify(value));
      },
    },
  };
}

export interface CreateRealAdapterProvidersOptions {
  cache?: PlanningProviders['cache'];
}

/**
 * Wires the REAL `findCorridorChargers`, `supplementCorridorChargers`,
 * `enrichRouteWithElevationAndWeather`, and `enrichStopsWithTomTomAvailability`
 * adapters to a deterministic offline corridor route geometry.
 */
export function createRealAdapterProviders(
  corridor: SyntheticCorridorFixture,
  options: CreateRealAdapterProvidersOptions = {},
): {
  providers: PlanningProviders;
  routingCalls: { alternatives: number; rawRoute: number };
} {
  const routingCalls = { alternatives: 0, rawRoute: 0 };

  const providers: PlanningProviders = {
    ...(options.cache ? { cache: options.cache } : {}),
    calculateRouteAlternatives: async () => {
      routingCalls.alternatives += 1;
      return [corridor.rawRoute];
    },
    calculateRawRoute: async () => {
      routingCalls.rawRoute += 1;
      return corridor.rawRoute;
    },
    findCorridorChargers,
    supplementCorridorChargers,
    enrichRouteWithElevationAndWeather,
    enrichStopsWithTomTomAvailability,
    enrichStopsWithOcpdbAvailability: async () => {},
    enrichChargersWithEControl: async () => ({ enrichedCount: 0 }),
    enrichStopsWithNearbyAmenities: async () => {},
  };

  return { providers, routingCalls };
}

export function makeSyntheticPlanRequest(
  corridor: SyntheticCorridorFixture,
  overrides: {
    vehicle?: VehicleProfile;
    options?: Partial<TripOptions>;
    request?: Partial<Omit<RoutePlanRequest, 'origin' | 'destination' | 'vehicle' | 'options'>>;
  } = {},
): RoutePlanRequest {
  const vehicle = overrides.vehicle ?? DEFAULT_VEHICLES[2]; // VW ID.3 Pro S (77 kWh)
  const options: TripOptions = {
    ...DEFAULT_TRIP_OPTIONS,
    startSocPct: 85,
    minChargerArrivalSocPct: 10,
    minDestinationSocPct: 15,
    maxChargeTargetSocPct: 85,
    minChargerPowerKw: 150,
    maxHighwaySpeedKmh: 115,
    allowSpeedAdjustment: false,
    weatherMode: 'realtime',
    useLiveWeather: true,
    departureTimeIso: SYNTHETIC_DEPARTURE_ISO,
    manualTempC: 14,
    manualWindKmh: 10,
    manualHeadwindMode: 'headwind',
    ...overrides.options,
  };

  return {
    origin: corridor.origin,
    destination: corridor.destination,
    vehicle,
    options,
    includeAlternatives: false,
    ...overrides.request,
  };
}

export function assertMonotonicStopsAndReserves(
  chargingStops: RoutePlanRequest['vehicle'] extends never
    ? never
    : ChargerStation[] extends never
      ? never
      : Array<{
          arrivalSocPct: number;
          departureSocPct: number;
          distanceFromStartKm: number;
        }>,
  arrivalSocPct: number,
  options: Pick<TripOptions, 'minChargerArrivalSocPct' | 'minDestinationSocPct'>,
  totalDistanceKm: number,
): void {
  let prevKm = 0;
  for (const stop of chargingStops) {
    if (!(stop.distanceFromStartKm > prevKm && stop.distanceFromStartKm < totalDistanceKm)) {
      throw new Error(
        `Charging stop distance ${stop.distanceFromStartKm} km is not strictly monotonic after ${prevKm} km (route ${totalDistanceKm} km)`,
      );
    }
    if (stop.arrivalSocPct < options.minChargerArrivalSocPct) {
      throw new Error(
        `Charging stop at km ${stop.distanceFromStartKm} arrived at ${stop.arrivalSocPct}% (< ${options.minChargerArrivalSocPct}% reserve)`,
      );
    }
    if (stop.departureSocPct <= stop.arrivalSocPct) {
      throw new Error(
        `Charging stop at km ${stop.distanceFromStartKm} did not add charge (${stop.arrivalSocPct}% -> ${stop.departureSocPct}%)`,
      );
    }
    prevKm = stop.distanceFromStartKm;
  }
  if (arrivalSocPct < options.minDestinationSocPct) {
    throw new Error(
      `Destination arrival SoC ${arrivalSocPct}% fell below ${options.minDestinationSocPct}% reserve`,
    );
  }
}
