import fs from 'node:fs/promises';
import path from 'node:path';
import type { TelemetryKVLike } from './liveSoc.js';

interface StoredEntry {
  value: string;
  expiresAtMs?: number;
}

type StoreShape = Record<string, StoredEntry>;

/**
 * Lightweight, zero-dependency file-backed KV store for Node/Docker/Synology self-hosting.
 * Implements the exact same `TelemetryKVLike` interface as Cloudflare Workers KV so profiles,
 * calibration history, trip logs, active routes, and telemetry survive container restarts.
 */
export function createFileKv(dataDir: string): TelemetryKVLike {
  const filePath = path.join(dataDir, 'ortinga-kv.json');
  let cache: StoreShape | null = null;
  let writeChain: Promise<void> = Promise.resolve();
  let jobChain: Promise<unknown> = Promise.resolve();

  // Only a missing file is an empty store. Anything else throws, or the next put would
  // overwrite a damaged file with an empty one.
  async function load(): Promise<StoreShape> {
    if (cache) return cache;
    let parsed: unknown = {};
    try {
      parsed = JSON.parse(await fs.readFile(filePath, 'utf-8'));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(`${filePath} does not contain a JSON object`);
    }
    const safeStore: StoreShape = Object.create(null);
    for (const [k, v] of Object.entries(parsed as StoreShape)) {
      if (k !== '__proto__' && k !== 'constructor' && k !== 'prototype') {
        safeStore[k] = v;
      }
    }
    // A slower concurrent load must not replace a store that already took writes.
    return (cache ??= safeStore);
  }

  async function flush(store: StoreShape): Promise<void> {
    await fs.mkdir(dataDir, { recursive: true });
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    try {
      await fs.writeFile(tmpPath, JSON.stringify(store), 'utf-8');
      await fs.rename(tmpPath, filePath);
    } catch (err) {
      await fs.rm(tmpPath, { force: true }).catch(() => undefined);
      throw err;
    }
  }

  return {
    async get(key: string): Promise<string | null> {
      const store = await load();
      if (!Object.hasOwn(store, key)) return null;
      const entry = store[key];
      if (!entry) return null;
      if (typeof entry.expiresAtMs === 'number' && Date.now() >= entry.expiresAtMs) {
        delete store[key];
        return null;
      }
      return entry.value;
    },

    async put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void> {
      const run = async () => {
        // Stage changes separately so a failed flush leaves the committed cache intact.
        const store: StoreShape = Object.assign(Object.create(null), await load());
        const now = Date.now();
        for (const [k, entry] of Object.entries(store)) {
          if (typeof entry?.expiresAtMs === 'number' && now >= entry.expiresAtMs) delete store[k];
        }
        const ttlSec = options?.expirationTtl;
        store[key] = {
          value,
          ...(typeof ttlSec === 'number' && Number.isFinite(ttlSec) && ttlSec > 0
            ? { expiresAtMs: now + ttlSec * 1000 }
            : {}),
        };
        await flush(store);
        cache = store;
      };
      writeChain = writeChain.then(run, run);
      return writeChain;
    },

    exclusive<T>(job: () => Promise<T>): Promise<T> {
      const run = jobChain.then(job, job);
      jobChain = run;
      return run;
    },
  };
}
