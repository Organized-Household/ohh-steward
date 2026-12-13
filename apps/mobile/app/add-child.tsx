import { addChildUrl, birthDateFromParts, MAX_PERSON_NAME, type ChildSignInType } from '@ohh/shared';
import { Banner, Button, Card, Input, Screen, Text } from '@ohh/shared/ui';
import { Redirect, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Chip } from '../components/Chip';
import { InviteActions } from '../components/InviteActions';
import { SafeTop } from '../components/SafeTop';
import { TopRow } from '../components/TopRow';
import { loadHouseholdAlias, type HouseholdTableClient } from '../lib/household';
import type { RpcClient } from '../lib/idle-settings';
import { checkChildInviteForm, createInvite, INVITE_TEXT, type MadeLink } from '../lib/invites';
import { loadMe } from '../lib/me';
import {
  ADD_CHILD_TEXT,
  addChild,
  checkChildForm,
  loadPeople,
  PEOPLE_PATH,
  PEOPLE_TEXT,
  type FieldErrors,
  type PeopleClient,
} from '../lib/people';
import { useAuth } from '../lib/session';

// Add a child (S5.2 AC1 to AC5; DIP-S5.2 B-1, B-5, D-2, D-3). Name, birth date as three number
// fields (no date-picker module, so the runtime fingerprint stays the same), and how they sign in:
// Username and PIN, or No app access. After saving, a Username and PIN child's household code and
// username are shown to pass on; the PIN is never shown back. S5.1 (DIP-S5.1 B-6) adds Email: the
// child gets an invite link and signs in with their own email; it holds a place until it is used.
type Done = { name: string; username: string | null; householdCode: string | null } | null;
type Invited = (MadeLink & { name: string; email: string }) | null;
type Mode = ChildSignInType | 'email';

