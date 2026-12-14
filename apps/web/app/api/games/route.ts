import { getRecentGamesForUser } from '@/lib/db/queries';
import { userIdFromApiBearer } from '@/lib/extension-auth';
import { createSubmitPort } from '@/lib/games/port';
import { createServiceClient } from '@/lib/supabase/service';

import { CORS_HEADERS, handleGamesGet, handleGamesPost } from './handler';

export const dynamic = 'force-dynamic';

const BACKFILL_LIMIT = 500;

export function OPTIONS(): Response {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export function POST(request: Request): Promise<Response> {
  const service = createServiceClient();
  return handleGamesPost(request, {
    authenticateBearer: (token) => userIdFromApiBearer(service, token),
    port: createSubmitPort(service),
    now: () => Date.now(),
  });
}

export function GET(request: Request): Promise<Response> {
  const service = createServiceClient();
  return handleGamesGet(request, {
    authenticateBearer: (token) => userIdFromApiBearer(service, token),
    listGames: (userId) => getRecentGamesForUser(service, userId, BACKFILL_LIMIT),
  });
}
