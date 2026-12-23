'use client';

import type { CSSProperties, FormEvent } from 'react';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { TWO_STEP_CODE_TEXT, fonts } from '@ohh/shared';
import { Input } from '@ohh/shared/ui';
import { type SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '../../lib/supabase-client';
import { BrandEmblem } from '../brand-emblem';
import {
  ACCOUNT_TEXT,
  accountWithCode,
  leaveAccountCode,
  signInForAccount,
  type AccountResult,
  type FetchLike,
} from '../../lib/account-flow';
import styles from '../register/register.module.css';

type View =
  | { step: 'sign-in' }
  | { step: 'code' }
  | { step: 'owner'; url: string }
  | { step: 'not_owner' }
  | { step: 'no_subscription' };

const browserFetch: FetchLike = (input, init) => fetch(input, init);

export function AccountContent({ supabaseUrl, publishableKey }: { supabaseUrl: string; publishableKey: string }) {
  const clientRef = useRef<SupabaseClient | null>(null);
  const [view, setView] = useState<View>({ step: 'sign-in' });
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // Nothing is stored in the browser; the sign-in lives in this page's memory only.
    clientRef.current = createClient(supabaseUrl, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
  }, [supabaseUrl, publishableKey]);

  const fontVariables = {
    '--register-font-display': fonts.display.webStack,
    '--register-font-body': fonts.body.webStack,
  } as CSSProperties;

  function show(result: AccountResult) {
    if (result.kind === 'retry') {
      setMessage(result.message);
      return;
    }
    setMessage(null);
    setPassword('');
    setCode('');
    if (result.kind === 'code') setView({ step: 'code' });
    else if (result.kind === 'owner') setView({ step: 'owner', url: result.url });
    else setView({ step: result.kind });
  }

  async function onSignIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const client = clientRef.current;
    if (!client || busy) return;
    setBusy(true);
    show(await signInForAccount(email, password, client.auth, browserFetch));
    setBusy(false);
  }

  async function onCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const client = clientRef.current;
    if (!client || busy) return;
    setBusy(true);
    show(await accountWithCode(code, client.auth, browserFetch));
    setBusy(false);
  }

  async function startOver() {
    const client = clientRef.current;
    if (client) await leaveAccountCode(client.auth);
    setMessage(null);
    setPassword('');
    setCode('');
    setView({ step: 'sign-in' });
  }

  return (
    <div className={styles.page} style={fontVariables}>
      <header className={styles.wrap}>
        <nav className={styles.nav} aria-label="Main">
          <Link href="/" className={styles.brand} aria-label="Steward home">
            <BrandEmblem className={styles.mark} />
            <span className={`${styles.display} ${styles.brandName}`}>Steward</span>
          </Link>
        </nav>
      </header>
      <main className={styles.wrap}>
        <section className={styles.card} aria-labelledby="account-title">
          <h1 id="account-title" className={`${styles.display} ${styles.title}`}>
            {view.step === 'code' ? TWO_STEP_CODE_TEXT.title : ACCOUNT_TEXT.title}
          </h1>

          {view.step === 'sign-in' && (
            <form onSubmit={onSignIn} noValidate>
              <p className={styles.lead}>{ACCOUNT_TEXT.lead}</p>
              <div className={styles.fields}>
                <Input id="account-email" label={ACCOUNT_TEXT.email} type="email" autoComplete="email" value={email} onChangeText={setEmail} />
                <Input
                  id="account-password"
                  label={ACCOUNT_TEXT.password}
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChangeText={setPassword}
                />
              </div>
              <button type="submit" className={styles.submit} disabled={busy}>
                {busy ? ACCOUNT_TEXT.signingIn : ACCOUNT_TEXT.signIn}
              </button>
            </form>
          )}

          {view.step === 'code' && (
            <form onSubmit={onCode} noValidate>
              <p className={styles.lead}>{TWO_STEP_CODE_TEXT.prompt}</p>
              <div className={styles.fields}>
                <Input
                  id="account-code"
                  label={TWO_STEP_CODE_TEXT.label}
                  keyboard="number-pad"
                  maxLength={7}
                  autoComplete="one-time-code"
                  value={code}
                  onChangeText={setCode}
                />
              </div>
              <button type="submit" className={styles.submit} disabled={busy}>
                {busy ? TWO_STEP_CODE_TEXT.checking : TWO_STEP_CODE_TEXT.submit}
              </button>
              <button type="button" className={styles.link} onClick={() => void startOver()}>
                {ACCOUNT_TEXT.back}
              </button>
            </form>
          )}

          {view.step === 'owner' && (
            <>
              <p className={styles.lead}>{ACCOUNT_TEXT.manageLead}</p>
              <button type="button" className={styles.submit} onClick={() => window.location.assign(view.url)}>
                {ACCOUNT_TEXT.manage}
              </button>
            </>
          )}
          {view.step === 'not_owner' && <p className={styles.lead}>{ACCOUNT_TEXT.notOwner}</p>}
          {view.step === 'no_subscription' && <p className={styles.lead}>{ACCOUNT_TEXT.noSubscription}</p>}

          {(view.step === 'owner' || view.step === 'not_owner' || view.step === 'no_subscription') && (
            <button type="button" className={styles.link} onClick={() => void startOver()}>
              {ACCOUNT_TEXT.signOut}
            </button>
          )}

          {message && (
            <p className={styles.note} role="alert">
              {message}
            </p>
          )}
        </section>
      </main>
    </div>
  );
}
