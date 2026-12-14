// Only the challenge and state go to the authorization page. Keep the verifier in memory.
export interface PkceValues {
  readonly state: string;
  readonly verifier: string;
  readonly challenge: string;
}

/** Encode bytes for URL query parameters without weakening their entropy. */
function base64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/u, '');
}

function randomUrlValue(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return base64Url(bytes);
}

/** Generate an RFC 7636 S256 verifier/challenge pair and a CSRF state value. */
export async function createPkceValues(): Promise<PkceValues> {
  const verifier = randomUrlValue();
  const state = randomUrlValue();
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return { verifier, state, challenge: base64Url(new Uint8Array(digest)) };
}

// Require the exact identity endpoint, one code and a matching state.
export function codeFromLinkCallback(
  callbackUrl: string | undefined,
  redirectUri: string,
  expectedState: string,
): string | null {
  if (callbackUrl === undefined) return null;
  try {
    const callback = new URL(callbackUrl);
    const redirect = new URL(redirectUri);
    if (
      redirect.search !== '' ||
      redirect.hash !== '' ||
      callback.protocol !== redirect.protocol ||
      callback.hostname !== redirect.hostname ||
      callback.port !== redirect.port ||
      callback.pathname !== redirect.pathname ||
      callback.username !== redirect.username ||
      callback.password !== redirect.password ||
      callback.hash !== ''
    ) {
      return null;
    }
    if (callback.searchParams.size !== 2 || callback.searchParams.get('state') !== expectedState)
      return null;
    const code = callback.searchParams.get('code');
    return code === '' ? null : code;
  } catch {
    return null;
  }
}
