import { Hono } from 'hono';
import { activeRoutePlanningContext, buildActiveCarRoute } from '../../shared/activeRoute.js';
import { haversineDistanceM } from '../../shared/physics.js';
import { routeStatus } from '../../shared/journey.js';
import { PROFILE_FIELDS } from '../../shared/types.js';
import type {
  ActiveCarRoute,
  ActiveRoutePlanningContext,
  LatLng,
  RoutePlanRequest,
  SyncedUserProfile,
  TripOptions,
} from '../../shared/types.js';
import { NoRouteError } from '../lib/errors.js';
import { planTrip } from '../planning/plan.js';
import { defaultProviders, type PlanningProviders } from '../planning/providers.js';
import { localRouteStore } from '../services/activeRoute.js';
import {
  localProfileStore,
  ProfileReadError,
  ProfileSyncBindingError,
  ProfileWriteError,
} from '../services/profileSync.js';
import type { AppEnv } from '../environment.js';

import { validateRoutePlanRequest } from '../validation.js';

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
  if (
    body.changedFields !== undefined &&
    (!Array.isArray(body.changedFields) ||
      body.changedFields.length > PROFILE_FIELDS.length ||
      !body.changedFields.every((field) => PROFILE_FIELDS.includes(field)))
  ) {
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
    ...(body.changedFields && { changedFields: body.changedFields }),
  };
}

const MAX_PLANNING_CONTEXT_BYTES = 48 * 1024;
const isBoolean = (value: unknown) => typeof value === 'boolean';

function mapValuesMatch(value: unknown, matches: (entry: unknown) => boolean): boolean {
  return (
    Boolean(value && typeof value === 'object' && !Array.isArray(value)) &&
    Object.values(value as object).every(matches)
  );
}

