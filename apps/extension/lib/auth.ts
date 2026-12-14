import { err, ok, type LinkError, type Result } from '@zetalog/shared';
import { z } from 'zod';

import { SUPABASE_ANON_KEY, SUPABASE_URL, WEB_APP_URL } from './endpoints.js';
import { codeFromLinkCallback, createPkceValues } from './pkce.js';
import { singleFlight } from './single-flight.js';

export const SESSION_KEY = 'zl:v1:session';
export const AUTH_STATE_KEY = 'zl:v2:authState';

// New links store a revocable installation credential. Older sessions need one Supabase migration.
export const legacySessionSchema = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1),
  userId: z.string().min(1),
});
export const extensionSessionSchema = z.object({
  kind: z.literal('extension'),
  token: z.string().min(1),
  userId: z.string().min(1),
});
export const sessionSchema = z.union([extensionSessionSchema, legacySessionSchema]);
export type Session = z.infer<typeof sessionSchema>;
export type LegacySession = z.infer<typeof legacySessionSchema>;
export type ExtensionSession = z.infer<typeof extensionSessionSchema>;

const authStateSchema = z.object({ needsRelink: z.boolean() });
const linkedResponseSchema = z.object({ token: z.string().min(1), userId: z.string().min(1) });
const tokenExchangeResponseSchema = z.object({
  credential: z.string().min(1),
  userId: z.string().min(1),
});

const tokenResponseSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  user: z.object({ id: z.string().min(1) }),
});

export type AuthError =
  { readonly reason: 'corrupt-session'; readonly detail: string } | RefreshError;

interface RefreshError {
  readonly reason: 'refresh-failed';
  readonly detail: string;
  readonly status?: number;
}

export type LinkResult = { readonly ok: true } | { readonly ok: false; readonly error: LinkError };

export function classifyIdentityFailure(error: unknown): LinkError {
  const message = error instanceof Error ? error.message : '';
  if (message.includes('The user did not approve access.')) return 'cancelled';
  if (message.includes('Authorization page could not be loaded.')) return 'network';
  if (message.includes('Did not redirect to the right URL.')) return 'invalid-callback';
  if (message.includes('Identity API is disabled in incognito windows.')) {
    return 'identity-unavailable';
  }
  return 'identity-failed';
}

export interface HttpResponse {
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
}

export type FetchLike = (url: string, init: RequestInit) => Promise<HttpResponse>;

export interface AuthStorageArea {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(key: string): Promise<void>;
}

export interface IdentityApi {
  getRedirectURL(path?: string): string;
  launchWebAuthFlow(details: {
    readonly url: string;
    readonly interactive: boolean;
  }): Promise<string | undefined>;
}

export interface AuthConfig {
  readonly supabaseUrl: string;
  readonly anonKey: string;
}

const DEFAULT_CONFIG: AuthConfig = { supabaseUrl: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY };

