import { NextResponse } from 'next/server';

import { safeNext } from '@/app/signin/safe-next';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<Response> {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get('code');
  const next = safeNext(searchParams.get('next'));

  if (code !== null) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error === null) {
      return NextResponse.redirect(`${origin}${next}`);
    }
  }

  const retry = new URL('/signin?error=auth', origin);
  retry.searchParams.set('next', next);
  return NextResponse.redirect(retry);
}
