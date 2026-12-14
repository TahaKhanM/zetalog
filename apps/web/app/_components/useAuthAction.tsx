'use client';

import { useState } from 'react';

type Pending = 'submit' | 'resend' | 'redirect';
interface Feedback {
  type: 'error' | 'notice';
  text: string;
}

/** A resend, verification and step change must never race one another. */
export function useAuthAction(marginTop = '0.75rem') {
  const [pending, setPending] = useState<Pending | null>(null);
  const [message, setMessage] = useState<Feedback | null>(null);

  function clear(): void {
    setMessage(null);
  }

  function fail(text: string): void {
    setMessage({ type: 'error', text });
  }

  function notice(text: string): void {
    setMessage({ type: 'notice', text });
  }

  async function run(
    action: () => Promise<void>,
    kind: 'submit' | 'resend' = 'submit',
  ): Promise<void> {
    if (pending !== null) return;
    setPending(kind);
    clear();
    try {
      await action();
    } catch {
      fail('Network error. Please try again.');
    } finally {
      setPending((current) => (current === 'redirect' ? current : null));
    }
  }

  function redirect(destination: string): void {
    // A full navigation makes the server render with the newly issued cookies.
    window.location.assign(destination);
    setPending('redirect');
  }

  const feedback = message && (
    <p
      className={message.type === 'error' ? 'text-danger' : 'meta'}
      role={message.type === 'error' ? 'alert' : 'status'}
      style={{ marginTop }}
    >
      {message.text}
    </p>
  );

  return {
    busy: pending !== null,
    resending: pending === 'resend',
    run,
    fail,
    notice,
    clear,
    redirect,
    feedback,
  };
}
