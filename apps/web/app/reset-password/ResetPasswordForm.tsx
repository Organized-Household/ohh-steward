'use client';

import { AUTH_MESSAGES, CONNECTION_TEXT } from '@ohh/shared';
import { Input } from '@ohh/shared/ui';
import { type SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '../../lib/supabase-client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { changePassword, openRecoveryLink } from './reset-flow';

type View = { step: 'opening' } | { step: 'form' } | { step: 'offline' } | { step: 'done' | 'stopped'; message: string };

export function ResetPasswordForm({ supabaseUrl, publishableKey }: { supabaseUrl: string; publishableKey: string }) {
  const clientRef = useRef<SupabaseClient | null>(null);
  const [view, setView] = useState<View>({ step: 'opening' });
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // DIP-STEW-139 D-7: the link's fragment stays in memory only, so Try again can open it again after a
  // dropped connection; the address bar is already clear.
  const hashRef = useRef('');

  const open = useCallback(() => {
    const client = clientRef.current;
    if (!client) return;
    void openRecoveryLink(client.auth, hashRef.current).then((result) =>
      setView(result.ready ? { step: 'form' } : 'offline' in result ? { step: 'offline' } : { step: 'stopped', message: result.message }),
    );
  }, []);

  useEffect(() => {
    // Nothing is stored in the browser, and the tokens leave the address bar at once.
    const client = createClient(supabaseUrl, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    clientRef.current = client;
    hashRef.current = window.location.hash;
    window.history.replaceState(null, '', window.location.pathname);
    open();
  }, [supabaseUrl, publishableKey, open]);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const client = clientRef.current;
    if (!client || busy) return;
    setBusy(true);
    const result = await changePassword(client.auth, password, repeat);
    setBusy(false);
    if (result.changed) {
      setPassword('');
      setRepeat('');
      setView({ step: 'done', message: result.message });
    } else {
      setMessage(result.message);
    }
  }

  if (view.step === 'opening') return <p>Checking your link…</p>;
  if (view.step === 'offline') {
    return (
      <>
        <p role="status">{CONNECTION_TEXT.offline}</p>
        <button
          type="button"
          onClick={() => {
            setView({ step: 'opening' });
            open();
          }}
        >
          {CONNECTION_TEXT.tryAgain}
        </button>
      </>
    );
  }
  if (view.step !== 'form') return <p role="status">{view.message}</p>;
  return (
    <form onSubmit={onSubmit}>
      <Input
        id="new-password"
        label="New password"
        type="password"
        autoComplete="new-password"
        hint={AUTH_MESSAGES.passwordRule}
        value={password}
        onChangeText={setPassword}
      />
      <Input
        id="repeat-password"
        label="Type it again"
        type="password"
        autoComplete="new-password"
        value={repeat}
        onChangeText={setRepeat}
      />
      {message ? <p role="alert">{message}</p> : null}
      <button type="submit" disabled={busy}>
        {busy ? 'Saving…' : 'Save new password'}
      </button>
    </form>
  );
}
