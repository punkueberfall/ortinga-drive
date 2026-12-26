import { serve } from '@hono/node-server';
import { getConnInfo } from '@hono/node-server/conninfo';
import { serveStatic } from '@hono/node-server/serve-static';
import fs from 'node:fs';
import path from 'node:path';
import { createApiApp } from './app.js';
import { createFileKv } from './services/fileKv.js';

const CONTENT_SECURITY_POLICY =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://tiles.openfreemap.org; font-src 'self' data: https://tiles.openfreemap.org; connect-src 'self' https://tiles.openfreemap.org; worker-src 'self' blob:; child-src 'self' blob:; manifest-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";

const dataDir = process.env.DATA_DIR?.trim();
const localKv = dataDir ? createFileKv(path.resolve(dataDir)) : undefined;

const app = createApiApp(() => ({
  TOMTOM_API_KEY: process.env.TOMTOM_API_KEY,
  ECONTROL_API_KEY: process.env.ECONTROL_API_KEY,
  ECONTROL_REFERER: process.env.ECONTROL_REFERER,
  OCM_API_KEY: process.env.OCM_API_KEY,
  HA_URL: process.env.HA_URL,
  HA_TOKEN: process.env.HA_TOKEN,
  HA_SOC_ENTITY: process.env.HA_SOC_ENTITY,
  EVCC_URL: process.env.EVCC_URL,
  WEBHOOK_SECRET: process.env.WEBHOOK_SECRET,
  API_TOKEN: process.env.API_TOKEN,
  ALLOWED_ORIGINS: process.env.ALLOWED_ORIGINS,
  ALLOW_CLIENT_TELEMETRY_URLS: process.env.ALLOW_CLIENT_TELEMETRY_URLS,
  RATE_LIMIT_RPM: process.env.RATE_LIMIT_RPM,
  TRUST_PROXY: process.env.TRUST_PROXY ?? 'none',
  TELEMETRY_KV: localKv,
}));

// Expose socket IP to rateLimitByIp when running directly behind Node (without proxy headers).
app.use('*', async (c, next) => {
  try {
    const info = getConnInfo(c);
    if (info?.remote?.address) {
      c.set('clientIp' as never, info.remote.address as never);
    }
  } catch {
    // Ignore when conninfo is unavailable (e.g. unit test dispatch).
  }
  await next();
  if (!c.req.path.startsWith('/api/')) {
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Frame-Options', 'DENY');
    c.header('Referrer-Policy', 'no-referrer');
    c.header(
      'Permissions-Policy',
      'geolocation=(self), camera=(), microphone=(), payment=(), usb=()',
    );
    c.header('Content-Security-Policy', CONTENT_SECURITY_POLICY);
  }
});

// Unknown /api/* routes return JSON 404 rather than SPA index.html.
app.all('/api/*', (c) => c.json({ ok: false, error: 'Nicht gefunden.' }, 404));

// In production (e.g. Synology Portainer Docker container), serve built Vite SPA from ./dist
const distDir = path.resolve(process.cwd(), 'dist');
if (fs.existsSync(distDir)) {
  const indexHtmlPath = path.join(distDir, 'index.html');
  const cachedIndexHtml = fs.existsSync(indexHtmlPath)
    ? fs.readFileSync(indexHtmlPath, 'utf-8')
    : '';
  app.use('/*', serveStatic({ root: './dist' }));
  app.get('*', (c) => {
    return c.html(cachedIndexHtml);
  });
}

const port = Number(process.env.PORT || 8787);

console.log(`⚡ Ortinga Drive server listening on http://0.0.0.0:${port}`);

const server = serve({
  fetch: app.fetch,
  port,
  hostname: '0.0.0.0',
});

const shutdown = (signal: string) => {
  console.log(`Received ${signal}, shutting down Ortinga Drive server...`);
  server.close(() => process.exit(0));
};
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
