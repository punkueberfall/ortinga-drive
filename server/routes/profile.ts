import { Hono } from 'hono';
import { buildActiveCarRoute } from '../../shared/activeRoute.js';
import { haversineDistanceM } from '../../shared/physics.js';
import { planningVehicle } from '../../shared/calibration.js';
import { routeStatus } from '../../shared/journey.js';
import {
  DEFAULT_FALLBACK_PRICE_EUR,
  DEFAULT_NETWORK_PREFERENCES,
  DEFAULT_NETWORK_PRICES_EUR,
} from '../../shared/networks.js';
import { DEFAULT_CHARGING_CARDS } from '../../shared/pricing.js';
import type {
  ActiveCarRoute,
  LatLng,
  RoutePlanRequest,
  SyncedUserProfile,
  TripOptions,
} from '../../shared/types.js';
import { DEFAULT_VEHICLES } from '../../shared/vehicles.js';
import { NoRouteError } from '../lib/errors.js';
import { planTrip } from '../planning/plan.js';
import { defaultProviders, type PlanningProviders } from '../planning/providers.js';
import { getActiveCarRoute, saveActiveCarRoute } from '../services/activeRoute.js';
import { getSyncedProfile, ProfileReadError, saveSyncedProfile } from '../services/profileSync.js';
import type { AppEnv } from '../environment.js';

const FALLBACK_TRIP_OPTIONS: TripOptions = {
  startSocPct: 80,
  minChargerArrivalSocPct: 12,
  minDestinationSocPct: 15,
  maxChargeTargetSocPct: 100,
  chargeStopStrategy: 'optimal',
  routeOptimizationGoal: 'fastest',
  avoid: { tolls: false, highways: false, ferriesAndCarTrains: false, borders: false },
  useLiveTraffic: true,
  allowSpeedAdjustment: false,
  minChargerStalls: 1,
  amenities: {
    restroom: false,
    trailerFriendly: false,
    dogFriendly: false,
    familyFriendly: false,
  },
  weatherMode: 'realtime',
  maxHighwaySpeedKmh: 130,
  speedAdjustmentPct: 100,
  bikeRackMounted: false,
  extraWeightKg: 85,
  useLiveWeather: true,
  roundTrip: false,
  manualTempC: 12,
  manualWindKmh: 10,
  manualHeadwindMode: 'calm',
  minChargerPowerKw: 100,
  networkPreferences: { ...DEFAULT_NETWORK_PREFERENCES },
  networkPricesEurPerKwh: { ...DEFAULT_NETWORK_PRICES_EUR },
  chargingCards: DEFAULT_CHARGING_CARDS.map((c) => ({ ...c })),
  defaultFallbackPriceEurPerKwh: DEFAULT_FALLBACK_PRICE_EUR,
  preferSingleFastStops: true,
  batteryPreconditioning: true,
};

/** Waypoints within this distance ahead count as reached (GPS and thinned route line). */
const WAYPOINT_REACHED_KM = 1;

/** Waypoints of the active route that the car has not reached yet. */
function openWaypoints(route: ActiveCarRoute | null, pos: LatLng, drivenKm: unknown) {
  const waypoints = (Array.isArray(route?.waypoints) ? route.waypoints : []).filter(
    (w) => Math.abs(w?.lat) <= 90 && Math.abs(w?.lng) <= 180 && Number.isFinite(w?.km),
  );
  const path = Array.isArray(route?.path) ? route.path : [];
  let km = 0;
  if (typeof drivenKm === 'number' && Number.isFinite(drivenKm)) {
    km = drivenKm;
  } else if (path.length) {
    // shortcut: apps that do not send drivenKm get the nearest point of the route line, on a road
    // driven twice the first pass. Remove once no such app version is in use.
    const distances = path.map(([lat, lng]) => haversineDistanceM(pos, { lat, lng }));
    const nearest = Math.min(...distances);
    km = path[distances.findIndex((d) => d <= nearest + 1000)][2];
  }
  return waypoints
    .filter((w) => w.km > km + WAYPOINT_REACHED_KM)
    .map(({ label, lat, lng, departureSocPct }) => ({
      label,
      lat,
      lng,
      ...(typeof departureSocPct === 'number' ? { departureSocPct } : {}),
    }));
}

