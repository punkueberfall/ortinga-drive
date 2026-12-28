import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RouteComparison } from '../src/components/RouteComparison';
import { TripSummary } from '../src/components/TripSummary';
import { setLanguage } from '../src/lib/i18n';
import {
  describeAlternativeBadge,
  describeReachability,
  evaluateSpeedComparison,
  formatGapIntervalKm,
  isProvisionalPlan,
  resolveDiagnosticGapLabel,
} from '../src/lib/reachabilityMessage';
import { DEFAULT_TRIP_OPTIONS } from '../src/lib/storage';
import { routeStatus } from '../shared/journey';
import { computeSpeedTradeoffs } from '../shared/speedAdvisor';
import type {
  RoutePlanDiagnostics,
  RoutePlanResponse,
  RouteStatus,
  SpeedTradeoffOption,
} from '../shared/types';
import { DEFAULT_VEHICLES } from '../shared/vehicles';
import { syntheticChargers, syntheticSamples } from './support/syntheticRoute';

afterEach(() => {
  setLanguage('de');
});

function makeBasePlan(overrides: Partial<RoutePlanResponse> = {}): RoutePlanResponse {
  return {
    routingProvider: 'osrm',
    chargerProvider: 'tomtom',
    origin: { lat: 47.0707, lng: 15.4395, label: 'Graz' },
    destination: { lat: 53.5511, lng: 9.9937, label: 'Hamburg' },
    waypoints: [],
    roundTrip: false,
    reroutedThroughChargers: false,
    geometry: [
      [15.4395, 47.0707],
      [9.9937, 53.5511],
    ],
    profile: [
      {
        lat: 47.0707,
        lng: 15.4395,
        distanceKm: 0,
        elevationM: 350,
        socPct: 85,
        speedKmh: 120,
        tempC: 12,
        headwindKmh: 0,
        consumptionKwhPer100: 19,
      },
      {
        lat: 50.0,
        lng: 12.0,
        distanceKm: 420,
        elevationM: 410,
        socPct: 12,
        speedKmh: 120,
        tempC: 11,
        headwindKmh: 2,
        consumptionKwhPer100: 19.5,
      },
      {
        lat: 53.5511,
        lng: 9.9937,
        distanceKm: 610,
        elevationM: 80,
        socPct: -22,
        speedKmh: 120,
        tempC: 10,
        headwindKmh: 3,
        consumptionKwhPer100: 19.2,
      },
    ],
    chargingStops: [],
    corridorChargers: [],
    summary: {
      totalDistanceKm: 610,
      drivingTimeMin: 335,
      trafficDelayMin: 0,
      chargingTimeMin: 0,
      totalTripTimeMin: 335,
      startSocPct: 85,
      arrivalSocPct: -22,
      avgConsumptionKwh100: 19.2,
      totalEnergyConsumedKwh: 117.1,
      totalEnergyChargedKwh: 0,
      estimatedChargingCostEur: 0,
      reachableWithoutCharging: false,
    },
    energyBreakdown: {
      totalKwh: 117.1,
      aerodynamicKwh: 68.1,
      rollingKwh: 32,
      elevationNetKwh: -1,
      elevationClimbKwh: 9,
      regenRecoveredKwh: 10,
      hvacAndAuxKwh: 9,
      windImpactKwh: 0,
    },
    weather: {
      source: 'manual',
      avgTempC: 11,
      minTempC: 10,
      maxTempC: 12,
      avgHeadwindKmh: 2,
      maxWindKmh: 8,
      precipitationMm: 0,
    },
    warnings: [],
    computedAt: '2026-12-28T10:00:00.000Z',
    ...overrides,
  };
}

function renderSummary(plan: RoutePlanResponse, status: RouteStatus) {
  return renderToStaticMarkup(
    createElement(TripSummary, {
      plan,
      status,
      outdated: false,
      minChargerSoc: 10,
      destinationReserve: 15,
      currentCalibrationPct: 0,
      reading: null,
      capacity: 58,
      reviewTrip: false,
      maxHighwaySpeedKmh: 130,
      onAdjust: vi.fn(),
      onRetry: vi.fn(),
      onSwapCharger: vi.fn(),
      onExcludeCharger: vi.fn(),
      onSelectSpeed: vi.fn(),
      onSelectAlternative: vi.fn(),
      onStartLiveDrive: vi.fn(),
      onSendToCar: async () => ({
        status: 'stored_in_kv' as const,
        sentAt: '2026-12-28T10:00:00.000Z',
      }),
    }),
  );
}

