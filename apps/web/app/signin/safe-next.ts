/** Check the final path too, since URL normalisation can expose a leading double slash. */
export function safeNext(value: string | string[] | null | undefined, fallback = '/me'): string {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw?.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return fallback;

  try {
    const origin = 'https://www.zetalog.co.uk';
    const { origin: target, pathname, search, hash } = new URL(raw, origin);
    if (target !== origin || pathname.startsWith('//')) return fallback;
    return `${pathname}${search}${hash}`;
  } catch {
    return fallback;
  }
}
