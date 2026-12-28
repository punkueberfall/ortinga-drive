import { mergeSegments } from '../../shared/segmentModel.js';
import type {
  CalibrationEntry,
  ProfileDeletions,
  ProfileField,
  RecentPlace,
  SavedPlace,
  SavedRoutePlan,
  StationNote,
  SyncedUserProfile,
} from '../../shared/types.js';
import type { TelemetryKVLike } from './liveSoc.js';

const PROFILE_KV_KEY = 'user_profile_sync_v1';
const MAX_TOMBSTONES_PER_COLLECTION = 200;
/** Client clocks may run ahead by this much before their timestamps are clamped to server time. */
export const MAX_CLIENT_CLOCK_SKEW_MS = 2 * 60_000;

// In-memory fallback for Node/Docker local dev & unit tests without KV binding
let memoryProfile: SyncedUserProfile | null = null;

function parseMs(iso?: string): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function maxIso(a?: string, b?: string): string | undefined {
  if (!a) return b;
  if (!b) return a;
  return parseMs(a) >= parseMs(b) ? a : b;
}

function clampIso(iso: string | undefined, maxMs: number): string | undefined {
  if (!iso) return iso;
  const ms = parseMs(iso);
  if (ms <= 0 || ms <= maxMs) return iso;
  return new Date(maxMs).toISOString();
}

