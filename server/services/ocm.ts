import { matchNetworkId } from '../../shared/networks.js';
import { haversineDistanceM } from '../../shared/physics.js';
import type { ChargerStation } from '../../shared/types.js';
import type { RawRoutePoint } from './routing.js';
import { providerFetch } from '../lib/http.js';
import { projectOntoRoute } from './routeGeometry.js';
import {
  findUncoveredIntervals,
  mergeDistanceIntervals,
  planCorridorAnchors,
  sliceRoutePointsForIntervals,
  type CorridorAnchor,
  type DistanceInterval,
} from './corridorCoverage.js';

const OCM_TIMEOUT_MS = 8000;
const OCM_MAX_ANCHORS = 14;
const OCM_CONCURRENCY = 4;
const OCM_MAX_RETRIES = 1;

interface OcmPoi {
  ID: number;
  AddressInfo?: {
    Title?: string;
    AddressLine1?: string;
    Town?: string;
    Postcode?: string;
    Latitude?: number;
    Longitude?: number;
    AccessComments?: string;
  };
  OperatorInfo?: {
    Title?: string;
  };
  NumberOfPoints?: number;
  GeneralComments?: string;
  Connections?: Array<{
    ConnectionTypeID?: number; // 33 = CCS Type 2, 27 = Tesla Supercharger
    PowerKW?: number;
    Quantity?: number;
    CurrentTypeID?: number; // 30 = DC
  }>;
}

export interface OcmSearchOptions {
  targetIntervals?: DistanceInterval[];
  maxAnchors?: number;
}

/**
 * Fetches high-power DC chargers along a European corridor from Open Charge Map (OCM v3).
 * Complements TomTom/Overpass across IT, HR, SI, DE, CH, FR with stall counts & comments.
 */
