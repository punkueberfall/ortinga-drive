import { afterEach, describe, expect, it, vi } from 'vitest';
import { haversineDistanceM } from '../shared/physics';
import { resetProviderBreakers } from '../server/lib/http';
import {
  findUncoveredIntervals,
  planCorridorAnchors,
  type RouteCoordPoint,
} from '../server/services/corridorCoverage';
import { clearTomTomCellCache, findCorridorChargers } from '../server/services/chargers';
import { searchOcmAlongRoute } from '../server/services/ocm';
import { syntheticSamples } from './support/syntheticRoute';

afterEach(() => {
  vi.unstubAllGlobals();
  resetProviderBreakers();
  clearTomTomCellCache();
});

/** Builds a winding S-curve corridor with realistic cumulative haversine distances. */
function windingCorridor(segments = 200): RouteCoordPoint[] {
  const points: RouteCoordPoint[] = [];
  let distanceKm = 0;
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const lat = 47.0 + 0.55 * Math.sin(t * Math.PI * 4);
    const lng = 13.0 + t * 4.5;
    if (i > 0) {
      distanceKm += haversineDistanceM(points[i - 1], { lat, lng }) / 1000;
    }
    points.push({ lat, lng, distanceKm: Number(distanceKm.toFixed(2)) });
  }
  return points;
}

function coversPoint(
  anchors: Array<{ lat: number; lng: number; radiusM: number }>,
  pt: { lat: number; lng: number },
): boolean {
  return anchors.some((a) => haversineDistanceM(a, pt) <= a.radiusM);
}

describe('corridorCoverage geometry planning', () => {
  it('preserves short-trip efficiency (~180 km uses <= 3 anchors with full endpoint coverage)', () => {
    const shortRoute = syntheticSamples(180);
    const plan = planCorridorAnchors(shortRoute, {
      radiusM: 50_000,
      maxAnchors: 18,
      snapStepDeg: 0.1,
    });

    expect(plan.anchors.length).toBeLessThanOrEqual(3);
    expect(plan.truncated).toBe(false);
    expect(plan.uncoveredIntervals).toEqual([]);
    expect(coversPoint(plan.anchors, shortRoute[0])).toBe(true);
    expect(coversPoint(plan.anchors, shortRoute[shortRoute.length - 1])).toBe(true);
  });

  it('covers winding S-curve corridors from actual geometry without missed bends', () => {
    const route = windingCorridor(200);
    const plan = planCorridorAnchors(route, {
      radiusM: 50_000,
      maxAnchors: 18,
      snapStepDeg: 0.1,
    });

    expect(plan.truncated).toBe(false);
    expect(plan.uncoveredIntervals).toEqual([]);
    expect(coversPoint(plan.anchors, route[0])).toBe(true);
    expect(coversPoint(plan.anchors, route[route.length - 1])).toBe(true);
    for (const pt of route) {
      expect(coversPoint(plan.anchors, pt)).toBe(true);
    }
  });

  it('scales cleanly to a 2,700 km corridor with full coverage when budget allows', () => {
    const longRoute = syntheticSamples(2700, { stepKm: 5 });
    const plan = planCorridorAnchors(longRoute, {
      radiusM: 50_000,
      maxAnchors: 40,
      snapStepDeg: 0.1,
    });

    expect(plan.anchors.length).toBeGreaterThanOrEqual(25);
    expect(plan.anchors.length).toBeLessThanOrEqual(35);
    expect(plan.truncated).toBe(false);
    expect(plan.uncoveredIntervals).toEqual([]);
    expect(coversPoint(plan.anchors, longRoute[0])).toBe(true);
    expect(coversPoint(plan.anchors, longRoute[longRoute.length - 1])).toBe(true);
  });

  it('bounds anchors on a 2,700 km corridor, preserves both endpoints, and reports uncovered intervals', () => {
    const longRoute = syntheticSamples(2700, { stepKm: 5 });
    const plan = planCorridorAnchors(longRoute, {
      radiusM: 50_000,
      maxAnchors: 18,
      snapStepDeg: 0.1,
    });

    expect(plan.anchors.length).toBe(18);
    expect(plan.truncated).toBe(true);
    expect(coversPoint(plan.anchors, longRoute[0])).toBe(true);
    expect(coversPoint(plan.anchors, longRoute[longRoute.length - 1])).toBe(true);
    expect(plan.uncoveredIntervals.length).toBeGreaterThan(0);

    for (const iv of plan.uncoveredIntervals) {
      expect(iv.startKm).toBeGreaterThan(0);
      expect(iv.endKm).toBeLessThan(2700);
      expect(iv.endKm - iv.startKm).toBeGreaterThanOrEqual(2);
    }
  });

  it('verifies coverage after coarse grid snapping & deduplication and filters < 2 km slivers', () => {
    const route = syntheticSamples(500, { stepKm: 2 });
    const plan = planCorridorAnchors(route, {
      radiusM: 50_000,
      maxAnchors: 18,
      snapStepDeg: 0.2,
    });

    // Unique snapped cells only
    const cellIds = new Set(plan.anchors.map((a) => a.cellId));
    expect(cellIds.size).toBe(plan.anchors.length);
    // No gaps opened up after 0.2° (~22 km) grid snapping
    expect(plan.uncoveredIntervals).toEqual([]);

    // Deliberately sparse anchors leave an explicit middle gap
    const sparse = [
      { lat: route[0].lat, lng: route[0].lng, radiusM: 50_000 },
      { lat: route[route.length - 1].lat, lng: route[route.length - 1].lng, radiusM: 50_000 },
    ];
    const gaps = findUncoveredIntervals(route, sparse);
    expect(gaps.length).toBe(1);
    expect(gaps[0].startKm).toBeGreaterThan(40);
    expect(gaps[0].endKm).toBeLessThan(460);

    // Tiny < 2 km sliver should be filtered out
    const denseRoute = syntheticSamples(100, { stepKm: 0.5 });
    const almostFull = [
      { lat: 47, lng: 15.0 + 24.5 / 76, radiusM: 25_000 },
      { lat: 47, lng: 15.0 + 75.5 / 76, radiusM: 25_000 },
    ];
    expect(findUncoveredIntervals(denseRoute, almostFull, { minGapKm: 2 })).toEqual([]);
  });
});

