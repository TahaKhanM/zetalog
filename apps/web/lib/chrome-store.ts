/** The published Chrome Web Store item and its browser-owned OAuth callback. */
export const OFFICIAL_CHROME_EXTENSION_ID = 'bjleafpcpockiiblhkoddgomhkloaiab';
export const OFFICIAL_CHROME_WEB_STORE_URL = `https://chromewebstore.google.com/detail/zetalog/${OFFICIAL_CHROME_EXTENSION_ID}`;
export const OFFICIAL_EXTENSION_REDIRECT_URI = `https://${OFFICIAL_CHROME_EXTENSION_ID}.chromiumapp.org/zetalog-link`;

// Pin the published item ID so stale configuration cannot link to another extension.
export function chromeWebStoreUrl(value: string | undefined): string | null {
  if (value === undefined) return null;
  try {
    const url = new URL(value);
    const segments = url.pathname.split('/').filter(Boolean);
    const extensionId = segments.at(-1);
    const listingPath =
      segments[0] === 'detail' &&
      (segments.length === 2 || segments.length === 3) &&
      extensionId === OFFICIAL_CHROME_EXTENSION_ID;
    if (
      url.protocol !== 'https:' ||
      url.hostname !== 'chromewebstore.google.com' ||
      url.port !== '' ||
      url.username !== '' ||
      url.password !== '' ||
      url.search !== '' ||
      url.hash !== '' ||
      !listingPath
    ) {
      return null;
    }
    return url.toString();
  } catch {
    return null;
  }
}
