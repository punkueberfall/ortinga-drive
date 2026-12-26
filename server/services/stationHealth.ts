import type { PlannedChargingStop, StationCongestionRisk } from '../../shared/types.js';
import { getCachedJson, setCachedJson } from './kvCache.js';
import type { TelemetryKVLike } from './liveSoc.js';

const HEALTH_TTL_SEC = 60 * 60 * 24 * 30; // 30 days
const MAX_STATIONS_PER_PLAN = 6;
/** After collecting the initial 2-sample baseline, throttle KV writes to at most 1 per 12h per station. */
const KV_WRITE_THROTTLE_MS = 12 * 60 * 60 * 1000;

interface StoredHealthRecord {
  busyPct: number;
  sampleCount: number;
  lastSeenAt: string;
}

function healthKey(stationId: string): string {
  return `health:${stationId.slice(0, 80)}`;
}

/**
 * Piggybacks on live TomTom / OCPDB stall availability responses to maintain anonymous
 * rolling occupancy statistics per station in KV (no user identifiers stored).
 * Attaches `station.congestionRisk` whenever at least 2 historical samples exist.
 */
export async function recordAndEnrichStationHealth(
  stops: PlannedChargingStop[],
  kv?: TelemetryKVLike,
): Promise<void> {
  if (!kv || stops.length === 0) return;

  await Promise.all(
    stops.slice(0, MAX_STATIONS_PER_PLAN).map(async (stop) => {
      const key = healthKey(stop.station.id);
      const existing = await getCachedJson<StoredHealthRecord>(key, kv);
      const avail = stop.station.availability;

      if (avail && avail.total > 0) {
        const busyStalls = Math.min(avail.total, avail.occupied + avail.outOfService);
        const instantBusyPct = Math.round((busyStalls / avail.total) * 100);
        const prevCount = existing?.sampleCount ?? 0;
        const lastSeenMs = existing?.lastSeenAt ? Date.parse(existing.lastSeenAt) : 0;
        const withinThrottleWindow =
          prevCount >= 2 &&
          Number.isFinite(lastSeenMs) &&
          Date.now() - lastSeenMs < KV_WRITE_THROTTLE_MS;

        if (withinThrottleWindow && existing) {
          stop.station.congestionRisk = toRisk(existing);
          return;
        }

        // Blend slowly with rolling weight so one outlier doesn't dominate history
        const alpha = prevCount === 0 ? 1 : Math.max(0.15, 1 / (prevCount + 1));
        const nextBusyPct = Math.round(
          prevCount === 0
            ? instantBusyPct
            : existing!.busyPct * (1 - alpha) + instantBusyPct * alpha,
        );
        const updated: StoredHealthRecord = {
          busyPct: Math.max(0, Math.min(100, nextBusyPct)),
          sampleCount: Math.min(1000, prevCount + 1),
          lastSeenAt: new Date().toISOString(),
        };
        await setCachedJson(key, updated, HEALTH_TTL_SEC, kv);
        if (updated.sampleCount >= 2) {
          stop.station.congestionRisk = toRisk(updated);
        }
      } else if (existing && existing.sampleCount >= 2) {
        stop.station.congestionRisk = toRisk(existing);
      }
    }),
  );
}

function toRisk(record: StoredHealthRecord): StationCongestionRisk {
  return {
    busyPct: record.busyPct,
    sampleCount: record.sampleCount,
    lastSeenAt: record.lastSeenAt,
  };
}
