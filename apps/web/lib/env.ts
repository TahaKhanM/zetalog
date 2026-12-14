import { z } from 'zod';

// Validate on access so a build can run without deployment variables.
export const clientSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.url(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1),
});

/** Client-safe configuration, validated. */
export type ClientEnv = z.infer<typeof clientSchema>;

export function parseEnv<T>(schema: z.ZodType<T>, source: Record<string, string | undefined>): T {
  const result = schema.safeParse(source);
  if (result.success) return result.data;
  const detail = result.error.issues
    .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
    .join('; ');
  throw new Error(`Invalid or missing environment variables — ${detail}`);
}

// Next.js inlines only explicit process.env.NEXT_PUBLIC_* accesses in browser code.
export function clientEnv(): ClientEnv {
  return parseEnv(clientSchema, {
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  });
}
