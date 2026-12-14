import { z } from 'zod';

import { emailAddress } from '@/lib/auth-identifier';
import { classifyLookup, type IdentifierMatch } from '@/lib/auth-modes';
import { apiError, apiJson, clientIpFrom, readJsonBody, jsonBodyError } from '@/lib/http';
import type { RateLimiter } from '@/lib/rate-limit';

export const LOOKUP_LIMIT_PER_MINUTE = 10;

const bodySchema = z.object({ email: emailAddress });

export interface AuthLookupDeps {
  resolveIdentifier: (email: string) => Promise<IdentifierMatch | null>;
  rateLimiter: RateLimiter;
  now: () => number;
}

export async function handleAuthLookup(request: Request, deps: AuthLookupDeps): Promise<Response> {
  const body = await readJsonBody(request);
  if (!body.ok) return jsonBodyError(body.reason);
  const parsed = bodySchema.safeParse(body.value);
  if (!parsed.success) {
    return apiError(400, 'bad-request', 'Enter a valid email address.');
  }
  const email = parsed.data.email;
  const nowMs = deps.now();

  const ipAllowed = deps.rateLimiter.check(`ip:${clientIpFrom(request)}`, nowMs);
  const emailAllowed = deps.rateLimiter.check(`email:${email}`, nowMs);
  if (!ipAllowed || !emailAllowed) {
    return apiError(429, 'rate-limited', 'Too many attempts — wait a minute, then try again.');
  }

  const mode = classifyLookup(await deps.resolveIdentifier(email));
  return apiJson(200, mode);
}
