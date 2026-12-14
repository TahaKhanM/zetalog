import { MIN_PASSWORD_LENGTH } from './password';

const WEAK_PASSWORD = `That password is too weak. Use at least ${String(MIN_PASSWORD_LENGTH)} characters.`;

export const MIN_CODE_LENGTH = 6;
export const MAX_CODE_LENGTH = 10;

/** Strip everything but digits (users paste "123 456") and cap at the max length. */
export function normaliseCode(input: string): string {
  return input.replace(/\D/g, '').slice(0, MAX_CODE_LENGTH);
}

/** True once the input holds a plausible full code (6-10 digits). */
export function isCompleteCode(code: string): boolean {
  return code.length >= MIN_CODE_LENGTH && code.length <= MAX_CODE_LENGTH && /^\d+$/.test(code);
}

/** The shape of a GoTrue error we map to user-facing copy. */
export interface AuthErrorLike {
  readonly message?: string | undefined;
  readonly status?: number | undefined;
}

/** The auth step a GoTrue failure came from (each maps to distinct copy). */
export type AuthErrorKind = 'send' | 'verify' | 'signup' | 'recovery-send' | 'update-password';

// Map failures to fixed messages so internal errors stay out of the UI.
export function signInErrorMessage(kind: AuthErrorKind, error: AuthErrorLike | null): string {
  if (error?.status === 429) {
    return 'Too many attempts — wait a minute, then try again.';
  }
  const message = error?.message ?? '';
  switch (kind) {
    case 'send':
      return 'Could not send the code. Check the address and try again.';
    case 'recovery-send':
      return 'Could not send the reset code. Check the address and try again.';
    case 'signup':
      if (/already registered|already exists/i.test(message)) {
        return 'An account with this email already exists — sign in instead.';
      }
      if (/password|weak/i.test(message)) {
        return WEAK_PASSWORD;
      }
      return 'Could not create the account. Please try again.';
    case 'update-password':
      if (/different/i.test(message)) {
        return 'Choose a password different from your old one.';
      }
      if (/password|weak/i.test(message)) {
        return WEAK_PASSWORD;
      }
      return 'Could not set the password. Please try again.';
    case 'verify':
      if (/expired|invalid|not found/i.test(message)) {
        return 'That code is wrong or has expired. Check it, or send a new one.';
      }
      return 'Could not verify the code. Please try again.';
  }
}
