import { userIdFromCookies } from '@/lib/auth';
import { getProfile } from '@/lib/db/queries';
import { userIdFromApiBearer } from '@/lib/extension-auth';
import { readBearerToken } from '@/lib/http';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/service';

import { CORS_HEADERS, handleProfileGet, handleProfilePost } from './handler';

export const dynamic = 'force-dynamic';

const UNIQUE_VIOLATION = '23505';

async function authenticate(
  request: Request,
  service: ReturnType<typeof createServiceClient>,
): Promise<string | null> {
  const token = readBearerToken(request);
  if (token !== null) return userIdFromApiBearer(service, token);
  return userIdFromCookies(await createClient());
}

export async function GET(request: Request): Promise<Response> {
  const service = createServiceClient();
  return handleProfileGet({
    authenticate: () => authenticate(request, service),
    readProfile: async (userId) => {
      const profile = await getProfile(service, userId);
      if (profile === null) return null;
      return {
        displayName: profile.display_name,
        independent: profile.independent,
        leaderboardOptOut: profile.leaderboard_opt_out,
      };
    },
  });
}

export async function POST(request: Request): Promise<Response> {
  const service = createServiceClient();
  return handleProfilePost(request, {
    authenticate: () => authenticate(request, service),
    updateProfile: async (userId, changes) => {
      const { error } = await service.rpc('update_profile_settings', {
        p_user_id: userId,
        p_set_display_name: changes.displayName !== undefined,
        p_display_name: changes.displayName ?? null,
        p_set_independent: changes.independent !== undefined,
        p_independent: changes.independent ?? false,
        p_set_leaderboard_opt_out: changes.leaderboardOptOut !== undefined,
        p_leaderboard_opt_out: changes.leaderboardOptOut ?? false,
      });
      if (error === null) return 'ok';
      if (error.code === UNIQUE_VIOLATION) return 'taken';
      throw new Error(`update_profile_settings: ${error.message}`);
    },
  });
}

export function OPTIONS(): Response {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}
