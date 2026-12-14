import { z } from 'zod';

import { extensionCors, apiError, apiJson } from '@/lib/http';

export const CORS_HEADERS = extensionCors('DELETE, PATCH', 'bearer');

const clientGameIdSchema = z.uuid();

export interface GameDeleteDeps {
  authenticate: (request: Request) => Promise<string | null>;
  removeGame: (userId: string, clientGameId: string) => Promise<boolean>;
}

export interface GameRestoreDeps {
  authenticate: (request: Request) => Promise<string | null>;
  restoreGame: (
    userId: string,
    clientGameId: string,
  ) => Promise<{
    id: string;
    outcome: 'accepted' | 'quarantined' | 'rejected' | 'user_removed';
    serverScore: number;
  } | null>;
}

export async function handleGameDelete(
  request: Request,
  clientGameId: string,
  deps: GameDeleteDeps,
): Promise<Response> {
  const userId = await deps.authenticate(request);
  if (userId === null) {
    return apiError(401, 'unauthorized', 'Sign in to remove a game.', CORS_HEADERS);
  }
  if (!clientGameIdSchema.safeParse(clientGameId).success) {
    return apiError(400, 'bad-request', 'Game id must be a UUID.', CORS_HEADERS);
  }
  const removed = await deps.removeGame(userId, clientGameId);
  if (!removed) {
    return apiError(404, 'not-found', 'No such game to remove.', CORS_HEADERS);
  }
  return apiJson(200, { ok: true }, CORS_HEADERS);
}

export async function handleGameRestore(
  request: Request,
  clientGameId: string,
  deps: GameRestoreDeps,
): Promise<Response> {
  const userId = await deps.authenticate(request);
  if (userId === null) {
    return apiError(401, 'unauthorized', 'Sign in to restore a game.', CORS_HEADERS);
  }
  if (!clientGameIdSchema.safeParse(clientGameId).success) {
    return apiError(400, 'bad-request', 'Game id must be a UUID.', CORS_HEADERS);
  }
  const restored = await deps.restoreGame(userId, clientGameId);
  if (restored === null) {
    return apiError(404, 'not-found', 'No removed game can be restored.', CORS_HEADERS);
  }
  return apiJson(200, restored, CORS_HEADERS);
}