function clampDeletionMap(
  map: Record<string, string> | undefined,
  maxMs: number,
): Record<string, string> | undefined {
  if (!map) return undefined;
  const out: Record<string, string> = {};
  for (const [id, ts] of Object.entries(map)) {
    if (!id || typeof ts !== 'string' || parseMs(ts) <= 0) continue;
    out[id] = clampIso(ts, maxMs) ?? ts;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function clampProfileDeletions(
  del: ProfileDeletions | undefined,
  maxMs: number,
): ProfileDeletions | undefined {
  if (!del) return undefined;
  const favorites = clampDeletionMap(del.favorites, maxMs);
  const recentPlaces = clampDeletionMap(del.recentPlaces, maxMs);
  const recentClearedAt = clampIso(del.recentClearedAt, maxMs);
  const savedPlans = clampDeletionMap(del.savedPlans, maxMs);
  const stationNotes = clampDeletionMap(del.stationNotes, maxMs);
  const calibrationHistory = clampDeletionMap(del.calibrationHistory, maxMs);
  if (
    !favorites &&
    !recentPlaces &&
    !recentClearedAt &&
    !savedPlans &&
    !stationNotes &&
    !calibrationHistory
  ) {
    return undefined;
  }
  return {
    ...(favorites ? { favorites } : {}),
    ...(recentPlaces ? { recentPlaces } : {}),
    ...(recentClearedAt ? { recentClearedAt } : {}),
    ...(savedPlans ? { savedPlans } : {}),
    ...(stationNotes ? { stationNotes } : {}),
    ...(calibrationHistory ? { calibrationHistory } : {}),
  };
}

/**
 * When a client deletes an item on top of the latest revision (`basedOnLatest`),
 * bump that tombstone to at least the deleted item's stored timestamp so a 1–2 min
 * clock skew between devices cannot resurrect an item the user explicitly deleted.
 */
function elevateDeletionsOverExisting(
  incomingDel: ProfileDeletions | undefined,
  existing: SyncedUserProfile,
  existingDel: ProfileDeletions | undefined,
  maxMs: number,
): ProfileDeletions | undefined {
  if (!incomingDel) return undefined;
  const bumpMap = <T>(
    delMap: Record<string, string> | undefined,
    storedMap: Record<string, string> | undefined,
    items: T[] | undefined,
    getKey: (item: T) => string,
    getTsMs: (item: T) => number,
  ): Record<string, string> | undefined => {
    if (!delMap) return undefined;
    const itemTs = new Map<string, number>();
    for (const item of items ?? []) {
      const k = getKey(item);
      if (k) itemTs.set(k, Math.min(getTsMs(item), maxMs));
    }
    const out: Record<string, string> = {};
    for (const [id, ts] of Object.entries(delMap)) {
      const existingTs = itemTs.get(id) ?? 0;
      const tombMs = parseMs(ts);
      const newDeletion = tombMs > parseMs(storedMap?.[id]);
      out[id] = newDeletion && existingTs > tombMs ? new Date(existingTs).toISOString() : ts;
    }
    return out;
  };

  let recentClearedAt = incomingDel.recentClearedAt;
  if (recentClearedAt && parseMs(recentClearedAt) > parseMs(existingDel?.recentClearedAt)) {
    const clearedMs = parseMs(recentClearedAt);
    const maxRecentMs = (existing.recentPlaces ?? []).reduce(
      (acc, r) => Math.max(acc, Math.min(parseMs(r.usedAt), maxMs)),
      0,
    );
    if (maxRecentMs > clearedMs) {
      recentClearedAt = new Date(maxRecentMs).toISOString();
    }
  }

  return {
    ...incomingDel,
    favorites: bumpMap(
      incomingDel.favorites,
      existingDel?.favorites,
      existing.favorites,
      (x) => x.id,
      (x) => parseMs(x.updatedAt),
    ),
    recentPlaces: bumpMap(
      incomingDel.recentPlaces,
      existingDel?.recentPlaces,
      existing.recentPlaces,
      (x) => x.id,
      (x) => parseMs(x.usedAt),
    ),
    ...(recentClearedAt ? { recentClearedAt } : {}),
    savedPlans: bumpMap(
      incomingDel.savedPlans,
      existingDel?.savedPlans,
      existing.savedPlans,
      (x) => x.id,
      (x) => parseMs(x.savedAt),
    ),
    stationNotes: bumpMap(
      incomingDel.stationNotes,
      existingDel?.stationNotes,
      existing.stationNotes,
      (x) => x.stationId,
      (x) => parseMs(x.updatedAt),
    ),
    calibrationHistory: bumpMap(
      incomingDel.calibrationHistory,
      existingDel?.calibrationHistory,
      existing.calibrationHistory,
      (x) => x.id,
      (x) => parseMs(x.date),
    ),
  };
}

function mergeDeletionMap(
  a?: Record<string, string>,
  b?: Record<string, string>,
): Record<string, string> | undefined {
  const merged = new Map<string, string>();
  for (const map of [a, b]) {
    if (!map) continue;
    for (const [id, ts] of Object.entries(map)) {
      if (!id || typeof ts !== 'string' || parseMs(ts) <= 0) continue;
      const prev = merged.get(id);
      if (!prev || parseMs(ts) > parseMs(prev)) {
        merged.set(id, ts);
      }
    }
  }
  if (merged.size === 0) return undefined;
  const sorted = Array.from(merged.entries())
    .sort((x, y) => parseMs(y[1]) - parseMs(x[1]))
    .slice(0, MAX_TOMBSTONES_PER_COLLECTION);
  return Object.fromEntries(sorted);
}

export function mergeProfileDeletions(
  a?: ProfileDeletions,
  b?: ProfileDeletions,
): ProfileDeletions | undefined {
  const favorites = mergeDeletionMap(a?.favorites, b?.favorites);
  const recentPlaces = mergeDeletionMap(a?.recentPlaces, b?.recentPlaces);
  const recentClearedAt = maxIso(a?.recentClearedAt, b?.recentClearedAt);
  const savedPlans = mergeDeletionMap(a?.savedPlans, b?.savedPlans);
  const stationNotes = mergeDeletionMap(a?.stationNotes, b?.stationNotes);
  const calibrationHistory = mergeDeletionMap(a?.calibrationHistory, b?.calibrationHistory);

  if (
    !favorites &&
    !recentPlaces &&
    !recentClearedAt &&
    !savedPlans &&
    !stationNotes &&
    !calibrationHistory
  ) {
    return undefined;
  }

  return {
    ...(favorites ? { favorites } : {}),
    ...(recentPlaces ? { recentPlaces } : {}),
    ...(recentClearedAt ? { recentClearedAt } : {}),
    ...(savedPlans ? { savedPlans } : {}),
    ...(stationNotes ? { stationNotes } : {}),
    ...(calibrationHistory ? { calibrationHistory } : {}),
  };
}

function isDeleted(itemTsMs: number, tombstoneIso?: string, clearedAtIso?: string): boolean {
  const tombMs = Math.max(parseMs(tombstoneIso), parseMs(clearedAtIso));
  return tombMs > 0 && tombMs >= itemTsMs;
}

function mergeCollectionWithTombstones<T>(params: {
  incoming: T[];
  existing: T[];
  getKey: (item: T) => string;
  getTimestampMs: (item: T) => number;
  incomingIsNewer: boolean;
  tombstones?: Record<string, string>;
  clearedAtIso?: string;
  sortDesc?: boolean;
  limit: number;
}): T[] {
  const {
    incoming,
    existing,
    getKey,
    getTimestampMs,
    incomingIsNewer,
    tombstones,
    clearedAtIso,
    sortDesc = false,
    limit,
  } = params;

  const byKey = new Map<string, { item: T; ts: number; order: number }>();
  let order = 0;

  // Seed order with newer device first so ties preserve expected display order
  const first = incomingIsNewer ? incoming : existing;
  const second = incomingIsNewer ? existing : incoming;

  for (const item of first) {
    const key = getKey(item);
    if (!key) continue;
    const ts = getTimestampMs(item);
    if (isDeleted(ts, tombstones?.[key], clearedAtIso)) continue;
    if (!byKey.has(key)) {
      byKey.set(key, { item, ts, order: order++ });
    }
  }

  for (const item of second) {
    const key = getKey(item);
    if (!key) continue;
    const ts = getTimestampMs(item);
    if (isDeleted(ts, tombstones?.[key], clearedAtIso)) continue;
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, { item, ts, order: order++ });
    } else if (ts > prev.ts) {
      byKey.set(key, { item, ts, order: prev.order });
    }
  }

  const values = Array.from(byKey.values());
  if (sortDesc) {
    values.sort((a, b) => b.ts - a.ts || a.order - b.order);
  } else {
    values.sort((a, b) => a.order - b.order);
  }

  return values.slice(0, limit).map((v) => v.item);
}

