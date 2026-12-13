'use client';

import { Input } from '@ohh/shared/ui';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { useEffect, useRef, useState } from 'react';
import { changePassword, openRecoveryLink } from './reset-flow';

type View = { step: 'opening' } | { step: 'form' } | { step: 'done' | 'stopped'; message: string };

export function ResetPasswordForm({ supabaseUrl, publishableKey }: { supabaseUrl: string; publishableKey: string }) {
  const clientRef = useRef<SupabaseClient | null>(null);
  const [view, setView] = useState<View>({ step: 'opening' });
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // Nothing is stored in the browser, and the tokens leave the address bar at once.
    const client = createClient(supabaseUrl, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    clientRef.current = client;
    const hash = window.location.hash;
    window.history.replaceState(null, '', window.location.pathname);
    void openRecoveryLink(client.auth, hash).then((result) =>
      setView(result.ready ? { step: 'form' } : { step: 'stopped', message: result.message }),
    );
  }, [supabaseUrl, publishableKey]);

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
  if (view.step !== 'form') return <p role="status">{view.message}</p>;
  return (
    <form onSubmit={onSubmit}>
      <Input
        id="new-password"
        label="New password"
        type="password"
        autoComplete="new-password"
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
