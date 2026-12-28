import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChargerStation, RoutePlanRequest } from '../shared/types';
import { DEFAULT_VEHICLES } from '../shared/vehicles';
import { DEFAULT_TRIP_OPTIONS } from '../src/lib/storage';
import { resetProviderBreakers } from '../server/lib/http';
import {
  clearTomTomCellCache,
  findCorridorChargers,
  mergeCorridorStations,
  supplementCorridorChargers,
  type CorridorChargerResult,
} from '../server/services/chargers';
import { loadCorridor } from '../server/planning/corridor';
import type { PlanningContext } from '../server/planning/providers';
import { offlineProviders } from './support/offlineProviders';
import { syntheticSamples } from './support/syntheticRoute';

afterEach(() => {
  vi.unstubAllGlobals();
  resetProviderBreakers();
  clearTomTomCellCache();
});

const osmTags = { 'socket:type2_combo': '6', 'socket:type2_combo:output': '300 kW' };

function makeStation(overrides: Partial<ChargerStation> & { id: string }): ChargerStation {
  return {
    name: 'Test Charger',
    operator: 'IONITY',
    networkId: 'ionity',
    lat: 47.0,
    lng: 16.0,
    maxPowerKw: 150,
    connectorTypes: ['CCS'],
    distanceFromRouteKm: 0.3,
    routeKm: 76,
    source: 'tomtom',
    ...overrides,
  };
}

