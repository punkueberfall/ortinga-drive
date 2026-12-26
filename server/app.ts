import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { corsForAllowedOrigins, requireApiToken } from './middleware/security.js';
import { limitFailedAuth, rateLimitByIp } from './middleware/rateLimit.js';
import { registerTelemetry } from './routes/telemetry.js';
import { registerProfile } from './routes/profile.js';
import { registerStations } from './routes/stations.js';
import { registerPlanning } from './routes/planning.js';
import { registerTrips } from './routes/trips.js';
import { defaultProviders, type PlanningProviders } from './planning/providers.js';
import type { AppEnv } from './environment.js';
import { logEvent } from './lib/log.js';
export type { AppEnv } from './environment.js';
export { resolveHomeAssistantCredentials } from './routes/telemetry.js';

const PRIVATE_API_PREFIXES = [
  '/api/profile',
  '/api/active-route',
  '/api/telemetry/',
  '/api/trips/',
  '/api/live-soc/',
  '/api/auth/',
];

function scrubSecrets(text: string | undefined): string | undefined {
  if (!text) return text;
  return text.replace(/([?&](?:key|apikey|token|secret)=)[^&\s]+/gi, '$1[REDACTED]');
}

const jsonTooLarge = (c: { json: (body: unknown, status: 413) => Response }) =>
  c.json({ ok: false, error: 'Anfrage zu groß.' }, 413);

export function createApiApp(getEnv: () => AppEnv, overrides: Partial<PlanningProviders> = {}) {
  const app = new Hono();

  // Request ID + baseline security headers on every API response.
  app.use('/api/*', async (c, next) => {
    const incoming = c.req.header('x-request-id');
    const id = incoming && /^[\w-]{8,64}$/.test(incoming) ? incoming : crypto.randomUUID();
    c.set('requestId' as never, id as never);
    await next();
    c.header('X-Request-Id', id);
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Frame-Options', 'DENY');
    c.header('Referrer-Policy', 'no-referrer');
    if (PRIVATE_API_PREFIXES.some((prefix) => c.req.path.startsWith(prefix))) {
      c.header('Cache-Control', 'no-store');
    }
  });
  app.use('/api/*', corsForAllowedOrigins(getEnv));
  app.use('/api/*', limitFailedAuth(getEnv));
  app.use('/api/*', requireApiToken(getEnv));

  // Streamed body-size limits (protects against chunked-encoding memory exhaustion).
  const limit64k = bodyLimit({ maxSize: 64 * 1024, onError: jsonTooLarge });
  const limit512k = bodyLimit({ maxSize: 512 * 1024, onError: jsonTooLarge });
  const limitTripLog = bodyLimit({
    maxSize: 1_500_000,
    onError: (c) => c.json({ ok: false, error: 'Aufzeichnung zu groß.' }, 413),
  });
  app.use('/api/route/*', limit64k);
  app.use('/api/chargers/*', limit64k);
  app.use('/api/active-route/replan', limit64k);
  app.use('/api/telemetry/push', limit64k);
  app.use('/api/live-soc/fetch', limit64k);
  app.use('/api/test-tomtom', limit64k);
  app.use('/api/test-econtrol', limit64k);
  app.use('/api/profile', limit512k);
  app.use('/api/active-route', limit512k);
  app.use('/api/trips/log', limitTripLog);

  // Per-IP rate limiting across all expensive, geocoding, and auth-sensitive endpoints.
  const limit = rateLimitByIp(getEnv);
  app.use('/api/route/*', limit);
  app.use('/api/chargers/*', limit);
  app.use('/api/active-route/replan', limit);
  app.use('/api/geocode', limit);
  app.use('/api/reverse-geocode', limit);
  app.use('/api/auth/check', limit);
  app.use('/api/telemetry/push', limit);
  app.use('/api/live-soc/fetch', limit);
  app.use('/api/test-tomtom', limit);
  app.use('/api/test-econtrol', limit);

  app.get('/api/health', (c) => {
    const env = getEnv();
    return c.json({
      status: 'ok',
      service: 'Ortinga Drive',
      serverTomTomConfigured: Boolean(env.TOMTOM_API_KEY),
      serverEControlConfigured: Boolean(env.ECONTROL_API_KEY),
      serverOcmConfigured: Boolean(env.OCM_API_KEY),
      serverHaConfigured: Boolean(env.HA_URL && env.HA_TOKEN),
      kvPersistenceEnabled: Boolean(env.TELEMETRY_KV),
      authRequired: Boolean(env.API_TOKEN),
      timestamp: new Date().toISOString(),
    });
  });

  // Opened as a page navigation: an auth proxy (e.g. Cloudflare Access) shows its login first,
  // then sends the browser back here and on to the app.
  app.get('/api/auth/login', (c) => {
    c.header('Cache-Control', 'no-store');
    return c.redirect('/');
  });

  // Protected by requireApiToken: lets clients verify their token.
  app.get('/api/auth/check', (c) => c.json({ ok: true }));

  app.onError((err, c) => {
    const requestId = (c.get('requestId' as never) as string | undefined) ?? 'unknown';
    logEvent('error', 'api_error', {
      requestId,
      method: c.req.method,
      path: c.req.routePath,
      error: err.name,
      message: scrubSecrets(err.message),
      stack: scrubSecrets(err.stack?.split('\n').slice(0, 6).join('\n')),
    });
    c.header('X-Request-Id', requestId);
    return c.json({ error: 'Anfrage konnte nicht verarbeitet werden.', requestId }, 500);
  });
  // Custom providers must never share cached results with the production providers.
  const defaults = defaultProviders();
  const providers = Object.keys(overrides).length
    ? { ...defaults, cache: undefined, ...overrides }
    : defaults;
  registerProfile(app, getEnv, providers);
  registerStations(app, getEnv);
  registerTelemetry(app, getEnv);
  registerTrips(app, getEnv);
  registerPlanning(app, getEnv, providers);
  return app;
}