/**
 * Infers tombstones when a strictly newer legacy client (without an explicit `deleted` map)
 * omits entries that existed in an older stored profile.
 */
function inferLegacyDeletions(
  incoming: SyncedUserProfile,
  existing: SyncedUserProfile,
  incomingMs: number,
  deletedAtIso: string,
): ProfileDeletions {
  const inferred: ProfileDeletions = {};

  const inferFor = <T>(
    existingItems: T[],
    incomingItems: T[],
    getKey: (item: T) => string,
    getTs: (item: T) => number,
  ): Record<string, string> | undefined => {
    const incomingKeys = new Set(incomingItems.map(getKey).filter(Boolean));
    const map: Record<string, string> = {};
    for (const item of existingItems) {
      const key = getKey(item);
      if (!key || incomingKeys.has(key)) continue;
      if (getTs(item) <= incomingMs) {
        map[key] = deletedAtIso;
      }
    }
    return Object.keys(map).length > 0 ? map : undefined;
  };

  inferred.favorites = inferFor(
    existing.favorites ?? [],
    incoming.favorites ?? [],
    (x) => x.id,
    (x) => parseMs(x.updatedAt),
  );
  inferred.recentPlaces = inferFor(
    existing.recentPlaces ?? [],
    incoming.recentPlaces ?? [],
    (x) => x.id,
    (x) => parseMs(x.usedAt),
  );
  if ((existing.recentPlaces?.length ?? 0) > 0 && (incoming.recentPlaces?.length ?? 0) === 0) {
    inferred.recentClearedAt = deletedAtIso;
  }
  inferred.savedPlans = inferFor(
    existing.savedPlans ?? [],
    incoming.savedPlans ?? [],
    (x) => x.id,
    (x) => parseMs(x.savedAt),
  );
  inferred.stationNotes = inferFor(
    existing.stationNotes ?? [],
    incoming.stationNotes ?? [],
    (x) => x.stationId,
    (x) => parseMs(x.updatedAt),
  );
  inferred.calibrationHistory = inferFor(
    existing.calibrationHistory ?? [],
    incoming.calibrationHistory ?? [],
    (x) => x.id,
    (x) => parseMs(x.date),
  );

  return inferred;
}

/**
 * Conflict-safe profile merge when two devices (PC + mobile) sync concurrently.
 * Uses per-item timestamps and explicit deletion tombstones so deletions stay deleted
 * across reloads and delayed uploads from older devices while preserving independent additions.
 */
