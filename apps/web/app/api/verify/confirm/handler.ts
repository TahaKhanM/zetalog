import { z } from 'zod';

import { apiError, apiJson, readJsonBody, jsonBodyError } from '@/lib/http';
import { hashCode } from '@/lib/verification';

const bodySchema = z.object({ code: z.string().regex(/^\d{6}$/) });

export type ConfirmVerificationResult =
  | { readonly status: 'ok'; readonly university: { readonly name: string; readonly slug: string } }
  | { readonly status: 'incorrect'; readonly attemptsRemaining: number }
  | {
      readonly status:
        'expired' | 'locked' | 'no-pending' | 'unknown-university' | 'alias-conflict';
    };

export interface VerifyConfirmDeps {
  authenticate: () => Promise<string | null>;
  confirmVerification: (input: {
    userId: string;
    codeHash: string;
    nowIso: string;
  }) => Promise<ConfirmVerificationResult>;
  now: () => number;
}

export async function handleVerifyConfirm(
  request: Request,
  deps: VerifyConfirmDeps,
): Promise<Response> {
  const userId = await deps.authenticate();
  if (userId === null) {
    return apiError(401, 'unauthorized', 'Sign in before confirming a code.');
  }

  const body = await readJsonBody(request);
  if (!body.ok) return jsonBodyError(body.reason);
  const parsed = bodySchema.safeParse(body.value);
  if (!parsed.success) {
    return apiError(400, 'bad-request', 'Enter the 6-digit code.');
  }

  const nowMs = deps.now();
  const outcome = await deps.confirmVerification({
    userId,
    codeHash: hashCode(parsed.data.code),
    nowIso: new Date(nowMs).toISOString(),
  });

  switch (outcome.status) {
    case 'no-pending':
      return apiError(404, 'no-pending', 'No pending verification. Request a new code.');
    case 'expired':
      return apiError(410, 'expired', 'That code has expired. Request a new one.');
    case 'locked':
      return apiError(429, 'too-many-attempts', 'Too many attempts. Request a new code.');
    case 'incorrect': {
      return apiJson(400, {
        error: {
          code: 'incorrect-code',
          message: `Incorrect code. ${String(outcome.attemptsRemaining)} ${outcome.attemptsRemaining === 1 ? 'attempt' : 'attempts'} left.`,
        },
        attemptsRemaining: outcome.attemptsRemaining,
      });
    }
    case 'ok': {
      return apiJson(200, {
        ok: true,
        university: outcome.university,
      });
    }
    case 'unknown-university':
      return apiError(409, 'unknown-university', 'That university is no longer available.');
    case 'alias-conflict':
      return apiError(409, 'email-taken', 'That email is already attached to another account.');
  }
}
