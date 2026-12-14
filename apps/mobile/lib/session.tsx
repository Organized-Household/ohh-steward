// Who is signed in, for the screens. Starts as "loading" until the stored session is read and,
// for a stored session, until the idle check has passed (S3.3, DIP-S3.3 D-1, D-3).
import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState, View } from 'react-native';
import { mobileConfig, type MobileConfigResult } from './environment';
import { createIdleGuard, type IdleGuard } from './idle';
import { loadIdleMinutes } from './idle-settings';
import { clearOnSignOut } from './local-notifications';
import { phoneNotifier } from './notifier';
import { idleStorage, supabaseFor } from './supabase';
import { sessionNeedsCode } from './two-step';

// DIP-S3.6 D-3: 'needs-code' is a sign-in whose person has two-step on and hasn't entered the code
// yet. The database already refuses it everything; the app shows only the code screen.
export type SessionState =
  | { status: 'loading' }
  | { status: 'signed-out' }
  | { status: 'needs-code'; session: Session }
  | { status: 'signed-in'; session: Session };

/** The state for a session that passed the idle check: signed in, or still owing its code. */
export function stateFor(session: Session): SessionState {
  return sessionNeedsCode(session) ? { status: 'needs-code', session } : { status: 'signed-in', session };
}

interface AuthContextValue {
  config: MobileConfigResult;
  client: SupabaseClient | null;
  state: SessionState;
  idle: IdleGuard | null;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [config] = useState(mobileConfig);
  const [client] = useState(() => (config.ok ? supabaseFor(config.config) : null));
  const [idle] = useState(() =>
    client
      ? createIdleGuard({
          storage: idleStorage(),
          now: () => Date.now(),
          // Scope local: this device's session ends and its refresh token is revoked (DD-07).
          signOut: async () => {
            await client.auth.signOut({ scope: 'local' });
          },
          fetchMinutes: () => loadIdleMinutes(client),
        })
      : null,
  );
  const [state, setState] = useState<SessionState>(client ? { status: 'loading' } : { status: 'signed-out' });
  const sessionRef = useRef<Session | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const schedule = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const ms = idle?.msUntilExpiry();
    if (idle && ms !== null && ms !== undefined) {
      timer.current = setTimeout(() => {
        void idle.tick().then(schedule);
      }, ms);
    }
  }, [idle]);

  // A stored or new session is shown only after the idle check says it is still active.
  // `verified` holds the user whose session passed the check since the app came to the front.
  const verified = useRef<string | null>(null);
  const check = useCallback(
    async (session: Session) => {
      if (!idle) return;
      verified.current = null;
      const result = await idle.resumed(session.user.id);
      const latest = sessionRef.current;
      if (result === 'active' && latest?.user.id === session.user.id) {
        verified.current = latest.user.id;
        setState(stateFor(latest));
        schedule();
      }
    },
    [idle, schedule],
  );

  useEffect(() => {
    if (!client || !idle) return;
    let active = true;
    // supabase-js: no awaited Supabase call inside this callback, so the check runs after it.
    const { data } = client.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      sessionRef.current = session;
      if (!session) {
        verified.current = null;
        setState({ status: 'signed-out' });
        // DIP-S11.1 B-4: the app icon's number goes to zero when nobody is signed in.
        void clearOnSignOut(phoneNotifier);
        setTimeout(() => void idle.signedOut().then(schedule), 0);
        return;
      }
      // A refreshed token, or the code just passed (MFA_CHALLENGE_VERIFIED), for the same person.
      if (verified.current === session.user.id && event !== 'INITIAL_SESSION') {
        setState(stateFor(session));
        return;
      }
      setState({ status: 'loading' });
      setTimeout(() => void check(session), 0);
    });
    const appState = AppState.addEventListener('change', (next) => {
      const session = sessionRef.current;
      if (next === 'active') {
        if (session) {
          setState({ status: 'loading' });
          void check(session);
        }
      } else {
        void idle.backgrounded();
      }
    });
    return () => {
      active = false;
      data.subscription.unsubscribe();
      appState.remove();
      if (timer.current) clearTimeout(timer.current);
    };
  }, [client, idle, check, schedule]);

  const onTouch = useCallback(() => {
    if (idle && sessionRef.current) void idle.touched().then(schedule);
    return false;
  }, [idle, schedule]);

  return (
    <AuthContext.Provider value={{ config, client, state, idle }}>
      <View style={{ flex: 1 }} onStartShouldSetResponderCapture={onTouch}>
        {children}
      </View>
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth outside AuthProvider');
  return value;
}
