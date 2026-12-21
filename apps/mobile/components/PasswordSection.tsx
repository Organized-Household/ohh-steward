// The Password section of Preferences (STEW-164; DIP-STEW-164 D-6). Everyone who signs in with a
// password sees "Change password"; a child who signs in with a PIN sees "Change PIN" (B-1). The
// button opens the current, new and new-again boxes here, inside the Preferences page; each box has
// the show/hide eye, and a PIN gets the number pad. This phone stays signed in; the server signs
// out every other device (D-5). What was typed is cleared after every try.
import {
  changePasswordMessage,
  changePasswordUrl,
  checkChangePasswordForm,
  PIN_LENGTH,
  AUTH_MESSAGES,
} from '@ohh/shared';
import { Banner, Button, Input, Text } from '@ohh/shared/ui';
import { useState } from 'react';
import { View } from 'react-native';
import { CHANGE_PASSWORD_TEXT, changePassword, secretKindFor } from '../lib/change-password';
import { useAuth } from '../lib/session';

const formatTime = (date: Date) => date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const EMPTY = { current: '', next: '', repeat: '' };

export function PasswordSection() {
  const { config, state } = useAuth();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  if (!config.ok || state.status !== 'signed-in') return null;
  const appEnv = config.config.appEnv;
  const token = state.session.access_token;
  const kind = secretKindFor(state.session.user.email);
  const text = CHANGE_PASSWORD_TEXT[kind];
  const pin = kind === 'pin';

  function change(patch: Partial<typeof EMPTY>) {
    setForm((current) => ({ ...current, ...patch }));
    setMessage(null);
  }

  async function save() {
    if (busy) return;
    const problem = checkChangePasswordForm(kind, form);
    if (problem !== null) {
      setMessage({ ok: false, text: problem });
      return;
    }
    setBusy(true);
    const result = await changePassword(fetch, changePasswordUrl(appEnv), token, { currentSecret: form.current, newSecret: form.next });
    setBusy(false);
    setForm(EMPTY);
    const done = result.kind === 'changed' || result.kind === 'changed_not_signed_out';
    if (done) setOpen(false);
    setMessage({ ok: done, text: changePasswordMessage(kind, result, formatTime) });
  }

  const box = (id: string, label: string, value: string, onChangeText: (t: string) => void, current: boolean, hint?: string) => (
    <Input
      hint={hint}
      id={id}
      label={label}
      type="password"
      autoComplete={current ? 'current-password' : 'new-password'}
      keyboard={pin ? 'number-pad' : 'default'}
      maxLength={pin ? PIN_LENGTH : undefined}
      value={value}
      onChangeText={onChangeText}
    />
  );

  return (
    <View style={{ gap: 12 }}>
      <Text variant="section" level={2}>
        {text.heading}
      </Text>
      <Text variant="small">{text.hint}</Text>
      {open ? (
        <>
          {box('change-current', text.current, form.current, (t) => change({ current: t }), true)}
          {box('change-new', text.next, form.next, (t) => change({ next: t }), false, pin ? undefined : AUTH_MESSAGES.passwordRule)}
          {box('change-repeat', text.repeat, form.repeat, (t) => change({ repeat: t }), false)}
        </>
      ) : null}
      {message ? <Banner tone={message.ok ? 'notice' : 'error'} title={message.text} /> : null}
      {open ? (
        <>
          <Button label={busy ? CHANGE_PASSWORD_TEXT.saving : text.save} onPress={() => void save()} disabled={busy} />
          <Button
            label={CHANGE_PASSWORD_TEXT.cancel}
            variant="secondary"
            onPress={() => {
              setOpen(false);
              setForm(EMPTY);
              setMessage(null);
            }}
            disabled={busy}
          />
        </>
      ) : (
        <Button
          label={text.button}
          variant="secondary"
          onPress={() => {
            setOpen(true);
            setMessage(null);
          }}
        />
      )}
    </View>
  );
}
