'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

import { createClient } from '@/lib/supabase/browser';

export type Viewer =
  | { status: 'loading' }
  | { status: 'signed-out' }
  | { status: 'signed-in'; displayName: string | null; independent: boolean };

const ViewerContext = createContext<{ viewer: Viewer; refresh: () => void } | null>(null);

export function useViewer() {
  const value = useContext(ViewerContext);
  if (value === null) throw new Error('Missing ViewerProvider');
  return value;
}

/** Share one display-only profile read between the header and the public board. */
export function ViewerProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const [viewer, setViewer] = useState<Viewer>({ status: 'loading' });
  const version = useRef(0);

  const load = useCallback(async (sessionUserId?: string | null) => {
    // A sign-out or account switch supersedes any pending profile request.
    const request = ++version.current;
    const supabase = createClient();
    const userId =
      sessionUserId === undefined
        ? (await supabase.auth.getSession()).data.session?.user.id
        : sessionUserId;
    if (request !== version.current) return;
    if (userId == null) {
      setViewer({ status: 'signed-out' });
      return;
    }

    const { data } = await supabase
      .from('profiles')
      .select('display_name, independent')
      .eq('id', userId)
      .maybeSingle();
    if (request !== version.current) return;
    setViewer({
      status: 'signed-in',
      displayName: typeof data?.display_name === 'string' ? data.display_name : null,
      independent: data?.independent === true,
    });
  }, []);

  const refresh = useCallback(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const {
      data: { subscription },
    } = createClient().auth.onAuthStateChange((event, session) => {
      if (event !== 'INITIAL_SESSION') void load(session?.user.id ?? null);
    });

    // Chrome Identity can update our cookies in another window without an auth event.
    refresh();
    window.addEventListener('focus', refresh);
    return () => {
      version.current++;
      window.removeEventListener('focus', refresh);
      subscription.unsubscribe();
    };
  }, [load, refresh]);

  return <ViewerContext.Provider value={{ viewer, refresh }}>{children}</ViewerContext.Provider>;
}
