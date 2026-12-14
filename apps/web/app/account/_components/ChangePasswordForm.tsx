'use client';

import { useState } from 'react';

import { NewPasswordForm } from '@/app/_components/NewPasswordForm';
import { useAuthAction } from '@/app/_components/useAuthAction';
import { isCompleteCode, normaliseCode, signInErrorMessage } from '@/lib/signin';
import { createClient } from '@/lib/supabase/browser';

type Step = 'idle' | 'code' | 'new-password' | 'done';

export function ChangePasswordForm({
  email,
  hasPassword,
}: {
  email: string;
  hasPassword: boolean;
}): React.JSX.Element {
  const [step, setStep] = useState<Step>('idle');
  const [code, setCode] = useState('');
  const { busy, resending, run, fail, notice, feedback } = useAuthAction('0.6rem');
  const actionLabel = hasPassword ? 'Change password' : 'Set a password';

  async function sendCode(): Promise<void> {
    const { error } = await createClient().auth.resetPasswordForEmail(email);
    if (error !== null) {
      fail(signInErrorMessage('recovery-send', error));
      return;
    }
    setCode('');
    if (step === 'code') notice('New code sent.');
    setStep('code');
  }

  async function verifyCode(): Promise<void> {
    if (!isCompleteCode(code)) return;
    const { error } = await createClient().auth.verifyOtp({ email, token: code, type: 'recovery' });
    if (error !== null) {
      fail(signInErrorMessage('verify', error));
      return;
    }
    setCode('');
    setStep('new-password');
  }

  async function savePassword(password: string): Promise<void> {
    const { error } = await createClient().auth.updateUser({ password });
    if (error !== null) fail(signInErrorMessage('update-password', error));
    else setStep('done');
  }

  if (step === 'done') {
    return (
      <p className="meta" role="status" style={{ margin: 0 }}>
        Password saved. It works for signing in from now on.
      </p>
    );
  }

  if (step === 'code') {
    return (
      <form
        className="auth-form__stack"
        onSubmit={(event) => {
          event.preventDefault();
          void run(verifyCode);
        }}
      >
        <p className="meta" style={{ margin: 0 }}>
          We emailed a code to <strong>{email}</strong>. Enter it to continue.
        </p>
        <label className="uni-filter">
          <span className="uni-filter__label">Code</span>
          <input
            className="field num"
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder="123456"
            required
            readOnly={busy}
            value={code}
            onChange={(event) => {
              setCode(normaliseCode(event.target.value));
            }}
          />
        </label>
        <div className="auth-form__row" style={{ marginTop: 0 }}>
          <button
            type="submit"
            className="btn btn--primary btn--sm"
            disabled={busy || !isCompleteCode(code)}
          >
            {busy && !resending ? 'Checking…' : 'Continue'}
          </button>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            disabled={busy}
            onClick={() => void run(sendCode, 'resend')}
          >
            {resending ? 'Sending new code…' : 'Send a new code'}
          </button>
        </div>
        {feedback}
      </form>
    );
  }

  if (step === 'new-password') {
    return (
      <div>
        <NewPasswordForm
          compact
          busy={busy}
          submitLabel="Save password"
          busyLabel="Saving…"
          onSave={(value) => void run(() => savePassword(value))}
        />
        {feedback}
      </div>
    );
  }

  return (
    <div>
      <button
        type="button"
        className="btn btn--ghost btn--sm"
        disabled={busy}
        onClick={() => void run(sendCode)}
      >
        {busy ? 'Sending code…' : actionLabel}
      </button>
      {feedback}
    </div>
  );
}