export async function searchOcmAlongRoute(
  routePoints: RawRoutePoint[],
  ocmApiKey?: string,
  options?: OcmSearchOptions,
): Promise<{
  stations: ChargerStation[];
  warning?: string;
  partialFailure: boolean;
  uncoveredIntervals: DistanceInterval[];
  coveredAnchors: CorridorAnchor[];
}> {
  if (!ocmApiKey || routePoints.length < 2) {
    return {
      stations: [],
      partialFailure: false,
      uncoveredIntervals: [],
      coveredAnchors: [],
    };
  }

  const maxAnchors = Math.max(1, Math.min(OCM_MAX_ANCHORS, options?.maxAnchors ?? OCM_MAX_ANCHORS));
  const slices =
    options?.targetIntervals && options.targetIntervals.length > 0
      ? sliceRoutePointsForIntervals(routePoints, options.targetIntervals, { padKm: 10 })
      : [routePoints];
  if (slices.length === 0) {
    return {
      stations: [],
      partialFailure: false,
      uncoveredIntervals: [],
      coveredAnchors: [],
    };
  }

  const totalSliceKm = slices.reduce(
    (sum, s) => sum + Math.max(1, s[s.length - 1].distanceKm - s[0].distanceKm),
    0,
  );
  const radiusM = totalSliceKm <= 80 ? 40_000 : 70_000;
  const distanceKm = Math.round(radiusM / 1000);

  const anchors: CorridorAnchor[] = [];
  const seenCells = new Set<string>();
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
    const plan = planCorridorAnchors(slice, { radiusM, maxAnchors: share });
    for (const anchor of plan.anchors) {
      const key =
        anchor.cellId ?? `${anchor.lat.toFixed(4)},${anchor.lng.toFixed(4)}:${anchor.radiusM}`;
      if (!seenCells.has(key) && anchors.length < maxAnchors) {
        seenCells.add(key);
        anchors.push(anchor);
      }
    }
    remainingBudget = Math.max(0, maxAnchors - anchors.length);
  }

  const found = new Map<number, ChargerStation>();
  const coveredAnchors: CorridorAnchor[] = [];
  let warning: string | undefined;
  let failedAnchors = 0;

  for (let i = 0; i < anchors.length; i += OCM_CONCURRENCY) {
    const batch = anchors.slice(i, i + OCM_CONCURRENCY);
    await Promise.all(
      batch.map(async (anchor) => {
        try {
          const params = new URLSearchParams({
            output: 'json',
            latitude: anchor.lat.toFixed(5),
            longitude: anchor.lng.toFixed(5),
            distance: String(distanceKm),
            distanceunit: 'KM',
            connectiontypeid: '33,27',
            minpowerkw: '50',
            maxresults: '60',
            compact: 'true',
            verbose: 'false',
          });
          const res = await providerFetch(
            `https://api.openchargemap.io/v3/poi/?${params.toString()}`,
            {
              provider: 'ocm',
              timeoutMs: OCM_TIMEOUT_MS,
              retries: OCM_MAX_RETRIES,
              headers: {
                'X-API-Key': ocmApiKey,
                'User-Agent': 'OrtingaDrive/1.0',
              },
            },
          );
          if (!res.ok) {
            failedAnchors += 1;
            warning = `Open Charge Map HTTP ${res.status}`;
            return;
          }
          coveredAnchors.push(anchor);
          const pois = (await res.json()) as OcmPoi[];
          for (const poi of pois) {
            const lat = poi.AddressInfo?.Latitude;
            const lng = poi.AddressInfo?.Longitude;
            if (typeof lat !== 'number' || typeof lng !== 'number') continue;

            const proj = projectOntoRoute(lat, lng, routePoints);
            if (proj.distanceFromRouteKm > 7.5) continue;

            const dcConns = (poi.Connections ?? []).filter(
              (cn) =>
                cn.ConnectionTypeID === 33 ||
                cn.ConnectionTypeID === 27 ||
                cn.CurrentTypeID === 30 ||
                (cn.PowerKW ?? 0) >= 45,
            );
            const maxPowerKw = dcConns.reduce((acc, cn) => Math.max(acc, cn.PowerKW ?? 0), 0);
            if (maxPowerKw < 45) continue;

            const stallSum = dcConns.reduce((acc, cn) => acc + (cn.Quantity ?? 1), 0);
            const stallCount = Math.max(poi.NumberOfPoints ?? 0, stallSum) || undefined;
            const operator =
              poi.OperatorInfo?.Title || poi.AddressInfo?.Title || 'CCS Schnelllader';
            const name = poi.AddressInfo?.Title || operator;
            const addr = [
              poi.AddressInfo?.AddressLine1,
              [poi.AddressInfo?.Postcode, poi.AddressInfo?.Town].filter(Boolean).join(' '),
            ]
              .filter(Boolean)
              .join(', ');
            const amenitiesText = [poi.AddressInfo?.AccessComments, poi.GeneralComments]
              .filter(Boolean)
              .join(' • ')
              .slice(0, 180);

            found.set(poi.ID, {
              id: `ocm-${poi.ID}`,
              name,
              operator,
              networkId: matchNetworkId(`${operator} ${name}`),
              lat,
              lng,
              address: addr || undefined,
              maxPowerKw: Math.round(maxPowerKw),
              connectorTypes: ['CCS'],
              stallCount,
              distanceFromRouteKm: proj.distanceFromRouteKm,
              routeKm: proj.routeKm,
              source: 'openchargemap',
              amenitiesText: amenitiesText || undefined,
            });
          }
        } catch {
          failedAnchors += 1;
        }
      }),
    );
  }

  const uncoveredIntervals = mergeDistanceIntervals(
    slices.flatMap((slice) => findUncoveredIntervals(slice, coveredAnchors)),
  );

  return {
    stations: Array.from(found.values()),
    warning,
    partialFailure: failedAnchors > 0,
    uncoveredIntervals,
    coveredAnchors,
  };
}

/**
 * Merges OCM stations into an existing list of corridor chargers:
 * enriches nearby (<250m) TomTom/Overpass stations with OCM stall counts, connectors & comments,
 * and adds stations missing from TomTom/Overpass.
 */
export function mergeOcmStations(base: ChargerStation[], ocm: ChargerStation[]): ChargerStation[] {
  if (ocm.length === 0) return base;
  const merged = base.map((s) => ({ ...s, connectorTypes: [...s.connectorTypes] }));

  for (const o of ocm) {
    const match = merged.find(
      (b) =>
        b.id === o.id ||
        (haversineDistanceM(b, o) < 250 &&
          (b.networkId === o.networkId || !b.networkId || !o.networkId)),
    );
    if (match) {
      if (o.stallCount && (!match.stallCount || o.stallCount > match.stallCount)) {
        match.stallCount = o.stallCount;
      }
      if (o.maxPowerKw > match.maxPowerKw) {
        match.maxPowerKw = o.maxPowerKw;
      }
      if (o.connectorTypes.length > 0) {
        match.connectorTypes = Array.from(new Set([...match.connectorTypes, ...o.connectorTypes]));
      }
      if (o.amenitiesText && !match.amenitiesText) {
        match.amenitiesText = o.amenitiesText;
      }
      if (o.address && !match.address) {
        match.address = o.address;
      }
      if (o.networkId && !match.networkId) {
        match.networkId = o.networkId;
      }
      if (o.pullThrough && !match.pullThrough) {
        match.pullThrough = true;
      }
    } else {
      merged.push({ ...o, connectorTypes: [...o.connectorTypes] });
    }
  }

  return merged.sort((a, b) => a.routeKm - b.routeKm);
}
