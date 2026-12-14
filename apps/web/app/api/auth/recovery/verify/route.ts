import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/service';

import { handleRecoveryVerify, recoveryPolicy } from '../handler';

export const dynamic = 'force-dynamic';

const policy = recoveryPolicy('verify');

export async function POST(request: Request): Promise<Response> {
  return handleRecoveryVerify(request, {
    ...policy(createServiceClient()),
    verify: async (target, code) =>
      (await createClient()).auth.verifyOtp({ email: target, token: code, type: 'recovery' }),
  });
}