describe('Issue #155: gap interval formatting & provisional detection', () => {
  it('formats rounded gap intervals cleanly and handles edge cases', () => {
    expect(formatGapIntervalKm({ startKm: 420.2, endKm: 609.8 })).toBe('km 420–610');
    expect(formatGapIntervalKm({ startKm: 0, endKm: 450 })).toBe('km 0–450');
    expect(formatGapIntervalKm({ startKm: 250.4, endKm: 250.1 })).toBe('km 250');
    expect(formatGapIntervalKm({ startKm: NaN, endKm: 300 })).toBeNull();
    expect(formatGapIntervalKm(undefined)).toBeNull();

    expect(
      resolveDiagnosticGapLabel({
        uncoveredIntervalsKm: [{ startKm: 199.6, endKm: 480.4 }],
      }),
    ).toBe('km 200–480');
    expect(
      resolveDiagnosticGapLabel({
        gapIntervalKm: { startKm: 420, endKm: 610 },
        uncoveredIntervalsKm: [{ startKm: 200, endKm: 480 }],
      }),
    ).toBe('km 420–610');
  });

  it('marks unreachable, incomplete, and incomplete-charger-data plans as provisional', () => {
    const base = makeBasePlan();
    expect(isProvisionalPlan(base, 'unreachable')).toBe(true);
    expect(isProvisionalPlan(base, 'incomplete')).toBe(true);

    const readyComplete = makeBasePlan({
      summary: { ...base.summary, arrivalSocPct: 24 },
    });
    expect(isProvisionalPlan(readyComplete, 'ready')).toBe(false);
    expect(isProvisionalPlan(readyComplete, 'reserve')).toBe(false);

    const readyWithPartialChargers = makeBasePlan({
      summary: { ...base.summary, arrivalSocPct: 24, reachableWithoutCharging: false },
      diagnostics: { incompleteChargerData: true },
    });
    expect(isProvisionalPlan(readyWithPartialChargers, 'ready')).toBe(true);
    expect(isProvisionalPlan(readyWithPartialChargers, 'reserve')).toBe(true);

    const shortDirectTrip = makeBasePlan({
      summary: { ...base.summary, arrivalSocPct: 72, reachableWithoutCharging: true },
      diagnostics: { incompleteChargerData: true },
    });
    expect(isProvisionalPlan(shortDirectTrip, 'ready')).toBe(false);
  });
});

