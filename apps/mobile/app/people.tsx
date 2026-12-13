import { resetPinUrl } from '@ohh/shared';
import { Banner, Button, Card, Input, Screen, Text } from '@ohh/shared/ui';
import { Redirect, useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { SafeTop } from '../components/SafeTop';
import { TopRow } from '../components/TopRow';
import { loadMe, type PersonRole } from '../lib/me';
import {
  ADD_CHILD_SCREEN_PATH,
  canAddChild,
  canResetPin,
  fullMessage,
  loadPeople,
  PEOPLE_TEXT,
  placesLine,
  resetChildPin,
  roleName,
  type PeopleClient,
  type PeopleState,
  type PersonRow,
} from '../lib/people';
import { useAuth } from '../lib/session';

// People (S5.2; DIP-S5.2 B-3, B-6, R-3). Everyone active in the household with their role, the
// plan's places, "Add a child" while a place is free, and Reset PIN on a child who signs in with a
// username and PIN. Actions show for parents only; the database and the web routes check again.
type Message = { ok: boolean; text: string } | null;

export default function People() {
  const { config, client: supabase, state } = useAuth();
  const client = useMemo(() => (supabase ? (supabase as unknown as PeopleClient) : null), [supabase]);
  const router = useRouter();
  const [viewerRole, setViewerRole] = useState<PersonRole | null | 'loading'>('loading');
  const [list, setList] = useState<PeopleState | null>(null);
  const [resetting, setResetting] = useState<string | null>(null);
  const [pin, setPin] = useState('');
  const [message, setMessage] = useState<Message>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!client) return;
    setList(await loadPeople(client));
  }, [client]);

  useEffect(() => {
    if (!supabase || state.status !== 'signed-in') return;
    let active = true;
    void loadMe(supabase).then((result) => {
      if (active) setViewerRole(result.status === 'ok' ? result.me.role : null);
    });
    return () => {
      active = false;
    };
  }, [supabase, state.status]);

  // Read again each time the screen comes into view, so a child just added shows here.
  useFocusEffect(
    useCallback(() => {
      if (state.status !== 'signed-in') return;
      void load();
    }, [load, state.status]),
  );

  if (!config.ok || !client) return <Redirect href="/" />;
  if (state.status === 'signed-out') return <Redirect href="/sign-in" />;
  if (state.status === 'loading' || list === null || viewerRole === 'loading') return <Screen state="loading" />;

  if (list.status !== 'ok') {
    return (
      <SafeTop>
        <Screen>
          <TopRow title={PEOPLE_TEXT.title} fallback="/home" />
          <Banner tone="error" title={PEOPLE_TEXT.loadFailed} />
          <Button label={PEOPLE_TEXT.tryAgain} variant="secondary" onPress={() => void load()} />
        </Screen>
      </SafeTop>
    );
  }

  const ok = list;
  const appEnv = config.config.appEnv;
  const token = state.session.access_token;
  const used = ok.people.length;

  function startReset(person: PersonRow) {
    setResetting(person.id);
    setPin('');
    setMessage(null);
  }

  async function savePin(person: PersonRow) {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    const result = await resetChildPin(fetch, resetPinUrl(appEnv), token, person.id, pin);
    setBusy(false);
    if (result.ok) {
      setResetting(null);
      setPin('');
      setMessage({ ok: true, text: result.message ?? PEOPLE_TEXT.pinSaved(person.displayName) });
    } else {
      setMessage({ ok: false, text: result.message });
    }
  }

  return (
    <SafeTop>
      <Screen>
        <TopRow title={PEOPLE_TEXT.title} fallback="/home" />
        <Text tone="mid">{placesLine(used, ok.maxPlaces)}</Text>
        {message ? <Banner tone={message.ok ? 'notice' : 'error'} title={message.text} /> : null}
        <Card>
          {ok.people.map((person) => (
            <View key={person.id} style={{ gap: 6, paddingVertical: 6 }}>
              <Text variant="label">{person.displayName}</Text>
              <Text tone="mid">{roleName(person)}</Text>
              {person.username ? <Text tone="mid">{PEOPLE_TEXT.usernameLine(person.username)}</Text> : null}
              {person.role === 'child' && person.signInType === 'none' ? <Text tone="mid">{PEOPLE_TEXT.noAppAccess}</Text> : null}
              {canResetPin(viewerRole, person) ? (
                resetting === person.id ? (
                  <View style={{ gap: 8 }}>
                    <Input
                      id={`reset-pin-${person.id}`}
                      label={PEOPLE_TEXT.newPin}
                      type="password"
                      keyboard="number-pad"
                      maxLength={6}
                      autoComplete="new-password"
                      value={pin}
                      onChangeText={(text) => {
                        setPin(text);
                        setMessage(null);
                      }}
                    />
                    <Button label={busy ? PEOPLE_TEXT.saving : PEOPLE_TEXT.savePin} onPress={() => void savePin(person)} disabled={busy} />
                    <Button label={PEOPLE_TEXT.cancel} variant="secondary" onPress={() => setResetting(null)} disabled={busy} />
                  </View>
                ) : (
                  <Button label={PEOPLE_TEXT.resetPin} variant="secondary" onPress={() => startReset(person)} />
                )
              ) : null}
            </View>
          ))}
        </Card>
        {canAddChild(viewerRole, used, ok.maxPlaces) ? (
          <Button label={PEOPLE_TEXT.addChild} onPress={() => router.push(ADD_CHILD_SCREEN_PATH)} />
        ) : viewerRole === 'parent' ? (
          <Text tone="mid">{fullMessage(ok.maxPlaces)}</Text>
        ) : (
          <Text tone="mid">{PEOPLE_TEXT.parentsOnly}</Text>
        )}
      </Screen>
    </SafeTop>
  );
}
