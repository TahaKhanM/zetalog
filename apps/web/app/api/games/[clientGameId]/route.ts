import { userIdFromCookies } from '@/lib/auth';
import { userIdFromApiBearer } from '@/lib/extension-auth';
import { readBearerToken } from '@/lib/http';
import { createClient } from '@/lib/supabase/server';
import { createServiceClient } from '@/lib/supabase/service';

import { CORS_HEADERS, handleGameDelete, handleGameRestore } from './handler';

export const dynamic = 'force-dynamic';

async function authenticate(request: Request, service: ReturnType<typeof createServiceClient>) {
  const token = readBearerToken(request);
  if (token !== null) return userIdFromApiBearer(service, token);
  return userIdFromCookies(await createClient());
}

export function OPTIONS(): Response {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ clientGameId: string }> },
): Promise<Response> {
  const { clientGameId } = await context.params;
  const service = createServiceClient();
  return handleGameDelete(request, clientGameId, {
    authenticate: (req) => authenticate(req, service),
    removeGame: async (userId, gameId) => {
      const { data, error } = await service.rpc('remove_owned_game', {
        p_user_id: userId,
        p_client_game_id: gameId,
      });
      if (error !== null) throw new Error(`removeGame: ${error.message}`);
      return data === true;
    },
  });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ clientGameId: string }> },
): Promise<Response> {
  const { clientGameId } = await context.params;
  const service = createServiceClient();
  return handleGameRestore(request, clientGameId, {
    authenticate: (req) => authenticate(req, service),
    restoreGame: async (userId, gameId) => {
      const { data, error } = await service.rpc('restore_owned_game', {
        p_user_id: userId,
        p_client_game_id: gameId,
      });
      if (error !== null) throw new Error(`restoreGame: ${error.message}`);
      // A retry after a lost response finds an already restored game.
      // Read the owned row on both paths to return the same score and verdict.
      const restored = await service
        .from('games')
        .select('status, server_score')
        .eq('user_id', userId)
        .eq('client_game_id', gameId)
        .maybeSingle();
      if (restored.error !== null) throw new Error(`restoreGame(read): ${restored.error.message}`);
      const row = restored.data;
      if (row === null) return null;
      const outcome = row.status;
      if (data !== true && outcome !== 'accepted' && outcome !== 'quarantined') return null;
      if (
        outcome !== 'accepted' &&
        outcome !== 'quarantined' &&
        outcome !== 'rejected' &&
        outcome !== 'user_removed'
      ) {
        throw new Error('restoreGame(read): invalid status');
      }
      if (typeof row.server_score !== 'number') throw new Error('restoreGame(read): invalid score');
      return { id: gameId, outcome, serverScore: row.server_score };
    },
  });
}
