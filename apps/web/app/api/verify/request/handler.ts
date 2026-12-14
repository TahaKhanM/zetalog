import { z } from 'zod';

import { emailAddress } from '@/lib/auth-identifier';
import { adjudicateAliasClaim, type IdentifierMatch } from '@/lib/auth-modes';
import type { SendResult } from '@/lib/email/types';
import { apiError, apiJson, readJsonBody, jsonBodyError } from '@/lib/http';
import { domainSuffixes } from '@/lib/uni';
import { expiresAtMs, generateCode, hashCode, type RandomInt } from '@/lib/verification';

export const MAX_REQUESTS_PER_HOUR = 3;
export const EMAIL_DAILY_CAP = 90;

const bodySchema = z.object({ email: emailAddress });

export interface VerifyRequestDeps {
  authenticate: () => Promise<string | null>;
  hasUniversityDomain: (domains: string[]) => Promise<boolean>;
  resolveIdentifier: (email: string) => Promise<IdentifierMatch | null>;
  reserveVerification: (input: {
    userId: string;
    email: string;
    codeHash: string;
    expiresAtMs: number;
  }) => Promise<
    { status: 'reserved'; verificationId: string } | { status: 'rate-limited' | 'capacity' }
  >;
  recordDelivery: (input: {
    verificationId: string;
    sent: boolean;
    error?: string;
  }) => Promise<void>;
  sendCode: (email: string, code: string) => Promise<SendResult>;
  random: RandomInt;
  now: () => number;
}

export async function handleVerifyRequest(
  request: Request,
  deps: VerifyRequestDeps,
): Promise<Response> {
  const userId = await deps.authenticate();
  if (userId === null) {
    return apiError(401, 'unauthorized', 'Sign in before verifying a university email.');
  }

  const body = await readJsonBody(request);
  if (!body.ok) return jsonBodyError(body.reason);
  const parsed = bodySchema.safeParse(body.value);
  if (!parsed.success) {
    return apiError(400, 'bad-request', 'Enter a valid email address.');
  }
  const email = parsed.data.email;
  const nowMs = deps.now();

  if (!(await deps.hasUniversityDomain(domainSuffixes(email)))) {
    return apiError(
      404,
      'unknown-university',
      'That email domain is not a known UK or US university.',
    );
  }

  // A verified address is also a sign-in alias. Check ownership before sending.
  const verdict = adjudicateAliasClaim({
    requesterId: userId,
    match: await deps.resolveIdentifier(email),
  });
  if (verdict === 'taken') {
    return apiError(409, 'email-taken', 'That email is already attached to another account.');
  }
  if (verdict === 'already-verified') {
    return apiError(
      409,
      'already-verified',
      'You have already verified this email — you can sign in with it.',
    );
  }

  const code = generateCode(deps.random);
  const reservation = await deps.reserveVerification({
    userId,
    email,
    codeHash: hashCode(code),
    expiresAtMs: expiresAtMs(nowMs),
  });
  if (reservation.status === 'rate-limited') {
    return apiError(
      429,
      'rate-limited',
      'Too many codes requested. Try again in an hour (3 per hour).',
    );
  }

  if (reservation.status !== 'reserved') {
    return apiError(503, 'capacity', 'Verification is busy right now. Please try again tomorrow.');
  }

  const sent = await deps.sendCode(email, code);
  try {
    await deps.recordDelivery({
      verificationId: reservation.verificationId,
      sent: sent.ok,
      ...(sent.ok ? {} : { error: sent.error.message }),
    });
  } catch {
    // A pending audit record does not invalidate a delivered code.
  }
  if (!sent.ok) {
    return apiError(502, 'email-failed', 'Could not send the code. Please try again shortly.');
  }

  return apiJson(200, { ok: true });
}
