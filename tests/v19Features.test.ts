import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { estimateTripCostBreakdown, findAlpineDip } from '../shared/journey.js';
import {
  evaluateRouteSegments,
  optimizeChargingStops,
  replanStopsOnRoute,
  type RouteSample,
} from '../shared/optimizer.js';
import type { ChargerStation, RoutePlanResponse } from '../shared/types.js';
import { DEFAULT_VEHICLES } from '../shared/vehicles.js';
import { validateRoutePlanRequest } from '../server/validation.js';
import { TripSummary } from '../src/components/TripSummary.js';
import { buildEffectivePlanRequest } from '../src/lib/planning.js';
import { DEFAULT_TRIP_OPTIONS } from '../src/lib/storage.js';
import { syntheticChargers, syntheticSamples } from './support/syntheticRoute.js';

function makeFlatColdSamples(km: number, tempC: number, stepKm = 5): RouteSample[] {
  const count = Math.floor(km / stepKm) + 1;
  return Array.from({ length: count }, (_, i) => ({
    lat: 47,
    lng: 15 + (i * stepKm) / 76,
    distanceKm: i * stepKm,
    elevationM: 350,
    speedKmh: 110,
    tempC,
    headwindKmh: 0,
    precipitationMm: 0,
  }));
}

function makeBasePlan(overrides: Partial<RoutePlanResponse> = {}): RoutePlanResponse {
  return {
    routingProvider: 'osrm',
    chargerProvider: 'tomtom',
    origin: { lat: 47.07, lng: 15.44, label: 'Graz' },
    destination: { lat: 47.27, lng: 11.4, label: 'Innsbruck' },
    waypoints: [],
    roundTrip: false,
    reroutedThroughChargers: false,
    geometry: [
      [15.44, 47.07],
      [11.4, 47.27],
    ],
    profile: [
      {
        lat: 47.07,
        lng: 15.44,
        distanceKm: 0,
        elevationM: 350,
        socPct: 90,
        speedKmh: 110,
        tempC: 10,
        headwindKmh: 0,
        consumptionKwhPer100: 18,
      },
      {
        lat: 47.27,
        lng: 11.4,
        distanceKm: 150,
        elevationM: 574,
        socPct: 36,
        speedKmh: 110,
        tempC: 10,
        headwindKmh: 0,
        consumptionKwhPer100: 18,
      },
    ],
    chargingStops: [],
    corridorChargers: [],
    summary: {
      totalDistanceKm: 150,
      drivingTimeMin: 95,
      trafficDelayMin: 0,
      chargingTimeMin: 0,
      totalTripTimeMin: 95,
      startSocPct: 90,
      arrivalSocPct: 36,
      avgConsumptionKwh100: 18,
      totalEnergyConsumedKwh: 27,
      totalEnergyChargedKwh: 0,
      estimatedChargingCostEur: 0,
      reachableWithoutCharging: true,
    },
    energyBreakdown: {
      totalKwh: 27,
      aerodynamicKwh: 14,
      rollingKwh: 8,
      elevationNetKwh: 2,
      elevationClimbKwh: 3,
      regenRecoveredKwh: 1,
      hvacAndAuxKwh: 3,
      windImpactKwh: 0,
    },
    weather: {
      source: 'manual',
      avgTempC: 10,
      minTempC: 8,
      maxTempC: 12,
      avgHeadwindKmh: 0,
      maxWindKmh: 5,
      precipitationMm: 0,
    },
    warnings: [],
    computedAt: '2026-12-26T10:00:00.000Z',
    ...overrides,
  };
}

