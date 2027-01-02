import type { TripLog } from '../../shared/tripLog';
import type { ActiveCarRoute, SyncedUserProfile } from '../../shared/types';
import { localized } from './i18n';
import { serverText } from './serverTexts';

export type ProfileLoadResult =
  | { status: 'loaded'; profile: SyncedUserProfile | null; kvEnabled: boolean }
  | { status: 'error'; error: string };

export type ProfileSaveResult =
  | { status: 'synced'; savedAt: string; profile: SyncedUserProfile }
  | { status: 'local_only'; savedAt: string; profile: SyncedUserProfile }
  | { status: 'error'; error: string };

export type CarHandoffResult =
  | { status: 'stored_in_kv'; sentAt: string }
  | { status: 'stored_in_memory'; sentAt: string }
  | { status: 'error'; error: string };

const API_TOKEN_KEY = 'sbrp_api_token_v1';

export function getApiToken(): string {
  try {
    return localStorage.getItem(API_TOKEN_KEY) ?? '';
  } catch {
    return '';
  }
}

export function setApiToken(token: string): void {
  try {
    const trimmed = token.trim();
    if (trimmed) localStorage.setItem(API_TOKEN_KEY, trimmed);
    else localStorage.removeItem(API_TOKEN_KEY);
  } catch {
    // Storage unavailable (private mode / quota): the token simply is not remembered.
  }
}

export function unauthorizedMessage(): string {
  return localized(
    'Server verlangt einen Zugangstoken. Bitte in den Einstellungen unter „Server-Zugang“ eintragen.',
    'The server requires an access token. Enter it in Settings under “Server access”.',
  );
}

const SESSION_EXPIRED_DE = 'Anmeldung abgelaufen. Bitte neu anmelden.';
const SESSION_EXPIRED_EN = 'Sign-in expired. Please sign in again.';

export function sessionExpiredMessage(): string {
  return localized(SESSION_EXPIRED_DE, SESSION_EXPIRED_EN);
}

/** True for the session-expired message in either language. */
export function isSessionExpiredMessage(message: string | null | undefined): boolean {
  return message === SESSION_EXPIRED_DE || message === SESSION_EXPIRED_EN;
}

export function offlineMessage(): string {
  return localized('Keine Internetverbindung.', 'No internet connection.');
}

export function unreachableMessage(): string {
  return localized(
    'Server nicht erreichbar. Bitte Verbindung und Anmeldung prüfen.',
    'Server unreachable. Please check your connection and sign-in.',
  );
}

/** Full page navigation that bypasses the service worker, so an auth proxy can show its login. */
export const LOGIN_PATH = '/api/auth/login';

/** Error from an /api call, with a message that can be shown to the user. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/**
 * fetch() for the app's own /api routes. Adds the optional server access token
 * (API_TOKEN on the server) so every call site authenticates the same way.
 *
 * The API itself never redirects fetch() calls. A redirect therefore comes from an auth proxy
 * in front of it (e.g. Cloudflare Access with an expired session). Following it to the
 * foreign login page would only fail CORS with a meaningless "Failed to fetch".
 */
export async function apiFetch(input: string, init: RequestInit = {}): Promise<Response> {
  if (import.meta.env.VITE_DEMO_MODE === '1' && input.startsWith('/api/')) {
    const { demoApiFetch } = await import('./demoApi');
    return demoApiFetch(input, init);
  }
  const headers = new Headers(init.headers);
  const token = getApiToken();
  if (token && !headers.has('Authorization')) headers.set('Authorization', `Bearer ${token}`);
  let res: Response;
  try {
    res = await fetch(input, { ...init, headers, redirect: 'manual' });
  } catch (err) {
    // Aborts and timeouts keep their identity; fetch() reports network failures as TypeError.
    if (init.signal?.aborted || !(err instanceof TypeError)) throw err;
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    throw new ApiError(offline ? offlineMessage() : unreachableMessage(), 0);
  }
  if (res.type === 'opaqueredirect') throw new ApiError(sessionExpiredMessage(), 401);
  return res;
}

/**
 * Parses a JSON API response. Non-2xx answers become an ApiError with the server's
 * `error` text when there is one, so an HTML error page (502 from a proxy) never
 * surfaces as "Unexpected token <".
 */
export async function readJson<T>(res: Response): Promise<T> {
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const body = (data && typeof data === 'object' ? data : {}) as {
      error?: unknown;
      message?: unknown;
    };
    const serverMessage =
      typeof body.error === 'string'
        ? body.error
        : typeof body.message === 'string'
          ? body.message
          : null;
    if (res.status === 401) throw new ApiError(unauthorizedMessage(), 401);
    throw new ApiError(
      (serverMessage && serverText(serverMessage)) ??
        (res.status >= 500
          ? localized(
              `Server vorübergehend nicht erreichbar (HTTP ${res.status}).`,
              `Server temporarily unreachable (HTTP ${res.status}).`,
            )
          : localized(
              `Anfrage abgelehnt (HTTP ${res.status}).`,
              `Request rejected (HTTP ${res.status}).`,
            )),
      res.status,
    );
  }
  if (data === null)
    throw new ApiError(
      localized('Ungültige Antwort vom Server.', 'Invalid response from the server.'),
      res.status,
    );
  return data as T;
}

