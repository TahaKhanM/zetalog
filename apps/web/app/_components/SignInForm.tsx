'use client';

import { useEffect, useRef, useState } from 'react';

import { safeNext } from '@/app/signin/safe-next';
import { lookupResponseSchema } from '@/lib/auth-modes';
import { isCompleteCode, normaliseCode, signInErrorMessage } from '@/lib/signin';
import { createClient } from '@/lib/supabase/browser';

import { CodeDeliveryHelp } from './CodeDeliveryHelp';
import { NewPasswordForm } from './NewPasswordForm';
import { postForm, readFormError } from './postForm';
import { useAuthAction } from './useAuthAction';

type RecoveryIntent = 'reset' | 'setup';

type Step =
  | { name: 'email' }
  | { name: 'password'; email: string }
  | { name: 'create'; email: string }
  | { name: 'signup-code'; email: string }
  | { name: 'oauth-only'; email: string; provider: string }
  | { name: 'recovery-code'; email: string; intent: RecoveryIntent }
  | { name: 'new-password'; email: string; intent: RecoveryIntent };

const PROVIDER_LABELS = { google: 'Google', github: 'GitHub' };
type Provider = keyof typeof PROVIDER_LABELS;

function GoogleMark(): React.JSX.Element {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

function GitHubMark(): React.JSX.Element {
  return (
    <svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path
        fill="currentColor"
        d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z"
      />
    </svg>
  );
}

export function SignInForm({
  next,
  extensionLink = false,
}: {
  next: string;
  extensionLink?: boolean;
}): React.JSX.Element {
  const safeDestination = safeNext(next);
  const [step, setStep] = useState<Step>({ name: 'email' });
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const { busy, resending, run, fail, notice, clear, redirect, feedback } = useAuthAction();

  const focusRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    focusRef.current?.focus();
  }, [step.name]);

  function backToEmail(): void {
    clear();
    setPassword('');
    setCode('');
    setStep({ name: 'email' });
  }

  async function continueWithEmail(): Promise<void> {
    const address = email.trim().toLowerCase();
    const response = await postForm('/api/auth/lookup', { email: address });
    if (!response.ok) {
      fail((await readFormError(response)).message);
      return;
    }
    const mode = lookupResponseSchema.parse(await response.json());
    setEmail(address);
    switch (mode.mode) {
      case 'signin':
        setStep({ name: 'password', email: address });
        break;
      case 'signup':
        setStep({ name: 'create', email: address });
        break;
      case 'oauth':
        setStep({ name: 'oauth-only', email: address, provider: mode.provider });
        break;
      case 'set-password':
        await startRecovery(address, 'setup');
        break;
    }
  }

  async function signInWithPassword(): Promise<void> {
    if (step.name !== 'password') return;
    const response = await postForm('/api/auth/login', { identifier: step.email, password });
    if (!response.ok) {
      fail((await readFormError(response)).message);
      return;
    }
    redirect(safeDestination);
  }

  async function savePassword(value: string): Promise<void> {
    const { auth } = createClient();
    if (step.name === 'create') {
      const { data, error } = await auth.signUp({ email: step.email, password: value });
      if (error !== null) {
        fail(signInErrorMessage('signup', error));
      } else if (data.session !== null) {
        redirect(safeDestination);
      } else {
        setStep({ name: 'signup-code', email: step.email });
      }
    } else if (step.name === 'new-password') {
      const { error } = await auth.updateUser({ password: value });
      if (error !== null) fail(signInErrorMessage('update-password', error));
      else redirect(safeDestination);
    }
  }

  async function startRecovery(address: string, intent: RecoveryIntent): Promise<void> {
    const response = await postForm('/api/auth/recovery/request', { identifier: address });
    if (!response.ok) {
      fail((await readFormError(response)).message);
      return;
    }
    setPassword('');
    setCode('');
    setStep({ name: 'recovery-code', email: address, intent });
    if (step.name === 'recovery-code') notice('New code sent.');
  }

  async function resendSignupCode(): Promise<void> {
    if (step.name !== 'signup-code') return;
    const { error } = await createClient().auth.resend({ type: 'signup', email: step.email });
    if (error !== null) {
      fail(signInErrorMessage('send', error));
      return;
    }
    setCode('');
    notice('New code sent. Check your inbox and junk folder.');
  }

  async function verifyCode(): Promise<void> {
    if (!isCompleteCode(code)) return;
    if (step.name === 'signup-code') {
      const { error } = await createClient().auth.verifyOtp({
        email: step.email,
        token: code,
        type: 'signup',
      });
      if (error !== null) fail(signInErrorMessage('verify', error));
      else redirect(safeDestination);
    } else if (step.name === 'recovery-code') {
      const response = await postForm('/api/auth/recovery/verify', {
        identifier: step.email,
        code,
      });
      if (!response.ok) {
        fail((await readFormError(response)).message);
        return;
      }
      setCode('');
      setStep({ name: 'new-password', email: step.email, intent: step.intent });
    }
  }

  async function continueWithProvider(provider: Provider): Promise<void> {
    const { error } = await createClient().auth.signInWithOAuth({
      provider,
      options: {
        redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(safeDestination)}`,
      },
    });
    if (error !== null) fail(`Could not start ${PROVIDER_LABELS[provider]} sign-in. Try again.`);
  }

  function providerButton(provider: Provider): React.JSX.Element {
    return (
      <button
        type="button"
        className="btn btn--ghost btn--oauth"
        disabled={busy}
        onClick={() => void run(() => continueWithProvider(provider))}
      >
        {provider === 'google' ? <GoogleMark /> : <GitHubMark />} Continue with{' '}
        {PROVIDER_LABELS[provider]}
      </button>
    );
  }

  const changeEmail = (
    <button type="button" className="auth-form__forgot" disabled={busy} onClick={backToEmail}>
      Use a different email
    </button>
  );

  if (step.name === 'password') {
    return (
      <div className="auth-form">
        <form
          className="auth-form__stack"
          onSubmit={(event) => {
            event.preventDefault();
            void run(signInWithPassword);
          }}
        >
          <p className="auth-step display">Welcome back</p>
          <p className="meta">
            Signing in as <strong>{step.email}</strong>. {changeEmail}
          </p>
          <label className="uni-filter">
            <span className="uni-filter__label">Password</span>
            <input
              ref={focusRef}
              className="field"
              type="password"
              name="password"
              autoComplete="current-password"
              required
              readOnly={busy}
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
              }}
            />
          </label>
          <button type="submit" className="btn btn--primary" disabled={busy || password === ''}>
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
          <button
            type="button"
            className="auth-form__forgot"
            disabled={busy}
            onClick={() => void run(() => startRecovery(step.email, 'reset'))}
          >
            Forgot password?
          </button>
        </form>
        {feedback}
      </div>
    );
  }

  if (step.name === 'create' || step.name === 'new-password') {
    const creating = step.name === 'create';
    return (
      <div className="auth-form">
        <NewPasswordForm
          busy={busy}
          submitLabel={creating ? 'Create account' : 'Save password and sign in'}
          busyLabel={creating ? 'Creating…' : 'Saving…'}
          onSave={(value) => void run(() => savePassword(value))}
        >
          {creating ? (
            <>
              <p className="auth-step display">Create your account</p>
              <p className="meta">
                We&apos;ll set up <strong>{step.email}</strong> with a password. {changeEmail}
              </p>
            </>
          ) : (
            <p className="meta">
              {step.intent === 'setup' ? 'Choose a password for ' : 'Choose a new password for '}
              <strong>{step.email}</strong>.
            </p>
          )}
        </NewPasswordForm>
        {feedback}
      </div>
    );
  }

  if (step.name === 'signup-code' || step.name === 'recovery-code') {
    const isSignup = step.name === 'signup-code';
    return (
      <div className="auth-form">
        <form
          className="auth-form__stack"
          onSubmit={(event) => {
            event.preventDefault();
            void run(verifyCode);
          }}
        >
          <p className="meta">
            {isSignup ? (
              <>
                We emailed a code to <strong>{step.email}</strong>. Codes expire after an hour.
              </>
            ) : (
              <>
                Check your primary email for the password{' '}
                {step.intent === 'setup' ? 'setup' : 'reset'} code.
              </>
            )}
          </p>
          <label className="uni-filter">
            <span className="uni-filter__label">
              {isSignup ? 'Sign-up code' : 'Password reset code'}
            </span>
            <input
              ref={focusRef}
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
          <button
            type="submit"
            className="btn btn--primary"
            disabled={busy || !isCompleteCode(code)}
          >
            {busy && !resending ? 'Verifying…' : 'Continue'}
          </button>
        </form>
        {isSignup ? (
          <CodeDeliveryHelp
            disabled={busy}
            sending={resending}
            onResend={() => void run(resendSignupCode, 'resend')}
          />
        ) : (
          <div className="auth-form__row">
            <button
              type="button"
              className="btn btn--ghost"
              disabled={busy}
              onClick={() => void run(() => startRecovery(step.email, step.intent), 'resend')}
            >
              {resending ? 'Sending new code…' : 'Send a new code'}
            </button>
          </div>
        )}
        <div className="auth-form__row">
          <button type="button" className="btn btn--ghost" disabled={busy} onClick={backToEmail}>
            Use a different email
          </button>
        </div>
        {feedback}
      </div>
    );
  }

  if (step.name === 'oauth-only') {
    const provider =
      step.provider === 'github' || step.provider === 'google' ? step.provider : null;
    const label = provider === null ? step.provider : PROVIDER_LABELS[provider];
    return (
      <div className="auth-form">
        <p className="meta">
          <strong>{step.email}</strong> signs in with {label}. No password is set yet. {changeEmail}
        </p>
        <div className="auth-oauth" style={{ marginTop: '0.9rem' }}>
          {provider !== null ? providerButton(provider) : null}
          <button
            type="button"
            className="auth-form__forgot"
            disabled={busy}
            onClick={() => void run(() => startRecovery(step.email, 'setup'))}
          >
            Set a password instead
          </button>
        </div>
        {feedback}
      </div>
    );
  }

  return (
    <div className="auth-form">
      <div className="auth-oauth">
        {providerButton('google')}
        {providerButton('github')}
      </div>

      <div className="auth-divider">
        <span>or continue with email</span>
      </div>

      <form
        className="auth-form__stack"
        onSubmit={(event) => {
          event.preventDefault();
          void run(continueWithEmail);
        }}
      >
        <label className="uni-filter">
          <span className="uni-filter__label">Email</span>
          <input
            ref={focusRef}
            className="field"
            type="email"
            name="email"
            required
            autoComplete="email"
            placeholder="you@example.com"
            readOnly={busy}
            value={email}
            onChange={(event) => {
              setEmail(event.target.value);
            }}
          />
        </label>
        <p className="auth-form__hint">
          {extensionLink
            ? 'Enter your email. If you’re new to ZetaLog, we’ll help you create an account next.'
            : 'Use your university email to get its badge on the boards.'}
        </p>
        {/* Only busy gates the button: `required` already blocks an empty
            submit, and a value-dependent `disabled` flickers during hydration. */}
        <button type="submit" className="btn btn--primary" disabled={busy}>
          {busy ? 'Checking…' : 'Continue'}
        </button>
      </form>

      {feedback}
    </div>
  );
}
