import { type Result } from '@zetalog/shared';

import type { ApiError } from './api.js';
import { createSerialQueue } from './single-flight.js';

/**
 * Stored only in `browser.storage.local`, whose access level the background
 * worker restricts to trusted extension contexts before this store is used.
 */
export const PENDING_REVOCATIONS_KEY = 'zl:v1:pending-revocations';

/** Minimal storage surface needed to retain an unlink while the device is offline. */
export interface PendingRevocationStorage {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

/** An explicit credential revoker, supplied by the API client. */
export type CredentialRevoker = (token: string) => Promise<Result<null, ApiError>>;

// An offline unlink retains the credential until the server confirms it is unusable.
export interface PendingRevocationStore {
  /** Add a credential once; callers may enqueue the same token repeatedly. */
  enqueue(token: string): Promise<void>;
  /** Attempt every retained credential and forget terminal results only. */
  retry(revoke: CredentialRevoker): Promise<void>;
  /** The worker keeps its retry alarm active while any credentials remain. */
  read(): Promise<readonly string[]>;
}

export function createPendingRevocationStore(
  area: PendingRevocationStorage,
): PendingRevocationStore {
  // Serialize local writes without making an unlink wait on a network request.
  const mutate = createSerialQueue();

  async function read(): Promise<readonly string[]> {
    const raw = await area.get(PENDING_REVOCATIONS_KEY);
    const value = raw[PENDING_REVOCATIONS_KEY];
    if (!Array.isArray(value)) return [];
    const valid = value.filter(
      (token): token is string => typeof token === 'string' && token.length > 0,
    );
    return [...new Set(valid)];
  }

  async function remove(tokens: ReadonlySet<string>): Promise<void> {
    // Read afresh so an unlink that arrives while a retry is in flight is not
    // accidentally dropped along with an older terminal credential.
    await mutate(async () => {
      const current = await read();
      await area.set({
        [PENDING_REVOCATIONS_KEY]: current.filter((token) => !tokens.has(token)),
      });
    });
  }

  return {
    read,

    async enqueue(token) {
      await mutate(async () => {
        const current = await read();
        if (current.includes(token)) return;
        await area.set({ [PENDING_REVOCATIONS_KEY]: [...current, token] });
      });
    },

    async retry(revoke) {
      const terminal = new Set<string>();
      for (const token of await read()) {
        const result = await revoke(token);
        if (result.ok) terminal.add(token);
      }
      if (terminal.size > 0) await remove(terminal);
    },
  };
}
