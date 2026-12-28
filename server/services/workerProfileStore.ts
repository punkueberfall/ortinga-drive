import { handleRouteRequest, expireActiveRoute } from './workerRouteStore.js';
import type { SyncedUserProfile } from '../../shared/types.js';
import type { TelemetryKVLike } from './liveSoc.js';
import {
  getSyncedProfile,
  mergeProfiles,
  ProfileReadError,
  ProfileSyncBindingError,
  ProfileWriteError,
  type ProfileStore,
  type SaveProfileResult,
} from './profileSync.js';

const PROFILE_OBJECT = 'user-profile';
const PROFILE_KEY = 'profile';

interface StoredProfile {
  profile: SyncedUserProfile | null;
}

interface ProfileStorageTransaction {
  setAlarm(time: number): Promise<void>;
  get<T>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
}

interface ProfileObjectState {
  storage: ProfileStorageTransaction & {
    transaction<T>(callback: (txn: ProfileStorageTransaction) => Promise<T>): Promise<T>;
  };
}

export interface ProfileSyncNamespace {
  getByName(name: string): { fetch(request: Request): Promise<Response> };
}

/** Internal Durable Object. Public requests pass through the Worker's auth and payload checks. */
export class ProfileSync {
  constructor(
    private readonly state: ProfileObjectState,
    private readonly env: { TELEMETRY_KV?: TelemetryKVLike },
  ) {}

  async alarm() {
    await expireActiveRoute(this.state.storage);
  }
  async fetch(request: Request): Promise<Response> {
    if (new URL(request.url).pathname === '/active-route')
      return handleRouteRequest(request, this.state.storage, this.env.TELEMETRY_KV);

    if (request.method !== 'GET' && request.method !== 'PUT') {
      return new Response(null, { status: 405 });
    }
    let stored: StoredProfile;
    try {
      stored = await this.loadProfile();
    } catch {
      return Response.json({ error: 'read_failed' }, { status: 503 });
    }
    if (request.method === 'GET') return Response.json(stored.profile);

    const profile = (await request.json()) as SyncedUserProfile;
    const merged = await this.state.storage.transaction(async (txn) => {
      const current = (await txn.get<StoredProfile>(PROFILE_KEY))!.profile;
      // An omission from a legacy payload without a matching revision does not prove a deletion.
      // Preserve additions its sender may not have seen yet. Modern clients send tombstones.
      const incoming =
        profile.deleted === undefined &&
        (profile.baseRevision === undefined || profile.baseRevision !== current?.revision)
          ? { ...profile, deleted: {} }
          : profile;
      const next = mergeProfiles(incoming, current);
      await txn.put<StoredProfile>(PROFILE_KEY, { profile: next });
      return next;
    });
    const result: SaveProfileResult = {
      savedAt: merged.updatedAt,
      kvEnabled: true,
      persistedToKv: true,
      profile: merged,
    };
    return Response.json(result);
  }

  private async loadProfile(): Promise<StoredProfile> {
    const stored = await this.state.storage.get<StoredProfile>(PROFILE_KEY);
    if (stored) return stored;
    // KV I/O stays outside the transaction. An overlapping request may import or save while we read.
    const profile = this.env.TELEMETRY_KV ? await getSyncedProfile(this.env.TELEMETRY_KV) : null;
    if (profile !== null && !Array.isArray(profile.vehicles)) {
      throw new ProfileReadError('Invalid legacy profile');
    }
    return this.state.storage.transaction(async (txn) => {
      const imported = await txn.get<StoredProfile>(PROFILE_KEY);
      if (imported) return imported;
      const initial = { profile };
      await txn.put<StoredProfile>(PROFILE_KEY, initial);
      return initial;
    });
  }
}

/** Legacy Workers can still read KV. Durable Objects are required to acknowledge profile writes. */
export function workerProfileStore(
  namespace?: ProfileSyncNamespace,
  kv?: TelemetryKVLike,
): ProfileStore | undefined {
  if (!namespace) {
    if (!kv) return undefined;
    return {
      persistent: true,
      get: () => getSyncedProfile(kv),
      save: async () => {
        throw new ProfileSyncBindingError('Missing PROFILE_SYNC Durable Object binding');
      },
    };
  }

  const request = (method: 'GET' | 'PUT', profile?: SyncedUserProfile) =>
    namespace.getByName(PROFILE_OBJECT).fetch(
      new Request('https://profile.internal/', {
        method,
        ...(profile && { body: JSON.stringify(profile) }),
      }),
    );

  return {
    persistent: true,
    async get() {
      try {
        const response = await request('GET');
        if (!response.ok) throw new Error('Profile Object read failed');
        return (await response.json()) as SyncedUserProfile | null;
      } catch (cause) {
        throw new ProfileReadError('Durable Object read failed', { cause });
      }
    },
    async save(profile) {
      let response: Response;
      try {
        response = await request('PUT', profile);
      } catch (cause) {
        throw new ProfileWriteError('Durable Object save failed', { cause });
      }
      if (!response.ok) {
        const details = (await response.json().catch(() => null)) as { error?: string } | null;
        if (details?.error === 'read_failed')
          throw new ProfileReadError('Durable Object read failed');
        throw new ProfileWriteError('Durable Object save failed');
      }
      return (await response.json()) as SaveProfileResult;
    },
  };
}
