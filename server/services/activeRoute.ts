import type { ActiveCarRoute } from '../../shared/types.js';
import type { TelemetryKVLike } from './liveSoc.js';

const ACTIVE_ROUTE_KV_KEY = 'active_car_route_v1';

let memoryActiveRoute: ActiveCarRoute | null = null;

/** Rejects when the stored route cannot be read: that is not the same as "no route". */
export async function getActiveCarRoute(kv?: TelemetryKVLike): Promise<ActiveCarRoute | null> {
  if (kv) {
    const raw = await kv.get(ACTIVE_ROUTE_KV_KEY);
    return raw ? (JSON.parse(raw) as ActiveCarRoute) : null;
  }
  return memoryActiveRoute;
}

export interface SaveActiveRouteResult {
  sentAt: string;
  kvEnabled: boolean;
  persistedToKv: boolean;
  kvError?: string;
}

export async function saveActiveCarRoute(
  route: ActiveCarRoute,
  kv?: TelemetryKVLike,
): Promise<SaveActiveRouteResult> {
  const stamped: ActiveCarRoute = {
    ...route,
    sentAt: new Date().toISOString(),
  };
  const kvEnabled = Boolean(kv);
  if (!kvEnabled) {
    memoryActiveRoute = stamped;
    return { sentAt: stamped.sentAt, kvEnabled: false, persistedToKv: false };
  }

  try {
    await kv!.put(ACTIVE_ROUTE_KV_KEY, JSON.stringify(stamped), {
      expirationTtl: 60 * 60 * 48, // 48 hours
    });
    return { sentAt: stamped.sentAt, kvEnabled: true, persistedToKv: true };
  } catch (err) {
    return {
      sentAt: stamped.sentAt,
      kvEnabled: true,
      persistedToKv: false,
      kvError: err instanceof Error ? err.message : 'KV write failed',
    };
  }
}
