// Who is signed in, for the screens. Starts as "loading" until the stored session is read.
import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { mobileConfig, type MobileConfigResult } from './environment';
import { supabaseFor } from './supabase';

type SessionState = { status: 'loading' } | { status: 'signed-out' } | { status: 'signed-in'; session: Session };

interface AuthContextValue {
  config: MobileConfigResult;
  client: SupabaseClient | null;
  state: SessionState;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [config] = useState(mobileConfig);
  const [client] = useState(() => (config.ok ? supabaseFor(config.config) : null));
  const [state, setState] = useState<SessionState>(client ? { status: 'loading' } : { status: 'signed-out' });

  useEffect(() => {
    if (!client) return;
    let active = true;
    const toState = (session: Session | null): SessionState =>
      session ? { status: 'signed-in', session } : { status: 'signed-out' };
    client.auth
      .getSession()
      .then(({ data }) => active && setState(toState(data.session)))
      .catch(() => active && setState({ status: 'signed-out' }));
    const { data } = client.auth.onAuthStateChange((_event, session) => setState(toState(session)));
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, [client]);

  return <AuthContext.Provider value={{ config, client, state }}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth outside AuthProvider');
  return value;
}
