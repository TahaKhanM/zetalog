import { z } from 'zod';

import { apiError, apiJson, readJsonBody, jsonBodyError } from '@/lib/http';

const bodySchema = z.object({
  action: z.enum(['approve', 'reject']),
  reason: z.string().trim().min(3).max(500),
});
const gameIdSchema = z.uuid();

export interface AdminActionDeps {
  authenticate: () => Promise<string | null>;
  isAdmin: (userId: string) => Promise<boolean>;
  setGameStatus: (
    gameId: string,
    adminId: string,
    status: 'accepted' | 'rejected',
    reason: string,
  ) => Promise<boolean>;
}

export async function handleAdminAction(
  request: Request,
  gameId: string,
  deps: AdminActionDeps,
): Promise<Response> {
  const userId = await deps.authenticate();
  if (userId === null) {
    return apiError(401, 'unauthorized', 'Sign in.');
  }
  if (!(await deps.isAdmin(userId))) {
    return apiError(403, 'forbidden', 'Admins only.');
  }
  if (!gameIdSchema.safeParse(gameId).success) {
    return apiError(400, 'bad-request', 'Game id must be a UUID.');
  }

  const body = await readJsonBody(request);
  if (!body.ok) return jsonBodyError(body.reason);
  const parsed = bodySchema.safeParse(body.value);
  if (!parsed.success) {
    return apiError(
      400,
      'bad-request',
      'Choose approve or reject and give a reason of 3 to 500 characters.',
    );
  }

  const status = parsed.data.action === 'approve' ? 'accepted' : 'rejected';
  const changed = await deps.setGameStatus(gameId, userId, status, parsed.data.reason);
  if (!changed) {
    return apiError(404, 'not-found', 'No quarantined game with that id.');
  }
  return apiJson(200, { ok: true, status });
}
