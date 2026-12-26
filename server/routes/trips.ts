import type { Hono } from 'hono';
import { isTripLog, type TripLog } from '../../shared/tripLog.js';
import type { AppEnv } from '../environment.js';
import { getTripLog, saveTripLog } from '../services/tripLogs.js';

/** Strips any unknown top-level keys before long-term KV persistence. */
function sanitizeTripLog(log: TripLog): TripLog {
  return {
    id: log.id,
    vehicleId: log.vehicleId,
    capacityKwh: log.capacityKwh,
    bikeRackMounted: log.bikeRackMounted,
    ...(log.cargoMode ? { cargoMode: log.cargoMode } : {}),
    startedAt: log.startedAt,
    ...(log.endedAt ? { endedAt: log.endedAt } : {}),
    ...(log.uploadedAt ? { uploadedAt: log.uploadedAt } : {}),
    ...(log.segmentsTaken ? { segmentsTaken: log.segmentsTaken } : {}),
    samples: log.samples,
  };
}

export function registerTrips(app: Hono, getEnv: () => AppEnv) {
  app.put('/api/trips/log', async (c) => {
    const env = getEnv();
    const body = await c.req.json().catch(() => null);
    if (!isTripLog(body)) {
      return c.json({ ok: false, error: 'Ungültige Aufzeichnung.' }, 400);
    }
    const res = await saveTripLog(sanitizeTripLog(body), env.TELEMETRY_KV);
    return c.json({ ok: true, ...res });
  });

  app.get('/api/trips/log/:id', async (c) => {
    const log = await getTripLog(c.req.param('id'), getEnv().TELEMETRY_KV);
    return log ? c.json({ ok: true, log }) : c.json({ ok: false, error: 'Nicht gefunden.' }, 404);
  });
}
