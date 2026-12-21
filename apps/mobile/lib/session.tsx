// Who is signed in, for the screens. Starts as "loading" until the stored session is read and,
// for a stored session, until the idle check has passed (S3.3, DIP-S3.3 D-1, D-3).
// S11.10 (DIP-S11.10 D-3, build notes 3, 4): with Face ID on, the idle time passing makes the state
// 'locked' instead of signing out. While locked no session is given to the screens, token refresh
// is held and nothing from the household is drawn (LockGate). An unlock refreshes the session with
// the server before anything shows; a refresh that fails signs out.
import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState, View } from 'react-native';
import { phoneBiometrics } from './biometrics';
import { mobileConfig, type MobileConfigResult } from './environment';
import { beginFreshSignIn, isFreshSignIn } from './fresh-sign-in';
import { FACE_TEXT, forgetFace, readFace, shouldLock, tryUnlock, type BiometricKind, type UnlockOutcome } from './face-unlock';
import { endKeptSignIn } from './kept-sign-in';
import { createIdleGuard, keepScreenOnReturn, type IdleCheck, type IdleGuard } from './idle';
import { loadIdleMinutes } from './idle-settings';
import { clearPages } from './page-cache';
import { clearOnSignOut } from './local-notifications';
import { phoneNotifier } from './notifier';
import { faceStorage, holdTokenRefresh, idleStorage, supabaseFor } from './supabase';
import { answerStillCurrent, resolveSessionKind } from './two-step';

// DIP-S3.6 D-3: 'needs-code' is a sign-in whose person has two-step on and hasn't entered the code
// yet. The database already refuses it everything; the app shows only the code screen.
export type SessionState =
  | { status: 'loading' }
  | { status: 'signed-out' }
  | { status: 'locked'; userId: string; kind: BiometricKind | null; afterSignOut?: boolean }
  | { status: 'needs-code'; session: Session }
  | { status: 'signed-in'; session: Session };

/**
 * The state for a session that passed the idle check: signed in, or still owing its code.
 * DIP-S3.6-F1 D-1: the database answers when the session's own copy of the account can't.
 */
export async function stateFor(client: SupabaseClient | null, session: Session): Promise<SessionState> {
  return (await resolveSessionKind(client, session)) === 'needs-code'
    ? { status: 'needs-code', session }
    : { status: 'signed-in', session };
}