describe('cross-provider charger supplementation (#153)', () => {
  it('supplements a sparse HTTP 200 TomTom result with targeted Overpass slices', async () => {
    const road = syntheticSamples(556);
    const overpassQueries: string[] = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.includes('api.tomtom.com')) {
          // HTTP 200 everywhere, but only a single station near km 76 (480 km sparse tail!)
          return Response.json({
            results: [
              {
                id: 'early-only',
                poi: { name: 'IONITY Early', brands: [{ name: 'IONITY' }] },
                position: { lat: 47.0, lon: 16.0 },
                chargingPark: {
                  connectors: [
                    { connectorType: 'IEC62196Type2CCS', ratedPowerKW: 350, currentType: 'DC' },
                  ],
                },
              },
            ],
          });
        }
        const query = new URLSearchParams(String(init?.body ?? '')).get('data') ?? '';
        overpassQueries.push(query);
        return Response.json({
          elements: [
            { id: 401, lat: 47.0, lon: 18.5, tags: { ...osmTags, operator: 'EnBW' } },
            { id: 402, lat: 47.0, lon: 21.2, tags: { ...osmTags, operator: 'Fastned' } },
          ],
        });
      }),
    );

    const res = await findCorridorChargers(road, 50, 'sparse-tt-key');
    expect(res.provider).toBe('mixed');
    expect(res.partial).toBe(false);
    expect(res.uncoveredIntervals).toEqual([]);
    expect(res.warnings).toEqual([]);
    expect(res.providersTried).toEqual(['tomtom', 'overpass']);
    expect(res.chargers.map((c) => c.id)).toEqual(['tt-early-only', 'osm-401', 'osm-402']);

    // Overpass query was targeted to the sparse stretch (~km 64..556), not the route origin at lon 15.0
    expect(overpassQueries.length).toBeGreaterThan(0);
    expect(overpassQueries[0]).not.toContain(',14.9');
  });

  it('makes zero extra Overpass calls when TomTom coverage is complete', async () => {
    const road = syntheticSamples(556);
    const calledUrls: string[] = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        calledUrls.push(url);
        const parsed = new URL(url);
        const lon = Number(parsed.searchParams.get('lon'));
        return Response.json({
          results: [
            {
              id: `full-${lon.toFixed(1)}`,
              poi: { name: `IONITY ${lon.toFixed(1)}`, brands: [{ name: 'IONITY' }] },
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

    const res = await findCorridorChargers(road, 50, 'complete-tt-key');
    expect(res.provider).toBe('tomtom');
    expect(res.partial).toBe(false);
    expect(res.uncoveredIntervals).toEqual([]);
    expect(res.warnings).toEqual([]);
    expect(res.providersTried).toEqual(['tomtom']);
    expect(calledUrls.every((u) => u.includes('api.tomtom.com'))).toBe(true);
    expect(calledUrls.some((u) => u.includes('overpass'))).toBe(false);
  });

  it('degrades gracefully and preserves partial status when supplementary provider suffers an outage', async () => {
    const road = syntheticSamples(556);

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.includes('api.tomtom.com')) {
          return Response.json({
            results: [
              {
                id: 'only-start',
                poi: { name: 'IONITY Start', brands: [{ name: 'IONITY' }] },
                position: { lat: 47.0, lon: 16.0 },
                chargingPark: {
                  connectors: [
                    { connectorType: 'IEC62196Type2CCS', ratedPowerKW: 350, currentType: 'DC' },
                  ],
                },
              },
            ],
          });
        }
        return new Response('Overpass Gateway Timeout', { status: 504 });
      }),
    );

    const res = await findCorridorChargers(road, 50, 'outage-tt-key');
    expect(res.provider).toBe('tomtom');
    expect(res.chargers.map((c) => c.id)).toEqual(['tt-only-start']);
    expect(res.partial).toBe(true);
    expect(res.uncoveredIntervals.length).toBeGreaterThan(0);
    expect(res.warnings.join(' ')).toContain('keine vollständigen Daten');
    expect(res.providersTried).toEqual(['tomtom', 'overpass']);
  });

  it('supports targeted supplementCorridorChargers calls respecting excludeProviders and credentials', async () => {
    const road = syntheticSamples(500);
    const calledHosts: string[] = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        calledHosts.push(new URL(url).hostname);
        if (url.includes('openchargemap.io')) {
          return Response.json([
            {
              ID: 777,
              AddressInfo: {
                Title: 'OCM Midpoint',
                Latitude: 47.0,
                Longitude: 15 + 260 / 76,
                AccessComments: '24/7 Bistro',
              },
              OperatorInfo: { Title: 'IONITY' },
              NumberOfPoints: 8,
              Connections: [{ ConnectionTypeID: 33, PowerKW: 350, Quantity: 8 }],
            },
          ]);
        }
        return Response.json({
          elements: [
            {
              id: 888,
              lat: 47.0,
              lon: 15 + 290 / 76,
              tags: { ...osmTags, operator: 'Fastned', trailer: 'yes' },
            },
          ],
        });
      }),
    );

    const lockedExisting = makeStation({
      id: 'locked-tt-1',
      lat: 47.0,
      lng: 15 + 260 / 76,
      routeKm: 260,
      maxPowerKw: 150,
      stallCount: 4,
      availabilityId: 'avail-locked',
    });

    const res = await supplementCorridorChargers(road, [{ startKm: 220, endKm: 320 }], {
      tomtomApiKey: 'should-not-be-called',
      ocmApiKey: 'ocm-key-123',
      excludeProviders: ['tomtom'],
      existingChargers: [lockedExisting],
      lockedIds: ['locked-tt-1'],
    });

    expect(calledHosts.some((h) => h.includes('tomtom'))).toBe(false);
    expect(calledHosts.some((h) => h.includes('openchargemap'))).toBe(true);
    expect(calledHosts.some((h) => h.includes('overpass'))).toBe(true);
    expect(res.partial).toBe(false);
    expect(res.uncoveredIntervals).toEqual([]);
    expect(res.provider).toBe('mixed');

    // Locked station identity preserved and enriched losslessly by OCM midpoint
    const enrichedLocked = res.chargers.find((c) => c.id === 'locked-tt-1');
    expect(enrichedLocked).toBeDefined();
    expect(enrichedLocked?.maxPowerKw).toBe(350);
    expect(enrichedLocked?.stallCount).toBe(8);
    expect(enrichedLocked?.availabilityId).toBe('avail-locked');
    expect(enrichedLocked?.amenitiesText).toContain('Bistro');
    expect(res.chargers.some((c) => c.id === 'osm-888' && c.pullThrough === true)).toBe(true);
  });

  it('returns partial status when supplementCorridorChargers has no eligible providers left', async () => {
    const road = syntheticSamples(400);
    const res = await supplementCorridorChargers(road, [{ startKm: 120, endKm: 260 }], {
      excludeProviders: ['overpass'],
    });
    expect(res.partial).toBe(true);
    expect(res.uncoveredIntervals).toEqual([{ startKm: 120, endKm: 260 }]);
    expect(res.providersTried).toEqual([]);
    expect(res.warnings.length).toBeGreaterThan(0);
  });
});

