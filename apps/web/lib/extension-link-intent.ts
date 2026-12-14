export const EXTENSION_LINK_INTENT = 'link-extension';

// Only show extension guidance when the destination matches the user-supplied intent.
export function isExtensionLinkIntent(value: string | string[] | undefined, next: string): boolean {
  const intent = Array.isArray(value) ? value[0] : value;
  if (intent !== EXTENSION_LINK_INTENT) return false;

  try {
    const origin = 'https://www.zetalog.co.uk';
    const destination = new URL(next, origin);
    return (
      destination.origin === origin && destination.pathname === '/api/extension/link/authorize'
    );
  } catch {
    return false;
  }
}
