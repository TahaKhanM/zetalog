import { z } from 'zod';

import { createIdentifierResolver, emailAddress } from '@/lib/auth-identifier';
import type { IdentifierMatch } from '@/lib/auth-modes';
import { apiError, apiJson, clientIpFrom, readJsonBody, jsonBodyError } from '@/lib/http';
import { createRateLimiter } from '@/lib/rate-limit';
import { consumeSharedRateLimit } from '@/lib/shared-rate-limit';
import { isCompleteCode } from '@/lib/signin';
import type { Db } from '@/lib/supabase/database';

const requestSchema = z.object({ identifier: emailAddress });
const verifySchema = requestSchema.extend({ code: z.string().refine(isCompleteCode) });

interface RecoveryDeps {
  allowIp: (ip: string) => Promise<boolean>;
  resolveIdentifier: (identifier: string) => Promise<IdentifierMatch | null>;
  allowRecipient: (primaryEmail: string) => Promise<boolean>;
}

export interface RecoveryRequestDeps extends RecoveryDeps {
  send: (primaryEmail: string) => Promise<{ error: { status: number | undefined } | null }>;
}

export interface RecoveryVerifyDeps extends RecoveryDeps {
  verify: (primaryEmail: string, code: string) => Promise<{ error: object | null }>;
}

const limits = {
  request: { perMinute: 5, perRecipient: 3, minutes: 60 },
  verify: { perMinute: 10, perRecipient: 10, minutes: 10 },
};

// Keep one local window per endpoint. The database covers concurrent instances.
export function recoveryPolicy(action: keyof typeof limits) {
  const { perMinute, perRecipient, minutes } = limits[action];
  const local = createRateLimiter({ limit: perMinute, windowMs: 60_000 });
  return (service: Db): RecoveryDeps => ({
    resolveIdentifier: createIdentifierResolver(service),
    allowIp: async (ip) =>
      local.check(ip, Date.now()) &&
      consumeSharedRateLimit(service, {
        bucket: `auth-recovery-${action}-ip`,
        key: ip,
        nowMs: Date.now(),
        windowMs: 60_000,
        limit: perMinute,
      }),
    allowRecipient: (target) =>
      consumeSharedRateLimit(service, {
        bucket: `auth-recovery-${action}-recipient`,
        key: target,
        nowMs: Date.now(),
        windowMs: minutes * 60_000,
        limit: perRecipient,
      }),
  });
}

function rateLimited() {
  return apiError(429, 'rate-limited', 'Please wait before trying again.');
}

// An alias and a primary address share one delivery destination and quota.
async function recoveryTarget<T extends { identifier: string }>(
  request: Request,
  deps: RecoveryDeps,
  schema: z.ZodType<T>,
  invalid: string,
): Promise<Response | { target: string; data: T }> {
  if (!(await deps.allowIp(clientIpFrom(request)))) return rateLimited();
  const body = await readJsonBody(request);
  if (!body.ok && body.reason === 'payload-too-large') return jsonBodyError(body.reason);
  const parsed = schema.safeParse(body.ok ? body.value : null);
  if (!parsed.success) return apiError(400, 'bad-request', invalid);
  const identifier = parsed.data.identifier;
  const match = await deps.resolveIdentifier(identifier);
  const target = (match?.primaryEmail ?? identifier).toLowerCase();
  if (!(await deps.allowRecipient(target))) return rateLimited();
  return { target, data: parsed.data };
}

export async function handleRecoveryRequest(
  request: Request,
  deps: RecoveryRequestDeps,
): Promise<Response> {
  const result = await recoveryTarget(request, deps, requestSchema, 'Enter a valid email address.');
  if (result instanceof Response) return result;
  const { error } = await deps.send(result.target);
  // A delivery failure must not disclose whether the account exists.
  return error?.status === 429 ? rateLimited() : apiJson(200, { ok: true });
}

export async function handleRecoveryVerify(
  request: Request,
  deps: RecoveryVerifyDeps,
): Promise<Response> {
  const result = await recoveryTarget(
    request,
    deps,
    verifySchema,
    'Enter the code from your email.',
  );
  if (result instanceof Response) return result;
  const { error } = await deps.verify(result.target, result.data.code);
  if (error !== null) return apiError(400, 'invalid-code', 'That code is invalid or expired.');
  return apiJson(200, { ok: true });
}
