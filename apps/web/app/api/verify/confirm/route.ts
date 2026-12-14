import { z } from 'zod';

import { userIdFromCookies } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/service';

import { handleVerifyConfirm } from './handler';

export const dynamic = 'force-dynamic';

const verificationResponse = z.tuple([
  z.discriminatedUnion('status', [
    z.object({ status: z.literal('ok'), university_name: z.string(), university_slug: z.string() }),
    z.object({
      status: z.literal('incorrect'),
      attempts_remaining: z.number().int().nonnegative(),
    }),
    z.object({
      status: z.enum(['expired', 'locked', 'no-pending', 'unknown-university', 'alias-conflict']),
    }),
  ]),
]);

export async function POST(request: Request): Promise<Response> {
  const service = createServiceClient();
  return handleVerifyConfirm(request, {
    authenticate: async () => userIdFromCookies(await createClient()),
    confirmVerification: async ({ userId, codeHash, nowIso }) => {
      const { data, error } = await service.rpc('confirm_uni_verification', {
        p_user_id: userId,
        p_code_hash: codeHash,
        p_now: nowIso,
      });
      if (error !== null) throw new Error(`confirm_uni_verification: ${error.message}`);
      const [row] = verificationResponse.parse(data);
      if (row.status === 'ok') {
        return {
          status: row.status,
          university: { name: row.university_name, slug: row.university_slug },
        };
      }
      if (row.status === 'incorrect') {
        return { status: row.status, attemptsRemaining: row.attempts_remaining };
      }
      return { status: row.status };
    },
    now: () => Date.now(),
  });
}
