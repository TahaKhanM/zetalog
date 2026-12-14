import { createClient as createSupabaseClient } from '@supabase/supabase-js';

import { serverEnv } from '../env.server';
import type { Database, Db } from './database';

// Server-only tripwire: this module holds the RLS-bypassing service-role path.
if (typeof window !== 'undefined')
  throw new Error('lib/supabase/service.ts must never load in a client bundle');

// Server only. The service key bypasses row-level security.
export function createServiceClient(): Db {
  const env = serverEnv();
  return createSupabaseClient<Database>(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.SUPABASE_SERVICE_ROLE_KEY,
    { auth: { autoRefreshToken: false, persistSession: false } },
  );
}
