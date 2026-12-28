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
  it('still replans, but does not overwrite the active route it could not read', async () => {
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
      {
        ...offlineProviders(),
        calculateRouteAlternatives: async () => [
          {
            provider: 'osrm',
            geometry: [
              [15, 47],
              [15.5, 47],
            ],
            sampledPoints: [
              { lat: 47, lng: 15, distanceKm: 0, speedKmh: 90 },
              { lat: 47, lng: 15.5, distanceKm: 38, speedKmh: 90 },
            ],
            totalDistanceKm: 38,
            travelTimeMin: 25,
            trafficDelayMin: 0,
            warnings: [],
          },
        ],
      },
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
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, persistedToKv: false });
    expect(put).not.toHaveBeenCalled();
    expect((await app.request('/api/active-route')).status).toBe(200);
  });
});
