import { sha256Hex } from '../hash';
import type { Db } from '../supabase/database';
import type { EmailEvent, EmailEventLogger, EmailSender } from './types';

export function withEventLogging(
  sender: EmailSender,
  logger: EmailEventLogger,
  kind: string,
): EmailSender {
  return {
    async send(message) {
      const recipientHash = sha256Hex(message.to);
      const result = await sender.send(message);
      const event: EmailEvent = result.ok
        ? { kind, recipientHash, status: 'sent' }
        : { kind, recipientHash, status: 'failed', error: result.error.message };
      try {
        await logger.log(event);
      } catch {
        // The caller still needs the delivery result to update the durable outbox.
        console.error('Could not record email delivery in email_events.');
      }
      return result;
    },
  };
}

export function createSupabaseEmailEventLogger(service: Db): EmailEventLogger {
  return {
    async log(event) {
      const { error } = await service.from('email_events').insert({
        kind: event.kind,
        recipient_hash: event.recipientHash,
        status: event.status,
        error: event.error ?? null,
      });
      if (error !== null) throw new Error(`email_events insert failed: ${error.message}`);
    },
  };
}
