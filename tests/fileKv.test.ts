import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApiApp } from '../server/app';
import { createFileKv } from '../server/services/fileKv.js';
import { getSyncedProfile, saveSyncedProfile } from '../server/services/profileSync.js';
import type { SyncedUserProfile } from '../shared/types';
import { DEFAULT_VEHICLES } from '../shared/vehicles';
import { DEFAULT_TRIP_OPTIONS } from '../src/lib/storage';
import { offlineProviders } from './support/offlineProviders';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ortinga-filekv-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  vi.restoreAllMocks();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('File-backed persistent KV for Docker / self-hosting', () => {
  it('keeps the changes of all devices that save at the same time', async () => {
    const kv = createFileKv(await makeTempDir());
    const devices = ['a', 'b', 'c', 'd'];
    await Promise.all(
      devices.map((id) =>
        saveSyncedProfile(
          {
            vehicles: DEFAULT_VEHICLES,
            activeVehicleId: DEFAULT_VEHICLES[0].id,
            options: DEFAULT_TRIP_OPTIONS,
            favorites: [{ id, label: id, lat: 47, lng: 15, tag: 'favorite' }],
            savedPlans: [],
            deleted: {},
            updatedAt: '2026-12-26T10:00:00.000Z',
          } as unknown as SyncedUserProfile,
          kv,
        ),
      ),
    );
    const stored = await getSyncedProfile(kv);
    expect(stored?.favorites.map((f) => f.id).sort()).toEqual(devices);
  });

  it('persists values atomically across separate store instances', async () => {
    const dir = await makeTempDir();
    const kv1 = createFileKv(dir);

    expect(await kv1.get('missing')).toBeNull();
    await kv1.put('profile', JSON.stringify({ name: 'Test EV', soc: 77 }));
    await kv1.put('route', JSON.stringify({ dest: 'Wien' }));

    // Fresh instance simulates container restart
    const kv2 = createFileKv(dir);
    expect(JSON.parse((await kv2.get('profile'))!)).toEqual({ name: 'Test EV', soc: 77 });
    expect(JSON.parse((await kv2.get('route'))!)).toEqual({ dest: 'Wien' });
  });

  it.each(['writeFile', 'rename'] as const)(
    'keeps the committed profile after a failed %s and recovers for concurrent writes',
    async (operation) => {
      const dir = await makeTempDir();
      const kv = createFileKv(dir);
      await kv.put('profile', 'committed');

      const failure = new Error(`Injected ${operation} failure`);
      const writeFile = fs.writeFile;
      let profileDuringWrite: string | null | undefined;
      vi.spyOn(fs, operation).mockImplementationOnce(
        async (tmpPath: Parameters<typeof writeFile>[0]) => {
          if (operation === 'writeFile') await writeFile(tmpPath, 'partial write');
          profileDuringWrite = await kv.get('profile');
          throw failure;
        },
      );

      await expect(kv.put('profile', 'rejected')).rejects.toBe(failure);
      expect(profileDuringWrite).toBe('committed');
      expect(await kv.get('profile')).toBe('committed');
      expect(await fs.readdir(dir)).toEqual(['ortinga-kv.json']);

      await Promise.all([kv.put('telemetry', 'next'), kv.put('route', 'Wien')]);
      expect(await kv.get('profile')).toBe('committed');
      const restartedKv = createFileKv(dir);
      expect(await restartedKv.get('profile')).toBe('committed');
      expect(await restartedKv.get('telemetry')).toBe('next');
      expect(await restartedKv.get('route')).toBe('Wien');
    },
  );

  it('expires entries when expirationTtl elapses', async () => {
    const dir = await makeTempDir();
    const kv = createFileKv(dir);
    await kv.put('ephemeral', 'hello', { expirationTtl: 0.05 });
    expect(await kv.get('ephemeral')).toBe('hello');
    await new Promise((r) => setTimeout(r, 75));
    expect(await kv.get('ephemeral')).toBeNull();
  });
});

describe('File-backed KV with a damaged store', () => {
  it.each(['{"profile": {"value": "tru', '[]', 'null', '"text"'])(
    'rejects reads and writes and leaves the file untouched: %s',
    async (content) => {
      const dir = await makeTempDir();
      const file = path.join(dir, 'ortinga-kv.json');
      await fs.writeFile(file, content, 'utf-8');
      const kv = createFileKv(dir);

      await expect(kv.get('profile')).rejects.toThrow();
      await expect(kv.put('profile', 'new')).rejects.toThrow();
      expect(await fs.readFile(file, 'utf-8')).toBe(content);

      // A repaired file works again without a restart.
      await fs.writeFile(file, '{}', 'utf-8');
      await kv.put('profile', 'new');
      expect(await kv.get('profile')).toBe('new');
    },
  );

  it('drops expired entries on every put and writes compact JSON', async () => {
    const dir = await makeTempDir();
    const file = path.join(dir, 'ortinga-kv.json');
    await fs.writeFile(
      file,
      JSON.stringify({ old: { value: 'x', expiresAtMs: 1 }, keep: { value: 'y' } }),
      'utf-8',
    );
    await createFileKv(dir).put('fresh', 'z');
    expect(await fs.readFile(file, 'utf-8')).toBe('{"keep":{"value":"y"},"fresh":{"value":"z"}}');
  });
});