const SAFE_VEHICLE_IMAGE_RE = /^\/vehicles\/[\w-]+\.webp(\?v=\d+)?$/;

function sanitizeProfilePayload(body: SyncedUserProfile): SyncedUserProfile | null {
  if (
    !body ||
    typeof body !== 'object' ||
    !Array.isArray(body.vehicles) ||
    body.vehicles.length > 25
  ) {
    return null;
  }
  const optionalArrayFields = [
    body.favorites,
    body.recentPlaces,
    body.savedPlans,
    body.calibrationHistory,
    body.drivenSegments,
    body.stationNotes,
  ];
  if (optionalArrayFields.some((f) => f !== undefined && !Array.isArray(f))) {
    return null;
  }
  const cleanVehicles = body.vehicles.map((v) => ({
    ...v,
    ...(v.imageUrl !== undefined
      ? { imageUrl: SAFE_VEHICLE_IMAGE_RE.test(String(v.imageUrl)) ? v.imageUrl : undefined }
      : {}),
    ...(v.bikeRackImageUrl !== undefined
      ? {
          bikeRackImageUrl: SAFE_VEHICLE_IMAGE_RE.test(String(v.bikeRackImageUrl))
            ? v.bikeRackImageUrl
            : undefined,
        }
      : {}),
  }));
  return {
    vehicles: cleanVehicles,
    activeVehicleId: typeof body.activeVehicleId === 'string' ? body.activeVehicleId : '',
    options: body.options,
    homePlace: body.homePlace ?? null,
    workPlace: body.workPlace ?? null,
    favorites: body.favorites ?? [],
    recentPlaces: body.recentPlaces ?? [],
    savedPlans: body.savedPlans ?? [],
    calibrationHistory: body.calibrationHistory ?? [],
    ...(body.drivenSegments ? { drivenSegments: body.drivenSegments } : {}),
    ...(body.stationNotes ? { stationNotes: body.stationNotes } : {}),
    ...(body.deleted ? { deleted: body.deleted } : {}),
    updatedAt: typeof body.updatedAt === 'string' ? body.updatedAt : new Date().toISOString(),
    ...(typeof body.baseRevision === 'number' && Number.isFinite(body.baseRevision)
      ? { baseRevision: body.baseRevision }
      : {}),
  };
}

function sanitizeActiveRoutePayload(body: ActiveCarRoute): ActiveCarRoute | null {
  if (
    !body ||
    typeof body !== 'object' ||
    typeof body.originLabel !== 'string' ||
    typeof body.destinationLabel !== 'string' ||
    !Number.isFinite(body.totalDistanceKm) ||
    !Number.isFinite(body.etaMinutes)
  ) {
    return null;
  }
  return {
    originLabel: body.originLabel.slice(0, 120),
    destinationLabel: body.destinationLabel.slice(0, 120),
    destinationLat:
      typeof body.destinationLat === 'number' && Number.isFinite(body.destinationLat)
        ? body.destinationLat
        : undefined,
    destinationLng:
      typeof body.destinationLng === 'number' && Number.isFinite(body.destinationLng)
        ? body.destinationLng
        : undefined,
    totalDistanceKm: body.totalDistanceKm,
    etaMinutes: body.etaMinutes,
    startSocPct: Number.isFinite(body.startSocPct) ? body.startSocPct : 80,
    arrivalSocPct: Number.isFinite(body.arrivalSocPct) ? body.arrivalSocPct : 15,
    minChargerArrivalSocPct: body.minChargerArrivalSocPct,
    minDestinationSocPct: body.minDestinationSocPct,
    nextChargerName: body.nextChargerName ?? null,
    nextChargerPowerKw: body.nextChargerPowerKw ?? null,
    nextChargerDistanceKm: body.nextChargerDistanceKm ?? null,
    nextChargerArrivalSocPct: body.nextChargerArrivalSocPct ?? null,
    nextChargerDepartureSocPct: body.nextChargerDepartureSocPct ?? null,
    nextChargerChargeMin: body.nextChargerChargeMin ?? null,
    nextChargerLat: body.nextChargerLat ?? null,
    nextChargerLng: body.nextChargerLng ?? null,
    preconditionAtKm: body.preconditionAtKm ?? null,
    currentRoad: typeof body.currentRoad === 'string' ? body.currentRoad.slice(0, 140) : '',
    ...(Array.isArray(body.expectedSocProfile)
      ? { expectedSocProfile: body.expectedSocProfile.slice(0, 200) }
      : {}),
    ...(Array.isArray(body.waypoints) ? { waypoints: body.waypoints.slice(0, 25) } : {}),
    ...(Array.isArray(body.chargingStops)
      ? { chargingStops: body.chargingStops.slice(0, 40) }
      : {}),
    ...(Array.isArray(body.path) ? { path: body.path.slice(0, 500) } : {}),
    sentAt: typeof body.sentAt === 'string' ? body.sentAt : new Date().toISOString(),
  };
}