export function mergeProfiles(
  incomingRaw: SyncedUserProfile,
  existing: SyncedUserProfile | null,
  nowMs: number = Date.now(),
): SyncedUserProfile {
  // Timestamps come from client clocks. One device running ahead must not make its
  // profile "newer" than every later upload, so anything in the future is clamped.
  const latestAllowedMs = nowMs + MAX_CLIENT_CLOCK_SKEW_MS;
  const clampedIncomingMs = Math.min(parseMs(incomingRaw.updatedAt) || nowMs, latestAllowedMs);
  const { baseRevision, fieldRevisions: _fieldRevisions, ...incomingRest } = incomingRaw;
  const incoming: SyncedUserProfile = {
    ...incomingRest,
    favorites: (incomingRest.favorites ?? []).map((x) =>
      x.updatedAt ? { ...x, updatedAt: clampIso(x.updatedAt, latestAllowedMs) ?? x.updatedAt } : x,
    ),
    recentPlaces: (incomingRest.recentPlaces ?? []).map((x) =>
      x.usedAt ? { ...x, usedAt: clampIso(x.usedAt, latestAllowedMs) ?? x.usedAt } : x,
    ),
    savedPlans: (incomingRest.savedPlans ?? []).map((x) =>
      x.savedAt ? { ...x, savedAt: clampIso(x.savedAt, latestAllowedMs) ?? x.savedAt } : x,
    ),
    calibrationHistory: (incomingRest.calibrationHistory ?? []).map((x) =>
      x.date ? { ...x, date: clampIso(x.date, latestAllowedMs) ?? x.date } : x,
    ),
    stationNotes: (incomingRest.stationNotes ?? []).map((x) =>
      x.updatedAt ? { ...x, updatedAt: clampIso(x.updatedAt, latestAllowedMs) ?? x.updatedAt } : x,
    ),
    // Keep an empty map: only a missing one marks a legacy client whose deletions are inferred.
    ...(incomingRest.deleted !== undefined
      ? { deleted: clampProfileDeletions(incomingRest.deleted, latestAllowedMs) ?? {} }
      : {}),
    updatedAt: new Date(clampedIncomingMs).toISOString(),
  };
  const revision = (existing?.revision ?? 0) + 1;
  const { changedFields: _changedFields, ...merged } = mergeProfilesByTime(
    incoming,
    existing,
    baseRevision,
    nowMs,
    latestAllowedMs,
    revision,
  );
  return { ...merged, revision };
}

