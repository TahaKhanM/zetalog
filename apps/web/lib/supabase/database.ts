import type { SupabaseClient } from '@supabase/supabase-js';

// Database rows stay untyped until the Zod schemas in db/rows.ts validate them.
type LooseRow = Record<string, unknown>;

interface LooseTable {
  Row: LooseRow;
  Insert: LooseRow;
  Update: LooseRow;
  Relationships: [];
}

interface LooseView {
  Row: LooseRow;
  Relationships: [];
}

interface LooseFunction {
  Args: LooseRow;
  Returns: unknown;
}

export interface Database {
  public: {
    Tables: Record<string, LooseTable>;
    Views: Record<string, LooseView>;
    Functions: Record<string, LooseFunction>;
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
}

/** The Supabase client type used throughout this app. */
export type Db = SupabaseClient<Database>;
