import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { TripSummary } from '../src/components/TripSummary';
import { advanceTrack } from '../shared/tracking';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { roundTripCandidates, visitDistances, itinerary, routeStatus } from '../shared/journey';
import { optimizeChargingStops } from '../shared/optimizer';
import { computeSpeedTradeoffs } from '../shared/speedAdvisor';
import { syntheticChargers, syntheticSamples } from './support/syntheticRoute';
import { DEFAULT_VEHICLES } from '../shared/vehicles';
import { DEFAULT_TRIP_OPTIONS as opts } from '../src/lib/storage';
import {
  buildGpx,
  buildGoogleMapsUrl,
  buildShareRouteUrl,
  parseSharedRouteFromUrl,
} from '../src/lib/exportRoute';
import { LatestRequest, sameJourney, selectRoute } from '../src/lib/planning';
import { buildCorridorCacheKey } from '../server/services/kvCache';
import type { RoutePlanResponse, RouteStatus } from '../shared/types';

const origin = { lat: 47, lng: 15, label: 'Start' };
const via = { lat: 47, lng: 15.1, label: 'Café, Ost' };
const destination = { lat: 47, lng: 15.2, label: 'Ziel' };
const samples = (km: number) =>
  Array.from({ length: km + 1 }, (_, i) => ({
    lat: 47,
    lng: 15 + i / 80,
    distanceKm: i,
    elevationM: 300,
    speedKmh: 110,
    tempC: 20,
    headwindKmh: 0,
    precipitationMm: 0,
  }));

function journey(km = 30): RoutePlanResponse {
  const result = optimizeChargingStops(samples(km), [], DEFAULT_VEHICLES[0], opts);
  return {
    ...result,
    origin,
    destination,
    roundTrip: false,
    waypoints: [],
    geometry: [
      [15, 47],
      [15.2, 47],
    ],
    corridorChargers: [],
    routingProvider: 'osrm',
    chargerProvider: 'none',
    reroutedThroughChargers: false,
    summary: {
      ...result,
      startSocPct: 90,
      trafficDelayMin: 0,
      avgConsumptionKwh100: 17,
      totalTripTimeMin: result.drivingTimeMin,
    },
    computedAt: new Date().toISOString(),
    weather: {
      source: 'manual',
      avgTempC: 20,
      minTempC: 20,
      maxTempC: 20,
      avgHeadwindKmh: 0,
      maxWindKmh: 0,
      precipitationMm: 0,
    },
  };
}

function loop() {
  const plan = journey();
  const profile = [origin, via, destination, via, origin].map((p, i) => ({
    ...plan.profile[i],
    ...p,
    distanceKm: [0, 8, 19, 32, 49][i],
  }));
  return { ...plan, profile, roundTrip: true, waypoints: [via] };
}

afterEach(() => vi.unstubAllGlobals());

describe('Trip readiness', () => {
  it('accepts short trips without charging', () =>
    expect(routeStatus(journey(), opts)).toBe('ready'));
  it('blocks 500 km with no stations', () =>
    expect(routeStatus(journey(500), opts)).toBe('unreachable'));
  it('checks intermediate energy even after regeneration', () => {
    const plan = journey();
    plan.profile[5].socPct = -0.5;
    expect(routeStatus(plan, opts)).toBe('unreachable');
  });
  it('requires acknowledgement below target', () => {
    const plan = journey();
    plan.summary.arrivalSocPct = 11;
    expect(routeStatus(plan, opts)).toBe('reserve');
  });
  it('blocks missing locked stations', () =>
    expect(routeStatus(journey(), opts, ['missing'])).toBe('incomplete'));
  it('requires valid profile data', () => {
    const plan = journey();
    plan.profile[3].socPct = NaN;
    expect(routeStatus(plan, opts)).toBe('incomplete');
  });
});

