import type { Result } from '@zetalog/shared';

/** A ready-to-send message. `text` is an optional plain-text alternative. */
export interface EmailMessage {
  readonly to: string;
  readonly subject: string;
  readonly html: string;
  readonly text?: string;
}

/** A typed send failure — errors are values, never thrown across this boundary. */
export interface EmailError {
  readonly code: 'send-failed';
  readonly message: string;
}

/** Success carries the provider's message id; failure carries a typed error. */
export type SendResult = Result<{ readonly id: string }, EmailError>;

/** Sends one message and reports the outcome without throwing. */
export interface EmailSender {
  send(message: EmailMessage): Promise<SendResult>;
}

/** Whether a send succeeded or failed, as recorded in `email_events`. */
export type EmailEventStatus = 'sent' | 'failed';

// Store only the recipient digest in email_events.
export interface EmailEvent {
  readonly kind: string;
  readonly recipientHash: string;
  readonly status: EmailEventStatus;
  readonly error?: string;
}

/** Persists an {@link EmailEvent} (the `email_events` insert). */
export interface EmailEventLogger {
  log(event: EmailEvent): Promise<void>;
}
