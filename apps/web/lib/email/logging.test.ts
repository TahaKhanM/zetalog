import { err, ok } from '@zetalog/shared';
import { describe, expect, it, vi } from 'vitest';

import { withEventLogging } from './logging';
import type { EmailMessage, EmailSender, SendResult } from './types';

const message: EmailMessage = {
  to: 'student@ox.ac.uk',
  subject: 'Your ZetaLog code',
  html: '<p>123456</p>',
};

const recipientHash = 'd5c2df2cbd204308e5ce1bebcca523d8a40f6ed6ee78e6485e71a4f327b0ff36';

function fakeSender(result: SendResult): EmailSender {
  return { send: () => Promise.resolve(result) };
}

describe('withEventLogging', () => {
  it('logs a sent event with the hashed recipient and returns the success', async () => {
    const sender = fakeSender(ok({ id: 'email_1' }));
    const logger = { log: vi.fn().mockResolvedValue(undefined) };
    const decorated = withEventLogging(sender, logger, 'uni_verification');

    const result = await decorated.send(message);

    expect(result).toEqual(ok({ id: 'email_1' }));
    expect(logger.log).toHaveBeenCalledWith({
      kind: 'uni_verification',
      recipientHash,
      status: 'sent',
    });
  });

  it('preserves delivery when the audit insert fails', async () => {
    const logger = { log: vi.fn().mockRejectedValue(new Error(message.to)) };
    const warn = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const sent = ok({ id: 'e' });
      const sender = withEventLogging(fakeSender(sent), logger, 'uni_verification');
      expect(await sender.send(message)).toEqual(sent);
      expect(warn).toHaveBeenCalledOnce();
      expect(JSON.stringify(warn.mock.calls)).not.toContain(message.to);
    } finally {
      warn.mockRestore();
    }
  });

  it('logs a failed event with the error and surfaces the typed failure', async () => {
    const failure = err({ code: 'send-failed', message: 'provider down' } as const);
    const logger = { log: vi.fn().mockResolvedValue(undefined) };
    const decorated = withEventLogging(fakeSender(failure), logger, 'uni_verification');

    const result = await decorated.send(message);

    expect(result).toEqual(failure);
    expect(logger.log).toHaveBeenCalledWith({
      kind: 'uni_verification',
      recipientHash,
      status: 'failed',
      error: 'provider down',
    });
  });
});
