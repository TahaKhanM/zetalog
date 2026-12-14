import { apiError, apiJson } from '@/lib/http';

export interface AliasDeleteDeps {
  authenticate: () => Promise<string | null>;
  removeAlias: (userId: string) => Promise<void>;
}

export async function handleAliasDelete(deps: AliasDeleteDeps): Promise<Response> {
  const userId = await deps.authenticate();
  if (userId === null) {
    return apiError(401, 'unauthorized', 'Sign in to manage your emails.');
  }
  await deps.removeAlias(userId);
  return apiJson(200, { ok: true });
}