// Keep tokens and raw response bodies out of errors.
export async function requestRefresh(
  refreshToken: string,
  fetchFn: FetchLike,
  config: AuthConfig = DEFAULT_CONFIG,
): Promise<Result<LegacySession, RefreshError>> {
  let response: HttpResponse;
  try {
    response = await fetchFn(`${config.supabaseUrl}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        apikey: config.anonKey,
        authorization: `Bearer ${config.anonKey}`,
      },
      body: JSON.stringify({ refresh_token: refreshToken }),
    });
  } catch {
    return err({ reason: 'refresh-failed', detail: 'network error' });
  }
  if (!response.ok) {
    return err({
      reason: 'refresh-failed',
      status: response.status,
      detail: `status ${String(response.status)}`,
    });
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return err({ reason: 'refresh-failed', detail: 'malformed response body' });
  }
  const parsed = tokenResponseSchema.safeParse(body);
  if (!parsed.success) {
    return err({ reason: 'refresh-failed', detail: 'unexpected response shape' });
  }
  return ok({
    accessToken: parsed.data.access_token,
    refreshToken: parsed.data.refresh_token,
    userId: parsed.data.user.id,
  });
}

export interface AuthController {
  read(): Promise<Result<Session | null, AuthError>>;
  accessToken(): Promise<string | null>;
  /** Read the owner without triggering a migration during capture. */
  storedUserId(): Promise<string | null>;
  /** Return only a stored extension credential, without network calls. */
  extensionCredential(): Promise<string | null>;
  /** Migrate a legacy session before returning its owner. */
  userId(): Promise<string | null>;
  isLinked(): Promise<boolean>;
  save(session: Session): Promise<void>;
  beginLink(): Promise<LinkResult>;
  clear(): Promise<void>;
  needsRelink(): Promise<boolean>;
  /** The API retries a 401 once with the returned token. */
  refresh(rejectedToken?: string): Promise<string | null>;
}

export interface AuthDeps {
  readonly fetch: FetchLike;
  readonly config?: AuthConfig;
  readonly apiBaseUrl?: string;
  /** Only the service worker can start a link. */
  readonly identity?: IdentityApi;
}

export function createAuthController(area: AuthStorageArea, deps: AuthDeps): AuthController {
  const config = deps.config ?? DEFAULT_CONFIG;
  const apiBaseUrl = deps.apiBaseUrl ?? WEB_APP_URL;

  // An unlink or a new credential invalidates outstanding work for the old session.
  let revision = 0;

  async function read(): Promise<Result<Session | null, AuthError>> {
    const started = revision;
    const raw = await area.get(SESSION_KEY);
    if (started !== revision) return read();
    const value = raw[SESSION_KEY];
    if (value === undefined) return ok(null);
    const parsed = sessionSchema.safeParse(value);
    if (!parsed.success) return err({ reason: 'corrupt-session', detail: parsed.error.message });
    return ok(parsed.data);
  }

  async function save(session: Session): Promise<void> {
    revision += 1;
    await area.set({ [SESSION_KEY]: session, [AUTH_STATE_KEY]: { needsRelink: false } });
  }

  async function clear(needsRelink: boolean): Promise<void> {
    revision += 1;
    await Promise.all([area.remove(SESSION_KEY), area.set({ [AUTH_STATE_KEY]: { needsRelink } })]);
  }

  async function linkedRequest(path: string, init: RequestInit): Promise<HttpResponse | null> {
    try {
      return await deps.fetch(`${apiBaseUrl}${path}`, init);
    } catch {
      return null;
    }
  }

  async function parseLinked<T>(
    response: HttpResponse | null,
    schema: z.ZodType<T>,
  ): Promise<T | null> {
    if (!response?.ok) return null;
    try {
      const parsed = schema.safeParse(await response.json());
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  async function exchangeLinkCode(
    code: string,
    verifier: string,
    redirectUri: string,
  ): Promise<ExtensionSession | null> {
    const response = await linkedRequest('/api/extension/link/token', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code, codeVerifier: verifier, redirectUri }),
    });
    const linked = await parseLinked(response, tokenExchangeResponseSchema);
    return linked && { kind: 'extension', token: linked.credential, userId: linked.userId };
  }

  // Migration and ordinary 401 retries must share the single-use token exchange.
  const refreshLegacy = singleFlight(async (session: LegacySession): Promise<string | null> => {
    const started = revision;
    const refreshed = await requestRefresh(session.refreshToken, deps.fetch, config);
    if (revision !== started) return null;
    if (!refreshed.ok) {
      const { status } = refreshed.error;
      if (status === 400 || status === 401 || status === 403) await clear(true);
      return null;
    }
    await save(refreshed.value);
    return refreshed.value.accessToken;
  });

  async function migrate(session: LegacySession): Promise<string | null> {
    let token = session.accessToken;
    for (let attempt = 0; attempt < 2; attempt++) {
      const started = revision;
      const response = await linkedRequest('/api/extension/migrate', {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      });
      const linked = await parseLinked(response, linkedResponseSchema);
      if (revision !== started) return null;
      if (linked !== null) {
        await save({ kind: 'extension', ...linked });
        return linked.token;
      }
      // The server still accepts a legacy JWT during a migration outage.
      if (response?.status !== 401) return token;
      if (attempt === 1) break;
      const refreshed = await refreshLegacy(session);
      if (refreshed === null) return null;
      token = refreshed;
    }
    await clear(true);
    return null;
  }

  const accessToken = singleFlight(async (): Promise<string | null> => {
    const current = await read();
    if (!current.ok || current.value === null) return null;
    return 'kind' in current.value ? current.value.token : migrate(current.value);
  });

  async function storedUserId(): Promise<string | null> {
    const result = await read();
    return result.ok && result.value !== null ? result.value.userId : null;
  }

  const beginLinkShared = singleFlight(async (): Promise<LinkResult> => {
    const started = revision;
    const identity = deps.identity;
    if (identity === undefined) return { ok: false, error: 'identity-unavailable' };
    const redirectUri = identity.getRedirectURL('zetalog-link');

    // Check the extension ID before opening an interactive sign-in window.
    const status = await linkedRequest(
      `/api/extension/link/status?redirect_uri=${encodeURIComponent(redirectUri)}`,
      { method: 'GET' },
    );
    if (status === null) return { ok: false, error: 'network' };
    if (status.status === 409) return { ok: false, error: 'extension-not-enabled' };
    if (!status.ok) return { ok: false, error: 'server' };

    const pkce = await createPkceValues();
    const authorizeUrl = new URL('/api/extension/link/authorize', apiBaseUrl);
    authorizeUrl.searchParams.set('redirect_uri', redirectUri);
    authorizeUrl.searchParams.set('code_challenge', pkce.challenge);
    authorizeUrl.searchParams.set('code_challenge_method', 'S256');
    authorizeUrl.searchParams.set('state', pkce.state);

    let callback: string | undefined;
    try {
      callback = await identity.launchWebAuthFlow({
        url: authorizeUrl.toString(),
        interactive: true,
      });
    } catch (error) {
      return { ok: false, error: classifyIdentityFailure(error) };
    }
    const code = codeFromLinkCallback(callback, redirectUri, pkce.state);
    if (code === null) return { ok: false, error: 'invalid-callback' };
    const session = await exchangeLinkCode(code, pkce.verifier, redirectUri);
    if (session === null) return { ok: false, error: 'exchange-failed' };
    if (revision !== started) return { ok: false, error: 'cancelled' };
    await save(session);
    return { ok: true };
  });

  return {
    read,

    accessToken,
    storedUserId,

    async extensionCredential() {
      const result = await read();
      if (!result.ok || result.value === null || !('kind' in result.value)) return null;
      return result.value.token;
    },

    async userId() {
      return (await accessToken()) === null ? null : storedUserId();
    },

    async isLinked() {
      const result = await read();
      if (!result.ok) {
        await clear(true);
        return false;
      }
      return result.value !== null;
    },

    save,
    beginLink: beginLinkShared,
    clear: () => clear(false),

    async needsRelink() {
      const raw = await area.get(AUTH_STATE_KEY);
      const parsed = authStateSchema.safeParse(raw[AUTH_STATE_KEY]);
      return parsed.success && parsed.data.needsRelink;
    },

    async refresh(rejectedToken) {
      const current = await read();
      if (!current.ok || current.value === null) return null;
      const session = current.value;
      const token = 'kind' in session ? session.token : session.accessToken;
      if (rejectedToken !== undefined && token !== rejectedToken) return null;
      if (!('kind' in session)) return refreshLegacy(session);
      await clear(true);
      return null;
    },
  };
}
