import { workerRouteStore } from './services/workerRouteStore.js';
import { createApiApp, type AppEnv } from './app.js';
import { workerProfileStore, type ProfileSyncNamespace } from './services/workerProfileStore.js';
export { ProfileSync } from './services/workerProfileStore.js';

interface CfEnv extends AppEnv {
  PROFILE_SYNC?: ProfileSyncNamespace;
  ASSETS?: {
    fetch(request: Request): Promise<Response>;
  };
}

export default {
  async fetch(request: Request, env: CfEnv, ctx: unknown): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      const profileStore = workerProfileStore(env.PROFILE_SYNC, env.TELEMETRY_KV);
      const apiApp = createApiApp(() => ({
        ...env,
        PROFILE_STORE: profileStore,
        ROUTE_STORE: workerRouteStore(env.PROFILE_SYNC, env.TELEMETRY_KV),
      }));
      return apiApp.fetch(request, env, ctx as never);
    }

    if (env.ASSETS) {
      const assetRes = await env.ASSETS.fetch(request);
      if (assetRes.status !== 404) {
        return assetRes;
      }
      return env.ASSETS.fetch(new Request(new URL('/index.html', request.url), request));
    }

    return new Response('Ortinga Drive API active. Build frontend assets first.', {
      status: 200,
    });
  },
};