export interface ApiClientOptions {
  signal?: AbortSignal;
  fetchFn?: typeof fetch;
}

export async function fetchSyncedProfile(
  options: ApiClientOptions = {},
): Promise<ProfileLoadResult> {
  const fetchImpl = options.fetchFn ?? apiFetch;
  try {
    const res = await fetchImpl('/api/profile', { signal: options.signal });
    const data = (await res.json().catch(() => null)) as {
      profile?: SyncedUserProfile | null;
      kvEnabled?: boolean;
      error?: string;
    } | null;
    if (!res.ok || !data) {
      return {
        status: 'error',
        error:
          (data?.error && serverText(data.error)) ||
          localized(
            `Profil konnte nicht geladen werden (HTTP ${res.status}).`,
            `Profile could not be loaded (HTTP ${res.status}).`,
          ),
      };
    }
    return {
      status: 'loaded',
      profile: data.profile ?? null,
      kvEnabled: Boolean(data.kvEnabled),
    };
  } catch (err) {
    return {
      status: 'error',
      error:
        err instanceof Error
          ? err.message
          : localized(
              'Netzwerkfehler beim Profilabruf.',
              'Network error while loading the profile.',
            ),
    };
  }
}

export async function saveSyncedProfileApi(
  payload: SyncedUserProfile,
  options: ApiClientOptions = {},
): Promise<ProfileSaveResult> {
  const fetchImpl = options.fetchFn ?? apiFetch;
  try {
    const res = await fetchImpl('/api/profile', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: options.signal,
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      savedAt?: string;
      kvEnabled?: boolean;
      persistedToKv?: boolean;
      profile?: SyncedUserProfile;
      error?: string;
    } | null;

    if (!res.ok || !data || data.ok === false) {
      return {
        status: 'error',
        error:
          (data?.error && serverText(data.error)) ||
          localized(
            `KV-Speicherung fehlgeschlagen (HTTP ${res.status}).`,
            `Saving to KV failed (HTTP ${res.status}).`,
          ),
      };
    }
    if (data.persistedToKv === true) {
      return {
        status: 'synced',
        savedAt: data.savedAt || payload.updatedAt,
        profile: data.profile ?? payload,
      };
    }
    if (data.kvEnabled === false) {
      return {
        status: 'local_only',
        savedAt: data.savedAt || payload.updatedAt,
        profile: data.profile ?? payload,
      };
    }
    return {
      status: 'error',
      error:
        (data.error && serverText(data.error)) ||
        localized(
          'Cloudflare KV Schreibvorgang wurde nicht bestätigt.',
          'Cloudflare KV write was not confirmed.',
        ),
    };
  } catch (err) {
    return {
      status: 'error',
      error:
        err instanceof Error
          ? err.message
          : localized('Netzwerkfehler bei der Synchronisierung.', 'Network error during sync.'),
    };
  }
}

/** Stores a finished drive recording on the server. Resolves to false on any failure. */
export async function uploadTripLogApi(
  log: TripLog,
  options: ApiClientOptions = {},
): Promise<boolean> {
  const fetchImpl = options.fetchFn ?? apiFetch;
  try {
    const res = await fetchImpl('/api/trips/log', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(log),
      signal: options.signal,
    });
    const data = (await res.json().catch(() => null)) as { ok?: boolean } | null;
    return res.ok && data?.ok === true;
  } catch {
    return false;
  }
}

export async function sendActiveRouteApi(
  payload: ActiveCarRoute,
  options: ApiClientOptions = {},
): Promise<CarHandoffResult> {
  const fetchImpl = options.fetchFn ?? apiFetch;
  try {
    const res = await fetchImpl('/api/active-route', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: options.signal,
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      sentAt?: string;
      kvEnabled?: boolean;
      persistedToKv?: boolean;
      error?: string;
    } | null;

    if (!res.ok || !data || data.ok === false) {
      return {
        status: 'error',
        error:
          (data?.error && serverText(data.error)) ||
          localized(
            `Server-Übergabe fehlgeschlagen (HTTP ${res.status}).`,
            `Server handoff failed (HTTP ${res.status}).`,
          ),
      };
    }
    if (data.persistedToKv === true) {
      return {
        status: 'stored_in_kv',
        sentAt: data.sentAt || payload.sentAt,
      };
    }
    if (data.kvEnabled === false) {
      return {
        status: 'stored_in_memory',
        sentAt: data.sentAt || payload.sentAt,
      };
    }
    return {
      status: 'error',
      error:
        (data.error && serverText(data.error)) ||
        localized(
          'Cloudflare KV Speicherung für Android Auto nicht bestätigt.',
          'Cloudflare KV storage for Android Auto was not confirmed.',
        ),
    };
  } catch (err) {
    return {
      status: 'error',
      error:
        err instanceof Error
          ? err.message
          : localized(
              'Netzwerkfehler bei der Server-Übergabe.',
              'Network error during server handoff.',
            ),
    };
  }
}
