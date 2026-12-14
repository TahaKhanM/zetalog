import type { Db } from './supabase/database';

// Use getUser to verify the token with the auth server.

/** The user id behind a bearer JWT (extension requests), or null if invalid. */
export async function userIdFromBearer(client: Db, token: string): Promise<string | null> {
  const { data, error } = await client.auth.getUser(token);
  if (error !== null) return null;
  return data.user.id;
}

/** The user id behind the request's session cookie, or null if signed out. */
export async function userIdFromCookies(client: Db): Promise<string | null> {
  const { data, error } = await client.auth.getUser();
  if (error !== null) return null;
  return data.user.id;
}
