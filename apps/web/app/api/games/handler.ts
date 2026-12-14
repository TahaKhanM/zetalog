import { gameRecordSchema } from '@zetalog/shared';

import { submitGame, type SubmitPort } from '@/lib/games/submit';
import {
  extensionCors,
  apiError,
  apiJson,
  readBearerToken,
  readJsonBody,
  jsonBodyError,
} from '@/lib/http';

export const CORS_HEADERS = extensionCors('GET, POST', 'bearer');

export const MAX_GAME_BODY_BYTES = 2_000_000;

export interface GamesPostDeps {
  authenticateBearer: (token: string) => Promise<string | null>;
  port: SubmitPort;
  now: () => number;
}

export interface GamesGetDeps {
  authenticateBearer: (token: string) => Promise<string | null>;
  listGames: (userId: string) => Promise<unknown>;
}

async function authenticatedPlayer(
  request: Request,
  authenticate: GamesGetDeps['authenticateBearer'],
): Promise<string | Response> {
  const token = readBearerToken(request);
  if (token === null) {
    return apiError(401, 'unauthorized', 'Missing bearer token.', CORS_HEADERS);
  }
  const userId = await authenticate(token);
  if (userId === null) {
    return apiError(401, 'unauthorized', 'Invalid or expired token.', CORS_HEADERS);
  }
  return userId;
}

export async function handleGamesGet(request: Request, deps: GamesGetDeps): Promise<Response> {
  const userId = await authenticatedPlayer(request, deps.authenticateBearer);
  if (userId instanceof Response) return userId;
  const games = await deps.listGames(userId);
  return apiJson(200, { games }, CORS_HEADERS);
}

export async function handleGamesPost(request: Request, deps: GamesPostDeps): Promise<Response> {
  const userId = await authenticatedPlayer(request, deps.authenticateBearer);
  if (userId instanceof Response) return userId;

  const body = await readJsonBody(request, MAX_GAME_BODY_BYTES);
  if (!body.ok) return jsonBodyError(body.reason, CORS_HEADERS, 'Game record is too large.');
  const parsed = gameRecordSchema.safeParse(body.value);
  if (!parsed.success) {
    return apiError(400, 'bad-request', 'Body is not a valid game record.', CORS_HEADERS);
  }

  const result = await submitGame(parsed.data, userId, deps.now(), deps.port);
  return apiJson(result.status, result.body, CORS_HEADERS);
}
