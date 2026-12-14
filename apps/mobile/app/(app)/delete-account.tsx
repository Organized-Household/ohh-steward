import { accountDeleteUrl } from '@ohh/shared';
import { Banner, Button, Card, Text } from '@ohh/shared/ui';
import { Redirect, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { View } from 'react-native';
import { Chip } from '../../components/Chip';
import { ShellPage } from '../../components/ShellPage';
import { useShell } from '../../components/ShellProvider';
import { DELETE_ACCOUNT_TEXT, deleteMyAccount, lastParentTextFor, loadDeleteView, type DeleteView, type ParentChoice } from '../../lib/delete-account';
import type { PeopleClient } from '../../lib/people';
import { useAuth } from '../../lib/session';

// Delete my account (S3.4; DIP-S3.4 B-1 a, B-3 a, D-4), reached from Settings and drawn inside the
// (app) shell like every other page. Anyone but the owner deletes their own account after a
// confirmation; the owner picks another parent to become the owner first; the last parent sees only
// "Delete the whole household", which is coming soon (S3.5), and nothing that deletes. On success the
// phone signs out, which clears the shell's banner and badge. The database is the real gate.
const ROW = { flexDirection: 'row', flexWrap: 'wrap', gap: 8 } as const;

function HouseholdRow({ label }: { label: string }) {
  return (
    <Card>
      <View accessible accessibilityLabel={`${label}, ${DELETE_ACCOUNT_TEXT.comingSoon.toLowerCase()}`}>
        <Text tone="mid">{label}</Text>
        <Text variant="small" tone="mid">
          {DELETE_ACCOUNT_TEXT.comingSoon}
        </Text>
      </View>
    </Card>
  );
}

export default function DeleteAccount() {
  const { config, client, state } = useAuth();
  const { setBadge } = useShell();
  const [view, setView] = useState<DeleteView | null | 'error'>(null);
  const [picked, setPicked] = useState<ParentChoice | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [signInKept, setSignInKept] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!client) return;
    setView((await loadDeleteView(client as unknown as PeopleClient)) ?? 'error');
  }, [client]);

  useFocusEffect(
    useCallback(() => {
      if (!client || state.status !== 'signed-in') return;
      let active = true;
      void loadDeleteView(client as unknown as PeopleClient).then((result) => {
        if (active) setView(result ?? 'error');
      });
      return () => {
        active = false;
      };
    }, [client, state.status]),
  );

  if (!config.ok || !client) return <Redirect href="/" />;
  if (state.status === 'signed-out') return <Redirect href="/sign-in" />;
  if (state.status === 'loading' || state.status === 'locked' || view === null) return <ShellPage title={DELETE_ACCOUNT_TEXT.title} back="/settings" state="loading" />;

  // Signing out clears the shell's banner and badge (ShellProvider); the badge is zeroed first so
  // nothing of this household shows while the sign-out runs. Scope local, as the menu's Sign out.
  async function finish() {
    setBadge(0);
    await client?.auth.signOut({ scope: 'local' }).catch(() => undefined);
  }

  if (signInKept !== null) {
    return (
      <ShellPage title={DELETE_ACCOUNT_TEXT.title} back="/settings">
        <Banner tone="notice" title={signInKept} />
        <Button label="OK" onPress={() => void finish()} />
      </ShellPage>
    );
  }

  if (view === 'error') {
    return (
      <ShellPage title={DELETE_ACCOUNT_TEXT.title} back="/settings">
        <Banner tone="error" title={DELETE_ACCOUNT_TEXT.loadFailed} />
        <Button label={DELETE_ACCOUNT_TEXT.tryAgain} variant="secondary" onPress={() => void load()} />
      </ShellPage>
    );
  }

  const token = state.session.access_token;
  const url = accountDeleteUrl(config.config.appEnv);

  async function run(handOffTo: string | null) {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    const result = await deleteMyAccount(fetch, url, token, handOffTo);
    setBusy(false);
    if (result.status === 'deleted') {
      await finish();
      return;
    }
    if (result.status === 'deleted-sign-in-kept') {
      setSignInKept(result.message);
      return;
    }
    setConfirming(false);
    setMessage(result.message);
    await load();
  }

  const error = message ? <Banner tone="error" title={message} /> : null;

  if (view.kind === 'last-parent') {
    // DIP-STEW-143 D-6: an Individual plan's last parent reads "account" words; Family as before.
    const words = lastParentTextFor(view.plan);
    return (
      <ShellPage title={DELETE_ACCOUNT_TEXT.title} back="/settings">
        <Text>{words.lastParent}</Text>
        <HouseholdRow label={words.household} />
      </ShellPage>
    );
  }

  if (view.kind === 'self') {
    return (
      <ShellPage title={DELETE_ACCOUNT_TEXT.title} back="/settings">
        <Text>{DELETE_ACCOUNT_TEXT.intro}</Text>
        {error}
        {confirming ? (
          <Card>
            <Text>{DELETE_ACCOUNT_TEXT.confirm}</Text>
            <Button label={busy ? DELETE_ACCOUNT_TEXT.working : DELETE_ACCOUNT_TEXT.deleteForGood} onPress={() => void run(null)} disabled={busy} />
            <Button label={DELETE_ACCOUNT_TEXT.cancel} variant="secondary" onPress={() => setConfirming(false)} disabled={busy} />
          </Card>
        ) : (
          <Button label={DELETE_ACCOUNT_TEXT.deleteMine} variant="secondary" onPress={() => setConfirming(true)} />
        )}
      </ShellPage>
    );
  }

  const choice = picked && view.parents.some((parent) => parent.id === picked.id) ? picked : null;
  return (
    <ShellPage title={DELETE_ACCOUNT_TEXT.title} back="/settings">
      <Text>{DELETE_ACCOUNT_TEXT.ownerIntro}</Text>
      <Text variant="section" level={2}>
        {DELETE_ACCOUNT_TEXT.pickHeading}
      </Text>
      <View style={ROW}>
        {view.parents.map((parent) => (
          <Chip
            key={parent.id}
            label={parent.displayName}
            selected={choice?.id === parent.id}
            onPress={() => {
              setPicked(parent);
              setConfirming(false);
              setMessage(null);
            }}
          />
        ))}
      </View>
      {error}
      {confirming && choice ? (
        <Card>
          <Text>{DELETE_ACCOUNT_TEXT.handOffConfirm(choice.displayName)}</Text>
          <Button
            label={busy ? DELETE_ACCOUNT_TEXT.working : DELETE_ACCOUNT_TEXT.deleteForGood}
            onPress={() => void run(choice.id)}
            disabled={busy}
          />
          <Button label={DELETE_ACCOUNT_TEXT.cancel} variant="secondary" onPress={() => setConfirming(false)} disabled={busy} />
        </Card>
      ) : (
        <Button label={DELETE_ACCOUNT_TEXT.handOff} variant="secondary" onPress={() => setConfirming(true)} disabled={choice === null} />
      )}
      <HouseholdRow label={DELETE_ACCOUNT_TEXT.household} />
    </ShellPage>
  );
}
