import { browser, defineContentScript } from '#imports';

import { type BgRequest, type BgResponse } from '../lib/messages.js';

// Account credentials stay in the background worker. This page only sees the result.
export default defineContentScript({
  matches: import.meta.env.DEV
    ? ['https://www.zetalog.co.uk/link*', 'http://localhost:3000/link*']
    : ['https://www.zetalog.co.uk/link*'],
  main() {
    const announce = (): void => {
      window.postMessage({ type: 'zl-extension-ready' }, window.location.origin);
    };
    window.addEventListener('message', (event: MessageEvent<unknown>) => {
      if (event.origin !== window.location.origin || event.source !== window) return;
      if (
        typeof event.data === 'object' &&
        event.data !== null &&
        (event.data as { type?: unknown }).type === 'zl-extension-ping'
      ) {
        announce();
      }
    });
    announce();

    // Hydration and client navigation can replace the original button.
    document.addEventListener('click', (event) => {
      if (!event.isTrusted || !(event.target instanceof Element)) return;
      if (!event.target.closest('button[data-zetalog-link-button]')) return;
      const request: BgRequest = { type: 'zl-begin-link' };
      void browser.runtime
        .sendMessage(request)
        .then((response: unknown) => {
          const result = response as BgResponse | undefined;
          window.postMessage(
            result?.ok === true
              ? { type: 'zl-link-complete', syncPending: result.syncPending === true }
              : { type: 'zl-link-failed', error: result?.error ?? 'internal' },
            window.location.origin,
          );
        })
        .catch(() => {
          window.postMessage({ type: 'zl-link-failed', error: 'internal' }, window.location.origin);
        });
    });
  },
});
