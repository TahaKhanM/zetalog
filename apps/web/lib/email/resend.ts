import { err, ok } from '@zetalog/shared';
import { Resend } from 'resend';

import { serverEnv } from '../env.server';
import type { EmailSender } from './types';

// Only persist provider error categories. Raw messages can echo recipient details.
export function createResendSender(): EmailSender {
  return {
    async send(message) {
      const env = serverEnv();
      const resend = new Resend(env.RESEND_API_KEY);
      const payload = {
        from: env.EMAIL_FROM,
        to: message.to,
        subject: message.subject,
        html: message.html,
        ...(message.text === undefined ? {} : { text: message.text }),
      };
      try {
        const { data, error } = await resend.emails.send(payload);
        if (error !== null) return err({ code: 'send-failed', message: error.name });
        return ok({ id: data.id });
      } catch {
        return err({ code: 'send-failed', message: 'Resend request failed' });
      }
    },
  };
}