function sanitizePlanningContext(
  raw: ActiveRoutePlanningContext,
): ActiveRoutePlanningContext | null {
  const validated = validateRoutePlanRequest({
    ...raw,
    origin: { lat: 0, lng: 0 },
    destination: { lat: 0, lng: 0 },
  });
  if (validated) return null;
  const { vehicle, options } = raw;
  if (
    typeof vehicle.id !== 'string' ||
    !vehicle.id.trim() ||
    vehicle.id.length > 120 ||
    typeof vehicle.name !== 'string' ||
    vehicle.name.length > 120 ||
    (vehicle.chemistry !== 'LFP' && vehicle.chemistry !== 'NMC') ||
    !Number.isFinite(vehicle.maxDcPowerKw) ||
    vehicle.maxDcPowerKw <= 0 ||
    vehicle.maxDcPowerKw > 1000 ||
    !vehicle.chargingCurve?.length ||
    ![
      vehicle.curbWeightKg,
      vehicle.cd,
      vehicle.frontalAreaM2,
      vehicle.rollingResistance,
      vehicle.drivetrainEfficiency,
      vehicle.regenEfficiency,
      vehicle.bikeRackDragIncreasePct,
      vehicle.bikeRackWeightKg,
    ].every(Number.isFinite) ||
    (vehicle.learnedFactors &&
      ![
        vehicle.learnedFactors.aero,
        vehicle.learnedFactors.rolling,
        vehicle.learnedFactors.hvac,
      ].every((factor) => Number.isFinite(factor) && factor > 0)) ||
    !mapValuesMatch(options.avoid, isBoolean) ||
    !mapValuesMatch(options.amenities, isBoolean) ||
    !mapValuesMatch(options.networkPreferences, (value) =>
      ['avoid', 'neutral', 'prefer'].includes(String(value)),
    ) ||
    !mapValuesMatch(options.networkPricesEurPerKwh, Number.isFinite) ||
    options.chargingCards?.some(
      (card) =>
        !card ||
        typeof card.id !== 'string' ||
        typeof card.name !== 'string' ||
        !Array.isArray(card.partnerNetworkIds) ||
        !card.partnerNetworkIds.every((id) => typeof id === 'string') ||
        !Number.isFinite(card.ownRateEur),
    ) ||
    typeof options.batteryPreconditioning !== 'boolean'
  ) {
    return null;
  }
  try {
    const snapshot = activeRoutePlanningContext(raw);
    return new TextEncoder().encode(JSON.stringify(snapshot)).length <= MAX_PLANNING_CONTEXT_BYTES
      ? snapshot
      : null;
  } catch {
    return null;
  }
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
  const planningContext =
    body.planningContext === undefined ? undefined : sanitizePlanningContext(body.planningContext);
  if (planningContext === null) return null;
  return {
    ...(planningContext && { planningContext }),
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
  const profileStore = (env: AppEnv) => env.PROFILE_STORE ?? localProfileStore(env.TELEMETRY_KV);

  // Profile sync (Home, Work, Favorites, Vehicles, Charging Cards, Calibration)
  app.get('/api/profile', async (c) => {
    const env = getEnv();
    try {
      const store = profileStore(env);
      const profile = await store.get();
      return c.json({ profile, kvEnabled: store.persistent });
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
      res = await profileStore(env).save(body);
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
      if (err instanceof ProfileSyncBindingError || err instanceof ProfileWriteError) {
        return c.json(
          {
            ok: false,
            error:
              err instanceof ProfileSyncBindingError
                ? 'Profilsynchronisierung erfordert die Durable-Object-Bindung PROFILE_SYNC.'
                : 'Profil konnte nicht gespeichert werden.',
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
    const store = env.ROUTE_STORE ?? localRouteStore(env.TELEMETRY_KV);
    try {
      return c.json({ route: await store.get(), kvEnabled: store.persistent });
    } catch {
      return c.json({ route: null, kvEnabled: store.persistent, status: 'route_unavailable' });
    }
  });

  app.put('/api/active-route', async (c) => {
    const env = getEnv();
    const raw = (await c.req.json().catch(() => null)) as ActiveCarRoute | null;
    const body = raw ? sanitizeActiveRoutePayload(raw) : null;
    if (!body) {
      return c.json({ ok: false, error: 'Ungültige aktive Route.' }, 400);
    }
    const store = env.ROUTE_STORE ?? localRouteStore(env.TELEMETRY_KV);
    const sentAt = await store.save(body).catch(() => null);
    if (!sentAt)
      return c.json(
        {
          ok: false,
          error: 'Route konnte nicht gespeichert werden.',
          kvEnabled: store.persistent,
          persistedToKv: false,
        },
        503,
      );
    return c.json({
      ok: true,
      sentAt,
      kvEnabled: store.persistent,
      persistedToKv: store.persistent,
    });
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
      sentAt?: string;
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

    const store = env.ROUTE_STORE ?? localRouteStore(env.TELEMETRY_KV);
    let activeRoute: ActiveCarRoute | null;
    try {
      activeRoute = await store.get();
    } catch {
      return c.json(
        {
          ok: false,
          persistedToKv: false,
          status: 'route_unavailable',
          error: 'Aktive Route konnte nicht gelesen werden.',
        },
        503,
      );
    }
    if (body.sentAt && activeRoute && body.sentAt !== activeRoute.sentAt) {
      return c.json(
        {
          ok: false,
          persistedToKv: false,
          status: 'route_changed',
          error: 'Die aktive Route wurde geändert. Bitte erneut laden.',
        },
        409,
      );
    }
    const trip =
      activeRoute?.planningContext && sanitizePlanningContext(activeRoute.planningContext);
    if (!trip || !activeRoute?.sentAt) {
      return c.json(
        {
          ok: false,
          persistedToKv: false,
          status: 'vehicle_unavailable',
          error: 'Fahrzeug der Fahrt unbekannt. Bitte Route im Planer neu berechnen und senden.',
        },
        409,
      );
    }
    const destLat = activeRoute?.destinationLat ?? body.destinationLat;
    const destLng = activeRoute?.destinationLng ?? body.destinationLng;
    const destLabel = activeRoute?.destinationLabel || body.destinationLabel || 'Ziel';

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

    const baseOptions: TripOptions = {
      ...trip.options,
      roundTrip: false,
      departureTimeIso: undefined,
      preheatedAtDeparture: false,
      startSocPct: Math.round(body.currentSocPct),
      liveBatteryTempC:
        typeof body.batteryTempC === 'number' && Number.isFinite(body.batteryTempC)
          ? body.batteryTempC
          : undefined,
    };

    // Latest charger notes are supplemental. The trip owns its vehicle, settings and exclusions.
    const profile = await profileStore(env)
      .get()
      .catch(() => null);
    const stationNotes = profile?.stationNotes ?? [];
    const excludedChargerIds = Array.from(
      new Set([
        ...(trip.excludedChargerIds ?? []),
        ...(Array.isArray(body.excludeChargerIds)
          ? body.excludeChargerIds.filter((id) => typeof id === 'string').slice(0, 20)
          : []),
        ...stationNotes
          .filter((n) => n.rating === 'avoid' || n.healthStatus === 'broken')
          .map((n) => n.stationId),
      ]),
    );
    const favoriteChargerIds = Array.from(
      new Set([
        ...(trip.favoriteChargerIds ?? []),
        ...stationNotes.filter((n) => n.rating === 'favorite').map((n) => n.stationId),
      ]),
    );

    const planReq: RoutePlanRequest = {
      origin: { lat: body.lat, lng: body.lng, label: 'Aktuelle Position' },
      destination: { lat: destLat, lng: destLng, label: destLabel },
      waypoints: openWaypoints(activeRoute, { lat: body.lat, lng: body.lng }, body.drivenKm),
      vehicle: trip.vehicle,
      options: baseOptions,
      includeAlternatives: false,
      excludedChargerIds: excludedChargerIds.slice(0, 50),
      favoriteChargerIds: favoriteChargerIds.slice(0, 50),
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
      const sentAt = await store.save(nextActive, activeRoute.sentAt).catch(() => undefined);
      if (sentAt === null)
        return c.json(
          {
            ok: false,
            status: 'route_changed',
            persistedToKv: false,
            error: 'Die aktive Route wurde geändert. Bitte erneut laden.',
          },
          409,
        );
      if (!sentAt) {
        return c.json(
          { ok: false, persistedToKv: false, error: 'Route konnte nicht gespeichert werden.' },
          503,
        );
      }
      return c.json({
        ok: true,
        status,
        route: { ...nextActive, sentAt },
        persistedToKv: store.persistent,
        kvEnabled: store.persistent,
      });
    } catch (err) {
      if (err instanceof NoRouteError) {
        return c.json({ ok: false, error: err.message }, 422);
      }
      throw err;
    }
  });
}
