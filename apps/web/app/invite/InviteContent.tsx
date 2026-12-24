'use client';

import { AUTH_MESSAGES, CONNECTION_TEXT, INVITE_MESSAGES, ROLE_NAMES, TWO_STEP_CODE_TEXT, inviteEndDate, type StoreLinks } from '@ohh/shared';
import { Input } from '@ohh/shared/ui';
import { createClient } from '../../lib/supabase-client';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { StoreButton } from '../home-content';
import {
  acceptWithCode,
  acceptWithExistingAccount,
  acceptWithNewPassword,
  leaveCodeStep,
  lookupInvite,
  tokenFromHash,
  type InviteView,
  type SignInAuth,
} from './invite-flow';

// DIP-S5.1 D-2, R-3, R-6. The first screen is the same whether or not the email has an account.

export const INVITE_TEXT = {
  opening: 'Checking your invite…',
  onlyYou: 'Only continue if this is your email.',
  setPassword: 'Set a password',
  haveAccount: 'I already have a Steward account',
  notMe: "This isn't me",
  newPassword: 'New password',
  repeat: 'Type it again',
  yourPassword: 'Your Steward password',
  join: 'Join',
  joining: 'Joining…',
  back: 'Back',
  doneTitle: "You're in",
  done: 'Open Steward on your phone and sign in with {email}.',
} as const;

export type Step =
  | { step: 'opening' }
  | { step: 'stopped'; message: string }
  | { step: 'offline' }
  | { step: 'choose' }
  | { step: 'new' }
  | { step: 'existing' }
  | { step: 'code' }
  | { step: 'done'; email: string }
  | { step: 'notMe' };

export function InviteSummary({ invite }: { invite: InviteView }) {
  const ends = inviteEndDate(invite.expiresAt);
  return (
    <section aria-label="Your invite">
      <p>
        {invite.inviterName} invited you to {invite.householdName} as {ROLE_NAMES[invite.role]}.
      </p>
      <p>
        <strong>{invite.email}</strong>
      </p>
      <p>{INVITE_TEXT.onlyYou}</p>
      {ends ? <p>The invite ends on {ends}.</p> : null}
    </section>
  );
}

export function InviteScreen({
  view,
  invite,
  message,
  busy,
  fields,
  onField,
  onChoose,
  onSubmit,
  storeLinks,
  onRetry,
}: {
  view: Step;
  invite: InviteView | null;
  message: string | null;
  busy: boolean;
  fields: { password: string; repeat: string; code: string };
  onField: (name: 'password' | 'repeat' | 'code', value: string) => void;
  onChoose: (step: 'choose' | 'new' | 'existing' | 'notMe') => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  storeLinks: StoreLinks;
  /** Try again after a dropped connection (DIP-STEW-139 D-7): repeats the lookup with the token in memory. */
  onRetry?: () => void;
}) {
  if (view.step === 'opening') return <p>{INVITE_TEXT.opening}</p>;
  if (view.step === 'stopped') return <p role="status">{view.message}</p>;
  if (view.step === 'offline') {
    return (
      <>
        <p role="status">{CONNECTION_TEXT.offline}</p>
        <button type="button" onClick={onRetry}>
          {CONNECTION_TEXT.tryAgain}
        </button>
      </>
    );
  }
  if (view.step === 'notMe') return <p role="status">{INVITE_MESSAGES.notMe}</p>;
  if (view.step === 'done') {
    return (
      <section aria-labelledby="invite-done">
        <h2 id="invite-done">{INVITE_TEXT.doneTitle}</h2>
        <p>{INVITE_TEXT.done.replace('{email}', view.email)}</p>
        <StoreButton small="Get it on" name="Google Play" address={storeLinks.googlePlay} />
        <StoreButton small="Download on the" name="App Store" address={storeLinks.appStore} />
      </section>
    );
  }
  if (invite === null) return null;
  if (view.step === 'choose') {
    return (
      <>
        <InviteSummary invite={invite} />
        <button type="button" onClick={() => onChoose('new')}>
          {INVITE_TEXT.setPassword}
        </button>
        <button type="button" onClick={() => onChoose('existing')}>
          {INVITE_TEXT.haveAccount}
        </button>
        <button type="button" onClick={() => onChoose('notMe')}>
          {INVITE_TEXT.notMe}
        </button>
      </>
    );
  }
  return (
    <>
      <InviteSummary invite={invite} />
      <form onSubmit={onSubmit} noValidate>
        {view.step === 'code' ? (
          <>
            <p>{TWO_STEP_CODE_TEXT.prompt}</p>
            <Input
              id="two-step-code"
              label={TWO_STEP_CODE_TEXT.label}
              keyboard="number-pad"
              maxLength={9}
              autoCorrect={false}
              autoComplete="one-time-code"
              value={fields.code}
              onChangeText={(text) => onField('code', text)}
            />
          </>
        ) : view.step === 'new' ? (
          <>
            <Input
              id="new-password"
              label={INVITE_TEXT.newPassword}
              type="password"
              autoComplete="new-password"
              hint={AUTH_MESSAGES.passwordRule}
              value={fields.password}
              onChangeText={(text) => onField('password', text)}
            />
            <Input
              id="repeat-password"
              label={INVITE_TEXT.repeat}
              type="password"
              autoComplete="new-password"
              value={fields.repeat}
              onChangeText={(text) => onField('repeat', text)}
            />
          </>
        ) : (
          <Input
            id="current-password"
            label={INVITE_TEXT.yourPassword}
            type="password"
            autoComplete="current-password"
            value={fields.password}
            onChangeText={(text) => onField('password', text)}
          />
        )}
        {message ? <p role="alert">{message}</p> : null}
        <button type="submit" disabled={busy}>
          {busy ? INVITE_TEXT.joining : INVITE_TEXT.join}
        </button>
        <button type="button" onClick={() => onChoose('choose')}>
          {INVITE_TEXT.back}
        </button>
      </form>
    </>
  );
}

