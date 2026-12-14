import { z } from 'zod';

/** A resolved identifier: who it belongs to and how it matched. */
export interface IdentifierMatch {
  readonly userId: string;
  /** The account's primary (GoTrue) email — the only email a grant may use. */
  readonly primaryEmail: string;
  /** Whether the account has a usable password credential. */
  readonly hasPassword: boolean;
  /** Identity providers on the account (e.g. 'email', 'google', 'github'). */
  readonly providers: readonly string[];
  /** Whether the identifier hit the primary email or a verified uni alias. */
  readonly matchedBy: 'primary' | 'alias';
}

/** Boundary schema for `POST /api/auth/lookup` responses (client-side parse). */
export const lookupResponseSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('signup') }),
  z.object({ mode: z.literal('signin') }),
  z.object({ mode: z.literal('oauth'), provider: z.string().min(1) }),
  z.object({ mode: z.literal('set-password') }),
]);

export type LookupMode = Readonly<z.infer<typeof lookupResponseSchema>>;

/** Providers we render dedicated buttons for, in hint-preference order. */
const SUPPORTED_OAUTH_PROVIDERS = ['google', 'github'] as const;

export function classifyLookup(match: IdentifierMatch | null): LookupMode {
  if (match === null) return { mode: 'signup' };
  if (match.hasPassword) return { mode: 'signin' };
  const oauthProviders = match.providers.filter((p) => p !== 'email' && p !== 'phone');
  const hint =
    SUPPORTED_OAUTH_PROVIDERS.find((p) => oauthProviders.includes(p)) ?? oauthProviders[0];
  if (hint !== undefined) return { mode: 'oauth', provider: hint };
  return { mode: 'set-password' };
}

/** Verdict on a uni-email verification request claiming `match`'s address. */
export type AliasClaimVerdict = 'ok' | 'taken' | 'already-verified';

// Verifying your own primary email grants a badge without adding an alias.
export function adjudicateAliasClaim(input: {
  readonly requesterId: string;
  readonly match: IdentifierMatch | null;
}): AliasClaimVerdict {
  if (input.match === null) return 'ok';
  if (input.match.userId !== input.requesterId) return 'taken';
  return input.match.matchedBy === 'primary' ? 'ok' : 'already-verified';
}
