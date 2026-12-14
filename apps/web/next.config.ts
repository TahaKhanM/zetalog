import { join } from 'node:path';

import type { NextConfig } from 'next';

const connectSources =
  process.env.NODE_ENV === 'development'
    ? "'self' https://*.supabase.co http://localhost:* http://127.0.0.1:*"
    : "'self' https://*.supabase.co";

// Some campus networks block the separate Supabase hostname.
export function supabaseProxyDestination(value: string | undefined): string | null {
  if (value === undefined || value.trim() === '') return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null;
    return `${url.origin}/:path*`;
  } catch {
    return null;
  }
}

const nextConfig: NextConfig = {
  transpilePackages: ['@zetalog/shared'],
  headers() {
    return Promise.resolve([
      {
        source: '/:path*',
        headers: [
          {
            // Next and the theme bootstrap both use inline scripts.
            key: 'Content-Security-Policy',
            value: `default-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; object-src 'none'; img-src 'self' data:; font-src 'self'; connect-src ${connectSources}; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'`,
          },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
          { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=(), payment=()',
          },
        ],
      },
    ]);
  },
  rewrites() {
    const destination = supabaseProxyDestination(process.env.NEXT_PUBLIC_SUPABASE_URL);
    return Promise.resolve(
      destination === null ? [] : [{ source: '/supabase/:path*', destination }],
    );
  },
  redirects() {
    return Promise.resolve([
      {
        source: '/:path*',
        has: [{ type: 'host', value: 'zetalog.co.uk' }],
        destination: 'https://www.zetalog.co.uk/:path*',
        permanent: true,
      },
    ]);
  },
  turbopack: { root: join(import.meta.dirname, '..', '..') },
};

export default nextConfig;
