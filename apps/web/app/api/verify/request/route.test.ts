import { err, ok } from '@zetalog/shared';
import { describe, expect, it, vi } from 'vitest';

import type { IdentifierMatch } from '@/lib/auth-modes';
import { sha256Hex } from '@/lib/hash';
import { handleVerifyRequest, type VerifyRequestDeps } from './handler';

const NOW = 1_700_000_000_000;

function request(body: unknown): Request {
  return new Request('http://localhost/api/verify/request', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function match(partial: Partial<IdentifierMatch> = {}): IdentifierMatch {
  return {
    userId: 'user-1',
    primaryEmail: 'me@ox.ac.uk',
    hasPassword: true,
    providers: ['email'],
    matchedBy: 'primary',
    ...partial,
  };
}

function deps(over: Partial<VerifyRequestDeps> = {}): VerifyRequestDeps {
  return {
    authenticate: vi.fn(() => Promise.resolve('user-1')),
    hasUniversityDomain: vi.fn((domains: string[]) =>
      Promise.resolve(domains.includes('ox.ac.uk')),
    ),
    resolveIdentifier: vi.fn(() => Promise.resolve<IdentifierMatch | null>(null)),
    reserveVerification: vi.fn(() =>
      Promise.resolve({
        status: 'reserved' as const,
        verificationId: '11111111-1111-4111-8111-111111111111',
      }),
    ),
    recordDelivery: vi.fn(() => Promise.resolve()),
    sendCode: vi.fn(() => Promise.resolve(ok({ id: 'email-1' }))),
    random: vi.fn(() => 42),
    now: () => NOW,
    ...over,
  };
}

describe('POST /api/verify/request', () => {
  it('returns 401 when not signed in', async () => {
    const response = await handleVerifyRequest(
      request({ email: 'a@ox.ac.uk' }),
      deps({ authenticate: vi.fn(() => Promise.resolve(null)) }),
    );
    expect(response.status).toBe(401);
  });

  it('returns 400 for a malformed email', async () => {
    const response = await handleVerifyRequest(request({ email: 'nope' }), deps());
    expect(response.status).toBe(400);
  });

  it.each(['a@gmail.com', 'a@notox.ac.uk', 'a@ox.ac.uk.example.org'])(
    'rejects %s before looking up its owner',
    async (email) => {
      const d = deps();
      const response = await handleVerifyRequest(request({ email }), d);
      expect(d.resolveIdentifier).not.toHaveBeenCalled();
      expect(response.status).toBe(404);
      expect(await response.json()).toMatchObject({
        error: {
          code: 'unknown-university',
          message: 'That email domain is not a known UK or US university.',
        },
      });
    },
  );

  it('queries every complete suffix of a validated address', async () => {
    const d = deps();
    const response = await handleVerifyRequest(request({ email: 'a@MAIL.CS.OX.AC.UK' }), d);
    expect(response.status).toBe(200);
    expect(d.hasUniversityDomain).toHaveBeenCalledWith([
      'mail.cs.ox.ac.uk',
      'cs.ox.ac.uk',
      'ox.ac.uk',
      'ac.uk',
    ]);
  });

  it('rate-limits after 3 requests to one address in an hour', async () => {
    const response = await handleVerifyRequest(
      request({ email: 'a@ox.ac.uk' }),
      deps({
        reserveVerification: vi.fn(() => Promise.resolve({ status: 'rate-limited' as const })),
      }),
    );
    expect(response.status).toBe(429);
  });

  it('refuses with 503 capacity when the daily email cap is reached', async () => {
    const response = await handleVerifyRequest(
      request({ email: 'a@ox.ac.uk' }),
      deps({
        reserveVerification: vi.fn(() => Promise.resolve({ status: 'capacity' as const })),
      }),
    );
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: { code: 'capacity' } });
  });

  it('returns 502 after reserving a durable failed-delivery record when the send fails', async () => {
    const d = deps({
      sendCode: vi.fn(() => Promise.resolve(err({ code: 'send-failed' as const, message: 'x' }))),
    });
    const response = await handleVerifyRequest(request({ email: 'a@ox.ac.uk' }), d);
    expect(response.status).toBe(502);
    expect(d.reserveVerification).toHaveBeenCalledTimes(1);
    expect(d.recordDelivery).toHaveBeenCalledWith({
      verificationId: '11111111-1111-4111-8111-111111111111',
      sent: false,
      error: 'x',
    });
  });

  it("returns 409 when the address is another account's primary email", async () => {
    const sendCode = vi.fn(() => Promise.resolve(ok({ id: 'email-1' })));
    const response = await handleVerifyRequest(
      request({ email: 'taken@ox.ac.uk' }),
      deps({
        sendCode,
        resolveIdentifier: vi.fn(() => Promise.resolve(match({ userId: 'user-2' }))),
      }),
    );
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: { code: 'email-taken' } });
    expect(sendCode).not.toHaveBeenCalled();
  });

  it("returns 409 when the address is another user's verified alias", async () => {
    const response = await handleVerifyRequest(
      request({ email: 'claimed@ox.ac.uk' }),
      deps({
        resolveIdentifier: vi.fn(() =>
          Promise.resolve(match({ userId: 'user-2', matchedBy: 'alias' })),
        ),
      }),
    );
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: { code: 'email-taken' } });
  });

  it("returns 409 already-verified for the requester's own verified alias, sending nothing", async () => {
    const sendCode = vi.fn(() => Promise.resolve(ok({ id: 'email-1' })));
    const response = await handleVerifyRequest(
      request({ email: 'mine@ox.ac.uk' }),
      deps({
        sendCode,
        resolveIdentifier: vi.fn(() => Promise.resolve(match({ matchedBy: 'alias' }))),
      }),
    );
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: { code: 'already-verified' } });
    expect(sendCode).not.toHaveBeenCalled();
  });

  it("allows verifying the requester's own primary email (badge only)", async () => {
    const response = await handleVerifyRequest(
      request({ email: 'me@ox.ac.uk' }),
      deps({ resolveIdentifier: vi.fn(() => Promise.resolve(match())) }),
    );
    expect(response.status).toBe(200);
  });

  it('stores the hash of the six-digit code it sends and records delivery', async () => {
    const d = deps();
    const response = await handleVerifyRequest(request({ email: 'Student@OX.AC.UK' }), d);
    expect(response.status).toBe(200);
    expect(d.random).toHaveBeenCalledWith(1_000_000);
    expect(d.sendCode).toHaveBeenCalledWith('student@ox.ac.uk', '000042');
    expect(d.reserveVerification).toHaveBeenCalledWith({
      userId: 'user-1',
      email: 'student@ox.ac.uk',
      codeHash: sha256Hex('000042'),
      expiresAtMs: NOW + 15 * 60 * 1000,
    });
    expect(d.recordDelivery).toHaveBeenCalledWith({
      verificationId: '11111111-1111-4111-8111-111111111111',
      sent: true,
    });
  });

  it('does not report a delivered email as failed when the delivery audit write fails', async () => {
    const sendCode = vi.fn(() => Promise.resolve(ok({ id: 'email-1' })));
    const response = await handleVerifyRequest(
      request({ email: 'student@ox.ac.uk' }),
      deps({
        sendCode,
        recordDelivery: vi.fn(() => Promise.reject(new Error('database down'))),
      }),
    );
    expect(response.status).toBe(200);
  });
});
