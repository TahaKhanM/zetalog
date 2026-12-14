import { z } from 'zod';

import { OFFICIAL_EXTENSION_REDIRECT_URI } from './chrome-store';
import { clientSchema, parseEnv } from './env';
import { parseExtensionRedirectUris } from './extension-oauth';

// Server-only tripwire: this module names the service-role key and other secrets.
if (typeof window !== 'undefined')
  throw new Error('lib/env.server.ts must never load in a client bundle');

/** Server-only variables. The service-role key must never reach the browser. */
const serverSchema = z.object({
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  RESEND_API_KEY: z.string().min(1),
  EMAIL_FROM: z.string().min(1),
});

/** Read only by the extension authorize/token routes, never unrelated APIs. */
const extensionOauthSchema = z.object({
  // Comma-separated exact Chrome Identity callback URLs. This is server-only
  // because it defines which installed extension release may receive a code.
  EXTENSION_OAUTH_REDIRECT_URIS: z
    .string()
    .optional()
    .transform((value) =>
      value === undefined || value.trim() === '' ? [] : parseExtensionRedirectUris(value),
    ),
});

/** Client and server-only variables together — the shape server code receives. */
const fullServerSchema = clientSchema.extend(serverSchema.shape);

/** Full server configuration (client vars plus server-only secrets), validated. */
export type ServerEnv = z.infer<typeof fullServerSchema>;

export function serverEnv(): ServerEnv {
  return parseEnv(fullServerSchema, process.env);
}

// Always include the published extension. Extra callbacks support ID rotation.
export function extensionOAuthRedirectUris(): string[] {
  const configured = parseEnv(extensionOauthSchema, process.env).EXTENSION_OAUTH_REDIRECT_URIS;
  return [...new Set([OFFICIAL_EXTENSION_REDIRECT_URI, ...configured])];
}
