import { MAX_PERSON_NAME } from '@ohh/shared';
import { Banner, Button, Input, Screen, Text } from '@ohh/shared/ui';
import { Redirect, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Chip } from '../components/Chip';
import { InviteActions } from '../components/InviteActions';
import { SafeTop } from '../components/SafeTop';
import { TopRow } from '../components/TopRow';
import { loadHouseholdAlias } from '../lib/household';
import type { RpcClient } from '../lib/idle-settings';
import {
  INVITE_TEXT,
  checkAdultInviteForm,
  createInvite,
  type AdultInviteForm,
  type InviteErrors,
  type MadeLink,
} from '../lib/invites';
import { loadMe } from '../lib/me';
import { PEOPLE_PATH, PEOPLE_TEXT } from '../lib/people';
import { useAuth } from '../lib/session';

// Invite an adult (S5.1 AC1, AC3, AC4; DIP-S5.1 B-5, D-3). Name, email and role, then a check of the
// email before the invite is made, then Send invite email or Share link. Parents only; the database
// refuses anyone else.
type Step = 'form' | 'check';
type Made = MadeLink & { email: string; displayName: string };

export default function InviteAdult() {
  const { config, client, state } = useAuth();
  const router = useRouter();
  const [me, setMe] = useState<{ isParent: boolean; name: string } | null>(null);
  const [householdName, setHouseholdName] = useState('');
  const [form, setForm] = useState<AdultInviteForm>({ displayName: '', email: '', role: 'other_adult' });
  const [step, setStep] = useState<Step>('form');
  const [errors, setErrors] = useState<InviteErrors>({});
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<Made | null>(null);

  useEffect(() => {
    if (!client || state.status !== 'signed-in') return;
    let active = true;
    void Promise.all([loadMe(client), loadHouseholdAlias(client as never)]).then(([result, alias]) => {
      if (!active) return;
      setMe(result.status === 'ok' ? { isParent: result.me.role === 'parent', name: result.me.displayName } : { isParent: false, name: '' });
      setHouseholdName(alias.status === 'ok' ? alias.alias : '');
    });
    return () => {
      active = false;
    };
  }, [client, state.status]);

  if (!config.ok || !client) return <Redirect href="/" />;
  if (state.status === 'signed-out') return <Redirect href="/sign-in" />;
  if (state.status === 'loading' || me === null) return <Screen state="loading" />;

  if (!me.isParent) {
    return (
      <SafeTop>
        <Screen>
          <TopRow title={INVITE_TEXT.title} fallback={PEOPLE_PATH} />
          <Text>{PEOPLE_TEXT.parentsOnly}</Text>
        </Screen>
      </SafeTop>
    );
  }

  const rpc = client as unknown as RpcClient;
  const checked = checkAdultInviteForm(form);

  function change(patch: Partial<AdultInviteForm>) {
    setForm((current) => ({ ...current, ...patch }));
    setErrors({});
    setMessage(null);
  }

  function next() {
    if (!checked.ok) {
      setErrors(checked.errors);
      return;
    }
    setStep('check');
  }

  async function create() {
    if (busy || !checked.ok) return;
    setBusy(true);
    setMessage(null);
    const result = await createInvite(rpc, checked.input);
    setBusy(false);
    if (!result.ok) {
      setStep('form');
      setErrors(result.errors);
      setMessage(result.message);
      return;
    }
    setMade({ ...result, email: checked.input.email, displayName: checked.input.displayName });
  }

  const leave = () => (router.canGoBack() ? router.back() : router.replace(PEOPLE_PATH));

  if (made) {
    return (
      <SafeTop>
        <Screen>
          <TopRow title={INVITE_TEXT.title} fallback={PEOPLE_PATH} />
          <Text variant="section" level={2}>
            {INVITE_TEXT.ready(made.displayName)}
          </Text>
          <Text tone="mid">{made.email}</Text>
          <Text tone="mid">{INVITE_TEXT.readyNote}</Text>
          <InviteActions
            appEnv={config.config.appEnv}
            accessToken={state.session.access_token}
            client={rpc}
            invite={{ id: made.inviteId, email: made.email }}
            firstLink={made}
            inviterName={me.name}
            householdName={householdName}
          />
          <Button label={INVITE_TEXT.done} variant="secondary" onPress={leave} />
        </Screen>
      </SafeTop>
    );
  }

  if (step === 'check' && checked.ok) {
    return (
      <SafeTop>
        <Screen>
          <TopRow title={INVITE_TEXT.title} fallback={PEOPLE_PATH} />
          <Text variant="section" level={2}>
            {INVITE_TEXT.checkEmail(checked.input.email)}
          </Text>
          <Text tone="mid">{INVITE_TEXT.checkNote}</Text>
          <Button label={busy ? INVITE_TEXT.creating : INVITE_TEXT.create} onPress={() => void create()} disabled={busy} />
          <Button label={INVITE_TEXT.edit} variant="secondary" onPress={() => setStep('form')} disabled={busy} />
        </Screen>
      </SafeTop>
    );
  }

  return (
    <SafeTop>
      <Screen>
        <TopRow title={INVITE_TEXT.title} fallback={PEOPLE_PATH} />
        <Input
          id="invite-name"
          label={INVITE_TEXT.nameLabel}
          maxLength={MAX_PERSON_NAME * 2}
          value={form.displayName}
          error={errors.displayName}
          onChangeText={(text) => change({ displayName: text })}
        />
        <Input
          id="invite-email"
          label={INVITE_TEXT.emailLabel}
          type="email"
          autoCapitalize="none"
          autoCorrect={false}
          value={form.email}
          error={errors.email}
          onChangeText={(text) => change({ email: text })}
        />
        <Text variant="label">{INVITE_TEXT.roleLabel}</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Chip label={INVITE_TEXT.parent} selected={form.role === 'parent'} onPress={() => change({ role: 'parent' })} />
          <Chip label={INVITE_TEXT.otherAdult} selected={form.role === 'other_adult'} onPress={() => change({ role: 'other_adult' })} />
        </View>
        <Text tone="mid">{form.role === 'parent' ? INVITE_TEXT.parentHelp : INVITE_TEXT.otherAdultHelp}</Text>
        {message && !Object.values(errors).includes(message) ? <Banner tone="error" title={message} /> : null}
        <Button label={INVITE_TEXT.next} onPress={next} />
      </Screen>
    </SafeTop>
  );
}
