// "Your name" in Preferences (STEW-155; DIP-STEW-155 D-5). Everyone signed in, children included,
// changes their own name here. After a save the shell reads again, so the Menu shows the new name.
import { Banner, Button, Input, Text } from '@ohh/shared/ui';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { canEditOwnName, loadMyName, NAME_MAX, RENAME_TEXT, renamePerson, type MyName } from '../lib/rename';
import { useAuth } from '../lib/session';
import { useShell } from './ShellProvider';

export function NameSection() {
  const { client, state } = useAuth();
  const { refresh } = useShell();
  const [me, setMe] = useState<MyName | null>(null);
  const [name, setName] = useState('');
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!client || state.status !== 'signed-in') return;
    let active = true;
    void loadMyName(client).then((result) => {
      if (!active) return;
      setMe(result);
      setName((current) => current || (result?.displayName ?? ''));
    });
    return () => {
      active = false;
    };
  }, [client, state.status]);

  if (!canEditOwnName(me)) return null;
  const person = me;

  async function save() {
    if (busy || !client) return;
    setBusy(true);
    const result = await renamePerson(client, person.personId, name);
    if (result.ok) {
      setName(result.name);
      setMe({ ...person, displayName: result.name });
      refresh();
    }
    setMessage({ ok: result.ok, text: result.message });
    setBusy(false);
  }

  return (
    <View style={{ gap: 12 }}>
      <Text variant="section" level={2}>
        {RENAME_TEXT.sectionTitle}
      </Text>
      <Text variant="small">{RENAME_TEXT.sectionHint}</Text>
      <Input
        id="my-name"
        label={RENAME_TEXT.label}
        maxLength={NAME_MAX}
        autoCorrect={false}
        value={name}
        onChangeText={(text) => {
          setName(text);
          setMessage(null);
        }}
      />
      {message ? <Banner tone={message.ok ? 'notice' : 'error'} title={message.text} /> : null}
      <Button label={busy ? RENAME_TEXT.saving : RENAME_TEXT.save} onPress={() => void save()} disabled={busy || name.trim() === person.displayName} />
    </View>
  );
}