describe('lossless duplicate station merging (mergeCorridorStations)', () => {
  it('merges connectors, highest power, highest stallCount, availability, amenities, and pullThrough without losing identity', () => {
    const base = [
      makeStation({
        id: 'tt-100',
        networkId: null,
        maxPowerKw: 150,
        connectorTypes: ['CCS'],
        stallCount: 4,
        availabilityId: 'tt-avail-100',
        availability: { total: 4, available: 3, occupied: 1, outOfService: 0, unknown: 0 },
      }),
    ];
    const incoming = [
      makeStation({
        id: 'osm-200',
        lat: 47.0005, // ~55 m away
        lng: 16.0,
        networkId: 'ionity',
        maxPowerKw: 350,
        connectorTypes: ['CCS', 'Typ 2'],
        stallCount: 10,
        address: 'Autobahn A2, Raststation',
        amenitiesText: 'WC, Restaurant 24/7',
        pullThrough: true,
        source: 'overpass',
      }),
    ];

    const merged = mergeCorridorStations(base, incoming);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({
      id: 'tt-100',
      networkId: 'ionity',
      maxPowerKw: 350,
      connectorTypes: ['CCS', 'Typ 2'],
      stallCount: 10,
      availabilityId: 'tt-avail-100',
      address: 'Autobahn A2, Raststation',
      amenitiesText: 'WC, Restaurant 24/7',
      pullThrough: true,
    });
    expect(merged[0].availability?.available).toBe(3);
  });

  it('preserves locked station identity even when the locked station arrives in incoming', () => {
    const base = [
      makeStation({
        id: 'tt-primary',
        maxPowerKw: 350,
        availabilityId: 'avail-1',
        connectorTypes: ['CCS'],
      }),
    ];
    const incoming = [
      makeStation({
        id: 'osm-locked',
        lat: 47.0004,
        lng: 16.0,
        maxPowerKw: 150,
        connectorTypes: ['CCS', 'Typ 2'],
        pullThrough: true,
        source: 'overpass',
      }),
    ];

    const merged = mergeCorridorStations(base, incoming, { lockedIds: ['osm-locked'] });
    expect(merged).toHaveLength(1);
    expect(merged[0].id).toBe('osm-locked');
    expect(merged[0].maxPowerKw).toBe(350);
    expect(merged[0].availabilityId).toBe('avail-1');
    expect(merged[0].connectorTypes).toEqual(['CCS', 'Typ 2']);
    expect(merged[0].pullThrough).toBe(true);
  });

  it('never drops either station when two distinct nearby stations are both locked or on different networks', () => {
    const a = makeStation({ id: 'locked-a', networkId: 'ionity', routeKm: 100 });
    const b = makeStation({ id: 'locked-b', networkId: 'ionity', lat: 47.0003, routeKm: 100.1 });
    const keptBothLocked = mergeCorridorStations([a], [b], { lockedIds: ['locked-a', 'locked-b'] });
    expect(keptBothLocked.map((s) => s.id)).toEqual(['locked-a', 'locked-b']);

    const ionity = makeStation({ id: 'st-ionity', networkId: 'ionity', routeKm: 200 });
    const tesla = makeStation({
      id: 'st-tesla',
      networkId: 'tesla',
      lat: 47.0003,
      routeKm: 200.1,
    });
    const keptDistinctNetworks = mergeCorridorStations([ionity], [tesla]);
    expect(keptDistinctNetworks.map((s) => s.id)).toEqual(['st-ionity', 'st-tesla']);
  });
});