describe('Round trips', () => {
  it('keeps both visits and the actual turnaround even on asymmetric routes', () => {
    expect(visitDistances([via, destination, via], loop().profile)).toEqual([8, 19, 32]);
    expect(itinerary(loop()).map((p) => p.km)).toEqual([8, 19, 32]);
  });
  it('includes intermediate visits and escaped names in GPX driving order', () => {
    const plan = loop();
    plan.waypoints = [{ ...via, label: 'A & B' }];
    const gpx = buildGpx(plan);
    expect(gpx.match(/<wpt /g)).toHaveLength(3);
    expect(gpx.match(/A &amp; B/g)).toHaveLength(2);
    expect(gpx).toContain('<name>Ziel</name>');
  });
  it('exports the return stop', () => {
    const url = new URL(buildGoogleMapsUrl(loop()));
    expect(url.searchParams.get('waypoints')).toBe(
      '47.000000,15.100000|47.000000,15.200000|47.000000,15.100000',
    );
  });
  it('retains stops in links without exporting private settings', () => {
    vi.stubGlobal('window', { location: { origin: 'https://example.org', pathname: '/' } });
    const url = new URL(buildShareRouteUrl(loop()));
    expect(parseSharedRouteFromUrl(url.search)).toMatchObject({
      roundTrip: true,
      waypoints: [via],
    });
    expect(url.searchParams.has('options')).toBe(false);
  });
  it('does not silently skip a broken waypoint', () => {
    expect(parseSharedRouteFromUrl('?o=47,15&d=47,16&via=91,15')).toBeNull();
  });
  it('stays on the return leg at overlapping GPS positions', () => {
    const points = loop().profile.map((p) => ({ ...p, km: p.distanceKm }));
    const start = advanceTrack(points, { ...via, time: 0, speedKmh: null, accuracy: 5 });
    const turn = advanceTrack(
      points,
      { ...destination, time: 300000, speedKmh: null, accuracy: 5 },
      start,
    );
    const back = advanceTrack(points, { ...via, time: 600000, speedKmh: null, accuracy: 5 }, turn);
    expect(start?.km).toBe(8);
    expect(back?.km).toBe(32);
    expect(
      advanceTrack(points, { ...origin, time: 900000, speedKmh: null, accuracy: 5 }, back)?.km,
    ).toBe(49);
  });
  it('distinguishes saved trips with different via points and longitudes', () => {
    const saved = { ...loop(), name: 'test', id: '1', savedAt: '' };
    expect(sameJourney(saved, loop())).toBe(true);
    expect(sameJourney(saved, { ...loop(), waypoints: [] })).toBe(false);
    expect(sameJourney(saved, { ...loop(), origin: via })).toBe(false);
  });
});

describe('Replanning', () => {
  it('cancels the older request only', () => {
    const requests = new LatestRequest();
    const first = requests.start();
    const second = requests.start();
    expect(first.aborted).toBe(true);
    expect(second.aborted).toBe(false);
  });
  it('swaps the entire candidate including optional fields and restores the original', () => {
    const plan = journey();
    plan.subscriptionAdvice = [];
    plan.alternatives = [
      { ...journey(), id: 'alt', label: 'Alternative', routingProvider: 'tomtom' },
    ];
    const next = selectRoute(plan, 'alt');
    expect(next.routingProvider).toBe('tomtom');
    expect(next.subscriptionAdvice).toBeUndefined();
    expect(selectRoute(next, 'alt').subscriptionAdvice).toEqual([]);
  });
  it('separates corridors with the same endpoints and midpoint', () => {
    const a = samples(10);
    const b = samples(10);
    b[3].lng += 0.1;
    expect(buildCorridorCacheKey('wx', a)).not.toBe(buildCorridorCacheKey('wx', b));
  });
});

describe('Corridor stations', () => {
  const station = { ...via, id: 'hub', routeKm: 8, distanceFromRouteKm: 0 };
  it('can schedule the same hub again after turning around', () => {
    const choices = roundTripCandidates([station], loop().profile, 19, []);
    expect(choices.map((c) => c.routeKm)).toEqual([8, 32]);
    expect(choices[1].id).toBe('hub');
  });
  it('does not duplicate a mandatory stop', () => {
    expect(roundTripCandidates([station], loop().profile, 19, ['hub'])).toEqual([station]);
  });
});

