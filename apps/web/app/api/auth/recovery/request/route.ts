import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/service';

import { handleRecoveryRequest, recoveryPolicy } from '../handler';

export const dynamic = 'force-dynamic';

const policy = recoveryPolicy('request');

export async function POST(request: Request): Promise<Response> {
  return handleRecoveryRequest(request, {
    ...policy(createServiceClient()),
    send: async (target) => (await createClient()).auth.resetPasswordForEmail(target),
  });
}
