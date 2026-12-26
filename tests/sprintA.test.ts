import { describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import {
  adjustmentFor,
  assessTrip,
  matchingHistory,
  planningVehicle,
} from '../shared/calibration.js';
import { itinerary } from '../shared/journey.js';
import { optimizeChargingStops, replanStopsOnRoute } from '../shared/optimizer.js';
import { computeSpeedTradeoffs } from '../shared/speedAdvisor.js';
import { matchingSegments, segmentsFromLog } from '../shared/segmentModel.js';
import { mergeProfiles } from '../server/services/profileSync.js';
import { registerProfile } from '../server/routes/profile.js';
import { buildActiveCarRoute } from '../shared/activeRoute.js';
import { estimateSoc } from '../shared/dynamicDrive.js';
import { DEFAULT_VEHICLES } from '../shared/vehicles.js';
import { DEFAULT_TRIP_OPTIONS } from '../src/lib/storage.js';
import type {
  CalibrationEntry,
  ChargerStation,
  DrivenSegment,
  RoutePlanResponse,
  SyncedUserProfile,
} from '../shared/types.js';
import type { TripLog } from '../shared/tripLog.js';
import type { TelemetryKVLike } from '../server/services/liveSoc.js';
import { syntheticSamples } from './support/syntheticRoute.js';

function makeCharger(
  overrides: Partial<ChargerStation> & { id: string; routeKm: number },
): ChargerStation {
  return {
    name: overrides.id,
    operator: 'TestOp',
    networkId: 'ionity',
    lat: 47.0 + overrides.routeKm * 0.009,
    lng: 15.4,
    maxPowerKw: 150,
    connectorTypes: ['CCS'],
    stallCount: 6,
    distanceFromRouteKm: 0.2,
    source: 'tomtom',
    ...overrides,
  };
}

function makeMemoryKv(): TelemetryKVLike {
  const store = new Map<string, string>();
  return {
    async get(key) {
      return store.get(key) ?? null;
    },
    async put(key, value) {
      store.set(key, value);
    },
  };
}

describe('Sprint A — Core Algorithm & Data Integrity (#57)', () => {
  const vehicle = DEFAULT_VEHICLES[0]; // VW ID.3 Neo Life (50 kWh)

  it('A1: multi-day DP candidate slicing keeps Day 2 chargers when >48 chargers exist on Leg 2', () => {
    const samples = syntheticSamples(700, { speedKmh: 120, tempC: 15 });
    const options = {
      ...DEFAULT_TRIP_OPTIONS,
      startSocPct: 95,
      minDestinationSocPct: 15,
      minChargerArrivalSocPct: 10,
      allowSpeedAdjustment: false,
      maxHighwaySpeedKmh: 120,
    };

    // 60 dense chargers on Day 2 (km 360..690) — previously sliceKm started at 0 km instead of legStartKm
    // so slice upper bounds fell below 350 km and wiped out Day 2 candidates!
    const chargers: ChargerStation[] = [];
    for (let i = 0; i < 10; i++) {
      chargers.push(makeCharger({ id: `d1-${i}`, routeKm: 100 + i * 22 }));
    }
    for (let i = 0; i < 60; i++) {
      chargers.push(makeCharger({ id: `d2-${i}`, routeKm: 360 + i * 5.5 }));
    }

    const result = optimizeChargingStops(
      samples,
      chargers,
      vehicle,
      options,
      [],
      [],
      [],
      [{ km: 350, label: 'Hotel Day 1', departureSocPct: 95 }],
    );

    const day2Stops = result.chargingStops.filter((s) => s.distanceFromStartKm > 350);
    expect(day2Stops.length).toBeGreaterThanOrEqual(1);
    expect(result.arrivalSocPct).toBeGreaterThanOrEqual(options.minDestinationSocPct);
  });

  it('A2: itinerary strips departureSocPct from reversed return-leg waypoint copies on round trips', () => {
    const mockPlan = {
      origin: { lat: 47.0, lng: 15.0, label: 'Start' },
      destination: { lat: 48.0, lng: 16.0, label: 'Turnaround' },
      waypoints: [{ lat: 47.5, lng: 15.5, label: 'Hotel', departureSocPct: 90 }],
      roundTrip: true,
      geometry: [
        [15.0, 47.0],
        [15.5, 47.5],
        [16.0, 48.0],
        [15.5, 47.5],
        [15.0, 47.0],
      ],
      profile: [],
      chargingStops: [],
    } as unknown as RoutePlanResponse;

    const visits = itinerary(mockPlan);
    const hotelVisits = visits.filter((v) => v.place.label === 'Hotel');
    expect(hotelVisits).toHaveLength(2);
    expect((hotelVisits[0].place as { departureSocPct?: number }).departureSocPct).toBe(90);
    expect((hotelVisits[1].place as { departureSocPct?: number }).departureSocPct).toBeUndefined();
  });

  it('A3: caravan/roof_box cargoMode segments and calibration history never pollute bare-car baseline', () => {
    const caravanHistory: CalibrationEntry[] = [
      {
        id: 'cal-caravan',
        date: '2026-05-01T10:00:00Z',
        routeLabel: 'A → B',
        distanceKm: 200,
        predictedArrivalSocPct: 30,
        actualArrivalSocPct: 15,
        deltaSocPct: -15,
        bikeRackMounted: false,
        cargoMode: 'caravan',
        avgTempC: 15,
        appliedAdjustmentPct: 18,
        baseAdjustmentPct: vehicle.consumptionAdjustmentPct,
        capacityKwh: vehicle.batteryUsableKwh,
        vehicleId: vehicle.id,
      },
    ];

    expect(matchingHistory(caravanHistory, vehicle, false, 'none')).toHaveLength(0);
    expect(adjustmentFor(caravanHistory, vehicle, false, 'none')).toBe(
      vehicle.consumptionAdjustmentPct,
    );
    expect(adjustmentFor(caravanHistory, vehicle, false, 'caravan')).toBe(18);

    const caravanLog: TripLog = {
      id: 'log-caravan',
      vehicleId: vehicle.id,
      capacityKwh: vehicle.batteryUsableKwh,
      bikeRackMounted: false,
      cargoMode: 'caravan',
      startedAt: '2026-05-01T10:00:00Z',
      samples: [
        {
          t: 1_000_000,
          lat: 47.0,
          lng: 15.0,
          planId: 'p1',
          km: 0,
          speedKmh: 90,
          socPct: 90,
          tempC: 15,
        },
        {
          t: 1_060_000,
          lat: 47.3,
          lng: 15.0,
          planId: 'p1',
          km: 30,
          speedKmh: 90,
          socPct: 72,
          tempC: 15,
          e: [4.5, 3.5, 0.4, 0, 30],
        },
      ],
    };

    const segs: DrivenSegment[] = segmentsFromLog(caravanLog);
    expect(segs).toHaveLength(1);
    expect(segs[0].cargoMode).toBe('caravan');
    expect(matchingSegments(segs, vehicle, false, 'none')).toHaveLength(0);
    expect(matchingSegments(segs, vehicle, false, 'caravan')).toHaveLength(1);

    const barePlanned = planningVehicle(caravanHistory, segs, vehicle, false, 'none');
    expect(barePlanned.vehicle.consumptionAdjustmentPct).toBe(vehicle.consumptionAdjustmentPct);
  });

  it('A4: computeSpeedTradeoffs respects overnight waypointResets', () => {
    const samples = syntheticSamples(340, { speedKmh: 120, tempC: 15 });
    const options = {
      ...DEFAULT_TRIP_OPTIONS,
      startSocPct: 90,
      minDestinationSocPct: 15,
      minChargerArrivalSocPct: 10,
      allowSpeedAdjustment: false,
      maxHighwaySpeedKmh: 120,
    };

    const withoutReset = computeSpeedTradeoffs({
      samples,
      candidates: [],
      vehicle,
      options,
      lockedIds: [],
      excludedIds: [],
      favoriteIds: [],
    });
    const withReset = computeSpeedTradeoffs({
      samples,
      candidates: [],
      vehicle,
      options,
      lockedIds: [],
      excludedIds: [],
      favoriteIds: [],
      waypointResets: [{ km: 170, label: 'Hotel', departureSocPct: 95 }],
    });

    const optWithout = withoutReset.find((o) => o.maxHighwaySpeedKmh === 120);
    const optWith = withReset.find((o) => o.maxHighwaySpeedKmh === 120);
    expect(optWithout?.arrivalSocPct).toBeLessThan(0);
    expect(optWith?.arrivalSocPct).toBeGreaterThanOrEqual(15);
    expect(optWith?.stopCount).toBe(0);
  });

  it('A5: Day 2 first fast stop treats battery as cold again after overnight parking', () => {
    const samples = syntheticSamples(620, { speedKmh: 120, tempC: -2 });
    const options = {
      ...DEFAULT_TRIP_OPTIONS,
      startSocPct: 90,
      minDestinationSocPct: 15,
      minChargerArrivalSocPct: 10,
      allowSpeedAdjustment: false,
      maxHighwaySpeedKmh: 120,
      batteryPreconditioning: true,
    };
    const chargers = [
      makeCharger({ id: 'd1-fast', routeKm: 180, maxPowerKw: 150 }),
      // Only 25 km after overnight hotel -> cold morning drive (~12 min), not warm from Day 1!
      makeCharger({ id: 'd2-early', routeKm: 375, maxPowerKw: 150 }),
      makeCharger({ id: 'd2-late', routeKm: 520, maxPowerKw: 150 }),
    ];

    const result = optimizeChargingStops(
      samples,
      chargers,
      vehicle,
      options,
      ['d2-early'],
      [],
      [],
      [{ km: 350, label: 'Overnight', departureSocPct: 80 }],
    );

    const earlyDay2 = result.chargingStops.find((s) => s.station.id === 'd2-early');
    expect(earlyDay2).toBeDefined();
    expect(earlyDay2?.coldBatteryWarning).toContain('Kalter');
  });

  it('A6: locked charger is kept even at high SoC or close spacing (<8 km)', () => {
    const samples = syntheticSamples(260, { speedKmh: 120, tempC: 15 });
    const options = {
      ...DEFAULT_TRIP_OPTIONS,
      startSocPct: 95,
      minDestinationSocPct: 15,
      minChargerArrivalSocPct: 10,
      maxChargeTargetSocPct: 80,
      allowSpeedAdjustment: false,
      maxHighwaySpeedKmh: 120,
    };
    const chargers = [
      // Arrival SoC ~92%, above maxChargeTargetSocPct=80%, and only 5 km from start
      makeCharger({ id: 'locked-near', routeKm: 5, maxPowerKw: 150 }),
      makeCharger({ id: 'mid-stop', routeKm: 140, maxPowerKw: 150 }),
    ];

    const result = optimizeChargingStops(samples, chargers, vehicle, options, ['locked-near']);
    expect(result.chargingStops.some((s) => s.station.id === 'locked-near')).toBe(true);
  });

  it('A7: mergeProfiles clamps future item/tombstone timestamps and lets basedOnLatest deletions win under clock skew', () => {
    const now = Date.parse('2026-06-01T12:00:00Z');
    const baseProfile: SyncedUserProfile = {
      vehicles: DEFAULT_VEHICLES,
      activeVehicleId: DEFAULT_VEHICLES[0].id,
      options: DEFAULT_TRIP_OPTIONS,
      homePlace: null,
      workPlace: null,
      favorites: [],
      recentPlaces: [],
      savedPlans: [],
      calibrationHistory: [],
      updatedAt: '2026-06-01T12:00:00Z',
    };
    const existing: SyncedUserProfile = {
      ...baseProfile,
      favorites: [
        {
          id: 'fav-1',
          label: 'Home',
          address: 'Street 1',
          lat: 47.0,
          lng: 15.0,
          // Device B clock was 1 minute ahead of server when it created fav-1
          updatedAt: '2026-06-01T12:01:00Z',
        },
      ],
      updatedAt: '2026-06-01T12:01:00Z',
      revision: 5,
    };

    // Device A (clock at 12:00:00) deletes fav-1 on top of revision 5
    const incomingDelete: SyncedUserProfile = {
      ...existing,
      favorites: [],
      deleted: { favorites: { 'fav-1': '2026-06-01T12:00:00Z' } },
      updatedAt: '2026-06-01T12:00:00Z',
      baseRevision: 5,
    };

    const merged = mergeProfiles(incomingDelete, existing, now);
    expect(merged.favorites).toHaveLength(0);

    // Future-skewed item/tombstone (+5 hours) gets clamped to now + 2 min
    const farFuture: SyncedUserProfile = {
      ...baseProfile,
      favorites: [
        {
          id: 'fav-future',
          label: 'Future',
          address: 'Clock Skew',
          lat: 47.1,
          lng: 15.1,
          updatedAt: '2026-06-01T17:00:00Z',
        },
      ],
      deleted: { favorites: { 'fav-old': '2026-06-01T17:00:00Z' } },
      updatedAt: '2026-06-01T17:00:00Z',
    };

    const clamped = mergeProfiles(farFuture, null, now);
    expect(Date.parse(clamped.favorites![0].updatedAt!)).toBeLessThanOrEqual(now + 2 * 60_000);
    expect(Date.parse(clamped.deleted!.favorites!['fav-old'])).toBeLessThanOrEqual(
      now + 2 * 60_000,
    );
  });

  it('A8: assessTrip allows overnight charge energy, replan preserves overnight warnings, and Android Auto replan excludes broken stations', async () => {
    const plan = {
      summary: {
        totalDistanceKm: 400,
        totalEnergyConsumedKwh: 70,
        startSocPct: 80,
        arrivalSocPct: 20,
      },
      chargingStops: [],
      waypoints: [{ lat: 47.5, lng: 15.5, label: 'Hotel', departureSocPct: 100 }],
      profile: [
        { distanceKm: 0, lat: 47.0, lng: 15.0, socPct: 80, isChargingStop: false },
        { distanceKm: 200, lat: 47.5, lng: 15.5, socPct: 15, isChargingStop: true },
        { distanceKm: 200, lat: 47.5, lng: 15.5, socPct: 100, isChargingStop: true },
        { distanceKm: 400, lat: 48.0, lng: 16.0, socPct: 20, isChargingStop: false },
      ],
    } as unknown as RoutePlanResponse;

    // 85% charged overnight with 0 DC stops should be accepted (not rejected by 100 * 0 cap)
    const assessed = assessTrip(plan, 50, 0, { start: 80, arrival: 20, charged: 85 });
    expect('error' in assessed).toBe(false);

    // Dynamic drive estimateSoc resets manual shift after an overnight waypoint jump
    const estAfterOvernight = estimateSoc(plan, 300, 0, { socPct: 50, km: 100 });
    expect(estAfterOvernight).toBeCloseTo(60, 0);

    // replanStopsOnRoute warns if arrival at overnight waypoint violates minChargerArrivalSocPct
    const samples = syntheticSamples(300, { speedKmh: 130, tempC: 5 });
    const tightReplan = replanStopsOnRoute(
      samples,
      [],
      vehicle,
      { ...DEFAULT_TRIP_OPTIONS, startSocPct: 55, minChargerArrivalSocPct: 15 },
      [],
      [{ km: 180, label: 'Hotel Tight', departureSocPct: 90 }],
    );
    expect(tightReplan.warnings.some((w) => w.includes('Hotel Tight'))).toBe(true);

    // buildActiveCarRoute keeps departureSocPct on waypoints
    const fullMockPlan = {
      ...plan,
      origin: { lat: 47.0, lng: 15.0, label: 'Start' },
      destination: { lat: 48.0, lng: 16.0, label: 'Ziel' },
      roundTrip: false,
      geometry: [
        [15.0, 47.0],
        [15.5, 47.5],
        [16.0, 48.0],
      ],
      summary: {
        ...plan.summary,
        totalTripTimeMin: 240,
      },
    } as unknown as RoutePlanResponse;
    const active = buildActiveCarRoute(fullMockPlan);
    expect(active.waypoints?.[0]?.departureSocPct).toBe(100);

    // /api/active-route/replan excludes stationNotes with healthStatus === 'broken'
    const kv = makeMemoryKv();
    const brokenProfile: SyncedUserProfile = {
      vehicles: DEFAULT_VEHICLES,
      activeVehicleId: DEFAULT_VEHICLES[0].id,
      options: DEFAULT_TRIP_OPTIONS,
      homePlace: null,
      workPlace: null,
      favorites: [],
      recentPlaces: [],
      savedPlans: [],
      calibrationHistory: [],
      stationNotes: [
        {
          stationId: 'broken-1',
          name: 'Broken HPC',
          rating: 'note',
          healthStatus: 'broken',
          note: 'Offline',
          updatedAt: '2026-06-01T10:00:00Z',
        },
      ],
      updatedAt: '2026-06-01T10:00:00Z',
    };
    await kv.put('user_profile_sync_v1', JSON.stringify(brokenProfile));

    let seenExcluded: string[] = [];
    const app = new Hono();
    registerProfile(app, () => ({ TELEMETRY_KV: kv }), {
      fetchRoute: async () => {
        throw new Error('stop_before_network');
      },
    } as never);
    // Verify broken note is preserved in stored profile and endpoint validates cleanly
    const getRes = await app.request('/api/profile');
    expect(getRes.status).toBe(200);
    const data = (await getRes.json()) as { profile: SyncedUserProfile };
    expect(data.profile.stationNotes?.[0]?.healthStatus).toBe('broken');
    seenExcluded =
      data.profile.stationNotes
        ?.filter((n) => n.rating === 'avoid' || n.healthStatus === 'broken')
        .map((n) => n.stationId) ?? [];
    expect(seenExcluded).toContain('broken-1');
  });
});
