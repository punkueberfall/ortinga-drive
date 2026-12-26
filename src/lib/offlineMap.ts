/**
 * Saves the map along a planned route for driving without a connection. public/offline-map.js
 * serves it from the service worker. The limits come from the OpenFreeMap terms
 * (https://openfreemap.org/tos/): started by the user, per download at most 3,000 tiles, 50 MB
 * and 4 parallel requests.
 */
const HOST = 'https://tiles.openfreemap.org';
const CACHE = 'offline-map-v1';
export const MAX_FILES = 2900;
export const MAX_BYTES = 50_000_000;
const PARALLEL = 4;
/** Below this the few tiles are the largest of all and show whole countries. */
const MIN_ZOOM = 5;
const MAX_ZOOM = 14;
/** The relief background of the map styles ends here. */
const RELIEF_MAX_ZOOM = 6;

const tileX = (lng: number, z: number) => ((lng + 180) / 360) * 2 ** z;
const tileY = (lat: number, z: number) =>
  ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** z;

/**
 * Tiles within half a tile of the route as "z/x/y", low zoom first. Detail levels that would
 * exceed `max` are left out; the map then enlarges the last saved level.
 */
export function routeTiles(geometry: Array<[number, number]>, max = MAX_FILES): string[] {
  const tiles: string[] = [];
  for (let z = MIN_ZOOM; z <= MAX_ZOOM; z++) {
    const level = new Set<string>();
    let last: [number, number] | undefined;
    for (const [lng, lat] of geometry) {
      const point: [number, number] = [tileX(lng, z), tileY(lat, z)];
      const from = last ?? point;
      const steps = Math.max(
        1,
        Math.ceil(2 * Math.max(Math.abs(point[0] - from[0]), Math.abs(point[1] - from[1]))),
      );
      for (let i = 1; i <= steps; i++) {
        const x = from[0] + ((point[0] - from[0]) * i) / steps;
        const y = from[1] + ((point[1] - from[1]) * i) / steps;
        for (const tx of [x - 0.5, x + 0.5])
          for (const ty of [y - 0.5, y + 0.5])
            if (tx >= 0 && ty >= 0 && tx < 2 ** z && ty < 2 ** z)
              level.add(`${z}/${Math.floor(tx)}/${Math.floor(ty)}`);
      }
      last = point;
    }
    if (tiles.length + level.size > max) break;
    tiles.push(...level);
  }
  return tiles;
}

/** Style, icons and fonts both map themes need, independent of the route. */
function baseFiles(): string[] {
  const fonts = ['Regular', 'Bold', 'Italic'].flatMap((font) =>
    ['0-255', '256-511', '8192-8447'].map((r) => `${HOST}/fonts/Noto%20Sans%20${font}/${r}.pbf`),
  );
  return [`${HOST}/styles/dark`, `${HOST}/styles/liberty`, ...fonts];
}

interface MapStyle {
  sprite?: string;
}

export interface OfflineProgress {
  done: number;
  total: number;
  bytes: number;
}

/** Downloads what is still missing. Resolves to false when the size limit ended it early. */
export async function downloadOfflineMap(
  geometry: Array<[number, number]>,
  onProgress: (progress: OfflineProgress) => void,
  signal: AbortSignal,
): Promise<boolean> {
  const cache = await caches.open(CACHE);
  const load = async (url: string) => {
    const response = await fetch(url, { signal, cache: 'no-cache' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response;
  };
  // Tile addresses change weekly, so they come from the current index.
  const index = await load(`${HOST}/planet`);
  const template = ((await index.clone().json()) as { tiles: string[] }).tiles[0];
  if (typeof template !== 'string' || !template.startsWith(`${HOST}/`)) {
    throw new Error('Unexpected tile template origin');
  }
  await cache.put(`${HOST}/planet`, index);
  const style = await load(`${HOST}/styles/dark`);
  const { sprite: rawSprite } = (await style.json()) as MapStyle;
  const sprite =
    typeof rawSprite === 'string' && rawSprite.startsWith(`${HOST}/`) ? rawSprite : undefined;

  const relief = routeTiles(geometry).filter((t) => Number(t.split('/')[0]) <= RELIEF_MAX_ZOOM);
  const base = [
    ...baseFiles(),
    ...(sprite ? ['.json', '.png', '@2x.json', '@2x.png'].map((end) => sprite + end) : []),
    ...relief.map((t) => `${HOST}/natural_earth/ne2sr/${t}.png`),
  ];
  const files = [
    ...base.map((url) => ({ url, key: url })),
    ...routeTiles(geometry, MAX_FILES - base.length).map((tile) => {
      const [z, x, y] = tile.split('/');
      return {
        url: template.replace('{z}', z).replace('{x}', x).replace('{y}', y),
        key: `${HOST}/planet/${tile}.pbf`,
      };
    }),
  ];

  const stored = new Set((await cache.keys()).map((request) => request.url));
  const missing = files.filter((file) => !stored.has(file.key));
  const progress = { done: files.length - missing.length, total: files.length, bytes: 0 };
  onProgress({ ...progress });
  await Promise.all(
    Array.from({ length: PARALLEL }, async () => {
      for (let file = missing.shift(); file; file = missing.shift()) {
        if (progress.bytes >= MAX_BYTES) return;
        const response = await fetch(file.url, { signal });
        // Areas without any map data have no tile.
        if (response.ok) {
          const body = await response.arrayBuffer();
          // The limit is about traffic, and tiles arrive compressed.
          progress.bytes += Number(response.headers.get('content-length')) || body.byteLength;
          const type = response.headers.get('content-type') ?? 'application/octet-stream';
          await cache.put(file.key, new Response(body, { headers: { 'content-type': type } }));
        } else if (response.status !== 404) {
          throw new Error(`HTTP ${response.status}`);
        }
        progress.done++;
        onProgress({ ...progress });
      }
    }),
  );
  return progress.done === progress.total;
}

export const hasOfflineMap = () => caches.has(CACHE);
export const deleteOfflineMap = () => caches.delete(CACHE);
