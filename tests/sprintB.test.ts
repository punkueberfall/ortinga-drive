import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createApiApp } from '../server/app.js';
import { clearRateLimitBuckets } from '../server/middleware/rateLimit.js';
import { clientTelemetryUrlAllowed } from '../server/routes/telemetry.js';
import { recordAndEnrichStationHealth } from '../server/services/stationHealth.js';
import { createFileKv } from '../server/services/fileKv.js';
import { validateRoutePlanRequest } from '../server/validation.js';
import { DEFAULT_VEHICLES } from '../shared/vehicles.js';
import { DEFAULT_TRIP_OPTIONS } from '../src/lib/storage.js';
import type { PlannedChargingStop } from '../shared/types.js';
import type { TelemetryKVLike } from '../server/services/liveSoc.js';

describe('Sprint B — Security, KV Quota & Ops Hardening (#58)', () => {
  it('S1: sets security headers on API responses and Cache-Control: no-store on private endpoints', async () => {
    const app = createApiApp(() => ({}));
    const health = await app.request('/api/health');
    expect(health.headers.get('x-content-type-options')).toBe('nosniff');
    expect(health.headers.get('x-frame-options')).toBe('DENY');
    expect(health.headers.get('referrer-policy')).toBe('no-referrer');

    const profile = await app.request('/api/profile');
    expect(profile.headers.get('cache-control')).toBe('no-store');

    const headersFile = fs.readFileSync(path.resolve(process.cwd(), 'public/_headers'), 'utf-8');
    expect(headersFile).toContain('Content-Security-Policy:');
    expect(headersFile).toContain('X-Frame-Options: DENY');
  });

  it('S2: enforces rate limits across /api/auth/check and ignores spoofed headers when TRUST_PROXY=none', async () => {
    clearRateLimitBuckets();
    const app = createApiApp(() => ({
      API_TOKEN: 'tok',
      RATE_LIMIT_RPM: '2',
      TRUST_PROXY: 'none',
    }));

    const r1 = await app.request('/api/auth/check', {
      headers: { Authorization: 'Bearer tok', 'cf-connecting-ip': '10.1.1.1' },
    });
    const r2 = await app.request('/api/auth/check', {
      headers: { Authorization: 'Bearer tok', 'cf-connecting-ip': '10.2.2.2' },
    });
    const r3 = await app.request('/api/auth/check', {
      headers: { Authorization: 'Bearer tok', 'cf-connecting-ip': '10.3.3.3' },
    });
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    // All 3 map to the same non-proxy bucket despite spoofed CF-Connecting-IP headers
    expect(r3.status).toBe(429);
  });

  it('S2: gives every socket address its own bucket on Node', async () => {
    clearRateLimitBuckets();
    const app = createApiApp(() => ({ RATE_LIMIT_RPM: '2', TRUST_PROXY: 'none' }));
    const check = async (remoteAddress: string) =>
      (await app.request('/api/auth/check', {}, { incoming: { socket: { remoteAddress } } }))
        .status;
    expect([await check('10.0.0.1'), await check('10.0.0.1'), await check('10.0.0.1')]).toEqual([
      200, 200, 429,
    ]);
    expect(await check('10.0.0.2')).toBe(200);
  });

  it('S2: limits wrong API tokens on every route and then refuses the right one too', async () => {
    clearRateLimitBuckets();
    const app = createApiApp(() => ({
      API_TOKEN: 'tok',
      RATE_LIMIT_RPM: '2',
      TRUST_PROXY: 'none',
    }));
    const get = async (token: string) =>
      (await app.request('/api/profile', { headers: { Authorization: `Bearer ${token}` } })).status;
    // Valid requests never use up the failure budget.
    for (let i = 0; i < 5; i++) expect(await get('tok')).toBe(200);
    expect([await get('a'), await get('b'), await get('c')]).toEqual([401, 401, 429]);
    expect(await get('tok')).toBe(429);
  });

  it('S4: enforces body limits, sanitizes vehicle imageUrl, and caps chargingCards', async () => {
    const app = createApiApp(() => ({}));

    // Oversized /api/telemetry/push (> 64 KB) is rejected with 413
    const huge = JSON.stringify({ soc: 50, source: 'x'.repeat(70_000) });
    const pushRes = await app.request('/api/telemetry/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: huge,
    });
    expect(pushRes.status).toBe(413);

    // PUT /api/profile strips unsafe vehicle imageUrl and rejects non-array collections
    const badProfileRes = await app.request('/api/profile', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ vehicles: DEFAULT_VEHICLES, favorites: 'not-an-array' }),
    });
    expect(badProfileRes.status).toBe(400);

    const xssProfileRes = await app.request('/api/profile', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        vehicles: [{ ...DEFAULT_VEHICLES[0], imageUrl: 'https://evil.example/track.png' }],
        activeVehicleId: DEFAULT_VEHICLES[0].id,
        options: DEFAULT_TRIP_OPTIONS,
        updatedAt: new Date().toISOString(),
        smuggledSecret: 'should-not-persist',
      }),
    });
    expect(xssProfileRes.status).toBe(200);
    const saved = (await xssProfileRes.json()) as {
      profile: { vehicles: Array<{ imageUrl?: string }>; smuggledSecret?: string };
    };
    expect(saved.profile.vehicles[0].imageUrl).toBeUndefined();
    expect(saved.profile.smuggledSecret).toBeUndefined();

    // validation caps chargingCards at 30
    expect(
      validateRoutePlanRequest({
        origin: { lat: 47, lng: 15 },
        destination: { lat: 48, lng: 16 },
        vehicle: DEFAULT_VEHICLES[0],
        options: {
          ...DEFAULT_TRIP_OPTIONS,
          chargingCards: Array.from({ length: 31 }, (_, i) => ({
            ...DEFAULT_TRIP_OPTIONS.chargingCards[0],
            id: `c-${i}`,
          })),
        },
      }),
    ).toContain('Ladekarten');
  });

  it('S5: blocks loopback and cloud metadata SSRF targets even when allowClientUrls is enabled', () => {
    const open = { authenticated: true, allowClientUrls: true };
    expect(clientTelemetryUrlAllowed('http://127.0.0.1:8123', undefined, open)).toBe(false);
    expect(
      clientTelemetryUrlAllowed('http://169.254.169.254/latest/meta-data/', undefined, open),
    ).toBe(false);
    expect(clientTelemetryUrlAllowed('http://[::1]:8123', undefined, open)).toBe(false);
    expect(clientTelemetryUrlAllowed('http://localhost:8787', undefined, open)).toBe(false);
    expect(clientTelemetryUrlAllowed('http://evcc.local:7070/admin?x=1', undefined, open)).toBe(
      true,
    );

    // No maps.mail.ru mirror left in backend services
    const chargersSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'server/services/chargers.ts'),
      'utf-8',
    );
    const amenitiesSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'server/services/amenities.ts'),
      'utf-8',
    );
    expect(chargersSrc).not.toContain('maps.mail.ru');
    expect(amenitiesSrc).not.toContain('maps.mail.ru');
  });

  it('S6: RouteMap.tsx contains zero innerHTML or setHTML sinks', () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/RouteMap.tsx'),
      'utf-8',
    );
    expect(src).not.toContain('innerHTML');
    expect(src).not.toContain('.setHTML(');
  });

  it('S7: stationHealth throttles repeat KV writes after the initial 2-sample baseline', async () => {
    const store = new Map<string, string>();
    const kv: TelemetryKVLike & { put: ReturnType<typeof vi.fn> } = {
      async get(key) {
        return store.get(key) ?? null;
      },
      put: vi.fn(async (key: string, val: string) => {
        store.set(key, val);
      }),
    };
    const makeStop = (): PlannedChargingStop => ({
      station: {
        id: 'st-throttle',
        name: 'Hub',
        operator: 'IONITY',
        networkId: 'ionity',
        lat: 47.2,
        lng: 15.2,
        maxPowerKw: 350,
        connectorTypes: ['CCS'],
        distanceFromRouteKm: 0.2,
        routeKm: 100,
        source: 'tomtom',
        availability: { total: 4, available: 1, occupied: 3, outOfService: 0, unknown: 0 },
      },
      arrivalSocPct: 20,
      departureSocPct: 80,
      energyAddedKwh: 30,
      chargeTimeMin: 20,
      overheadTimeMin: 3,
      avgChargePowerKw: 90,
      peakChargePowerKw: 150,
      distanceFromStartKm: 100,
      detourKm: 0.4,
      estimatedCostEur: 15,
      priceEurPerKwh: 0.5,
      alternatives: [],
    });

    await recordAndEnrichStationHealth([makeStop()], kv);
    await recordAndEnrichStationHealth([makeStop()], kv);
    // 3rd & 4th immediate calls must NOT burn extra KV writes
    const s3 = makeStop();
    await recordAndEnrichStationHealth([s3], kv);
    await recordAndEnrichStationHealth([makeStop()], kv);

    expect(kv.put).toHaveBeenCalledTimes(2);
    expect(s3.station.congestionRisk?.sampleCount).toBe(2);
  });

  it('S11: fileKv ignores prototype keys safely', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ortinga-kv-'));
    try {
      const kv = createFileKv(dir);
      expect(await kv.get('constructor')).toBeNull();
      expect(await kv.get('toString')).toBeNull();
      await kv.put('normal', 'ok');
      expect(await kv.get('normal')).toBe('ok');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