export default function AddChild() {
  const { config, client, state } = useAuth();
  const router = useRouter();
  const [isParent, setIsParent] = useState<boolean | null>(null);
  const [displayName, setDisplayName] = useState('');
  const [year, setYear] = useState('');
  const [month, setMonth] = useState('');
  const [day, setDay] = useState('');
  const [signInType, setSignInType] = useState<Mode>('username_pin');
  const [email, setEmail] = useState('');
  const [emailError, setEmailError] = useState<string | undefined>(undefined);
  const [invited, setInvited] = useState<Invited>(null);
  const [names, setNames] = useState({ inviter: '', household: '' });
  const [username, setUsername] = useState('');
  const [pin, setPin] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Done>(null);

  useEffect(() => {
    if (!client || state.status !== 'signed-in') return;
    let active = true;
    void Promise.all([loadMe(client), loadHouseholdAlias(client as unknown as HouseholdTableClient)]).then(([result, alias]) => {
      if (!active) return;
      setIsParent(result.status === 'ok' && result.me.role === 'parent');
      setNames({ inviter: result.status === 'ok' ? result.me.displayName : '', household: alias.status === 'ok' ? alias.alias : '' });
    });
    return () => {
      active = false;
    };
  }, [client, state.status]);

  if (!config.ok || !client) return <Redirect href="/" />;
  if (state.status === 'signed-out') return <Redirect href="/sign-in" />;
  if (state.status === 'loading' || isParent === null) return <Screen state="loading" />;

  if (!isParent) {
    return (
      <SafeTop>
        <Screen>
          <TopRow title={ADD_CHILD_TEXT.title} fallback={PEOPLE_PATH} />
          <Text>{PEOPLE_TEXT.parentsOnly}</Text>
        </Screen>
      </SafeTop>
    );
  }

  const appEnv = config.config.appEnv;
  const token = state.session.access_token;
  const supabase = client;

  function clearErrors() {
    setErrors({});
    setEmailError(undefined);
    setMessage(null);
  }

  async function invite() {
    const checked = checkChildInviteForm({ displayName, email, birthDate: birthDateFromParts(year, month, day) });
    if (!checked.ok) {
      setErrors({ displayName: checked.errors.displayName, birthDate: checked.errors.birthDate });
      setEmailError(checked.errors.email);
      setMessage(null);
      return;
    }
    setBusy(true);
    clearErrors();
    const result = await createInvite(supabase as unknown as RpcClient, checked.input);
    setBusy(false);
    if (!result.ok) {
      setErrors({ displayName: result.errors.displayName, birthDate: result.errors.birthDate });
      setEmailError(result.errors.email);
      setMessage(result.message);
      return;
    }
    setInvited({ ...result, name: checked.input.displayName, email: checked.input.email });
  }

  async function save() {
    if (busy) return;
    if (signInType === 'email') {
      await invite();
      return;
    }
    const checked = checkChildForm({ displayName, year, month, day, signInType, username, pin });
    if (!checked.ok) {
      setErrors(checked.errors);
      setMessage(null);
      return;
    }
    setBusy(true);
    setErrors({});
    setMessage(null);
    const result = await addChild(fetch, addChildUrl(appEnv), token, checked.input);
    if (!result.ok) {
      setBusy(false);
      setErrors(result.errors);
      setMessage(result.message);
      return;
    }
    // The household code is read only to show it back (D-2); without it the username still shows.
    const people = checked.input.signInType === 'username_pin' ? await loadPeople(supabase as unknown as PeopleClient) : null;
    setBusy(false);
    setPin('');
    setDone({
      name: checked.input.displayName,
      username: checked.input.username,
      householdCode: people?.status === 'ok' ? people.householdCode : null,
    });
  }

  if (invited) {
    return (
      <SafeTop>
        <Screen>
          <TopRow title={ADD_CHILD_TEXT.title} fallback={PEOPLE_PATH} />
          <Text variant="section" level={2}>
            {INVITE_TEXT.ready(invited.name)}
          </Text>
          <Text tone="mid">{invited.email}</Text>
          <Text tone="mid">{INVITE_TEXT.readyNote}</Text>
          <InviteActions
            appEnv={appEnv}
            accessToken={token}
            client={supabase as unknown as RpcClient}
            invite={{ id: invited.inviteId, email: invited.email }}
            firstLink={invited}
            inviterName={names.inviter}
            householdName={names.household}
          />
          <Button label={INVITE_TEXT.done} variant="secondary" onPress={() => (router.canGoBack() ? router.back() : router.replace(PEOPLE_PATH))} />
        </Screen>
      </SafeTop>
    );
  }

  if (done) {
    return (
      <SafeTop>
        <Screen>
          <TopRow title={ADD_CHILD_TEXT.title} fallback={PEOPLE_PATH} />
          {done.username ? (
            <>
              <Text variant="section" level={2}>
                {ADD_CHILD_TEXT.giveThese(done.name)}
              </Text>
              <Card>
                {done.householdCode ? (
                  <View style={{ gap: 2 }}>
                    <Text tone="mid">{ADD_CHILD_TEXT.householdCode}</Text>
                    <Text variant="label">{done.householdCode}</Text>
                  </View>
                ) : null}
                <View style={{ gap: 2 }}>
                  <Text tone="mid">{ADD_CHILD_TEXT.username}</Text>
                  <Text variant="label">{done.username}</Text>
                </View>
              </Card>
              <Text tone="mid">{ADD_CHILD_TEXT.pinNote}</Text>
            </>
          ) : (
            <Text>{ADD_CHILD_TEXT.addedNoAccess(done.name)}</Text>
          )}
          <Button label={ADD_CHILD_TEXT.done} onPress={() => (router.canGoBack() ? router.back() : router.replace(PEOPLE_PATH))} />
        </Screen>
      </SafeTop>
    );
  }

  return (
    <SafeTop>
      <Screen>
        <TopRow title={ADD_CHILD_TEXT.title} fallback={PEOPLE_PATH} />
        <Input
          id="add-child-name"
          label={ADD_CHILD_TEXT.nameLabel}
          maxLength={MAX_PERSON_NAME * 2}
          value={displayName}
          error={errors.displayName}
          onChangeText={(text) => {
            setDisplayName(text);
            clearErrors();
          }}
        />
        <Text variant="label">{ADD_CHILD_TEXT.birthDateLabel}</Text>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <View style={{ flex: 2 }}>
            <Input
              id="add-child-year"
              label={ADD_CHILD_TEXT.year}
              keyboard="number-pad"
              maxLength={4}
              value={year}
              onChangeText={(text) => {
                setYear(text);
                clearErrors();
              }}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Input
              id="add-child-month"
              label={ADD_CHILD_TEXT.month}
              keyboard="number-pad"
              maxLength={2}
              value={month}
              onChangeText={(text) => {
                setMonth(text);
                clearErrors();
              }}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Input
              id="add-child-day"
              label={ADD_CHILD_TEXT.day}
              keyboard="number-pad"
              maxLength={2}
              value={day}
              onChangeText={(text) => {
                setDay(text);
                clearErrors();
              }}
            />
          </View>
        </View>
        {errors.birthDate ? <Banner tone="error" title={errors.birthDate} /> : null}
        <Text variant="label">{ADD_CHILD_TEXT.signInLabel}</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Chip
            label={ADD_CHILD_TEXT.usernamePin}
            selected={signInType === 'username_pin'}
            onPress={() => {
              setSignInType('username_pin');
              clearErrors();
            }}
          />
          <Chip
            label={INVITE_TEXT.childEmail}
            selected={signInType === 'email'}
            onPress={() => {
              setSignInType('email');
              clearErrors();
            }}
          />
          <Chip
            label={ADD_CHILD_TEXT.none}
            selected={signInType === 'none'}
            onPress={() => {
              setSignInType('none');
              clearErrors();
            }}
          />
        </View>
        {signInType === 'username_pin' ? (
          <>
            <Input
              id="add-child-username"
              label={ADD_CHILD_TEXT.usernameLabel}
              maxLength={20}
              autoCapitalize="none"
              autoCorrect={false}
              value={username}
              error={errors.username}
              onChangeText={(text) => {
                setUsername(text);
                clearErrors();
              }}
            />
            <Input
              id="add-child-pin"
              label={ADD_CHILD_TEXT.pinLabel}
              type="password"
              keyboard="number-pad"
              maxLength={6}
              autoComplete="new-password"
              value={pin}
              error={errors.pin}
              onChangeText={(text) => {
                setPin(text);
                clearErrors();
              }}
            />
          </>
        ) : signInType === 'email' ? (
          <>
            <Input
              id="add-child-email"
              label={INVITE_TEXT.childEmailLabel}
              type="email"
              autoCapitalize="none"
              autoCorrect={false}
              value={email}
              error={emailError}
              onChangeText={(text) => {
                setEmail(text);
                clearErrors();
              }}
            />
            <Text tone="mid">{INVITE_TEXT.childEmailHelp}</Text>
          </>
        ) : (
          <Text tone="mid">{ADD_CHILD_TEXT.noneHelp}</Text>
        )}
        {message && !Object.values(errors).includes(message) && message !== emailError ? <Banner tone="error" title={message} /> : null}
        <Button label={busy ? ADD_CHILD_TEXT.saving : signInType === 'email' ? INVITE_TEXT.childInvite : ADD_CHILD_TEXT.save} onPress={() => void save()} disabled={busy} />
      </Screen>
    </SafeTop>
  );
}
