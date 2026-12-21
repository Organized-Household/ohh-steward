import { IDLE_MESSAGES, IDLE_TIMEOUT_MINUTES } from '@ohh/shared';
import { Banner, Button, Input, Text } from '@ohh/shared/ui';
import { Link, Redirect, router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ColourSection } from '../../components/ColourSection';
import { FaceUnlockSection } from '../../components/FaceUnlockSection';
import { FontSection } from '../../components/FontSection';
import { NotificationsSection } from '../../components/NotificationsSection';
import { TwoStepSection } from '../../components/TwoStepSection';
import { LoadProblem } from '../../components/LoadProblem';
import { NameSection } from '../../components/NameSection';
import { PasswordSection } from '../../components/PasswordSection';
import { ShellPage } from '../../components/ShellPage';
import { DELETE_ACCOUNT_PATH, DELETE_ACCOUNT_TEXT } from '../../lib/delete-account';
import { settingsDeveloperLinks } from '../../lib/design-sample';
import { loadHouseholdNames, NICKNAME_MAX, type HouseholdNames } from '../../lib/household';
import { loadIdleMinutes, saveIdleMinutes } from '../../lib/idle-settings';
import { canGetNotifications } from '../../lib/local-notifications';
import { PREFERENCES_LOAD_FAILED } from '../../lib/load-problem';
import { loadMe, type MeResult } from '../../lib/me';
import { canEditNickname, nicknameWordsFor, saveNickname } from '../../lib/nickname';
import { useAuth } from '../../lib/session';
import { canUseTwoStep } from '../../lib/two-step';

