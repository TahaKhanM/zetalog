import { z } from 'zod';

import { apiError, apiJson, readJsonBody, jsonBodyError } from '@/lib/http';

const bodySchema = z.object({ confirmation: z.literal('DELETE') });

export interface AccountDeleteDeps {
  authenticate: () => Promise<string | null>;
  deleteAccount: (userId: string) => Promise<boolean>;
}

export async function handleAccountDelete(
  request: Request,
  deps: AccountDeleteDeps,
): Promise<Response> {
  const userId = await deps.authenticate();
  if (userId === null) return apiError(401, 'unauthorized', 'Sign in to delete your account.');

  const body = await readJsonBody(request);
  if (!body.ok && body.reason === 'payload-too-large') return jsonBodyError(body.reason);
  if (!body.ok || !bodySchema.safeParse(body.value).success) {
    return apiError(400, 'confirmation-required', 'Confirm account deletion before continuing.');
  }

  if (!(await deps.deleteAccount(userId))) {
    return apiError(404, 'not-found', 'Account no longer exists.');
  }
  return apiJson(200, { ok: true });
}
