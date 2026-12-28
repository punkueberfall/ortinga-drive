import type { ActiveCarRoute } from '../../shared/types.js';
import type { TelemetryKVLike } from './liveSoc.js';

const ACTIVE_ROUTE_KV_KEY = 'active_car_route_v1';
export const ROUTE_LIFETIME_SECONDS = 48 * 60 * 60;
let memoryActiveRoute: ActiveCarRoute | null = null;

export interface ActiveRouteStore {
  persistent: boolean;
  get(): Promise<ActiveCarRoute | null>;
  /** A null result means the replan lost its revision race. */
  save(route: ActiveCarRoute, expected?: string): Promise<string | null>;
}

// Keep the ISO wire format while ensuring two commits in the same millisecond differ.
export function routeStamp(previous?: string) {
  const prior = Date.parse(previous ?? '');
  return new Date(Math.max(Date.now(), Number.isFinite(prior) ? prior + 1 : 0)).toISOString();
}

// One queue for the local server. Worker isolates use the transactional store instead.
let pending: Promise<string | null> = Promise.resolve(null);
export function localRouteStore(kv?: TelemetryKVLike): ActiveRouteStore {
  async function get() {
    if (!kv) return memoryActiveRoute;
    const raw = await kv.get(ACTIVE_ROUTE_KV_KEY);
    return raw ? (JSON.parse(raw) as ActiveCarRoute) : null;
  }
  return {
    persistent: Boolean(kv),
    get,
    save(route, expected) {
      const commit = async () => {
        const previous = await get();
        if (expected !== undefined && previous?.sentAt !== expected) return null;
        const sentAt = routeStamp(previous?.sentAt);
        const stamped = { ...route, sentAt };
        if (kv)
          await kv.put(ACTIVE_ROUTE_KV_KEY, JSON.stringify(stamped), {
            expirationTtl: ROUTE_LIFETIME_SECONDS,
          });
        else memoryActiveRoute = stamped;
        return sentAt;
      };
      if (kv?.exclusive) return kv.exclusive(commit);
      pending = pending.then(commit, commit);
      return pending;
    },
  };
}
