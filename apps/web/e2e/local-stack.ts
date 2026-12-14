import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

export const FULLSTACK = process.env.ZL_FULLSTACK === '1';
export const WEB_PORT = 3300;
export const WEB_URL = `http://localhost:${String(WEB_PORT)}`;
export const REDIRECT_URI = 'https://abcdefghijklmnopabcdefghijklmnop.chromiumapp.org/zetalog-link';

// Both Playwright suites run from their respective apps/* package.
const root = resolve(process.cwd(), '../..');

export function readSupabaseEnv() {
  const raw = execFileSync('supabase', ['status', '-o', 'env'], { cwd: root, encoding: 'utf8' });
  const env = new Map(
    [...raw.matchAll(/^([A-Z_]+)="(.*)"$/gm)].map(([, key, value]) => [key, value]),
  );
  const API_URL = env.get('API_URL');
  const ANON_KEY = env.get('ANON_KEY');
  const SERVICE_ROLE_KEY = env.get('SERVICE_ROLE_KEY');
  if (!API_URL || !ANON_KEY || !SERVICE_ROLE_KEY) {
    throw new Error('Start local Supabase before the full-stack tests.');
  }
  return { API_URL, ANON_KEY, SERVICE_ROLE_KEY };
}

export type SupabaseEnv = ReturnType<typeof readSupabaseEnv>;

export function localServer() {
  if (!FULLSTACK) return {};
  const sb = readSupabaseEnv();
  return {
    webServer: {
      cwd: root,
      command: `pnpm --filter @zetalog/web exec next dev --port ${String(WEB_PORT)}`,
      url: `${WEB_URL}/signin`,
      timeout: 120_000,
      env: {
        NEXT_PUBLIC_SUPABASE_URL: sb.API_URL,
        NEXT_PUBLIC_SUPABASE_ANON_KEY: sb.ANON_KEY,
        SUPABASE_SERVICE_ROLE_KEY: sb.SERVICE_ROLE_KEY,
        EXTENSION_OAUTH_REDIRECT_URIS: REDIRECT_URI,
        RESEND_API_KEY: 'dummy-key',
        EMAIL_FROM: 'ZetaLog <test@example.com>',
      },
    },
  };
}
