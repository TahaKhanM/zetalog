import { createIdentifierResolver } from '@/lib/auth-identifier';
import { apiError, clientIpFrom } from '@/lib/http';
import { createRateLimiter } from '@/lib/rate-limit';
import { consumeSharedRateLimit } from '@/lib/shared-rate-limit';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/service';

import { LOGIN_LIMIT_PER_MINUTE, handleAuthLogin } from './handler';

export const dynamic = 'force-dynamic';

// Module scope: shared across requests within one warm server instance.
const limiter = createRateLimiter({ limit: LOGIN_LIMIT_PER_MINUTE, windowMs: 60_000 });

export async function POST(request: Request): Promise<Response> {
  const service = createServiceClient();
  const allowed = await consumeSharedRateLimit(service, {
    bucket: 'auth-login-ip',
    key: clientIpFrom(request),
    nowMs: Date.now(),
    windowMs: 60_000,
    limit: LOGIN_LIMIT_PER_MINUTE,
  });
  if (!allowed)
    return apiError(429, 'rate-limited', 'Too many attempts. Please wait and try again.');
  const supabase = await createClient();
  return handleAuthLogin(request, {
    resolveIdentifier: createIdentifierResolver(service),
    signInWithPassword: async (email, password) => {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      // Only the status crosses back: grant failures all collapse to one
      // user-facing message, and nothing here can echo a credential.
      if (error !== null) return { ok: false, status: error.status };
      return { ok: true };
    },
    rateLimiter: limiter,
    now: () => Date.now(),
  });
}
