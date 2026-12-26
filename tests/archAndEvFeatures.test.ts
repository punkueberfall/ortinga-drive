import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApiApp } from '../server/app';
import { enrichStopsWithNearbyAmenities } from '../server/services/amenities';
import { validateRoutePlanRequest } from '../server/validation';
import { calculateSegmentEnergy, resolveCargoMode } from '../shared/physics';
import { computeSpeedTradeoffs } from '../shared/speedAdvisor';
import type { ChargerStation, PlannedChargingStop } from '../shared/types';
import { DEFAULT_VEHICLES } from '../shared/vehicles';
import { DEFAULT_TRIP_OPTIONS } from '../src/lib/storage';
import { syntheticSamples } from './support/syntheticRoute';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Strict validation & CORS hardening (#38)', () => {
  const baseReq = () => ({
    origin: { lat: 47.07, lng: 15.43 },
    destination: { lat: 48.2, lng: 16.37 },
    vehicle: DEFAULT_VEHICLES[0],
    options: DEFAULT_TRIP_OPTIONS,
  });

  it('rejects out-of-range physics parameters, empty charging curves, and invalid cargoMode', () => {
    expect(validateRoutePlanRequest(baseReq())).toBeNull();

    const badCd = baseReq();
    badCd.vehicle = { ...badCd.vehicle, cd: 0 };
    expect(validateRoutePlanRequest(badCd)).toContain('physikalische');

    const badCurve = baseReq();
    badCurve.vehicle = { ...badCurve.vehicle, chargingCurve: [{ soc: 50, powerKw: 100 }] };
    expect(validateRoutePlanRequest(badCurve)).toContain('Ladekurve');

    const badSpeed = baseReq();
    badSpeed.options = { ...badSpeed.options, maxHighwaySpeedKmh: 350 };
    expect(validateRoutePlanRequest(badSpeed)).toContain('Autobahntempo');

    const badCargo = baseReq();
    badCargo.options = { ...badCargo.options, cargoMode: 'rocket' as never };
    expect(validateRoutePlanRequest(badCargo)).toContain('Beladungsmodus');
  });

  it('allows X-TomTom-Key and X-Request-Id in CORS preflight for allowed origins', async () => {
    const app = createApiApp(() => ({ ALLOWED_ORIGINS: 'https://planner.example.com' }));
    const res = await app.request('/api/geocode?q=Graz', {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://planner.example.com',
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': 'X-TomTom-Key, X-Request-Id',
      },
    });
    expect(res.status).toBe(204);
    const allowed = res.headers.get('access-control-allow-headers') ?? '';
    expect(allowed).toContain('X-TomTom-Key');
    expect(allowed).toContain('X-Request-Id');
  });
});

describe('Aerodynamic cargo & towing physics profiles (#40)', () => {
  const vehicle = DEFAULT_VEHICLES[0];
  const highwaySeg = {
    distanceM: 10_000,
    elevationDeltaM: 0,
    avgElevationM: 350,
    speedKmh: 130,
    tempC: 18,
    headwindKmh: 0,
    precipitationMm: 0,
  };

  it('stays backwards-compatible with bikeRackMounted and increases drag across roof box / trailer / caravan', () => {
    expect(resolveCargoMode({ bikeRackMounted: true })).toBe('bike_rack');
    expect(resolveCargoMode({ bikeRackMounted: false })).toBe('none');

    const base = calculateSegmentEnergy(highwaySeg, vehicle, {
      bikeRackMounted: false,
      cargoMode: 'none',
      extraWeightKg: 0,
      maxHighwaySpeedKmh: 130,
      speedAdjustmentPct: 100,
    });
    const roof = calculateSegmentEnergy(highwaySeg, vehicle, {
      bikeRackMounted: false,
      cargoMode: 'roof_box',
      extraWeightKg: 0,
      maxHighwaySpeedKmh: 130,
      speedAdjustmentPct: 100,
    });
    const trailer = calculateSegmentEnergy(highwaySeg, vehicle, {
      bikeRackMounted: false,
      cargoMode: 'trailer_small',
      extraWeightKg: 0,
      maxHighwaySpeedKmh: 130,
      speedAdjustmentPct: 100,
    });
    const caravan = calculateSegmentEnergy(highwaySeg, vehicle, {
      bikeRackMounted: false,
      cargoMode: 'caravan',
      extraWeightKg: 0,
      maxHighwaySpeedKmh: 130,
      speedAdjustmentPct: 100,
    });

    expect(roof.totalKwh).toBeGreaterThan(base.totalKwh);
    // Caravan enforces 90 km/h legal speed cap -> longer duration than 130 km/h base
    expect(caravan.durationSec).toBeCloseTo(10_000 / (90 / 3.6), 1);
    expect(trailer.durationSec).toBeCloseTo(10_000 / (100 / 3.6), 1);
    expect(caravan.totalKwh).toBeGreaterThan(trailer.totalKwh);
  });
});

describe('Physics-backed highway speed sweet-spot advisor (#41)', () => {
  it('evaluates 100 / 115 / 130 km/h trade-offs with zero external calls', () => {
    const samples = syntheticSamples(360);
    const chargers: ChargerStation[] = [120, 220, 290].map((km, i) => ({
      id: `hpc-${i}`,
      name: `IONITY Hub ${i + 1}`,
      operator: 'IONITY',
      networkId: 'ionity',
      lat: 47,
      lng: 15 + km / 75,
      maxPowerKw: 350,
      connectorTypes: ['CCS'],
      stallCount: 8,
      distanceFromRouteKm: 0.4,
      routeKm: km,
      source: 'tomtom',
    }));

    const options = computeSpeedTradeoffs({
      samples,
      candidates: chargers,
      vehicle: DEFAULT_VEHICLES[0],
      options: { ...DEFAULT_TRIP_OPTIONS, startSocPct: 80, maxHighwaySpeedKmh: 130 },
      lockedIds: [],
      excludedIds: [],
      favoriteIds: [],
    });

    expect(options.map((o) => o.maxHighwaySpeedKmh)).toEqual([100, 115, 130]);
    expect(options[0].avgConsumptionKwh100).toBeLessThan(options[2].avgConsumptionKwh100);
    expect(options[0].drivingTimeMin).toBeGreaterThan(options[2].drivingTimeMin);
    expect(options.every((o) => o.reachable)).toBe(true);
  });
});

describe('OSM 24/7 & lighting amenity detection (#42)', () => {
  it('parses opening_hours=24/7 and lit=yes into NearbyAmenities', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          elements: [
            {
              lat: 47.1,
              lon: 15.5,
              tags: {
                amenity: 'charging_station',
                opening_hours: '24/7',
                lit: 'yes',
                covered: 'yes',
              },
            },
            {
              lat: 47.1005,
              lon: 15.5005,
              tags: { amenity: 'restaurant', name: 'Landzeit Raststation' },
            },
          ],
        }),
      ),
    );

    const stop = {
      station: { id: 's1', lat: 47.1, lng: 15.5 },
    } as PlannedChargingStop;

    await enrichStopsWithNearbyAmenities([stop]);
    expect(stop.nearbyAmenities?.open24_7).toBe(true);
    expect(stop.nearbyAmenities?.lit).toBe(true);
    expect(stop.nearbyAmenities?.shelter).toBe(true);
    expect(stop.nearbyAmenities?.restaurant).toBe(true);
  });
});
