'use client';

import Link from 'next/link';
import { useState } from 'react';

import { CodeDeliveryHelp } from '@/app/_components/CodeDeliveryHelp';
import { postForm, readFormError } from '@/app/_components/postForm';
import { useAuthAction } from '@/app/_components/useAuthAction';

type Step =
  { name: 'email' } | { name: 'code'; email: string } | { name: 'done'; university: string };

export function VerifyFlow(): React.JSX.Element {
  const [step, setStep] = useState<Step>({ name: 'email' });
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const { busy, resending, run, fail, notice, clear, feedback } = useAuthAction('0');

  async function requestCode(): Promise<void> {
    const address = step.name === 'code' ? step.email : email.trim();
    const response = await postForm('/api/verify/request', { email: address });
    if (!response.ok) {
      fail((await readFormError(response)).message);
      return;
    }
    setCode('');
    if (step.name === 'code') notice('New code sent. Check your inbox and junk folder.');
    setStep({ name: 'code', email: address });
  }

  async function confirmCode(): Promise<void> {
    const response = await postForm('/api/verify/confirm', { code });
    if (!response.ok) {
      const failure = await readFormError(response);
      fail(failure.message);
      if (failure.code === 'no-pending') setStep({ name: 'email' });
      return;
    }
    const body = (await response.json()) as { university?: { name?: string } };
    setStep({ name: 'done', university: body.university?.name ?? 'your university' });
  }

  if (step.name === 'done') {
    return (
      <div className="auth-sent">
        <p className="auth-sent__title num">Badge granted</p>
        <p className="meta">
          You&apos;re verified for <strong>{step.university}</strong>. It now shows on your
          leaderboard rows — and you can now sign in with this email too.
        </p>
        <p style={{ marginTop: '1.25rem', display: 'flex', gap: '0.6rem' }}>
          <Link href="/me" className="btn btn--ghost btn--sm">
            My progress
          </Link>
          <Link href="/" className="btn btn--ghost btn--sm">
            Leaderboard
          </Link>
        </p>
      </div>
    );
  }

  if (step.name === 'code') {
    return (
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void run(confirmCode);
        }}
        className="auth-form__stack"
      >
        <p className="meta">
          Enter the 6-digit code we emailed to <strong>{step.email}</strong>.
        </p>
        <input
          className="field code-input num"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="\d{6}"
          aria-label="University verification code"
          required
          readOnly={busy}
          placeholder="000000"
          value={code}
          onChange={(event) => {
            setCode(event.target.value.replace(/\D/g, '').slice(0, 6));
          }}
        />
        <button type="submit" className="btn btn--primary" disabled={busy || code.length !== 6}>
          {busy && !resending ? 'Checking…' : 'Verify'}
        </button>
        <CodeDeliveryHelp
          disabled={busy}
          sending={resending}
          onResend={() => void run(requestCode, 'resend')}
        />
        <button
          type="button"
          className="auth-form__forgot"
          disabled={busy}
          onClick={() => {
            clear();
            setStep({ name: 'email' });
          }}
        >
          Use a different email
        </button>
        {feedback}
      </form>
    );
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void run(requestCode);
      }}
      className="auth-form__stack"
    >
      <p className="meta">
        Enter your UK or US university email. We&apos;ll send a code to verify it. You can use the
        address to sign in, and it stays off the leaderboard.
      </p>
      <label className="uni-filter">
        <span className="uni-filter__label">University email</span>
        <input
          className="field"
          type="email"
          required
          autoComplete="email"
          placeholder="you@university.ac.uk"
          readOnly={busy}
          value={email}
          onChange={(event) => {
            setEmail(event.target.value);
          }}
        />
      </label>
      <button type="submit" className="btn btn--primary" disabled={busy}>
        {busy ? 'Sending…' : 'Send code'}
      </button>
      {feedback}
    </form>
  );
}