describe('corridor charger providers budget and coverage', () => {
  it('keeps short-trip TomTom searches to <= 2 calls with zero uncovered intervals', async () => {
    const shortRoute = syntheticSamples(180);
    const urls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        urls.push(url);
        return Response.json({
          results: [
            {
              id: 'short-1',
              poi: { name: 'IONITY Short', brands: [{ name: 'IONITY' }] },
              position: { lat: 47.0, lon: 16.0 },
              chargingPark: {
                connectors: [
                  { connectorType: 'IEC62196Type2CCS', ratedPowerKW: 350, currentType: 'DC' },
                ],
              },
            },
          ],
        });
      }),
    );

    const res = await findCorridorChargers(shortRoute, 50, 'short-key');
    expect(res.provider).toBe('tomtom');
    expect(urls.length).toBeLessThanOrEqual(2);
    expect(res.uncoveredIntervals).toEqual([]);
    expect(res.warnings).toEqual([]);
  });

  it('bounds TomTom calls on a 2,700 km corridor and reports uncovered intervals explicitly', async () => {
    const longRoute = syntheticSamples(2700, { stepKm: 5 });
    const requestedLons: number[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (!url.includes('api.tomtom.com')) {
          return new Response('Overpass unavailable', { status: 503 });
        }
        const parsed = new URL(url);
        const lon = Number(parsed.searchParams.get('lon'));
        requestedLons.push(lon);
        return Response.json({
          results: [
            {
              id: `tt-${requestedLons.length}`,
              poi: { name: 'IONITY Corridor', brands: [{ name: 'IONITY' }] },
              position: { lat: 47.0, lon },
              chargingPark: {
                connectors: [
                  { connectorType: 'IEC62196Type2CCS', ratedPowerKW: 350, currentType: 'DC' },
                ],
              },
            },
          ],
        });
      }),
    );

    const res = await findCorridorChargers(longRoute, 50, 'long-key');
    expect(res.provider).toBe('tomtom');
    expect(requestedLons.length).toBeLessThanOrEqual(18);
    expect(requestedLons.length).toBeGreaterThan(6);
    // Covers both start and end of the 2,700 km route
    expect(Math.min(...requestedLons)).toBeLessThan(16.0);
    expect(Math.max(...requestedLons)).toBeGreaterThan(49.5);
    // Explicitly reports remaining uncovered intervals
    expect(res.uncoveredIntervals && res.uncoveredIntervals.length).toBeGreaterThan(0);
    expect(res.warnings.length).toBeGreaterThan(0);
  }, 15_000);

  it('bounds OCM anchor count and concurrency on a 2,700 km corridor', async () => {
    const longRoute = syntheticSamples(2700, { stepKm: 5 });
    let inFlight = 0;
    let maxInFlight = 0;
    let totalCalls = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        totalCalls += 1;
        const callId = totalCalls;
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 10));
        inFlight -= 1;
        const parsed = new URL(url);
        const lon = Number(parsed.searchParams.get('longitude'));
        return Response.json([
          {
            ID: callId,
            AddressInfo: { Title: `OCM ${callId}`, Latitude: 47.0, Longitude: lon },
            OperatorInfo: { Title: 'IONITY' },
            Connections: [{ ConnectionTypeID: 33, PowerKW: 300, Quantity: 4 }],
          },
        ]);
      }),
    );

    const res = await searchOcmAlongRoute(longRoute, 'ocm-key');
    expect(totalCalls).toBeLessThanOrEqual(14);
    expect(totalCalls).toBeGreaterThan(8);
    expect(maxInFlight).toBeLessThanOrEqual(4);
    expect(res.stations.length).toBe(totalCalls);
    expect(res.uncoveredIntervals.length).toBeGreaterThan(0);
    expect(coversPoint(res.coveredAnchors, longRoute[0])).toBe(true);
    expect(coversPoint(res.coveredAnchors, longRoute[longRoute.length - 1])).toBe(true);
  });
});