describe('corridor cache partial status preservation (loadCorridor)', () => {
  function makeContext(
    findCorridorChargersMock: PlanningContext['providers']['findCorridorChargers'],
    cacheStore: Map<string, unknown>,
  ): PlanningContext {
    const req: RoutePlanRequest = {
      origin: { lat: 47, lng: 15 },
      destination: { lat: 47, lng: 20 },
      vehicle: DEFAULT_VEHICLES[0],
      options: DEFAULT_TRIP_OPTIONS,
    };
    const base = offlineProviders();
    return {
      req,
      env: {},
      tomtomApiKey: 'server-tt-key',
      ocmApiKey: undefined,
      econtrolApiKey: undefined,
      econtrolReferer: undefined,
      baseRoutePoints: [req.origin, req.destination],
      useLiveTraffic: false,
      departureTimeMs: Date.UTC(2030, 0, 1, 8, 0, 0),
      providers: {
        calculateRawRoute: vi.fn(),
        calculateRouteAlternatives: vi.fn(),
        enrichChargersWithEControl: vi.fn(async () => ({ enrichedCount: 0 })),
        enrichRouteWithElevationAndWeather: base.enrichRouteWithElevationAndWeather!,
        enrichStopsWithTomTomAvailability: base.enrichStopsWithTomTomAvailability!,
        enrichStopsWithOcpdbAvailability: base.enrichStopsWithOcpdbAvailability!,
        enrichStopsWithNearbyAmenities: base.enrichStopsWithNearbyAmenities!,
        findCorridorChargers: findCorridorChargersMock,
        cache: {
          get: async <T>(key: string) => (cacheStore.get(key) as T) ?? null,
          put: async <T>(key: string, value: T) => {
            cacheStore.set(key, value);
          },
        },
      },
    };
  }

  const rawRoute = {
    provider: 'osrm' as const,
    warnings: [],
    trafficDelayMin: 0,
    totalDistanceKm: 380,
    travelTimeMin: 210,
    geometry: [
      [15, 47],
      [20, 47],
    ] as Array<[number, number]>,
    sampledPoints: syntheticSamples(380),
  };

  it('does not cache partial charger results so recovery is never masked', async () => {
    const cacheStore = new Map<string, unknown>();
    let callCount = 0;
    const finder = vi.fn(async (): Promise<CorridorChargerResult> => {
      callCount += 1;
      if (callCount === 1) {
        return {
          chargers: [makeStation({ id: 'tt-partial' })],
          provider: 'tomtom',
          warnings: [],
          partial: true,
          uncoveredIntervals: [{ startKm: 180, endKm: 380 }],
          providersTried: ['tomtom', 'overpass'],
        };
      }
      return {
        chargers: [
          makeStation({ id: 'tt-partial' }),
          makeStation({ id: 'osm-recovered', routeKm: 280, source: 'overpass' }),
        ],
        provider: 'mixed',
        warnings: [],
        partial: false,
        uncoveredIntervals: [],
        providersTried: ['tomtom', 'overpass'],
      };
    });

    const ctx = makeContext(finder, cacheStore);
    const first = await loadCorridor(rawRoute, ctx, []);
    expect(first.chargerRes.partial).toBe(true);
    expect(first.chargerRes.uncoveredIntervals).toEqual([{ startKm: 180, endKm: 380 }]);
    expect(first.chargerRes.providersTried).toEqual(['tomtom', 'overpass']);
    // Charger key must NOT have been cached while partial
    expect(Array.from(cacheStore.keys()).some((k) => k.startsWith('chg:'))).toBe(false);

    // Second call after provider recovers fetches fresh complete data and caches it
    const second = await loadCorridor(rawRoute, ctx, []);
    expect(finder).toHaveBeenCalledTimes(2);
    expect(second.chargerRes.partial).toBe(false);
    expect(second.chargerRes.uncoveredIntervals).toEqual([]);
    expect(second.chargerRes.chargers).toHaveLength(2);
    expect(Array.from(cacheStore.keys()).some((k) => k.startsWith('chg:'))).toBe(true);

    // Third call hits the complete cache
    const third = await loadCorridor(rawRoute, ctx, []);
    expect(finder).toHaveBeenCalledTimes(2);
    expect(third.chargerRes.partial).toBe(false);
    expect(third.chargerRes.uncoveredIntervals).toEqual([]);
    expect(third.chargerRes.providersTried).toEqual(['tomtom', 'overpass']);
  });

  it('preserves partial status and uncoveredIntervals if a pre-populated cache entry carries them', async () => {
    const cacheStore = new Map<string, unknown>();
    const finder = vi.fn(async (): Promise<CorridorChargerResult> => ({
      chargers: [makeStation({ id: 'tt-1' })],
      provider: 'tomtom',
      warnings: [],
      partial: false,
      uncoveredIntervals: [],
      providersTried: ['tomtom'],
    }));

    const ctx = makeContext(finder, cacheStore);
    // Warm once to capture the exact charger cache key
    await loadCorridor(rawRoute, ctx, []);
    const chgKey = Array.from(cacheStore.keys()).find((k) => k.startsWith('chg:'))!;
    expect(chgKey).toBeDefined();

    // Inject a cached entry carrying partial: true & uncoveredIntervals
    cacheStore.set(chgKey, {
      chargers: [makeStation({ id: 'cached-partial' })],
      provider: 'tomtom',
      warnings: ['partial'],
      partial: true,
      uncoveredIntervals: [{ startKm: 150, endKm: 300 }],
      providersTried: ['tomtom', 'overpass'],
      econtrolWarnings: [],
    });

    const hit = await loadCorridor(rawRoute, ctx, []);
    expect(finder).toHaveBeenCalledTimes(1);
    expect(hit.chargerRes.partial).toBe(true);
    expect(hit.chargerRes.uncoveredIntervals).toEqual([{ startKm: 150, endKm: 300 }]);
    expect(hit.chargerRes.providersTried).toEqual(['tomtom', 'overpass']);
  });
});