describe('Issue #155: describeReachability across all 4 reasons + legacy in DE & EN', () => {
  it('1. distinguishes incomplete_charger_data with gap interval and Retry Search CTA', () => {
    const plan = makeBasePlan({
      diagnostics: {
        reason: 'incomplete_charger_data',
        incompleteChargerData: true,
        gapIntervalKm: { startKm: 420, endKm: 610 },
        uncoveredIntervalsKm: [{ startKm: 430, endKm: 590 }],
      },
    });

    const de = describeReachability(plan, 'unreachable', { lang: 'de' })!;
    expect(de.kind).toBe('incomplete_charger_data');
    expect(de.tone).toBe('amber');
    expect(de.title).toBe('Ladedaten unvollständig');
    expect(de.guidance).toContain('km 420–610');
    expect(de.guidance).toContain('möglicherweise machbar');
    expect(de.primaryAction).toBe('retry');
    expect(de.primaryActionLabel).toBe('Ladesuche wiederholen');
    expect(de.provisional).toBe(true);
    expect(de.canStart).toBe(false);

    const en = describeReachability(plan, 'unreachable', { lang: 'en' })!;
    expect(en.title).toBe('Incomplete charger data');
    expect(en.guidance).toContain('km 420–610');
    expect(en.guidance).toContain('may still be feasible');
    expect(en.primaryAction).toBe('retry');
    expect(en.primaryActionLabel).toBe('Retry charger search');
    expect(en.provisional).toBe(true);
    expect(en.canStart).toBe(false);
  });

  it('2. distinguishes excluded_or_filtered_stations with singular & plural station counts', () => {
    const singlePlan = makeBasePlan({
      diagnostics: {
        reason: 'excluded_or_filtered_stations',
        gapIntervalKm: { startKm: 180, endKm: 390 },
        filteredOutCount: 1,
      },
    });
    const pluralPlan = makeBasePlan({
      diagnostics: {
        reason: 'excluded_or_filtered_stations',
        gapIntervalKm: { startKm: 420, endKm: 610 },
        filteredOutCount: 3,
      },
    });

    const deSingle = describeReachability(singlePlan, 'unreachable', { lang: 'de' })!;
    expect(deSingle.kind).toBe('excluded_or_filtered_stations');
    expect(deSingle.title).toBe('Ladestationen durch Filter ausgeschlossen');
    expect(deSingle.guidance).toContain('km 180–390');
    expect(deSingle.guidance).toContain('wurde 1 vorhandene Ladestation');
    expect(deSingle.primaryAction).toBe('filters');
    expect(deSingle.primaryActionLabel).toBe('Ladefilter ändern');
    expect(deSingle.canStart).toBe(false);

    const dePlural = describeReachability(pluralPlan, 'unreachable', { lang: 'de' })!;
    expect(dePlural.guidance).toContain('km 420–610');
    expect(dePlural.guidance).toContain('wurden 3 vorhandene Ladestationen');

    const enPlural = describeReachability(pluralPlan, 'unreachable', { lang: 'en' })!;
    expect(enPlural.title).toBe('Chargers excluded by filters');
    expect(enPlural.guidance).toContain('km 420–610');
    expect(enPlural.guidance).toContain('3 available charging stations were');
    expect(enPlural.primaryActionLabel).toBe('Change charger filters');
    expect(enPlural.canStart).toBe(false);
  });

  it('3. distinguishes no_chargers_found when providers responded completely with zero stations', () => {
    const plan = makeBasePlan({
      chargerProvider: 'none',
      diagnostics: {
        reason: 'no_chargers_found',
        gapIntervalKm: { startKm: 0, endKm: 610 },
      },
    });

    const de = describeReachability(plan, 'unreachable', { lang: 'de' })!;
    expect(de.kind).toBe('no_chargers_found');
    expect(de.title).toBe('Keine Schnelllader entlang der Route');
    expect(de.guidance).toContain('km 0–610');
    expect(de.primaryAction).toBe('retry');
    expect(de.provisional).toBe(true);
    expect(de.canStart).toBe(false);

    const en = describeReachability(plan, 'unreachable', { lang: 'en' })!;
    expect(en.title).toBe('No fast chargers found along route');
    expect(en.guidance).toContain('km 0–610');
    expect(en.primaryActionLabel).toBe('Retry charger search');
  });

  it('4. distinguishes infeasible_leg under current speed/SoC/reserve assumptions', () => {
    const plan = makeBasePlan({
      diagnostics: {
        reason: 'infeasible_leg',
        gapIntervalKm: { startKm: 280, endKm: 610 },
      },
    });

    const de = describeReachability(plan, 'unreachable', { lang: 'de' })!;
    expect(de.kind).toBe('infeasible_leg');
    expect(de.title).toBe('Etappe mit aktuellen Vorgaben nicht schaffbar');
    expect(de.guidance).toContain('km 280–610');
    expect(de.guidance).toContain('vollständiger Ladedaten');
    expect(de.guidance).toContain('Autobahntempo');
    expect(de.primaryAction).toBe('filters');
    expect(de.provisional).toBe(true);
    expect(de.canStart).toBe(false);

    const en = describeReachability(plan, 'unreachable', { lang: 'en' })!;
    expect(en.title).toBe('Leg infeasible under current settings');
    expect(en.guidance).toContain('km 280–610');
    expect(en.guidance).toContain('complete charger data');
    expect(en.guidance).toContain('Lower highway speed');
    expect(en.canStart).toBe(false);
  });

  it('5. handles legacy responses without diagnostics gracefully', () => {
    const legacyWithProvider = makeBasePlan({
      chargerProvider: 'overpass',
      diagnostics: undefined,
    });
    const deLegacy = describeReachability(legacyWithProvider, 'unreachable', { lang: 'de' })!;
    expect(deLegacy.kind).toBe('legacy_unreachable');
    expect(deLegacy.title).toBe('Ziel nicht erreichbar');
    expect(deLegacy.provisional).toBe(true);
    expect(deLegacy.canStart).toBe(false);

    const enLegacy = describeReachability(legacyWithProvider, 'unreachable', { lang: 'en' })!;
    expect(enLegacy.title).toBe('Destination unreachable');

    const legacyNoChargers = makeBasePlan({
      chargerProvider: 'none',
      chargingStops: [],
      diagnostics: undefined,
    });
    const deNoChargers = describeReachability(legacyNoChargers, 'unreachable', { lang: 'de' })!;
    expect(deNoChargers.kind).toBe('legacy_missing_chargers');
    expect(deNoChargers.title).toBe('Ladestopp erforderlich');
    expect(deNoChargers.primaryAction).toBe('retry');
    expect(deNoChargers.canStart).toBe(false);
  });
});

