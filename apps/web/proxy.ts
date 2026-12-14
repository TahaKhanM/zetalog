import { NextResponse, type NextRequest } from 'next/server';

import { updateSession } from './lib/supabase/middleware';

// Admin privileges are checked by the page after the session refresh.
const PROTECTED_PREFIXES = ['/me', '/account', '/admin'] as const;

function isProtected(pathname: string): boolean {
  return PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

export async function proxy(request: NextRequest): Promise<NextResponse> {
  const { response, userId } = await updateSession(request);

  if (userId === null && isProtected(request.nextUrl.pathname)) {
    const redirectUrl = request.nextUrl.clone();
    redirectUrl.pathname = '/signin';
    redirectUrl.search = '';
    redirectUrl.searchParams.set('next', request.nextUrl.pathname);
    const redirect = NextResponse.redirect(redirectUrl);
    // Preserve any cookies the session refresh rotated onto the response.
    for (const cookie of response.cookies.getAll()) redirect.cookies.set(cookie);
    return redirect;
  }

  return response;
}

export const config = {
  // Refresh cookies on sign-in too. The public boards and install page stay cacheable.
  matcher: [
    '/me/:path*',
    '/account/:path*',
    '/admin/:path*',
    '/verify/:path*',
    '/signin/:path*',
    '/auth/:path*',
    '/api/:path*',
  ],
};