export function registerProfile(
  app: Hono,
  getEnv: () => AppEnv,
  providers: PlanningProviders = defaultProviders(),
) {
  // Cloudflare KV Profile Sync (Home, Work, Favorites, Vehicles, Charging Cards, Calibration)
  app.get('/api/profile', async (c) => {
    const env = getEnv();
    try {
      const profile = await getSyncedProfile(env.TELEMETRY_KV);
      return c.json({
        profile,
        kvEnabled: Boolean(env.TELEMETRY_KV),
      });
    } catch (err) {
      if (err instanceof ProfileReadError) {
        return c.json(
          { ok: false, error: 'Profil konnte nicht gelesen werden.', kvEnabled: true },
          503,
        );
      }
      throw err;
    }
  });

  app.put('/api/profile', async (c) => {
    const env = getEnv();
    const raw = (await c.req.json().catch(() => null)) as SyncedUserProfile | null;
    const body = raw ? sanitizeProfilePayload(raw) : null;
    if (!body) {
      return c.json({ ok: false, error: 'Ungültiges Profil-Payload.' }, 400);
    }
    let res;
    try {
      res = await saveSyncedProfile(body, env.TELEMETRY_KV);
    } catch (err) {
      if (err instanceof ProfileReadError) {
        // Refuse to write: merging against an unreadable profile would delete stored data.
        return c.json(
          {
            ok: false,
            error: 'Gespeichertes Profil nicht lesbar, Speichern abgebrochen.',
            kvEnabled: true,
            persistedToKv: false,
          },
          503,
        );
      }
      throw err;
    }
    if (res.kvEnabled && !res.persistedToKv) {
      return c.json(
        {
          ok: false,
          error: 'Cloudflare KV Schreibvorgang fehlgeschlagen.',
          savedAt: res.savedAt,
          kvEnabled: res.kvEnabled,
          persistedToKv: false,
        },
        503,
      );
    }
    return c.json({ ok: true, ...res });
  });

  // Active Route Sync ("An mein Auto senden" -> Android Auto SbrpApiClient)
  app.get('/api/active-route', async (c) => {
    const env = getEnv();
    const route = await getActiveCarRoute(env.TELEMETRY_KV).catch(() => null);
    return c.json({ route, kvEnabled: Boolean(env.TELEMETRY_KV) });
  });

  app.put('/api/active-route', async (c) => {
    const env = getEnv();
    const raw = (await c.req.json().catch(() => null)) as ActiveCarRoute | null;
    const body = raw ? sanitizeActiveRoutePayload(raw) : null;
    if (!body) {
      return c.json({ ok: false, error: 'Ungültige aktive Route.' }, 400);
    }
    const res = await saveActiveCarRoute(body, env.TELEMETRY_KV);
    if (res.kvEnabled && !res.persistedToKv) {
      return c.json(
        {
          ok: false,
          error: 'Route konnte nicht in Cloudflare KV gespeichert werden.',
          sentAt: res.sentAt,
          kvEnabled: res.kvEnabled,
          persistedToKv: false,
        },
        503,
      );
    }
    return c.json({ ok: true, ...res });
  });

  // Dynamic in-car replan triggered directly from Android Auto (GPS + live WiCAN SoC/temp)
  app.post('/api/active-route/replan', async (c) => {
    // Leave time for the response before the car's 35 s read timeout.
    const signal = AbortSignal.any([c.req.raw.signal, AbortSignal.timeout(30_000)]);
    const env = getEnv();
    const body = (await c.req.json().catch(() => null)) as {
      lat?: number;
      lng?: number;
      currentSocPct?: number;
      batteryTempC?: number;
      destinationLat?: number;
      destinationLng?: number;
      destinationLabel?: string;
      drivenKm?: number;
      excludeChargerIds?: string[];
    } | null;

    if (
      !body ||
      typeof body.lat !== 'number' ||
      typeof body.lng !== 'number' ||
      !Number.isFinite(body.lat) ||
      !Number.isFinite(body.lng) ||
      Math.abs(body.lat) > 90 ||
      Math.abs(body.lng) > 180 ||
      typeof body.currentSocPct !== 'number' ||
      !Number.isFinite(body.currentSocPct) ||
      body.currentSocPct < 0 ||
      body.currentSocPct > 100
    ) {
      return c.json(
        { ok: false, error: 'GPS-Koordinaten und aktueller SoC (0–100) erforderlich.' },
        400,
      );
    }

    let activeRouteUnreadable = false;
    const activeRoute = await getActiveCarRoute(env.TELEMETRY_KV).catch(() => {
      activeRouteUnreadable = true;
      return null;
    });
    const destLat =
      typeof body.destinationLat === 'number' && Number.isFinite(body.destinationLat)
        ? body.destinationLat
        : activeRoute?.destinationLat;
    const destLng =
      typeof body.destinationLng === 'number' && Number.isFinite(body.destinationLng)
        ? body.destinationLng
        : activeRoute?.destinationLng;
    const destLabel = body.destinationLabel || activeRoute?.destinationLabel || 'Ziel';

    if (
      typeof destLat !== 'number' ||
      typeof destLng !== 'number' ||
      !Number.isFinite(destLat) ||
      !Number.isFinite(destLng)
    ) {
      return c.json(
        { ok: false, error: 'Keine Zielkoordinaten in der aktiven Route hinterlegt.' },
        400,
      );
    }

    let profile: SyncedUserProfile | null = null;
    try {
      profile = await getSyncedProfile(env.TELEMETRY_KV);
    } catch {
      profile = null;
    }

    const baseVehicle =
      profile?.vehicles?.find((v) => v.id === profile.activeVehicleId) ??
      profile?.vehicles?.[0] ??
      DEFAULT_VEHICLES[0];
    const profOpts = profile?.options;
    const baseOptions: TripOptions = {
      ...FALLBACK_TRIP_OPTIONS,
      ...(profOpts ?? {}),
      avoid: { ...FALLBACK_TRIP_OPTIONS.avoid, ...(profOpts?.avoid ?? {}) },
      amenities: { ...FALLBACK_TRIP_OPTIONS.amenities, ...(profOpts?.amenities ?? {}) },
      networkPreferences: {
        ...FALLBACK_TRIP_OPTIONS.networkPreferences,
        ...(profOpts?.networkPreferences ?? {}),
      },
      networkPricesEurPerKwh: {
        ...FALLBACK_TRIP_OPTIONS.networkPricesEurPerKwh,
        ...(profOpts?.networkPricesEurPerKwh ?? {}),
      },
      chargingCards: Array.isArray(profOpts?.chargingCards)
        ? profOpts.chargingCards
        : FALLBACK_TRIP_OPTIONS.chargingCards.map((c) => ({ ...c })),
      // The sent route knows the reserves of this trip; the profile only has the defaults.
      ...(activeRoute?.minChargerArrivalSocPct !== undefined && {
        minChargerArrivalSocPct: activeRoute.minChargerArrivalSocPct,
      }),
      ...(activeRoute?.minDestinationSocPct !== undefined && {
        minDestinationSocPct: activeRoute.minDestinationSocPct,
      }),
      roundTrip: false,
      departureTimeIso: undefined,
      startSocPct: Math.round(body.currentSocPct),
      liveBatteryTempC:
        typeof body.batteryTempC === 'number' && Number.isFinite(body.batteryTempC)
          ? body.batteryTempC
          : undefined,
    };

    const calibratedVehicle = planningVehicle(
      profile?.calibrationHistory ?? [],
      profile?.drivenSegments ?? [],
      baseVehicle,
      baseOptions.bikeRackMounted,
      baseOptions.cargoMode,
    ).vehicle;

    const stationNotes = profile?.stationNotes ?? [];
    const excludedChargerIds = Array.from(
      new Set([
        ...(Array.isArray(body.excludeChargerIds) ? body.excludeChargerIds.slice(0, 20) : []),
        ...stationNotes
          .filter((n) => n.rating === 'avoid' || n.healthStatus === 'broken')
          .map((n) => n.stationId),
      ]),
    );
    const favoriteChargerIds = stationNotes
      .filter((n) => n.rating === 'favorite')
      .map((n) => n.stationId);

    const planReq: RoutePlanRequest = {
      origin: { lat: body.lat, lng: body.lng, label: 'Aktuelle Position' },
      destination: { lat: destLat, lng: destLng, label: destLabel },
      waypoints: openWaypoints(activeRoute, { lat: body.lat, lng: body.lng }, body.drivenKm),
      vehicle: calibratedVehicle,
      options: baseOptions,
      includeAlternatives: false,
      excludedChargerIds,
      favoriteChargerIds,
    };

    try {
      const effectiveEnv: AppEnv = env.ECONTROL_REFERER
        ? env
        : { ...env, ECONTROL_REFERER: new URL(c.req.url).origin };
      // A late provider response must never reach the active-route write.
      const plan = await Promise.race([
        planTrip(planReq, effectiveEnv, providers),
        new Promise<null>((resolve) => {
          if (signal.aborted) resolve(null);
          else signal.addEventListener('abort', () => resolve(null), { once: true });
        }),
      ]);
      if (!plan || signal.aborted) {
        return c.json(
          { ok: false, persistedToKv: false, error: 'Zeitüberschreitung bei der Neuplanung.' },
          504,
        );
      }
      const status = routeStatus(plan, baseOptions);
      // The car cannot acknowledge a reserve violation. Review and confirm it in the planner.
      if (status !== 'ready') {
        return c.json(
          {
            ok: false,
            status,
            persistedToKv: false,
            error:
              status === 'reserve'
                ? 'Reduzierte Reserve bitte im Routenplaner bestätigen.'
                : 'Keine vollständige, erreichbare Route gefunden.',
          },
          422,
        );
      }
      const nextActive = buildActiveCarRoute(plan, baseOptions);
      // Never write over a route that could not be read: its waypoints would be lost.
      const saveRes = activeRouteUnreadable
        ? { persistedToKv: false, kvEnabled: true }
        : await saveActiveCarRoute(nextActive, env.TELEMETRY_KV);
      if (!activeRouteUnreadable && saveRes.kvEnabled && !saveRes.persistedToKv) {
        return c.json(
          { ok: false, persistedToKv: false, error: 'Route konnte nicht gespeichert werden.' },
          503,
        );
      }
      return c.json({
        ok: true,
        status,
        route: nextActive,
        persistedToKv: saveRes.persistedToKv,
        kvEnabled: saveRes.kvEnabled,
      });
    } catch (err) {
      if (err instanceof NoRouteError) {
        return c.json({ ok: false, error: err.message }, 422);
      }
      throw err;
    }
  });
}