describe('Issue #155: speed comparisons & TripSummary / RouteComparison rendering', () => {
  it('prevents computeSpeedTradeoffs and evaluateSpeedComparison from claiming incomplete-data plans are safe or unreachable', () => {
    const samples = syntheticSamples(420, { speedKmh: 130 });
    const partialChargers = syntheticChargers(420, 180);

    const completeSpeeds = computeSpeedTradeoffs({
      samples,
      candidates: partialChargers,
      vehicle: DEFAULT_VEHICLES[0],
      options: { ...DEFAULT_TRIP_OPTIONS, startSocPct: 85, maxHighwaySpeedKmh: 130 },
      lockedIds: [],
      excludedIds: [],
      favoriteIds: [],
      incompleteChargerData: false,
    });
    expect(completeSpeeds.some((s) => s.status === 'ready' && s.reachable)).toBe(true);

    const incompleteSpeeds = computeSpeedTradeoffs({
      samples,
      candidates: partialChargers,
      vehicle: DEFAULT_VEHICLES[0],
      options: { ...DEFAULT_TRIP_OPTIONS, startSocPct: 85, maxHighwaySpeedKmh: 130 },
      lockedIds: [],
      excludedIds: [],
      favoriteIds: [],
      incompleteChargerData: true,
    });
    expect(incompleteSpeeds.every((s) => s.status === 'incomplete' && !s.reachable)).toBe(true);

    // Even if a stored/mocked speedOptions array still carried 'ready' (with stops) or 'unreachable',
    // evaluateSpeedComparison suppresses 'Top'/'Best' and 'Unreachable' when charger data is incomplete.
    const rawMockOptions: SpeedTradeoffOption[] = [
      {
        maxHighwaySpeedKmh: 100,
        drivingTimeMin: 360,
        chargingTimeMin: 35,
        totalTripTimeMin: 395,
        stopCount: 1,
        estimatedChargingCostEur: 18,
        avgConsumptionKwh100: 16.5,
        arrivalSocPct: 22,
        status: 'ready',
        reachable: true,
      },
      {
        maxHighwaySpeedKmh: 130,
        drivingTimeMin: 300,
        chargingTimeMin: 0,
        totalTripTimeMin: 300,
        stopCount: 0,
        estimatedChargingCostEur: 0,
        avgConsumptionKwh100: 21.4,
        arrivalSocPct: -18,
        status: 'unreachable',
        reachable: false,
      },
    ];
    const viewDe = evaluateSpeedComparison(
      rawMockOptions,
      { diagnostics: { reason: 'incomplete_charger_data', incompleteChargerData: true } },
      'de',
    );
    expect(viewDe.hasReadyOption).toBe(false);
    expect(viewDe.items.every((i) => !i.isFastest && !i.selectable && i.provisional)).toBe(true);
    expect(viewDe.items.map((i) => i.statusLabel)).toEqual([
      'Ladedaten fehlen',
      'Ladedaten fehlen',
    ]);
    expect(viewDe.footerMessage).toContain('Ladedaten sind unvollständig');

    const viewEn = evaluateSpeedComparison(
      rawMockOptions,
      { diagnostics: { reason: 'incomplete_charger_data', incompleteChargerData: true } },
      'en',
    );
    expect(viewEn.items.map((i) => i.statusLabel)).toEqual(['Incomplete data', 'Incomplete data']);
    expect(viewEn.footerMessage).toContain('charger data is incomplete');
  });

  it.each([
    {
      reason: 'incomplete_charger_data' as const,
      diagnostics: {
        reason: 'incomplete_charger_data' as const,
        incompleteChargerData: true,
        gapIntervalKm: { startKm: 420, endKm: 610 },
      },
      expectedDe: 'Ladedaten unvollständig',
      expectedEn: 'Incomplete charger data',
    },
    {
      reason: 'excluded_or_filtered_stations' as const,
      diagnostics: {
        reason: 'excluded_or_filtered_stations' as const,
        gapIntervalKm: { startKm: 420, endKm: 610 },
        filteredOutCount: 2,
      },
      expectedDe: 'Ladestationen durch Filter ausgeschlossen',
      expectedEn: 'Chargers excluded by filters',
    },
    {
      reason: 'no_chargers_found' as const,
      diagnostics: {
        reason: 'no_chargers_found' as const,
        gapIntervalKm: { startKm: 0, endKm: 610 },
      },
      expectedDe: 'Keine Schnelllader entlang der Route',
      expectedEn: 'No fast chargers found along route',
    },
    {
      reason: 'infeasible_leg' as const,
      diagnostics: {
        reason: 'infeasible_leg' as const,
        gapIntervalKm: { startKm: 420, endKm: 610 },
      },
      expectedDe: 'Etappe mit aktuellen Vorgaben nicht schaffbar',
      expectedEn: 'Leg infeasible under current settings',
    },
    {
      reason: 'legacy_undefined' as const,
      diagnostics: undefined as RoutePlanDiagnostics | undefined,
      expectedDe: 'Ziel nicht erreichbar',
      expectedEn: 'Destination unreachable',
    },
  ])(
    'renders TripSummary for $reason with provisional markers and NO departure CTAs and resolves EN via i18n store',
    ({ diagnostics, expectedDe, expectedEn }) => {
      const plan = makeBasePlan({ diagnostics });
      expect(routeStatus(plan, DEFAULT_TRIP_OPTIONS)).toBe('unreachable');

      setLanguage('de');
      const htmlDe = renderSummary(plan, 'unreachable');
      expect(htmlDe).toContain(expectedDe);
      expect(htmlDe).toContain('Vorläufig');
      expect(htmlDe).not.toContain('Fahrt starten');
      expect(htmlDe).not.toContain('An Auto');

      // Verify store-backed default language pickup in pure helpers without explicit lang param
      setLanguage('en');
      const enPresentation = describeReachability(plan, 'unreachable')!;
      expect(enPresentation.title).toBe(expectedEn);
      expect(enPresentation.provisional).toBe(true);
      expect(enPresentation.canStart).toBe(false);
    },
  );

  it('marks incomplete-data or unreachable alternatives as provisional in RouteComparison', () => {
    const readyBase = makeBasePlan({
      reroutedThroughChargers: true,
      profile: [
        {
          lat: 47,
          lng: 15,
          distanceKm: 0,
          elevationM: 300,
          socPct: 85,
          speedKmh: 115,
          tempC: 15,
          headwindKmh: 0,
          consumptionKwhPer100: 18,
        },
        {
          lat: 48,
          lng: 16,
          distanceKm: 200,
          elevationM: 300,
          socPct: 25,
          speedKmh: 115,
          tempC: 15,
          headwindKmh: 0,
          consumptionKwhPer100: 18,
        },
      ],
      summary: {
        ...makeBasePlan().summary,
        totalDistanceKm: 200,
        drivingTimeMin: 120,
        totalTripTimeMin: 145,
        chargingTimeMin: 25,
        arrivalSocPct: 25,
        estimatedChargingCostEur: 14,
      },
    });
    const partialFasterAlt = {
      ...readyBase,
      id: 'alt-1',
      label: 'Alternative 1',
      summary: {
        ...readyBase.summary,
        totalTripTimeMin: 125,
        estimatedChargingCostEur: 9,
      },
      diagnostics: { incompleteChargerData: true },
    };

    expect(
      describeAlternativeBadge({
        candidate: partialFasterAlt,
        state: 'ready',
        provisional: true,
        isFastest: false,
        isCheapest: false,
        lang: 'de',
      }),
    ).toBe('Vorläufig');

    const html = renderToStaticMarkup(
      createElement(RouteComparison, {
        plan: { ...readyBase, alternatives: [partialFasterAlt] },
        select: vi.fn(),
        minDestinationSocPct: 15,
        minChargerArrivalSocPct: 10,
      }),
    );
    expect(html).toContain('Vorläufig');
    expect(html).not.toContain('Schnellste');
    expect(html).not.toContain('Günstigste');
  });
});