export function InviteContent({
  supabaseUrl,
  publishableKey,
  storeLinks,
}: {
  supabaseUrl: string;
  publishableKey: string;
  storeLinks: StoreLinks;
}) {
  const tokenRef = useRef<string | null>(null);
  const [view, setView] = useState<Step>({ step: 'opening' });
  const [invite, setInvite] = useState<InviteView | null>(null);
  const [fields, setFields] = useState({ password: '', repeat: '', code: '' });
  // The signed-in client between the password and the code (DIP-S3.6 D-6). Memory only.
  const codeAuthRef = useRef<SignInAuth | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const lookup = useCallback(() => {
    void lookupInvite(tokenRef.current, (url, init) => fetch(url, init)).then((result) => {
      if (result.kind === 'ready') {
        setInvite(result.invite);
        setView({ step: 'choose' });
      } else if (result.kind === 'offline') {
        setView({ step: 'offline' });
      } else {
        setView({ step: 'stopped', message: result.message });
      }
    });
  }, []);

  useEffect(() => {
    // The token leaves the address bar at once (B-2).
    const token = tokenFromHash(window.location.hash);
    window.history.replaceState(null, '', window.location.pathname);
    tokenRef.current = token;
    lookup();
  }, [lookup]);

  function retry() {
    setView({ step: 'opening' });
    lookup();
  }

  function choose(step: 'choose' | 'new' | 'existing' | 'notMe') {
    const pending = codeAuthRef.current;
    codeAuthRef.current = null;
    if (pending) void leaveCodeStep(pending);
    setFields({ password: '', repeat: '', code: '' });
    setMessage(null);
    setView({ step });
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const token = tokenRef.current;
    if (busy || token === null || invite === null) return;
    setBusy(true);
    setMessage(null);
    const send = (url: string, init: RequestInit) => fetch(url, init);
    let result;
    if (view.step === 'new') {
      result = await acceptWithNewPassword(token, invite.email, fields.password, fields.repeat, send);
    } else if (view.step === 'code') {
      const auth = codeAuthRef.current;
      if (auth === null) {
        result = { kind: 'ended' as const, message: INVITE_MESSAGES.failed };
      } else {
        result = await acceptWithCode(token, invite.email, fields.code, auth, send);
        if (result.kind !== 'retry') codeAuthRef.current = null;
      }
    } else {
      // A client that keeps nothing in the browser; it signs out again after the accept.
      const client = createClient(supabaseUrl, publishableKey, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      });
      result = await acceptWithExistingAccount(token, invite.email, fields.password, client.auth, send);
      if (result.kind === 'code') codeAuthRef.current = client.auth;
    }
    setBusy(false);
    setFields({ password: '', repeat: '', code: '' });
    if (result.kind === 'code') {
      setMessage(null);
      setView({ step: 'code' });
    } else if (result.kind === 'joined') setView({ step: 'done', email: result.email });
    else if (result.kind === 'ended') setView({ step: 'stopped', message: result.message });
    else setMessage(result.message);
  }

  return (
    <InviteScreen
      view={view}
      invite={invite}
      message={message}
      busy={busy}
      fields={fields}
      onField={(name, value) => setFields((current) => ({ ...current, [name]: value }))}
      onChoose={choose}
      onSubmit={onSubmit}
      storeLinks={storeLinks}
      onRetry={retry}
    />
  );
}