function mergeProfilesByTime(
  incoming: SyncedUserProfile,
  existing: SyncedUserProfile | null,
  baseRevision: number | undefined,
  nowMs: number,
  latestAllowedMs: number,
  revision: number,
): SyncedUserProfile {
  const incomingMs = parseMs(incoming.updatedAt);
  const incomingIso = incoming.updatedAt;

  if (!existing) {
    const cleanDeleted = mergeProfileDeletions(incoming.deleted, undefined);
    return {
      ...incoming,
      favorites: mergeCollectionWithTombstones<SavedPlace>({
        incoming: incoming.favorites ?? [],
        existing: [],
        getKey: (x) => x.id,
        getTimestampMs: (x) => parseMs(x.updatedAt),
        incomingIsNewer: true,
        tombstones: cleanDeleted?.favorites,
        limit: 50,
      }),
      recentPlaces: mergeCollectionWithTombstones<RecentPlace>({
        incoming: incoming.recentPlaces ?? [],
        existing: [],
        getKey: (x) => x.id,
        getTimestampMs: (x) => parseMs(x.usedAt),
        incomingIsNewer: true,
        tombstones: cleanDeleted?.recentPlaces,
        clearedAtIso: cleanDeleted?.recentClearedAt,
        sortDesc: true,
        limit: 12,
      }),
      savedPlans: mergeCollectionWithTombstones<SavedRoutePlan>({
        incoming: incoming.savedPlans ?? [],
        existing: [],
        getKey: (x) => x.id,
        getTimestampMs: (x) => parseMs(x.savedAt),
        incomingIsNewer: true,
        tombstones: cleanDeleted?.savedPlans,
        sortDesc: true,
        limit: 40,
      }),
      calibrationHistory: mergeCollectionWithTombstones<CalibrationEntry>({
        incoming: incoming.calibrationHistory ?? [],
        existing: [],
        getKey: (x) => x.id,
        getTimestampMs: (x) => parseMs(x.date),
        incomingIsNewer: true,
        tombstones: cleanDeleted?.calibrationHistory,
        sortDesc: true,
        limit: 30,
      }),
      drivenSegments: mergeSegments([], incoming.drivenSegments ?? []),
      stationNotes: mergeCollectionWithTombstones<StationNote>({
        incoming: incoming.stationNotes ?? [],
        existing: [],
        getKey: (x) => x.stationId,
        getTimestampMs: (x) => parseMs(x.updatedAt),
        incomingIsNewer: true,
        tombstones: cleanDeleted?.stationNotes,
        limit: 100,
      }),
      ...(cleanDeleted ? { deleted: cleanDeleted } : { deleted: undefined }),
      updatedAt: incomingIso,
    };
  }

  // Heals profiles stored before clamping existed: a future timestamp counts as "now",
  // so current uploads win again while genuinely stale uploads still lose.
  const storedMs = parseMs(existing.updatedAt);
  const existingMs = storedMs > latestAllowedMs ? nowMs : storedMs;
  // An edit made on top of the latest stored revision wins regardless of clocks.
  // Without a matching revision (concurrent edits, legacy clients) the newer timestamp wins.
  const basedOnLatest =
    typeof baseRevision === 'number' &&
    typeof existing.revision === 'number' &&
    baseRevision >= existing.revision;
  const incomingIsNewer = basedOnLatest || incomingMs >= existingMs;

  const fieldRevisions: NonNullable<SyncedUserProfile['fieldRevisions']> = {};
  const mergeField = <K extends ProfileField>(field: K): SyncedUserProfile[K] => {
    const storedRevision = existing.fieldRevisions?.[field] ?? existing.revision ?? 0;
    // Revision-aware legacy snapshots can update a field only if it has stayed unchanged
    // since their read. An explicit local edit wins over a concurrent edit in write order.
    const takeIncoming = incoming.changedFields
      ? incoming.changedFields.includes(field)
      : incomingIsNewer && (baseRevision === undefined || baseRevision >= storedRevision);
    const value = takeIncoming ? incoming[field] : existing[field];
    fieldRevisions[field] =
      JSON.stringify(value) === JSON.stringify(existing[field]) ? storedRevision : revision;
    return value;
  };

  const existingDeleted = clampProfileDeletions(existing.deleted, latestAllowedMs);
  const incomingDeleted = basedOnLatest
    ? elevateDeletionsOverExisting(incoming.deleted, existing, existingDeleted, latestAllowedMs)
    : incoming.deleted;
  let mergedDeleted = mergeProfileDeletions(incomingDeleted, existingDeleted);
  if (incomingMs > existingMs && incoming.deleted === undefined) {
    const inferred = inferLegacyDeletions(incoming, existing, incomingMs, incomingIso);
    mergedDeleted = mergeProfileDeletions(mergedDeleted, inferred);
  }

  const healTs = (iso?: string) => {
    const ms = parseMs(iso);
    return ms > latestAllowedMs ? nowMs : ms;
  };

  return {
    vehicles: mergeField('vehicles'),
    activeVehicleId: mergeField('activeVehicleId'),
    options: mergeField('options'),
    homePlace: mergeField('homePlace'),
    workPlace: mergeField('workPlace'),
    fieldRevisions,
    favorites: mergeCollectionWithTombstones<SavedPlace>({
      incoming: incoming.favorites ?? [],
      existing: existing.favorites ?? [],
      getKey: (x) => x.id,
      getTimestampMs: (x) => healTs(x.updatedAt),
      incomingIsNewer,
      tombstones: mergedDeleted?.favorites,
      limit: 50,
    }),
    recentPlaces: mergeCollectionWithTombstones<RecentPlace>({
      incoming: incoming.recentPlaces ?? [],
      existing: existing.recentPlaces ?? [],
      getKey: (x) => x.id,
      getTimestampMs: (x) => healTs(x.usedAt),
      incomingIsNewer,
      tombstones: mergedDeleted?.recentPlaces,
      clearedAtIso: mergedDeleted?.recentClearedAt,
      sortDesc: true,
      limit: 12,
    }),
    savedPlans: mergeCollectionWithTombstones<SavedRoutePlan>({
      incoming: incoming.savedPlans ?? [],
      existing: existing.savedPlans ?? [],
      getKey: (x) => x.id,
      getTimestampMs: (x) => healTs(x.savedAt),
      incomingIsNewer,
      tombstones: mergedDeleted?.savedPlans,
      sortDesc: true,
      limit: 40,
    }),
    calibrationHistory: mergeCollectionWithTombstones<CalibrationEntry>({
      incoming: incoming.calibrationHistory ?? [],
      existing: existing.calibrationHistory ?? [],
      getKey: (x) => x.id,
      getTimestampMs: (x) => healTs(x.date),
      incomingIsNewer,
      tombstones: mergedDeleted?.calibrationHistory,
      sortDesc: true,
      limit: 30,
    }),
    // Learning data is append-only: every device's segments are kept (union by id).
    drivenSegments: mergeSegments(existing.drivenSegments ?? [], incoming.drivenSegments ?? []),
    stationNotes: mergeCollectionWithTombstones<StationNote>({
      incoming: incoming.stationNotes ?? [],
      existing: existing.stationNotes ?? [],
      getKey: (x) => x.stationId,
      getTimestampMs: (x) => healTs(x.updatedAt),
      incomingIsNewer,
      tombstones: mergedDeleted?.stationNotes,
      limit: 100,
    }),
    ...(mergedDeleted ? { deleted: mergedDeleted } : {}),
    updatedAt: new Date(Math.max(incomingMs, existingMs)).toISOString(),
  };
}