describe('Callers of a KV whose reads fail', () => {
  it('preserves an unreadable route and reports why it cannot be replanned', async () => {
    const put = vi.fn(async () => {});
    const app = createApiApp(
      () => ({
        TELEMETRY_KV: {
          get: async () => {
            throw new Error('KV down');
          },
          put,
        },
      }),
      offlineProviders(),
    );
    const res = await app.request('/api/active-route/replan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        lat: 47,
        lng: 15,
        currentSocPct: 80,
        destinationLat: 47,
        destinationLng: 15.5,
      }),
    });
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({
      ok: false,
      status: 'route_unavailable',
      persistedToKv: false,
    });
    expect(put).not.toHaveBeenCalled();
    expect((await app.request('/api/active-route')).status).toBe(200);
  });
});

it('preserves independent edits from three devices on disk and resolves explicit field conflicts in write order', async () => {
  const dir = await makeTempDir();
  const kv = createFileKv(dir);
  const updatedAt = '2026-01-01T10:00:00.000Z';
  const base: SyncedUserProfile = {
    vehicles: DEFAULT_VEHICLES,
    activeVehicleId: DEFAULT_VEHICLES[0].id,
    options: DEFAULT_TRIP_OPTIONS,
    homePlace: null,
    workPlace: null,
    favorites: [],
    recentPlaces: [],
    savedPlans: [],
    calibrationHistory: [],
    deleted: {},
    updatedAt,
  };
  const office = { id: 'office', label: 'Office', lat: 47, lng: 15, tag: 'work' as const };
  const snapshots = [
    { ...base, changedFields: ['workPlace'] as const, workPlace: office },
    { ...base, changedFields: ['activeVehicleId'] as const, activeVehicleId: 'other-vehicle' },
    {
      ...base,
      changedFields: ['options'] as const,
      options: { ...base.options, minDestinationSocPct: 25 },
    },
  ];
  for (const writes of [snapshots, [...snapshots].reverse()]) {
    const { profile: initial } = await saveSyncedProfile(base, kv);
    for (const snapshot of writes) {
      await saveSyncedProfile(
        { ...snapshot, changedFields: [...snapshot.changedFields], baseRevision: initial.revision },
        kv,
      );
    }
    expect(await getSyncedProfile(createFileKv(dir))).toMatchObject({
      workPlace: office,
      activeVehicleId: 'other-vehicle',
      options: { minDestinationSocPct: 25 },
    });
    await saveSyncedProfile(
      { ...base, changedFields: ['workPlace'], baseRevision: initial.revision },
      kv,
    );
    expect(await getSyncedProfile(createFileKv(dir))).toMatchObject({
      workPlace: null,
      activeVehicleId: 'other-vehicle',
      options: { minDestinationSocPct: 25 },
    });
  }
});

it('keeps new recent places and re-created IDs when a saved deletion is replayed after restart', async () => {
  const dir = await makeTempDir();
  const stamp = (minute: number) => new Date(Date.UTC(2026, 0, 1, 10, minute)).toISOString();
  const kv = createFileKv(dir);
  const recent = { id: 'graz', label: 'Graz', lat: 47, lng: 15, usedAt: stamp(2) };
  const favorite = { ...recent, id: 'favorite', tag: 'favorite' as const, updatedAt: stamp(2) };
  const { profile: cleared } = await saveSyncedProfile(
    {
      vehicles: DEFAULT_VEHICLES,
      activeVehicleId: DEFAULT_VEHICLES[0].id,
      options: DEFAULT_TRIP_OPTIONS,
      homePlace: null,
      workPlace: null,
      favorites: [],
      recentPlaces: [],
      savedPlans: [],
      calibrationHistory: [],
      deleted: { recentClearedAt: stamp(1), favorites: { favorite: stamp(1) } },
      updatedAt: stamp(1),
    },
    kv,
  );
  const { profile: withNewPlaces } = await saveSyncedProfile(
    {
      ...cleared,
      baseRevision: cleared.revision,
      recentPlaces: [recent],
      favorites: [favorite],
      updatedAt: stamp(2),
    },
    kv,
  );
  const reopened = createFileKv(dir);
  await saveSyncedProfile(
    { ...withNewPlaces, baseRevision: withNewPlaces.revision, updatedAt: stamp(3) },
    reopened,
  );
  expect(await getSyncedProfile(reopened)).toMatchObject({
    recentPlaces: [recent],
    favorites: [favorite],
    deleted: cleared.deleted,
  });
});
