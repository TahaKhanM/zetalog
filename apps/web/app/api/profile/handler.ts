import { z } from 'zod';

import { extensionCors, apiError, apiJson, readJsonBody, jsonBodyError } from '@/lib/http';
import { displayNameSchema } from '@/lib/profile';

export const CORS_HEADERS = extensionCors('GET, POST', 'bearer');

const bodySchema = z
  .object({
    displayName: displayNameSchema.optional(),
    independent: z.boolean().optional(),
    leaderboardOptOut: z.boolean().optional(),
  })
  .refine(
    (body) =>
      body.displayName !== undefined ||
      body.independent !== undefined ||
      body.leaderboardOptOut !== undefined,
    { message: 'Nothing to change.' },
  );

export interface ProfileView {
  readonly displayName: string | null;
  readonly independent: boolean;
  readonly leaderboardOptOut: boolean;
}

export interface ProfilePostDeps {
  authenticate: () => Promise<string | null>;
  updateProfile: (userId: string, changes: z.infer<typeof bodySchema>) => Promise<'ok' | 'taken'>;
}

export interface ProfileGetDeps {
  authenticate: () => Promise<string | null>;
  readProfile: (userId: string) => Promise<ProfileView | null>;
}

export async function handleProfileGet(deps: ProfileGetDeps): Promise<Response> {
  const userId = await deps.authenticate();
  if (userId === null) {
    return apiError(401, 'unauthorized', 'Sign in to read your profile.', CORS_HEADERS);
  }
  const profile = await deps.readProfile(userId);
  if (profile === null) {
    return apiError(404, 'not-found', 'No profile yet.', CORS_HEADERS);
  }
  return apiJson(200, profile, CORS_HEADERS);
}

export async function handleProfilePost(
  request: Request,
  deps: ProfilePostDeps,
): Promise<Response> {
  const userId = await deps.authenticate();
  if (userId === null) {
    return apiError(401, 'unauthorized', 'Sign in to change your profile.', CORS_HEADERS);
  }

  const body = await readJsonBody(request);
  if (!body.ok) return jsonBodyError(body.reason, CORS_HEADERS);
  const parsed = bodySchema.safeParse(body.value);
  if (!parsed.success) {
    if (parsed.error.issues.some((issue) => issue.path[0] === 'displayName')) {
      return apiError(
        400,
        'invalid-name',
        'Use 3 to 15 letters, digits or underscores.',
        CORS_HEADERS,
      );
    }
    return apiError(400, 'bad-request', 'Choose a profile setting to change.', CORS_HEADERS);
  }

  const result = await deps.updateProfile(userId, parsed.data);
  if (result === 'taken') {
    return apiError(409, 'name-taken', 'That display name is already taken.', CORS_HEADERS);
  }
  return apiJson(200, { ok: true, ...parsed.data }, CORS_HEADERS);
}
