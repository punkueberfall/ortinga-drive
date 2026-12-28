import { matchNetworkId } from '../../shared/networks.js';
import { haversineDistanceM } from '../../shared/physics.js';
import type { ChargerStation } from '../../shared/types.js';
import type { RawRoutePoint } from './routing.js';
import { providerFetch } from '../lib/http.js';
import { projectOntoRoute } from './routeGeometry.js';
import {
  findUncoveredIntervals,
  planCorridorAnchors,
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

/**
 * Fetches high-power DC chargers along a European corridor from Open Charge Map (OCM v3).
 * Complements TomTom/Overpass across IT, HR, SI, DE, CH, FR with stall counts & comments.
 */
export async function searchOcmAlongRoute(
  routePoints: RawRoutePoint[],
  ocmApiKey?: string,
): Promise<{
  stations: ChargerStation[];
  warning?: string;
  uncoveredIntervals: DistanceInterval[];
  coveredAnchors: CorridorAnchor[];
}> {
  if (!ocmApiKey || routePoints.length < 2) {
    return { stations: [], uncoveredIntervals: [], coveredAnchors: [] };
  }

  const totalKm = routePoints[routePoints.length - 1].distanceKm;
  const radiusM = totalKm <= 80 ? 40_000 : 70_000;
  const distanceKm = Math.round(radiusM / 1000);
  const plan = planCorridorAnchors(routePoints, {
    radiusM,
    maxAnchors: OCM_MAX_ANCHORS,
  });

  const found = new Map<number, ChargerStation>();
  const coveredAnchors: CorridorAnchor[] = [];
  let warning: string | undefined;

  for (let i = 0; i < plan.anchors.length; i += OCM_CONCURRENCY) {
    const batch = plan.anchors.slice(i, i + OCM_CONCURRENCY);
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
          // Non-fatal
        }
      }),
    );
  }

  const uncoveredIntervals = findUncoveredIntervals(routePoints, coveredAnchors);

  return { stations: Array.from(found.values()), warning, uncoveredIntervals, coveredAnchors };
}

/**
 * Merges OCM stations into an existing list of corridor chargers:
 * enriches nearby (<250m) TomTom/Overpass stations with OCM stall counts & comments,
 * and adds stations missing from TomTom/Overpass.
 */
export function mergeOcmStations(base: ChargerStation[], ocm: ChargerStation[]): ChargerStation[] {
  if (ocm.length === 0) return base;
  const merged = base.map((s) => ({ ...s }));

  for (const o of ocm) {
    const match = merged.find((b) => haversineDistanceM(b, o) < 250);
    if (match) {
      if (o.stallCount && (!match.stallCount || o.stallCount > match.stallCount)) {
        match.stallCount = o.stallCount;
      }
      if (o.maxPowerKw > match.maxPowerKw) {
        match.maxPowerKw = o.maxPowerKw;
      }
      if (o.amenitiesText && !match.amenitiesText) {
        match.amenitiesText = o.amenitiesText;
      }
    } else {
      merged.push(o);
    }
  }

  return merged.sort((a, b) => a.routeKm - b.routeKm);
}