/**
 * Raised when the stored profile cannot be read or parsed. Callers must not
 * treat this as "no profile yet": merging against an empty profile and writing
 * the result back would wipe stored items and their tombstones.
 */
export class ProfileReadError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'ProfileReadError';
  }
}

export async function getSyncedProfile(kv?: TelemetryKVLike): Promise<SyncedUserProfile | null> {
  if (!kv) return memoryProfile;
  let raw: string | null;
  try {
    raw = await kv.get(PROFILE_KV_KEY);
  } catch (err) {
    throw new ProfileReadError('KV read failed', { cause: err });
  }
  if (!raw) return null;
  try {
    return JSON.parse(raw) as SyncedUserProfile;
  } catch (err) {
    throw new ProfileReadError('Stored profile is not valid JSON', { cause: err });
  }
}

export interface SaveProfileResult {
  savedAt: string;
  kvEnabled: boolean;
  persistedToKv: boolean;
  kvError?: string;
  profile: SyncedUserProfile;
}

export interface ProfileStore {
  persistent: boolean;
  get(): Promise<SyncedUserProfile | null>;
  save(profile: SyncedUserProfile): Promise<SaveProfileResult>;
}

export class ProfileSyncBindingError extends Error {}
export class ProfileWriteError extends Error {}

/** Node uses file storage with exclusive read-modify-write, or the local-only memory fallback. */
export function localProfileStore(kv?: TelemetryKVLike): ProfileStore {
  return {
    persistent: Boolean(kv),
    get: () => getSyncedProfile(kv),
    save: (profile) => saveSyncedProfile(profile, kv),
  };
}

export async function saveSyncedProfile(
  profile: SyncedUserProfile,
  kv?: TelemetryKVLike,
): Promise<SaveProfileResult> {
  if (!kv) {
    // No await between reading and writing, so parallel saves cannot interleave.
    memoryProfile = mergeProfiles(profile, memoryProfile);
    const { updatedAt } = memoryProfile;
    return {
      savedAt: updatedAt,
      kvEnabled: false,
      persistedToKv: false,
      profile: memoryProfile,
    };
  }
  return kv.exclusive ? kv.exclusive(() => mergeIntoKv(profile, kv)) : mergeIntoKv(profile, kv);
}

async function mergeIntoKv(
  profile: SyncedUserProfile,
  kv: TelemetryKVLike,
): Promise<SaveProfileResult> {
  // Throws ProfileReadError: never merge against a profile we failed to read.
  const existing = await getSyncedProfile(kv);
  const merged = mergeProfiles(profile, existing);

  try {
    await kv.put(PROFILE_KV_KEY, JSON.stringify(merged));
    return { savedAt: merged.updatedAt, kvEnabled: true, persistedToKv: true, profile: merged };
  } catch (err) {
    return {
      savedAt: merged.updatedAt,
      kvEnabled: true,
      persistedToKv: false,
      kvError: err instanceof Error ? err.message : 'KV write failed',
      profile: merged,
    };
  }
}
