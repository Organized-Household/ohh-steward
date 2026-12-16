import { addAdultUrl, MAX_PERSON_NAME } from '@ohh/shared';
import { Banner, Button, Input, Text } from '@ohh/shared/ui';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Chip } from '../../components/Chip';
import { LoginCard } from '../../components/LoginCard';
import { LoadProblem } from '../../components/LoadProblem';
import { ShellPage } from '../../components/ShellPage';
import { loadMe } from '../../lib/me';
import { ADD_ADULT_TEXT, addAdult, adultRoleOnly, checkAddAdultForm, type AddAdultErrors, type AddAdultForm } from '../../lib/member-logins';
import { PEOPLE_PATH, PEOPLE_TEXT } from '../../lib/people';
import { useAuth } from '../../lib/session';
import type { MemberLogin } from '@ohh/shared';

// Add an adult (S3.7; DIP-S3.7 B-1, B-3, D-5). Replaces Invite an adult: name, role and a username,
// then the server makes the login and its temporary password, shown here once to share in person.
// Parents only; the database and the route refuse anyone else.
type Made = { name: string; login: MemberLogin } | null;

export default function AddAdult() {
  const { config, client, state } = useAuth();
  const router = useRouter();
  // People passes ?only= when the family has room for just one of the two roles (DIP-STEW-161).
  const only = adultRoleOnly(useLocalSearchParams<{ only?: string }>().only);
  // DIP-STEW-139 D-4: a failed "who am I" read is its own state, never read as "not a parent".
  const [isParent, setIsParent] = useState<boolean | 'error' | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [form, setForm] = useState<AddAdultForm>({ displayName: '', role: only ?? 'other_adult', username: '' });
  const [errors, setErrors] = useState<AddAdultErrors>({});
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<Made>(null);

  useEffect(() => {
    if (!client || state.status !== 'signed-in') return;
    let active = true;
    void loadMe(client).then((result) => {
      if (active) setIsParent(result.status === 'error' ? 'error' : result.status === 'ok' && result.me.role === 'parent');
    });
    return () => {
      active = false;
    };
  }, [client, state.status, attempt]);

  if (!config.ok || !client) return <Redirect href="/" />;
  if (state.status === 'signed-out') return <Redirect href="/sign-in" />;
  if (state.status === 'loading' || state.status === 'locked' || isParent === null) return <ShellPage title={ADD_ADULT_TEXT.title} back={PEOPLE_PATH} state="loading" />;

  if (isParent === 'error') {
    return (
      <ShellPage title={ADD_ADULT_TEXT.title} back={PEOPLE_PATH}>
        <LoadProblem fallback={PEOPLE_TEXT.loadFailed} onTryAgain={() => setAttempt((n) => n + 1)} />
      </ShellPage>
    );
  }

  if (!isParent) {
    return (
      <ShellPage title={ADD_ADULT_TEXT.title} back={PEOPLE_PATH}>
        <Text>{PEOPLE_TEXT.parentsOnly}</Text>
      </ShellPage>
    );
  }

  const appEnv = config.config.appEnv;
  const token = state.session.access_token;

  function change(patch: Partial<AddAdultForm>) {
    setForm((current) => ({ ...current, ...patch }));
    setErrors({});
    setMessage(null);
  }

  async function save() {
    if (busy) return;
    const checked = checkAddAdultForm(form);
    if (!checked.ok) {
      setErrors(checked.errors);
      return;
    }
    setBusy(true);
    setMessage(null);
    const result = await addAdult(fetch, addAdultUrl(appEnv), token, form);
    setBusy(false);
    if (!result.ok) {
      setErrors(result.errors);
      setMessage(result.message);
      return;
    }
    setMade({ name: form.displayName.trim(), login: result.login });
  }

  const leave = () => (router.canGoBack() ? router.back() : router.replace(PEOPLE_PATH));

  if (made) {
    return (
      <ShellPage title={ADD_ADULT_TEXT.title} back={PEOPLE_PATH}>
        <LoginCard name={made.name} login={made.login} />
        <Button label={ADD_ADULT_TEXT.done} onPress={leave} />
      </ShellPage>
    );
  }

  return (
    <ShellPage title={ADD_ADULT_TEXT.title} back={PEOPLE_PATH}>
      <Input
        id="add-adult-name"
        label={ADD_ADULT_TEXT.nameLabel}
        maxLength={MAX_PERSON_NAME * 2}
        value={form.displayName}
        error={errors.displayName}
        onChangeText={(text) => change({ displayName: text })}
      />
      <Text variant="label">{ADD_ADULT_TEXT.roleLabel}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {only !== 'other_adult' ? (
          <Chip label={ADD_ADULT_TEXT.parent} selected={form.role === 'parent'} onPress={() => change({ role: 'parent' })} />
        ) : null}
        {only !== 'parent' ? (
          <Chip label={ADD_ADULT_TEXT.otherAdult} selected={form.role === 'other_adult'} onPress={() => change({ role: 'other_adult' })} />
        ) : null}
      </View>
      <Text tone="mid">{form.role === 'parent' ? ADD_ADULT_TEXT.parentHelp : ADD_ADULT_TEXT.otherAdultHelp}</Text>
      <Input
        id="add-adult-username"
        label={ADD_ADULT_TEXT.usernameLabel}
        maxLength={20}
        autoCapitalize="none"
        autoCorrect={false}
        value={form.username}
        error={errors.username}
        onChangeText={(text) => change({ username: text })}
      />
      <Text tone="mid">{ADD_ADULT_TEXT.usernameHelp}</Text>
      {message && !Object.values(errors).includes(message) ? <Banner tone="error" title={message} /> : null}
      <Button label={busy ? ADD_ADULT_TEXT.saving : ADD_ADULT_TEXT.save} onPress={() => void save()} disabled={busy} />
    </ShellPage>
  );
}
