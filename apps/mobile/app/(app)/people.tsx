import { peopleManageUrl, removeTwoStepUrl, resetMemberPasswordUrl, resetPinUrl, type MemberLogin, type PeopleManageAction } from '@ohh/shared';
import { Banner, Button, Card, Input, Text } from '@ohh/shared/ui';
import { Redirect, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { ShellPage } from '../../components/ShellPage';
import { useShell } from '../../components/ShellProvider';
import { InviteActions } from '../../components/InviteActions';
import { LoginCard } from '../../components/LoginCard';
import { PersonAdminActions } from '../../components/PersonAdminActions';
import { RemovedPeopleCard } from '../../components/RemovedPeopleCard';
import { VisibilityCard } from '../../components/VisibilityCard';
import { loadHouseholdAlias, type HouseholdTableClient } from '../../lib/household';
import type { RpcClient } from '../../lib/idle-settings';
import { cancelInvite, INVITE_TEXT, invitedLine, loadInvites, placesUsed, type OpenInvite } from '../../lib/invites';
import { loadMe, type PersonRole } from '../../lib/me';
import { hiddenForPlan } from '../../lib/menu';
import { ADD_ADULT_SCREEN_PATH, ADD_ADULT_TEXT, canResetPassword, RESET_PASSWORD_TEXT, resetMemberPassword } from '../../lib/member-logins';
import { canRename, loadMyName, NAME_MAX, RENAME_TEXT, renamePerson } from '../../lib/rename';
import { birthEntry, canChangeBirthMonth, CHILD_BIRTH_MESSAGES, CHILD_BIRTH_TEXT, changeChildBirthMonth } from '../../lib/child-birth';
import { handOffOwner, loadRemoved, managePerson, PEOPLE_ADMIN_TEXT, type AdminResult, type RemovedPerson } from '../../lib/people-admin';
import {
  ADD_CHILD_SCREEN_PATH,
  addChoices,
  canResetPin,
  loadPeople,
  PEOPLE_PATH,
  PEOPLE_TEXT,
  placesLine,
  resetChildPin,
  roleName,
  type PeopleClient,
  type PeopleState,
  type PersonRow,
} from '../../lib/people';
import { useAuth } from '../../lib/session';
import { usePageData } from '../../lib/use-page-data';
import { canTurnOffFor, loadPeopleWithTwoStep, turnOffTwoStepFor } from '../../lib/two-step';
import { otherParentsName, visibilityCardMode, type VisibilityClient } from '../../lib/visibility';
import { LoadProblem } from '../../components/LoadProblem';

// People (S5.2; DIP-S5.2 B-3, B-6, R-3; S5.1 DIP-S5.1 B-1, B-8). Everyone active in the household
// with their role, open invites (each holds a place), the plan's places, "Add a child" and "Invite an
// adult" while a place is free, and Reset PIN on a child who signs in with a username and PIN.
// Actions show for parents only; the database and the web routes check again. S5.3 (DIP-S5.3) adds the
// "Privacy between parents" card: the owner changes it, any other parent sees it read-only. S5.5
// (DIP-S5.5) adds Remove from household and Make account owner on each row, and the Removed list with
// Restore and Delete for good; each asks first, and the database and the route decide who may.
// S3.7 (DIP-S3.7 B-1, B-2, D-5): Add an adult replaces Invite an adult, and the owner gets Reset
// password on another adult with a username login; the new temporary password shows once.
// STEW-155 (DIP-STEW-155 D-4): Edit name on each row the viewer may rename; the database decides.
// STEW-174 (DIP-STEW-174 D-7): on a child's row, Edit also has empty Month and Year boxes; filled,
// Save changes the birth month after the name. If the name saves and the month doesn't, the panel
// stays open with the boxes as typed and says why, so the parent can try again.
type Message = { ok: boolean; text: string } | null;
type Retry = { action: PeopleManageAction; person: { id: string; displayName: string } } | null;

/** STEW-156: the page's reads, kept together in the in-memory store. */
interface PeoplePage {
  status: 'ok' | 'error';
  list: PeopleState;
  withTwoStep: ReadonlySet<string>;
  invites: OpenInvite[];
  removed: RemovedPerson[];
}

/** Who is looking: their role, whether they own the household, and the names an invite uses. */
interface Viewer {
  role: PersonRole | null;
  /** The viewer's own person id (STEW-155: Edit name on their own row). */
  personId: string | null;
  isOwner: boolean;
  names: { inviter: string; household: string };
}

const NO_ONE: ReadonlySet<string> = new Set();
const NO_NAMES = { inviter: '', household: '' };

export default function People() {
  const { config, client: supabase, state } = useAuth();
  const { data: shell, refresh: refreshShell } = useShell();
  const client = useMemo(() => (supabase ? (supabase as unknown as PeopleClient) : null), [supabase]);
  const router = useRouter();
  const [resetting, setResetting] = useState<string | null>(null);
  const [pin, setPin] = useState('');
  const [message, setMessage] = useState<Message>(null);
  const [busy, setBusy] = useState(false);
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [adminBusy, setAdminBusy] = useState(false);
  const [retry, setRetry] = useState<Retry>(null);
  const [confirmReset, setConfirmReset] = useState<string | null>(null);
  const [newLogin, setNewLogin] = useState<{ personId: string; name: string; login: MemberLogin } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [birthYear, setBirthYear] = useState('');
  const [birthMonth, setBirthMonth] = useState('');

  // STEW-156: the last read of the page shows at once; it reads again quietly each time the screen comes
  // into view, so a child just added shows here. A failed list keeps what is shown.
  const signedIn = state.status === 'signed-in';
  const {
    data: page,
    reload: load,
    show: showPage,
  } = usePageData<PeoplePage>(
    'people',
    async () => {
      if (!client) return null;
      const [people, open, gone, twoStep] = await Promise.all([
        loadPeople(client),
        loadInvites(client as unknown as RpcClient),
        loadRemoved(client as unknown as RpcClient),
        loadPeopleWithTwoStep(client as unknown as RpcClient),
      ]);
      return {
        status: people.status === 'error' ? 'error' : 'ok',
        list: people,
        // DIP-S3.6 D-5: only parents get anyone back; the database leaves out the viewer.
        withTwoStep: twoStep,
        // Only parents get invites and removed people back; anyone else gets empty lists from the database.
        invites: open ?? [],
        removed: gone ?? [],
      };
    },
    signedIn,
  );
  const { data: seen, show: showViewer } = usePageData<Viewer>(
    'people:viewer',
    async () => {
      if (!supabase) return null;
      const [result, alias, mine] = await Promise.all([
        loadMe(supabase),
        loadHouseholdAlias(supabase as unknown as HouseholdTableClient),
        loadMyName(supabase as unknown as RpcClient),
      ]);
      return {
        role: result.status === 'ok' ? result.me.role : null,
        personId: mine?.personId ?? null,
        isOwner: result.status === 'ok' && result.me.isOwner,
        names: { inviter: result.status === 'ok' ? result.me.displayName : '', household: alias.status === 'ok' ? alias.alias : '' },
      };
    },
    signedIn,
  );
  const list = page?.list ?? null;
  const invites = page?.invites ?? [];
  const removed = page?.removed ?? [];
  const withTwoStep = page?.withTwoStep ?? NO_ONE;
  const viewerRole = seen === null ? 'loading' : seen.role;
  const viewerIsOwner = seen?.isOwner ?? false;
  const names = seen?.names ?? NO_NAMES;
  const setList = (next: PeopleState) => {
    if (page) showPage({ ...page, list: next });
  };
  const setViewerIsOwner = (isOwner: boolean) => {
    if (seen) showViewer({ ...seen, isOwner });
  };

  if (!config.ok || !client) return <Redirect href="/" />;
  if (state.status === 'signed-out') return <Redirect href="/sign-in" />;
  // DIP-STEW-143 D-4: an Individual plan has no People and privacy; a direct route lands on My budget.
  if (hiddenForPlan(PEOPLE_PATH, shell.plan)) return <Redirect href="/home" />;
  if (state.status === 'loading' || state.status === 'locked' || list === null || viewerRole === 'loading') return <ShellPage title={PEOPLE_TEXT.title} back="/home" state="loading" />;

  if (list.status !== 'ok') {
    return (
      <ShellPage title={PEOPLE_TEXT.title} back="/home" onRefresh={load}>
        <LoadProblem fallback={PEOPLE_TEXT.loadFailed} onTryAgain={() => load()} />
      </ShellPage>
    );
  }

  const ok = list;
  const appEnv = config.config.appEnv;
  const token = state.session.access_token;
  const used = placesUsed(ok.people.length, invites.length);
  const rpc = client as unknown as RpcClient;
  const renameViewer =
    viewerRole === null || seen?.personId == null ? null : { personId: seen.personId, role: viewerRole, isOwner: viewerIsOwner };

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

  async function resetPassword(person: PersonRow) {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    setNewLogin(null);
    const result = await resetMemberPassword(fetch, resetMemberPasswordUrl(appEnv), token, person.id);
    setBusy(false);
    setConfirmReset(null);
    if (result.ok) setNewLogin({ personId: person.id, name: person.displayName, login: result.login });
    else setMessage({ ok: false, text: result.message });
  }

  // STEW-155 (DIP-STEW-155 D-4): Edit name opens a field on the row, like Reset PIN.
  function startRename(person: PersonRow) {
    setRenaming(person.id);
    setNewName(person.displayName);
    setBirthYear('');
    setBirthMonth('');
    setResetting(null);
    setMessage(null);
  }

  async function saveName(person: PersonRow) {
    if (busy) return;
    const birth = canChangeBirthMonth(viewerRole, person) ? birthEntry(birthYear, birthMonth) : ({ change: false } as const);
    if (birth.change === null) {
      setMessage({ ok: false, text: birth.message });
      return;
    }
    setBusy(true);
    setMessage(null);
    const result = await renamePerson(rpc, person.id, newName);
    if (!result.ok) {
      setBusy(false);
      setMessage({ ok: false, text: result.message });
      return;
    }
    setList({ ...ok, people: ok.people.map((p) => (p.id === person.id ? { ...p, displayName: result.name } : p)) });
    if (person.id === renameViewer?.personId) refreshShell();
    if (birth.change) {
      const saved = await changeChildBirthMonth(rpc, person.id, birth.value);
      setBusy(false);
      if (!saved.ok) {
        setMessage({ ok: false, text: CHILD_BIRTH_MESSAGES.nameOnly(saved.message) });
        return;
      }
      setRenaming(null);
      setMessage({ ok: true, text: CHILD_BIRTH_MESSAGES.savedBoth });
      return;
    }
    setBusy(false);
    setRenaming(null);
    setMessage({ ok: true, text: result.message });
  }

  async function cancel(invite: OpenInvite) {
    if (cancelling) return;
    setCancelling(invite.id);
    setMessage(null);
    const result = await cancelInvite(rpc, invite.id);
    setCancelling(null);
    setMessage(result.ok ? { ok: true, text: INVITE_TEXT.cancelled(invite.displayName) } : { ok: false, text: result.message });
    await load();
  }

  const choices = addChoices(viewerRole, ok.plan, [...ok.people.map((p) => p.role), ...invites.map((i) => i.role)]);
  const adultOnly = choices.parent && choices.otherAdult ? null : choices.parent ? 'parent' : choices.otherAdult ? 'other_adult' : null;
  const viewer = viewerRole === null ? null : { role: viewerRole, isOwner: viewerIsOwner };

  function show(result: AdminResult, again: Retry) {
    setMessage({ ok: result.ok, text: result.message });
    setRetry(!result.ok && result.retry ? again : null);
  }

  // Remove, restore or delete through the route; a failed sign-in step can be tried again (DIP-S5.5 D-2).
  async function manage(action: PeopleManageAction, person: { id: string; displayName: string }) {
    if (adminBusy) return;
    setAdminBusy(true);
    setMessage(null);
    setRetry(null);
    const result = await managePerson(fetch, peopleManageUrl(appEnv), token, action, person);
    setAdminBusy(false);
    show(result, { action, person });
    await load();
  }

  // DIP-S3.6 D-5: a parent turns off someone else's two-step sign-in through the route.
  async function turnOffFor(person: PersonRow) {
    if (adminBusy) return;
    setAdminBusy(true);
    setMessage(null);
    setRetry(null);
    const result = await turnOffTwoStepFor(fetch, removeTwoStepUrl(appEnv), token, person);
    setAdminBusy(false);
    setMessage({ ok: result.ok, text: result.message });
    await load();
  }

  async function makeOwner(person: PersonRow) {
    if (adminBusy) return;
    setAdminBusy(true);
    setMessage(null);
    setRetry(null);
    const result = await handOffOwner(rpc, person);
    setAdminBusy(false);
    show(result, null);
    if (result.ok) setViewerIsOwner(false);
    await load();
  }

  return (
    <ShellPage title={PEOPLE_TEXT.title} back="/home" onRefresh={load}>
      <Text tone="mid">{placesLine(used, ok.maxPlaces)}</Text>
      {/* STEW-174: an error while a row's Edit is open shows under that row's boxes instead. */}
      {message && (message.ok || renaming === null) ? <Banner tone={message.ok ? 'notice' : 'error'} title={message.text} /> : null}
      {retry ? (
        <Button label={adminBusy ? PEOPLE_ADMIN_TEXT.working : PEOPLE_ADMIN_TEXT.tryAgain} onPress={() => void manage(retry.action, retry.person)} disabled={adminBusy} />
      ) : null}
      <Card>
        {ok.people.map((person) => (
          <View key={person.id} style={{ gap: 6, paddingVertical: 6 }}>
            <Text variant="label">{person.displayName}</Text>
            <Text tone="mid">{roleName(person)}</Text>
            {canRename(renameViewer, person) ? (
              renaming === person.id ? (
                <View style={{ gap: 8 }}>
                  <Input
                    id={`rename-${person.id}`}
                    label={RENAME_TEXT.label}
                    maxLength={NAME_MAX}
                    autoCorrect={false}
                    value={newName}
                    onChangeText={(text) => {
                      setNewName(text);
                      setMessage(null);
                    }}
                  />
                  {canChangeBirthMonth(viewerRole, person) ? (
                    <View style={{ gap: 8 }}>
                      <Text variant="label">{CHILD_BIRTH_TEXT.label}</Text>
                      <Text variant="small" tone="mid">
                        {CHILD_BIRTH_TEXT.hint}
                      </Text>
                      <View style={{ flexDirection: 'row', gap: 8 }}>
                        <View style={{ flex: 1 }}>
                          <Input
                            id={`birth-month-${person.id}`}
                            label={CHILD_BIRTH_TEXT.month}
                            keyboard="number-pad"
                            maxLength={2}
                            value={birthMonth}
                            onChangeText={(text) => {
                              setBirthMonth(text);
                              setMessage(null);
                            }}
                          />
                        </View>
                        <View style={{ flex: 2 }}>
                          <Input
                            id={`birth-year-${person.id}`}
                            label={CHILD_BIRTH_TEXT.year}
                            keyboard="number-pad"
                            maxLength={4}
                            value={birthYear}
                            onChangeText={(text) => {
                              setBirthYear(text);
                              setMessage(null);
                            }}
                          />
                        </View>
                      </View>
                    </View>
                  ) : null}
                  {message && !message.ok ? <Banner tone="error" title={message.text} /> : null}
                  <Button
                    label={busy ? RENAME_TEXT.saving : canChangeBirthMonth(viewerRole, person) ? CHILD_BIRTH_TEXT.save : RENAME_TEXT.save}
                    onPress={() => void saveName(person)}
                    disabled={busy}
                  />
                  <Button label={RENAME_TEXT.cancel} variant="secondary" onPress={() => setRenaming(null)} disabled={busy} />
                </View>
              ) : (
                <Button
                  label={canChangeBirthMonth(viewerRole, person) ? CHILD_BIRTH_TEXT.edit : RENAME_TEXT.editName}
                  variant="secondary"
                  onPress={() => startRename(person)}
                />
              )
            ) : null}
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
            {canResetPassword(viewer, person) ? (
              confirmReset === person.id ? (
                <View style={{ gap: 8 }}>
                  <Text>{RESET_PASSWORD_TEXT.confirm(person.displayName)}</Text>
                  <Button label={busy ? RESET_PASSWORD_TEXT.working : RESET_PASSWORD_TEXT.yes} onPress={() => void resetPassword(person)} disabled={busy} />
                  <Button label={RESET_PASSWORD_TEXT.cancel} variant="secondary" onPress={() => setConfirmReset(null)} disabled={busy} />
                </View>
              ) : (
                <Button
                  label={RESET_PASSWORD_TEXT.button}
                  variant="secondary"
                  onPress={() => {
                    setConfirmReset(person.id);
                    setNewLogin(null);
                    setMessage(null);
                  }}
                />
              )
            ) : null}
            {newLogin?.personId === person.id ? (
              <>
                <LoginCard name={newLogin.name} login={newLogin.login} />
                <Button label={ADD_ADULT_TEXT.done} variant="secondary" onPress={() => setNewLogin(null)} />
              </>
            ) : null}
            <PersonAdminActions
              viewer={viewer}
              person={person}
              busy={adminBusy}
              onRemove={(target) => manage('remove', target)}
              onMakeOwner={makeOwner}
              canTwoStep={canTurnOffFor(viewerRole, person.id, withTwoStep)}
              onTurnOffTwoStep={turnOffFor}
            />
          </View>
        ))}
      </Card>
      <RemovedPeopleCard
        people={viewerRole === 'parent' ? removed : []}
        busy={adminBusy}
        onRestore={(target) => manage('restore', target)}
        onDelete={(target) => manage('delete', target)}
      />
      <VisibilityCard
        mode={visibilityCardMode(viewerRole === null ? null : { role: viewerRole, isOwner: viewerIsOwner })}
        client={client as unknown as VisibilityClient}
        householdId={ok.household.id}
        parentVisibility={ok.household.parentVisibility}
        otherParent={otherParentsName(ok.people)}
        onSaved={(parentVisibility) => setList({ ...ok, household: { ...ok.household, parentVisibility } })}
      />
      {viewerRole === 'parent' && invites.length > 0 ? (
        <>
          <Text variant="section" level={2}>
            {INVITE_TEXT.invites}
          </Text>
          <Card>
            {invites.map((invite) => (
              <View key={invite.id} style={{ gap: 6, paddingVertical: 6 }}>
                <Text variant="label">{invite.displayName}</Text>
                <Text tone="mid">{invitedLine(invite)}</Text>
                <Text tone="mid">{invite.email}</Text>
                <InviteActions
                  appEnv={appEnv}
                  accessToken={token}
                  client={rpc}
                  invite={{ id: invite.id, email: invite.email }}
                  firstLink={null}
                  inviterName={names.inviter}
                  householdName={names.household}
                />
                <Button
                  label={INVITE_TEXT.cancelInvite}
                  variant="secondary"
                  onPress={() => void cancel(invite)}
                  disabled={cancelling !== null}
                />
              </View>
            ))}
          </Card>
        </>
      ) : null}
      {viewerRole === 'parent' ? (
        <>
          {choices.child ? <Button label={PEOPLE_TEXT.addChild} onPress={() => router.push(ADD_CHILD_SCREEN_PATH)} /> : null}
          {choices.parent || choices.otherAdult ? (
            <Button
              label={ADD_ADULT_TEXT.button}
              variant={choices.child ? 'secondary' : 'primary'}
              onPress={() => router.push(adultOnly ? `${ADD_ADULT_SCREEN_PATH}?only=${adultOnly}` : ADD_ADULT_SCREEN_PATH)}
            />
          ) : null}
          {choices.message ? <Text tone="mid">{choices.message}</Text> : null}
        </>
      ) : (
        <Text tone="mid">{PEOPLE_TEXT.parentsOnly}</Text>
      )}
    </ShellPage>
  );
}
