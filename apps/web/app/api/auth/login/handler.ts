import { z } from 'zod';

import { emailAddress } from '@/lib/auth-identifier';
import type { IdentifierMatch } from '@/lib/auth-modes';
import { apiError, apiJson, clientIpFrom, readJsonBody, jsonBodyError } from '@/lib/http';
import type { RateLimiter } from '@/lib/rate-limit';

export const LOGIN_LIMIT_PER_MINUTE = 10;

const bodySchema = z.object({
  identifier: emailAddress,
  password: z.string().min(1),
});

export type GrantResult = { ok: true } | { ok: false; status: number | undefined };

export interface AuthLoginDeps {
  resolveIdentifier: (identifier: string) => Promise<IdentifierMatch | null>;
  signInWithPassword: (email: string, password: string) => Promise<GrantResult>;
  rateLimiter: RateLimiter;
  now: () => number;
}

export async function handleAuthLogin(request: Request, deps: AuthLoginDeps): Promise<Response> {
  const body = await readJsonBody(request);
  if (!body.ok) return jsonBodyError(body.reason);
  const parsed = bodySchema.safeParse(body.value);
  if (!parsed.success) {
    return apiError(400, 'bad-request', 'Enter your email and password.');
  }
  const identifier = parsed.data.identifier;
  const nowMs = deps.now();

  const ipAllowed = deps.rateLimiter.check(`ip:${clientIpFrom(request)}`, nowMs);
  const identifierAllowed = deps.rateLimiter.check(`id:${identifier}`, nowMs);
  if (!ipAllowed || !identifierAllowed) {
    return apiError(429, 'rate-limited', 'Too many attempts — wait a minute, then try again.');
  }

  // Keep one grant attempt on both paths and return the same failure message.
  const account = await deps.resolveIdentifier(identifier);
  const grantEmail = account?.primaryEmail.toLowerCase() ?? identifier;

  const granted = await deps.signInWithPassword(grantEmail, parsed.data.password);
  if (!granted.ok) {
    if (granted.status === 429) {
      return apiError(429, 'rate-limited', 'Too many attempts — wait a minute, then try again.');
    }
    return apiError(401, 'invalid-credentials', 'Wrong email or password.');
  }

  return apiJson(200, { ok: true });
}