describe('Trip summary', () => {
  function render(
    status: RouteStatus,
    outdated = false,
    speedOptions?: RoutePlanResponse['speedOptions'],
  ) {
    return renderToStaticMarkup(
      createElement(TripSummary, {
        plan: { ...journey(status === 'unreachable' ? 500 : 30), speedOptions },
        onSelectSpeed: vi.fn(),
        status,
        outdated,
        minChargerSoc: 12,
        currentCalibrationPct: 0,
        reading: null,
        capacity: 50,
        reviewTrip: false,
        destinationReserve: 15,
        onAdjust: vi.fn(),
        onRetry: vi.fn(),
        onSwapCharger: vi.fn(),
        onExcludeCharger: vi.fn(),
        onStartLiveDrive: vi.fn(),
        onSendToCar: async () => ({
          status: 'stored_in_kv' as const,
          sentAt: '2026-12-21T10:00:00.000Z',
        }),
      }),
    );
  }
  it.each(['unreachable', 'reserve', 'incomplete'] as const)(
    'blocks start and exports for %s until resolved',
    (status) => {
      const html = render(status);
      expect(html).not.toContain('Fahrt starten');
      expect(html).not.toContain('An Auto');
      expect(html).not.toContain('maps/dir');
      expect(html).not.toContain('GPX herunterladen');
    },
  );
  it('disables previous plans during refresh', () =>
    expect(render('ready', true)).not.toContain('Fahrt starten'));
  it('offers navigation and export for current, valid plans', () => {
    const html = render('ready');
    expect(html).toContain('Fahrt starten');
    expect(html).toContain('An Auto');
    expect(html).toContain('maps/dir');
  });

  describe('Highway speed feasibility', () => {
    const trip = {
      samples: syntheticSamples(300, { speedKmh: 130 }),
      vehicle: DEFAULT_VEHICLES[0],
      options: { ...opts, startSocPct: 90, maxHighwaySpeedKmh: 130 },
      candidates: [],
      lockedIds: [],
      excludedIds: [],
      favoriteIds: [],
    };
    const hotel = (km: number) => [{ km, label: 'Hotel', departureSocPct: 90 }];

    it('ranks only 100 km/h when a hotel at km 240 masks a reserve violation and an empty battery', () => {
      const speeds = computeSpeedTradeoffs({ ...trip, waypointResets: hotel(240) });
      expect(speeds.every((s) => s.arrivalSocPct >= trip.options.minDestinationSocPct)).toBe(true);
      expect(speeds.map((s) => [s.maxHighwaySpeedKmh, s.status, s.reachable])).toEqual([
        [100, 'ready', true],
        [115, 'reserve', true],
        [130, 'unreachable', false],
      ]);

      const html = render('unreachable', false, speeds);
      const cards =
        html.match(/<button[^>]*>.*?<\/button>/gs)?.filter((b) => b.includes('km/h')) ?? [];
      expect(cards).toHaveLength(3);
      expect(cards[0]).toContain('100 km/h');
      expect(cards[0]).toContain('>Top<');
      expect(cards[1]).toContain('Unter Reserve');
      expect(cards[2]).toContain('Nicht erreichbar');
      expect(cards[2]).toContain('disabled');
      expect(html.match(/>Top</g)).toHaveLength(1);
    });

    it('accepts a feasible overnight reset on the same route', () => {
      const speeds = computeSpeedTradeoffs({ ...trip, waypointResets: hotel(150) });
      expect(speeds.map((s) => s.status)).toEqual(['ready', 'ready', 'ready']);
      expect(render('ready', false, speeds)).toMatch(/130 km\/h<\/span><span[^>]*>Top</);
    });

    it('offers no winner when every speed runs out on the summit before regenerating downhill', () => {
      const speeds = computeSpeedTradeoffs({
        ...trip,
        options: { ...trip.options, startSocPct: 50 },
        samples: syntheticSamples(100, { speedKmh: 130 }).map((p) => ({
          ...p,
          elevationM: 300 + 2600 * Math.min(p.distanceKm / 80, (100 - p.distanceKm) / 20),
        })),
      });
      expect(
        speeds.every((s) => s.arrivalSocPct > 0 && s.status === 'unreachable' && !s.reachable),
      ).toBe(true);
      const html = render('unreachable', false, speeds);
      expect(html).not.toContain('>Top<');
      expect(html).toContain('Kein vorgeschlagenes Tempo');
    });

    it('checks the destination reserve before rounding the displayed arrival', () => {
      const speeds = computeSpeedTradeoffs({
        ...trip,
        samples: syntheticSamples(172, { speedKmh: 130, stepKm: 1 }),
        options: { ...trip.options, startSocPct: 89 },
      });
      // At 130 km/h the 14.5% arrival is above the 12% en-route floor but below the 15% target.
      expect(speeds[2]).toMatchObject({
        maxHighwaySpeedKmh: 130,
        arrivalSocPct: 15,
        status: 'reserve',
      });
    });

    it('applies the charger reserve to hotel arrivals even above the destination reserve', () => {
      const speeds = computeSpeedTradeoffs({
        ...trip,
        waypointResets: hotel(240),
        options: { ...trip.options, minChargerArrivalSocPct: 20 },
      });
      expect(speeds.map((s) => s.status)).toEqual(['reserve', 'reserve', 'unreachable']);
      expect(render('reserve', false, speeds)).not.toContain('>Top<');
    });

    it('checks the charger reserve even when the optimizer relaxes it to include a locked stop', () => {
      const speeds = computeSpeedTradeoffs({
        ...trip,
        samples: syntheticSamples(200, { speedKmh: 130 }),
        candidates: syntheticChargers(200, 165),
        lockedIds: ['chg-165'],
        options: { ...trip.options, minChargerArrivalSocPct: 30 },
      });
      expect(speeds.map((s) => s.status)).toEqual(['ready', 'reserve', 'reserve']);
      expect(speeds.every((s) => s.stopCount === 1 && s.arrivalSocPct >= 15)).toBe(true);
    });

    it.each([{ lockedIds: ['missing'] }, { lockedTargets: { missing: 80 } }])(
      'excludes missing mandatory stops %j',
      (lock) => {
        const speeds = computeSpeedTradeoffs({ ...trip, waypointResets: hotel(150), ...lock });
        expect(speeds.every((s) => s.status === 'incomplete' && !s.reachable)).toBe(true);
        const html = render('incomplete', false, speeds);
        expect(html).not.toContain('>Top<');
        expect(html).toContain('Nicht bestätigt');
      },
    );
  });
});
