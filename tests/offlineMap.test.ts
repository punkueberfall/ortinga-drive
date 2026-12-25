import fs from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_BYTES, MAX_FILES, downloadOfflineMap, routeTiles } from '../src/lib/offlineMap';

const line = (km: number): Array<[number, number]> =>
  Array.from({ length: 1200 }, (_, i) => [10 + ((km / 76) * i) / 1199, 47]);

describe('tiles along a route', () => {
  it('covers the route without gaps and with detail on normal trips', () => {
    const tiles = routeTiles(line(300));
    const xs = (z: number) => [
      ...new Set(tiles.filter((t) => t.startsWith(`${z}/`)).map((t) => Number(t.split('/')[1]))),
    ];
    expect(xs(14).length).toBeGreaterThan(150);
    for (const z of [8, 11, 14]) {
      const sorted = xs(z).sort((a, b) => a - b);
      expect(sorted.at(-1)! - sorted[0] + 1).toBe(sorted.length);
    }
    // 10° E, 47° N at zoom 14, worked out with the tan/sec form of the formula.
    expect(tiles).toContain('14/8647/5762');
  });

  it('interpolates between distant points and keeps the limit on long routes', () => {
    expect(new Set(routeTiles([line(300)[0], line(300)[1199]]))).toEqual(
      new Set(routeTiles(line(300))),
    );
    const long = routeTiles(line(3000));
    expect(long.length).toBeLessThanOrEqual(MAX_FILES);
    expect(long.some((t) => t.startsWith('12/'))).toBe(true);
  });
});

describe('download', () => {
  const store = new Map<string, Response>();
  let active = 0;
  let peak = 0;
  let size = 1000;
  const fetchMock = vi.fn(async (url: string) => {
    peak = Math.max(peak, ++active);
    await new Promise((r) => setTimeout(r, 0));
    active--;
    if (url.endsWith('/planet'))
      return Response.json({ tiles: ['https://tiles.openfreemap.org/planet/v7/{z}/{x}/{y}.pbf'] });
    if (url.endsWith('/dark')) return Response.json({ sprite: 'https://tiles.openfreemap.org/s' });
    return new Response(new Uint8Array(size));
  });
  beforeEach(() => {
    store.clear();
    fetchMock.mockClear();
    peak = active = 0;
    size = 1000;
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('caches', {
      open: async () => ({
        put: async (key: string, value: Response) => void store.set(key, value),
        keys: async () => [...store.keys()].map((url) => ({ url })),
      }),
    });
  });
  afterEach(() => vi.unstubAllGlobals());
  const run = () => downloadOfflineMap(line(20), () => {}, new AbortController().signal);

  it('stores tiles without the weekly version, four at a time, and only once', async () => {
    expect(await run()).toBe(true);
    expect(peak).toBe(4);
    expect(fetchMock.mock.calls.some(([url]) => url.includes('/planet/v7/14/'))).toBe(true);
    expect([...store.keys()].some((key) => key.includes('/planet/14/'))).toBe(true);
    expect([...store.keys()].some((key) => key.includes('v7'))).toBe(false);
    fetchMock.mockClear();
    expect(await run()).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('stops at the size limit and continues on the next tap', async () => {
    size = MAX_BYTES / 10;
    expect(await run()).toBe(false);
    const first = store.size;
    expect(first).toBeLessThan(20);
    expect(await run()).toBe(false);
    expect(store.size).toBeGreaterThan(first);
  });
});

describe('service worker', () => {
  const saved: Record<string, string> = {
    'https://tiles.openfreemap.org/planet/14/1/2.pbf': 'saved tile',
    'https://tiles.openfreemap.org/styles/dark': 'saved style',
  };
  /** Loads public/offline-map.js with a fake network and returns what it answers for a URL. */
  function answer(url: string, network: () => Promise<{ ok: boolean; from: string }>) {
    let result: Promise<unknown> | undefined;
    const self = {
      addEventListener: (_: string, listener: (event: object) => void) =>
        listener({
          request: { url, method: 'GET' },
          respondWith: (response: Promise<unknown>) => (result = response),
        }),
    };
    const script = fs.readFileSync('public/offline-map.js', 'utf8');
    new Function('self', 'caches', 'fetch', script)(
      self,
      { match: async (key: string) => saved[key] },
      network,
    );
    return result;
  }
  const offline = async () => {
    throw new TypeError('Failed to fetch');
  };
  const online = async () => ({ ok: true, from: 'network' });
  const host = 'https://tiles.openfreemap.org';

  it('serves saved map data without a connection, whatever the tile version', async () => {
    expect(await answer(`${host}/planet/20270101_x/14/1/2.pbf`, offline)).toBe('saved tile');
    expect(await answer(`${host}/styles/dark`, offline)).toBe('saved style');
    await expect(answer(`${host}/planet/20270101_x/14/9/9.pbf`, offline)).rejects.toThrow();
  });

  it('prefers a fresh style and leaves other requests alone', async () => {
    expect(await answer(`${host}/styles/dark`, online)).toEqual({ ok: true, from: 'network' });
    expect(answer('https://example.org/api/route', online)).toBeUndefined();
  });
});
