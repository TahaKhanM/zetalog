import { createServerClient } from '@supabase/ssr';

import { clientEnv } from '../env';
import type { Database } from './database';

// Anonymous reads can run inside unstable_cache without accessing request cookies.
export function createPublicClient() {
  const env = clientEnv();
  return createServerClient<Database>(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      cookies: {
        getAll() {
          return [];
        },
        setAll() {
          // No session is ever written: this client is deliberately anonymous.
        },
      },
    },
  );
}