// Preferences, once called Settings (S3.3 AC3, AC4; DIP-S3.3 D-6; renamed by DIP-STEW-145 D-4, same
// address and contents). It holds the idle timeout; later stories add password and
// sign out to this menu. DIP-S3.4 D-4: everyone gets Delete account at the bottom, which opens its
// own page in the shell. DIP-UX1: Back and the title on
// top (D-5); the Design sample link at the bottom, on development and preview builds only (D-2).
// DIP-UX2 D-6: parents (the owner included) also see the family nickname, under the idle timeout.
// The role comes from my_person; while it loads or on error the section stays hidden, and the
// database refuses anyone else (D-3).
// DIP-S1.6 D-6: everyone sees Colours under the nickname; DIP-STEW-144 D-5: everyone picks their
// own pair.
// DIP-S1.7 D-6: everyone sees Font under Colours and picks their own font.
// DIP-S3.6 D-4: adults see Two-step sign-in under Font; children don't (B-1 (a)).
// DIP-S11.1 D-4: parents see Notifications under Two-step sign-in (B-3 (a)).
// DIP-STEW-155 D-5: "Your name" at the top for everyone signed in.
// DIP-STEW-164 D-6: everyone signed in sees Password (PIN for a child) under Font, above Two-step sign-in.
export default function Settings() {
  const { config, client, state, idle } = useAuth();
  const [minutes, setMinutes] = useState('');
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [me, setMe] = useState<MeResult | null>(null);
  const [names, setNames] = useState<HouseholdNames | null>(null);
  const [nickname, setNickname] = useState('');
  const [nicknameMessage, setNicknameMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [nicknameBusy, setNicknameBusy] = useState(false);
  const [namesFailed, setNamesFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!client || state.status !== 'signed-in') return;
    let active = true;
    void loadIdleMinutes(client).then((value) => {
      if (active) setMinutes((current) => current || String(value ?? IDLE_TIMEOUT_MINUTES.default));
    });
    return () => {
      active = false;
    };
  }, [client, state.status]);

  // DIP-STEW-139 D-4: the role and the household's names are read apart from the idle timeout, so Try
  // again reads them again without touching minutes already typed.
  useEffect(() => {
    if (!client || state.status !== 'signed-in') return;
    let active = true;
    void loadMe(client).then((result) => {
      if (active) setMe(result);
    });
    void loadHouseholdNames(client).then((result) => {
      if (!active) return;
      setNames(result);
      setNamesFailed(result === null);
      setNickname((current) => current || (result?.nickname ?? ''));
    });
    return () => {
      active = false;
    };
  }, [client, state.status, attempt]);

  if (!config.ok || !client) return <Redirect href="/" />;
  if (state.status === 'signed-out') return <Redirect href="/sign-in" />;
  if (state.status === 'loading') return <ShellPage title="Preferences" back="/home" state="loading" />;

  async function save() {
    if (busy || !client) return;
    setBusy(true);
    const result = await saveIdleMinutes(client, minutes);
    if (result.ok) {
      setMinutes(String(result.minutes));
      await idle?.minutesChanged(result.minutes);
    }
    setMessage({ ok: result.ok, text: result.message });
    setBusy(false);
  }

  // DIP-STEW-143 D-5: "Account nickname" on an Individual plan; Family (and an unread plan) as before.
  const nicknameText = nicknameWordsFor(names?.plan ?? null).text;

  async function saveFamilyNickname(typed: string) {
    if (nicknameBusy || !client) return;
    setNicknameBusy(true);
    const result = await saveNickname(client, typed, names?.plan ?? null);
    if (result.ok) {
      setNickname(result.nickname ?? '');
      setNames((current) => (current ? { ...current, nickname: result.nickname } : current));
    }
    setNicknameMessage({ ok: result.ok, text: result.message });
    setNicknameBusy(false);
  }

  return (
    <ShellPage title="Preferences" back="/home">
      <NameSection />
      <Input
        id="idle-timeout"
        label={`Sign me out after this many minutes without use (0 = never, or ${IDLE_TIMEOUT_MINUTES.min} to ${IDLE_TIMEOUT_MINUTES.max})`}
        keyboard="number-pad"
        maxLength={3}
        value={minutes}
        onChangeText={(text) => {
          setMinutes(text);
          setMessage(null);
        }}
      />
      {/* STEW-183 D-4: what 0 means, always shown under the field. */}
      <Text variant="small" tone="mid">
        {IDLE_MESSAGES.neverHelp}
      </Text>
      {message ? <Banner tone={message.ok ? 'notice' : 'error'} title={message.text} /> : null}
      <Button label="Save" onPress={() => void save()} disabled={busy} />
      {/* DIP-S11.10 B-4 (a), B-5 (a): under the idle timeout, for everyone, on a phone with a strong biometric. */}
      {state.status === 'signed-in' ? <FaceUnlockSection userId={state.session.user.id} /> : null}
      {/* DIP-STEW-139 D-4: sections that couldn't load say so, with Try again, instead of not showing. */}
      {me?.status === 'error' || (canEditNickname(me) && namesFailed) ? (
        <LoadProblem fallback={PREFERENCES_LOAD_FAILED} onTryAgain={() => setAttempt((n) => n + 1)} />
      ) : null}
      {canEditNickname(me) && !namesFailed ? (
        <>
          <Text variant="section" level={2}>
            {nicknameText.heading}
          </Text>
          <Input
            id="family-nickname"
            label={nicknameText.label}
            maxLength={NICKNAME_MAX}
            value={nickname}
            onChangeText={(text) => {
              setNickname(text);
              setNicknameMessage(null);
            }}
          />
          {names?.name ? <Text variant="small">{`With no nickname, the top shows "${names.name}".`}</Text> : null}
          {nicknameMessage ? (
            <Banner tone={nicknameMessage.ok ? 'notice' : 'error'} title={nicknameMessage.text} />
          ) : null}
          <Button label="Save nickname" onPress={() => void saveFamilyNickname(nickname)} disabled={nicknameBusy} />
          {names?.nickname ? (
            <Button
              label="Clear nickname"
              variant="secondary"
              onPress={() => void saveFamilyNickname('')}
              disabled={nicknameBusy}
            />
          ) : null}
        </>
      ) : null}
      <ColourSection />
      <FontSection />
      <PasswordSection />
      {canUseTwoStep(me) ? <TwoStepSection /> : null}
      {canGetNotifications(me) && state.status === 'signed-in' ? <NotificationsSection userId={state.session.user.id} /> : null}
      <Button label={DELETE_ACCOUNT_TEXT.settingsButton} variant="secondary" onPress={() => router.push(DELETE_ACCOUNT_PATH)} />
      {settingsDeveloperLinks(process.env.EXPO_PUBLIC_APP_ENV).map((link) => (
        <Link key={link.href} href={link.href} style={{ paddingVertical: 12 }}>
          <Text tone="mid">{link.label}</Text>
        </Link>
      ))}
    </ShellPage>
  );
}