describe('v1.9 Everyday EV Intelligence', () => {
  const id3Lfp = DEFAULT_VEHICLES[0]; // VW ID.3 Neo Life (50 kWh LFP)

  describe('1. Wallbox / Garage Preheated Departure (preheatedAtDeparture)', () => {
    it('reduces first-25-km HVAC energy by 45% in cold weather (< 10 °C) and subtracts from totalKwh', () => {
      const coldSamples = makeFlatColdSamples(50, -4, 5);
      const baseOpts = { ...DEFAULT_TRIP_OPTIONS, preheatedAtDeparture: false };
      const warmOpts = { ...DEFAULT_TRIP_OPTIONS, preheatedAtDeparture: true };

      const coldEval = evaluateRouteSegments(coldSamples, id3Lfp, baseOpts);
      const warmEval = evaluateRouteSegments(coldSamples, id3Lfp, warmOpts);

      // First 25 km (samples at 5..25 km = 5 segments out of 10) save 45% HVAC each
      const coldFirst25 = coldEval.evaluated[5].cumEnergyKwh;
      const warmFirst25 = warmEval.evaluated[5].cumEnergyKwh;
      const hvacSaved = coldEval.breakdown.hvacAndAuxKwh - warmEval.breakdown.hvacAndAuxKwh;

      expect(hvacSaved).toBeGreaterThan(0.2);
      expect(coldFirst25 - warmFirst25).toBeCloseTo(hvacSaved, 5);
      expect(coldEval.breakdown.totalKwh - warmEval.breakdown.totalKwh).toBeCloseTo(hvacSaved, 5);

      // Segments beyond 25 km should have identical energy
      const coldAfter25 = coldEval.evaluated[10].cumEnergyKwh - coldFirst25;
      const warmAfter25 = warmEval.evaluated[10].cumEnergyKwh - warmFirst25;
      expect(warmAfter25).toBeCloseTo(coldAfter25, 6);

      // At >= 10 °C, preheatedAtDeparture does not alter HVAC draw
      const mildSamples = makeFlatColdSamples(40, 12, 5);
      expect(evaluateRouteSegments(mildSamples, id3Lfp, warmOpts).breakdown.totalKwh).toBeCloseTo(
        evaluateRouteSegments(mildSamples, id3Lfp, baseOpts).breakdown.totalKwh,
        6,
      );
    });

    it('treats starting battery temp as >= 16 °C on Leg 0 for preconditioning and DC charge speed unless liveBatteryTempC is set', () => {
      const coldRoute = makeFlatColdSamples(280, -3, 5);
      const chargers: ChargerStation[] = [
        {
          id: 'ionity-140',
          name: 'IONITY Km 140',
          operator: 'IONITY',
          networkId: 'ionity',
          lat: 47,
          lng: 16.8,
          maxPowerKw: 350,
          connectorTypes: ['CCS'],
          stallCount: 6,
          distanceFromRouteKm: 0.2,
          routeKm: 140,
          source: 'tomtom',
        },
      ];
      const optsCold = {
        ...DEFAULT_TRIP_OPTIONS,
        startSocPct: 80,
        minDestinationSocPct: 15,
        minChargerArrivalSocPct: 10,
        allowSpeedAdjustment: false,
        preheatedAtDeparture: false,
      };
      const optsPreheated = { ...optsCold, preheatedAtDeparture: true };

      const coldPlan = optimizeChargingStops(coldRoute, chargers, id3Lfp, optsCold);
      const warmPlan = optimizeChargingStops(coldRoute, chargers, id3Lfp, optsPreheated);

      expect(coldPlan.chargingStops).toHaveLength(1);
      expect(warmPlan.chargingStops).toHaveLength(1);
      expect(coldPlan.chargingStops[0].preconditioningEnergyKwh ?? 0).toBeGreaterThan(0);
      expect(warmPlan.chargingStops[0].preconditioningEnergyKwh).toBeUndefined();
      expect(warmPlan.chargingStops[0].coldBatteryWarning).toBeUndefined();
      expect(warmPlan.chargingStops[0].chargeTimeMin).toBeLessThan(
        coldPlan.chargingStops[0].chargeTimeMin,
      );

      // replanStopsOnRoute also honors preheatedAtDeparture on Leg 0
      const replannedWarm = replanStopsOnRoute(
        coldRoute,
        warmPlan.chargingStops,
        id3Lfp,
        optsPreheated,
        [140],
      );
      expect(replannedWarm.chargingStops[0].preconditioningEnergyKwh).toBeUndefined();

      // Explicit liveBatteryTempC overrides preheatedAtDeparture
      const withLiveColdTemp = optimizeChargingStops(coldRoute, chargers, id3Lfp, {
        ...optsPreheated,
        liveBatteryTempC: -3,
      });
      expect(withLiveColdTemp.chargingStops[0].preconditioningEnergyKwh ?? 0).toBeGreaterThan(0);

      // Leg 1 after an overnight waypoint reset uses ambient temperature, not preheated departure
      const twoDayRoute = makeFlatColdSamples(360, -3, 5);
      const twoDayChargers: ChargerStation[] = [
        { ...chargers[0], id: 'chg-270', routeKm: 270, lng: 18.5 },
      ];
      const twoDayPlan = optimizeChargingStops(
        twoDayRoute,
        twoDayChargers,
        id3Lfp,
        optsPreheated,
        [],
        [],
        [],
        [{ km: 150, label: 'Hotel', departureSocPct: 80 }],
      );
      expect(twoDayPlan.chargingStops).toHaveLength(1);
      expect(twoDayPlan.chargingStops[0].preconditioningEnergyKwh ?? 0).toBeGreaterThan(0);
    });
  });

  describe('2. Alpine Pass / Lowest SoC Dip Indicator (findAlpineDip)', () => {
    const pt = (
      distanceKm: number,
      elevationM: number,
      socPct: number,
      isChargingStop = false,
    ): RoutePlanResponse['profile'][number] => ({
      lat: 47,
      lng: 13 + distanceKm / 100,
      distanceKm,
      elevationM,
      socPct,
      speedKmh: 90,
      tempC: 8,
      headwindKmh: 0,
      consumptionKwhPer100: 18,
      isChargingStop,
    });

    it('detects the lowest SoC pass dip when followed by >= 250 m descent and >= +3% regen recovery', () => {
      const profile = [
        pt(0, 400, 85),
        pt(100, 850, 42),
        pt(184, 1370, 11),
        pt(195, 950, 14),
        pt(205, 620, 17),
        pt(230, 580, 12),
      ];

      expect(findAlpineDip(profile)).toEqual({
        distanceKm: 184,
        elevationM: 1370,
        socPct: 11,
        regenGainAfterPct: 6,
        recoveredAtKm: 205,
      });
    });

    it('returns null when elevation drop is < 250 m or regen gain is < 3% or interrupted by charging stop', () => {
      // Elevation drop only 200 m
      expect(findAlpineDip([pt(0, 400, 70), pt(100, 800, 20), pt(120, 600, 25)])).toBeNull();

      // Regen gain only +2%
      expect(findAlpineDip([pt(0, 400, 70), pt(100, 1200, 20), pt(120, 500, 22)])).toBeNull();

      // Charging stop right after crest must NOT count charger SoC jump as downhill regen
      expect(
        findAlpineDip([
          pt(0, 400, 70),
          pt(100, 1400, 12),
          pt(105, 1350, 12, true),
          pt(105, 1350, 80, true),
          pt(130, 600, 76),
        ]),
      ).toBeNull();
    });
  });

  describe('3. "Charge Longer Here" Per-Stop Target Override (lockedChargerTargets)', () => {
    it('forces Stop #1 to 100% (overriding maxChargeTargetSocPct) and eliminates Stop #2', () => {
      const samples = syntheticSamples(330, { speedKmh: 110, tempC: 14 });
      const chargers = syntheticChargers(330, 120, 150); // chg-120 and chg-240
      const options = {
        ...DEFAULT_TRIP_OPTIONS,
        startSocPct: 80,
        minChargerArrivalSocPct: 12,
        minDestinationSocPct: 15,
        maxChargeTargetSocPct: 80,
        chargeStopStrategy: 'optimal' as const,
        allowSpeedAdjustment: false,
      };

      const autoPlan = optimizeChargingStops(samples, chargers, id3Lfp, options);
      expect(autoPlan.chargingStops.length).toBe(2);

      const firstId = autoPlan.chargingStops[0].station.id;
      const extendedPlan = optimizeChargingStops(
        samples,
        chargers,
        id3Lfp,
        options,
        [],
        [],
        [],
        [],
        { [firstId]: 100 },
      );

      expect(extendedPlan.chargingStops).toHaveLength(1);
      expect(extendedPlan.chargingStops[0].station.id).toBe(firstId);
      expect(extendedPlan.chargingStops[0].departureSocPct).toBe(100);
      expect(extendedPlan.arrivalSocPct).toBeGreaterThanOrEqual(options.minDestinationSocPct);

      // replanStopsOnRoute preserves the forced 90% target too
      const replanned = replanStopsOnRoute(
        samples,
        extendedPlan.chargingStops.map((s) => ({ ...s, departureSocPct: 75 })),
        id3Lfp,
        options,
        [120],
        [],
        { [firstId]: 90 },
      );
      expect(replanned.chargingStops[0].departureSocPct).toBeGreaterThanOrEqual(90);
    });

    it('validates lockedChargerTargets strictly and propagates them in buildEffectivePlanRequest', () => {
      const baseReq = {
        origin: { lat: 47.07, lng: 15.43 },
        destination: { lat: 48.2, lng: 16.37 },
        vehicle: id3Lfp,
        options: DEFAULT_TRIP_OPTIONS,
      };

      expect(
        validateRoutePlanRequest({
          ...baseReq,
          lockedChargerTargets: { 'chg-1': 90, 'chg-2': 100 },
        }),
      ).toBeNull();

      expect(
        validateRoutePlanRequest({
          ...baseReq,
          lockedChargerTargets: { 'chg-1': 19 },
        }),
      ).toBe('Ungültige Ladeziele für fixierte Ladestopps (20–100 %).');

      expect(
        validateRoutePlanRequest({
          ...baseReq,
          lockedChargerTargets: { 'chg-1': 105 },
        }),
      ).toBe('Ungültige Ladeziele für fixierte Ladestopps (20–100 %).');

      expect(
        validateRoutePlanRequest({
          ...baseReq,
          lockedChargerTargets: ['chg-1'] as unknown as Record<string, number>,
        }),
      ).toBe('Ungültige Ladeziele für fixierte Ladestopps (20–100 %).');

      const tooMany = Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`chg-${i}`, 90]));
      expect(
        validateRoutePlanRequest({
          ...baseReq,
          lockedChargerTargets: tooMany,
        }),
      ).toBe('Ungültige Ladeziele für fixierte Ladestopps (20–100 %).');

      const built = buildEffectivePlanRequest({
        origin: { label: 'Graz', lat: 47.07, lng: 15.44 },
        destination: { label: 'Wien', lat: 48.2, lng: 16.37 },
        waypoints: [],
        vehicle: id3Lfp,
        options: DEFAULT_TRIP_OPTIONS,
        calibrationHistory: [],
        stationNotes: [],
        lockedChargerIds: [],
        lockedChargerTargets: { 'chg-1': 90, 'chg-excluded': 100 },
        excludedChargerIds: ['chg-excluded'],
      });
      expect(built.payload?.lockedChargerTargets).toEqual({ 'chg-1': 90 });
      expect(built.payload?.lockedChargerIds).toEqual(['chg-1']);
    });
  });

  describe('4. Total Trip Cost Breakdown (estimateTripCostBreakdown & validation)', () => {
    it('computes home AC start-battery cost, DC cost, and section tolls accurately', () => {
      const zeroStopPlan = makeBasePlan();
      const zeroCost = estimateTripCostBreakdown(zeroStopPlan, 50, 0.22);
      expect(zeroCost).toEqual({
        homeKwh: 27,
        homeCostEur: 5.94,
        dcCostEur: 0,
        estimatedTollsEur: 0,
        totalCostEur: 5.94,
      });

      const holidayPlan = makeBasePlan({
        summary: {
          ...zeroStopPlan.summary,
          totalEnergyConsumedKwh: 75,
          totalEnergyChargedKwh: 45,
          estimatedChargingCostEur: 22.05,
        },
        tollAdvisories: [
          {
            id: 'at-a10-tauern',
            country: 'AT',
            label: 'A10 Tauern-/Katschbergtunnel',
            detail: 'Digitale Streckenmaut ASFINAG (ca. 14,50 €) auf der Tauernautobahn.',
            kind: 'section-toll',
          },
          {
            id: 'at-a11-karawanken',
            country: 'AT',
            label: 'A11 Karawankentunnel',
            detail: 'Streckenmaut (ca. 8,80 €) am Grenzübergang AT ↔ Slowenien.',
            kind: 'section-toll',
          },
          {
            id: 'at-vignette',
            country: 'AT',
            label: 'AT Vignette',
            detail: 'Österreichische Autobahn-Vignette erforderlich.',
            kind: 'vignette',
          },
        ],
      });

      const holidayCost = estimateTripCostBreakdown(holidayPlan, 50, 0.08);
      // homeKwh = 75 - 45 = 30 kWh * 0.08 = 2.40 €; dc = 22.05 €; tolls = 14.50 + 8.80 = 23.30 €
      expect(holidayCost).toEqual({
        homeKwh: 30,
        homeCostEur: 2.4,
        dcCostEur: 22.05,
        estimatedTollsEur: 23.3,
        totalCostEur: 47.75,
      });
    });

    it('validates homeElectricityPriceEurPerKwh within [0, 2.0]', () => {
      const baseReq = {
        origin: { lat: 47.07, lng: 15.43 },
        destination: { lat: 48.2, lng: 16.37 },
        vehicle: id3Lfp,
      };
      expect(
        validateRoutePlanRequest({
          ...baseReq,
          options: { ...DEFAULT_TRIP_OPTIONS, homeElectricityPriceEurPerKwh: 0 },
        }),
      ).toBeNull();
      expect(
        validateRoutePlanRequest({
          ...baseReq,
          options: { ...DEFAULT_TRIP_OPTIONS, homeElectricityPriceEurPerKwh: 2 },
        }),
      ).toBeNull();
      expect(
        validateRoutePlanRequest({
          ...baseReq,
          options: { ...DEFAULT_TRIP_OPTIONS, homeElectricityPriceEurPerKwh: -0.05 },
        }),
      ).toBe('Ungültiger Heimstrom-Preis (0–2 €/kWh).');
      expect(
        validateRoutePlanRequest({
          ...baseReq,
          options: { ...DEFAULT_TRIP_OPTIONS, homeElectricityPriceEurPerKwh: 2.5 },
        }),
      ).toBe('Ungültiger Heimstrom-Preis (0–2 €/kWh).');
    });

    it('renders Alpine Dip banner, 0-stop cost pill, and 90%/100% stop buttons in TripSummary', () => {
      const plan = makeBasePlan({
        profile: [
          {
            lat: 47.07,
            lng: 15.44,
            distanceKm: 0,
            elevationM: 400,
            socPct: 90,
            speedKmh: 100,
            tempC: 8,
            headwindKmh: 0,
            consumptionKwhPer100: 18,
          },
          {
            lat: 47.15,
            lng: 13.5,
            distanceKm: 184,
            elevationM: 1370,
            socPct: 11,
            speedKmh: 90,
            tempC: 4,
            headwindKmh: 0,
            consumptionKwhPer100: 24,
          },
          {
            lat: 47.2,
            lng: 13.1,
            distanceKm: 205,
            elevationM: 650,
            socPct: 17,
            speedKmh: 90,
            tempC: 8,
            headwindKmh: 0,
            consumptionKwhPer100: -12,
          },
        ],
        chargingStops: [
          {
            station: {
              id: 'chg-1',
              name: 'IONITY Tauern',
              operator: 'IONITY',
              networkId: 'ionity',
              lat: 47.1,
              lng: 14.0,
              maxPowerKw: 350,
              connectorTypes: ['CCS'],
              distanceFromRouteKm: 0.2,
              routeKm: 95,
              source: 'tomtom',
            },
            arrivalSocPct: 22,
            departureSocPct: 80,
            energyAddedKwh: 29,
            chargeTimeMin: 18,
            overheadTimeMin: 3,
            avgChargePowerKw: 105,
            peakChargePowerKw: 145,
            distanceFromStartKm: 95,
            detourKm: 0.4,
            estimatedCostEur: 14.21,
            priceEurPerKwh: 0.49,
            alternatives: [],
          },
        ],
      });

      const html = renderToStaticMarkup(
        createElement(TripSummary, {
          plan,
          status: 'ready',
          outdated: false,
          minChargerSoc: 12,
          currentCalibrationPct: 0,
          reading: null,
          capacity: 50,
          reviewTrip: false,
          destinationReserve: 15,
          homeElectricityPriceEurPerKwh: 0.22,
          lockedChargerTargets: { 'chg-1': 90 },
          onAdjust: vi.fn(),
          onRetry: vi.fn(),
          onSwapCharger: vi.fn(),
          onExcludeCharger: vi.fn(),
          onSetStopTarget: vi.fn(),
        }),
      );

      expect(html).toContain('Pass-Tiefpunkt bei km 184');
      expect(html).toContain('Rekuperation bergab');
      expect(html).toContain('Auf 90 %');
      expect(html).toContain('Voll (100 %)');
      expect(html).toContain('Auto');

      // 0-stop trip still displays cost pill when homeCostEur > 0.1
      const zeroStopHtml = renderToStaticMarkup(
        createElement(TripSummary, {
          plan: makeBasePlan(),
          status: 'ready',
          outdated: false,
          minChargerSoc: 12,
          currentCalibrationPct: 0,
          reading: null,
          capacity: 50,
          reviewTrip: false,
          destinationReserve: 15,
          homeElectricityPriceEurPerKwh: 0.22,
          onAdjust: vi.fn(),
          onRetry: vi.fn(),
          onSwapCharger: vi.fn(),
          onExcludeCharger: vi.fn(),
        }),
      );
      expect(zeroStopHtml).toContain('5,94 €');
    });
  });
});