interface AuthContextValue {
  config: MobileConfigResult;
  client: SupabaseClient | null;
  state: SessionState;
  idle: IdleGuard | null;
  /** S11.10: one unlock try from the lock screen. */
  unlock: () => Promise<UnlockOutcome>;
  /** S11.10: "Sign in with password" on the lock screen: a full sign-out. STEW-184: also "Sign out completely". */
  signOutFromLock: () => Promise<void>;
  /**
   * STEW-184 (DIP-STEW-184 D-1): Sign out from the menu. With Face ID on (and allowed), the session is
   * kept locked for a Face ID sign-in; otherwise a full sign-out as before.
   */
  signOut: () => Promise<void>;
  /** D-8: a plain line for the Sign in screen after a kept sign-in couldn't be reopened. */
  notice: string | null;
  /** S11.10: Face ID is on for the signed-in person on this phone (for the app-switcher cover). */
  faceOn: boolean;
  setFaceOn: (on: boolean) => void;
  /** S11.10: true while the app is away from the front with Face ID on: cover the screen. */
  covered: boolean;
  /** S11.10: changes at each unlock, so every screen starts again with fresh reads. */
  generation: number;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const faceDeps = () => ({ storage: faceStorage(), biometrics: phoneBiometrics, now: () => Date.now() });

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
          // DIP-S11.10 D-3: lock instead, when Face ID is on and allowed for this record.
          lock: (record) => shouldLock(faceDeps(), record.userId, record.signedInMs),
        })
      : null,
  );
  const [state, setStateRaw] = useState<SessionState>(client ? { status: 'loading' } : { status: 'signed-out' });
  const stateRef = useRef<SessionState>(state);
  const setState = useCallback((next: SessionState) => {
    stateRef.current = next;
    setStateRaw(next);
  }, []);
  // STEW-156: the pages' in-memory store is emptied at sign-out and at the lock, so nothing read before
  // shows to the next person or before fresh reads after an unlock (DIP-S11.10).
  useEffect(() => {
    if (state.status === 'signed-out' || state.status === 'locked') clearPages();
  }, [state.status]);
  const [faceOn, setFaceOnRaw] = useState(false);
  const faceOnRef = useRef(false);
  const setFaceOn = useCallback((on: boolean) => {
    faceOnRef.current = on;
    setFaceOnRaw(on);
  }, []);
  const [covered, setCovered] = useState(false);
  const [generation, setGeneration] = useState(0);
  const sessionRef = useRef<Session | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // While an unlock refreshes the session, the refresh's own auth event isn't a new sign-in.
  const unlocking = useRef(false);
  const afterIdle = useRef<(result: IdleCheck) => void>(() => undefined);

  const schedule = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const ms = idle?.msUntilExpiry();
    if (idle && ms !== null && ms !== undefined) {
      timer.current = setTimeout(() => {
        void idle.tick().then((result) => afterIdle.current(result));
      }, ms);
    }
  }, [idle]);

  const [notice, setNotice] = useState<string | null>(null);

  const enterLock = useCallback(
    async (userId: string, afterSignOut = false) => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      holdTokenRefresh(true);
      setState({ status: 'locked', userId, kind: null, afterSignOut });
      const kind = await phoneBiometrics.available().catch(() => null);
      const now = stateRef.current;
      if (now.status === 'locked' && now.userId === userId) setState({ status: 'locked', userId, kind, afterSignOut });
    },
    [setState],
  );

  // After a timer or touch check: lock when the guard locked, otherwise keep the timer going.
  afterIdle.current = (result: IdleCheck) => {
    const session = sessionRef.current;
    if (result === 'locked' && session) void enterLock(session.user.id);
    else schedule();
  };

  // A stored or new session is shown only after the idle check says it is still active.
  // `verified` holds the user whose session passed the check since the app came to the front.
  const verified = useRef<string | null>(null);
  const check = useCallback(
    async (session: Session) => {
      if (!idle) return;
      verified.current = null;
      const result = await idle.resumed(session.user.id);
      const latest = sessionRef.current;
      if (latest?.user.id !== session.user.id) return;
      if (result === 'locked') {
        // STEW-184: a session kept at Sign out opens on the Face ID sign-in screen, also after a restart.
        await enterLock(session.user.id, idle.lockedRecord()?.kept === true);
        return;
      }
      if (result === 'active') {
        const next = await stateFor(client, latest);
        // DIP-S3.6-F1 D-3: drop the answer if someone else signed in meanwhile.
        if (sessionRef.current?.user.id !== latest.user.id) return;
        verified.current = latest.user.id;
        holdTokenRefresh(false);
        setState(next);
        schedule();
        const face = await readFace(faceStorage(), latest.user.id);
        setFaceOn(face !== null);
      }
    },
    [client, idle, schedule, enterLock, setState, setFaceOn],
  );

  useEffect(() => {
    if (!client || !idle) return;
    let active = true;
    // supabase-js: no awaited Supabase call inside this callback, so the check runs after it.
    const { data } = client.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      const before = stateRef.current;
      const previous = sessionRef.current?.user.id ?? (before.status === 'locked' ? before.userId : null);
      sessionRef.current = session;
      if (!session) {
        verified.current = null;
        holdTokenRefresh(false);
        setFaceOn(false);
        setState({ status: 'signed-out' });
        // DIP-S11.1 B-4: the app icon's number goes to zero when nobody is signed in.
        void clearOnSignOut(phoneNotifier);
        // DIP-S11.10 B-4 (a): signing out removes Face ID for this person on this phone.
        if (previous) void forgetFace(faceStorage(), previous);
        setTimeout(() => void idle.signedOut().then(schedule), 0);
        return;
      }
      // The unlock's own refresh: the unlock finishes the state itself.
      if (unlocking.current) return;
      // While locked, nothing shows until an unlock (build note 3).
      if (before.status === 'locked' && before.userId === session.user.id && event !== 'INITIAL_SESSION') return;
      // A refreshed token, or the code just passed (MFA_CHALLENGE_VERIFIED), for the same person.
      if (verified.current === session.user.id && event !== 'INITIAL_SESSION') {
        // DIP-S3.6-F1 D-1, D-3: asked after this callback returns; a stale answer is dropped.
        setTimeout(() => {
          void stateFor(client, session).then((next) => {
            // sessionRef.current was set to this session at the top of this callback.
            if (!answerStillCurrent(session, sessionRef.current, verified.current, stateRef.current.status)) return;
            setState(next);
          });
        }, 0);
        return;
      }
      // DIP-STEW-141 D-2, D-3: a sign-in from the Sign in screen starts this person's own idle record
      // and Face ID off before the check, so another person's leftover record can't sign them out.
      // Never for a restored session or a Face ID unlock (those never arrive while signed out).
      const fresh = isFreshSignIn(before.status, event);
      if (fresh) setNotice(null);
      setState({ status: 'loading' });
      setTimeout(() => {
        void (async () => {
          if (fresh) await beginFreshSignIn({ idle, faceStorage: faceStorage() }, session.user.id);
          await check(session);
        })();
      }, 0);
    });
    const appState = AppState.addEventListener('change', (next) => {
      const session = sessionRef.current;
      if (next === 'active') {
        setCovered(false);
        if (session) {
          // A locked app stays on the lock screen while it checks again. A signed-in screen stays as it
          // is when the idle time plainly hasn't passed (no blank frame); the check below still locks
          // or signs out if it finds otherwise. Anything else shows loading until the check answers.
          if (stateRef.current.status !== 'locked' && !keepScreenOnReturn(stateRef.current, idle, session.user.id)) {
            setState({ status: 'loading' });
          }
          void check(session);
        }
      } else {
        // Build note 3: with Face ID on, cover the app before the phone takes its app-switcher picture.
        if (faceOnRef.current) setCovered(true);
        void idle.backgrounded();
      }
    });
    return () => {
      active = false;
      data.subscription.unsubscribe();
      appState.remove();
      if (timer.current) clearTimeout(timer.current);
    };
  }, [client, idle, check, schedule, setState, setFaceOn]);

  const onTouch = useCallback(() => {
    if (idle && sessionRef.current && stateRef.current.status !== 'locked') {
      void idle.touched().then((result) => afterIdle.current(result));
    }
    return false;
  }, [idle]);

  const signOutFromLock = useCallback(async () => {
    if (!client || !idle) return;
    const now = stateRef.current;
    // DIP-STEW-184 D-10: the same full sign-out as before (scope local clears the stored session),
    // and nothing kept is left behind, even when the server can't be reached.
    await endKeptSignIn(
      { signOut: () => client.auth.signOut({ scope: 'local' }), idle, faceStorage: faceStorage() },
      now.status === 'locked' ? now.userId : (sessionRef.current?.user.id ?? null),
    );
  }, [client, idle]);

  const signOut = useCallback(async () => {
    if (!client) return;
    const session = sessionRef.current;
    // D-1: with Face ID on for this person and allowed (biometrics set up, within the 14 days),
    // the session stays, locked, for a Face ID sign-in. Anything else: the full sign-out as before.
    if (idle && session && faceOnRef.current && (await idle.keepAfterSignOut())) {
      setNotice(null);
      await enterLock(session.user.id, true);
      return;
    }
    await client.auth.signOut({ scope: 'local' }).catch(() => undefined);
  }, [client, idle, enterLock]);

  const unlock = useCallback(async (): Promise<UnlockOutcome> => {
    const record = idle?.lockedRecord() ?? null;
    const now = stateRef.current;
    if (!client || !idle || record === null || now.status !== 'locked' || now.userId !== record.userId) {
      await signOutFromLock();
      return 'sign-out';
    }
    const outcome = await tryUnlock(faceDeps(), record.userId, record.signedInMs, { cancelKeeps: now.afterSignOut === true });
    if (outcome === 'try-again' || outcome === 'cancelled') return outcome;
    if (outcome === 'sign-out') {
      await signOutFromLock();
      return outcome;
    }
    // Build note 4: refresh with the server before showing anything. A cutoff, a removed two-step,
    // a revoked token or a lapsed session fails here and signs out; nothing cached shows first.
    unlocking.current = true;
    let session: Session | null = null;
    try {
      const { data, error } = await client.auth.refreshSession();
      session = !error && data.session?.user.id === record.userId ? data.session : null;
    } catch {
      session = null;
    } finally {
      unlocking.current = false;
    }
    if (session === null) {
      // D-8: revoked or expired (for example after a password change elsewhere): a clean full sign-out.
      setNotice(FACE_TEXT.sessionEnded);
      await signOutFromLock();
      return 'sign-out';
    }
    sessionRef.current = session;
    await idle.unlocked();
    const next = await stateFor(client, session);
    // DIP-S3.6-F1 D-3: a sign-out or another sign-in during the question wins.
    if (sessionRef.current !== session || stateRef.current.status !== 'locked') return 'sign-out';
    verified.current = session.user.id;
    holdTokenRefresh(false);
    setGeneration((g) => g + 1);
    setState(next);
    setFaceOn(true);
    schedule();
    return 'unlocked';
  }, [client, idle, schedule, setState, signOutFromLock, setFaceOn]);

  return (
    <AuthContext.Provider
      value={{ config, client, state, idle, unlock, signOutFromLock, signOut, notice, faceOn, setFaceOn, covered, generation }}
    >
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
