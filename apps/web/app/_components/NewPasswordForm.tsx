'use client';

import { useState, type ReactNode } from 'react';

import { MIN_PASSWORD_LENGTH, checkPassword, passwordStrength } from '@/lib/password';

interface NewPasswordFormProps {
  children?: ReactNode;
  busy: boolean;
  submitLabel: string;
  busyLabel: string;
  compact?: boolean;
  onSave: (password: string) => void;
}

export function NewPasswordForm({
  children,
  busy,
  submitLabel,
  busyLabel,
  compact = false,
  onSave,
}: NewPasswordFormProps): React.JSX.Element {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const strength = passwordStrength(password);
  const valid = password === confirm && checkPassword(password).ok;

  return (
    <form
      className="auth-form__stack"
      onSubmit={(event) => {
        event.preventDefault();
        if (valid && !busy) onSave(password);
      }}
    >
      {children}
      <label className="uni-filter">
        <span className="uni-filter__label">{compact ? 'New password' : 'Password'}</span>
        <input
          className="field"
          type="password"
          name="new-password"
          autoComplete="new-password"
          autoFocus
          required
          minLength={MIN_PASSWORD_LENGTH}
          readOnly={busy}
          value={password}
          onChange={(event) => {
            setPassword(event.target.value);
          }}
        />
      </label>
      {password !== '' ? (
        <div className="strength" data-score={strength.score} role="status">
          <span className="strength__track" aria-hidden="true">
            <span className="strength__fill" />
          </span>
          <span className="strength__label">{strength.label}</span>
        </div>
      ) : null}
      <p className="auth-form__hint">
        At least {MIN_PASSWORD_LENGTH} characters. A few random words work well.
      </p>
      <label className="uni-filter">
        <span className="uni-filter__label">Confirm password</span>
        <input
          className="field"
          type="password"
          name="confirm-password"
          autoComplete="new-password"
          required
          readOnly={busy}
          value={confirm}
          onChange={(event) => {
            setConfirm(event.target.value);
          }}
        />
      </label>
      {confirm !== '' && password !== confirm ? (
        <p className="auth-form__hint" role="alert">
          The passwords don&apos;t match yet.
        </p>
      ) : null}
      <button
        type="submit"
        className={compact ? 'btn btn--primary btn--sm' : 'btn btn--primary'}
        disabled={busy || !valid}
      >
        {busy ? busyLabel : submitLabel}
      </button>
    </form>
  );
}
