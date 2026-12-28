import type { ActiveCarRoute } from '../../shared/types.js';
import type { TelemetryKVLike } from './liveSoc.js';
interface RouteNamespace {
  getByName(name: string): { fetch(request: Request): Promise<Response> };
}
import {
  localRouteStore,
  ROUTE_LIFETIME_SECONDS,
  routeStamp,
  type ActiveRouteStore,
} from './activeRoute.js';

const KEY = 'active-route';
interface Tx {
  get<T>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
  setAlarm(time: number): Promise<void>;
}
export interface RouteStorage {
  transaction<T>(callback: (txn: Tx) => Promise<T>): Promise<T>;
  get<T>(key: string): Promise<T | undefined>;
}
function expires(route: ActiveCarRoute) {
  return Date.parse(route.sentAt) + ROUTE_LIFETIME_SECONDS * 1000;
}

// A named instance separate from the profile. A null value prevents reimport after expiry.
export async function handleRouteRequest(
  req: Request,
  storage: RouteStorage,
  kv?: TelemetryKVLike,
) {
  const payload =
    req.method === 'PUT'
      ? ((await req.json()) as { route: ActiveCarRoute; expected?: string })
      : null;
  const initial = await storage.get<ActiveCarRoute | null>(KEY);
  const legacy = initial === undefined && kv ? await localRouteStore(kv).get() : null;
  const result = await storage.transaction(async (tx) => {
    const stored = await tx.get<ActiveCarRoute | null>(KEY);
    const candidate = stored === undefined ? legacy : stored;
    const current = candidate && expires(candidate) > Date.now() ? candidate : null;
    if (payload) {
      if (payload.expected !== undefined && current?.sentAt !== payload.expected)
        return { conflict: true };
      const next = { ...payload.route, sentAt: routeStamp(current?.sentAt) };
      await tx.put(KEY, next);
      await tx.setAlarm(expires(next));
      return { sentAt: next.sentAt };
    }
    if (stored === undefined || stored !== current) {
      await tx.put(KEY, current);
      if (current) await tx.setAlarm(expires(current));
    }
    return { route: current };
  });
  return Response.json(result, { status: 'conflict' in result ? 409 : 200 });
}

export async function expireActiveRoute(storage: RouteStorage) {
  await storage.transaction(async (tx) => {
    const route = await tx.get<ActiveCarRoute | null>(KEY);
    if (route && expires(route) <= Date.now()) await tx.put(KEY, null);
    else if (route) await tx.setAlarm(expires(route));
  });
}

export function workerRouteStore(ns?: RouteNamespace, kv?: TelemetryKVLike): ActiveRouteStore {
  if (!ns)
    return {
      persistent: Boolean(kv),
      get: localRouteStore(kv).get,
      save: async () => {
        throw new Error('PROFILE_SYNC required for active routes');
      },
    };
  const request = (payload?: { route: ActiveCarRoute; expected?: string }) =>
    ns
      .getByName(KEY)
      .fetch(
        new Request(
          'https://profile.internal/active-route',
          payload ? { method: 'PUT', body: JSON.stringify(payload) } : {},
        ),
      );
  return {
    persistent: true,
    async get() {
      const response = await request();
      if (!response.ok) throw new Error('Active route unavailable');
      return ((await response.json()) as { route: ActiveCarRoute | null }).route;
    },
    async save(route, expected) {
      const response = await request({ route, expected });
      if (response.status === 409) return null;
      if (!response.ok) throw new Error('Active route write failed');
      return ((await response.json()) as { sentAt: string }).sentAt;
    },
  };
}
