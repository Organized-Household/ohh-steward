import { Button, Text } from '@ohh/shared/ui';
import { useState } from 'react';
import { View } from 'react-native';
import { canMakeOwner, canRemove, PEOPLE_ADMIN_TEXT, type Viewer } from '../lib/people-admin';
import type { PersonRow } from '../lib/people';

// "Remove from household" and "Make account owner" on one person's row (S5.5; DIP-S5.5 D-3). Each
// asks first, inline, and names the person; nothing is sent before the confirm button. It renders
// inside People's ShellPage, so it sits in the fixed app shell.
type Confirming = 'remove' | 'owner' | null;

export function PersonAdminActions({
  viewer,
  person,
  busy,
  onRemove,
  onMakeOwner,
}: {
  viewer: Viewer | null;
  person: PersonRow;
  busy: boolean;
  onRemove: (person: PersonRow) => Promise<void>;
  onMakeOwner: (person: PersonRow) => Promise<void>;
}) {
  const [confirming, setConfirming] = useState<Confirming>(null);
  const remove = canRemove(viewer, person);
  const owner = canMakeOwner(viewer, person);
  if (!remove && !owner) return null;

  if (confirming === 'remove') {
    return (
      <View style={{ gap: 8 }}>
        <Text>{PEOPLE_ADMIN_TEXT.removeConfirm(person.displayName)}</Text>
        <Button
          label={busy ? PEOPLE_ADMIN_TEXT.working : PEOPLE_ADMIN_TEXT.removeButton(person.displayName)}
          onPress={() => void onRemove(person).then(() => setConfirming(null))}
          disabled={busy}
        />
        <Button label={PEOPLE_ADMIN_TEXT.cancel} variant="secondary" onPress={() => setConfirming(null)} disabled={busy} />
      </View>
    );
  }
  if (confirming === 'owner') {
    return (
      <View style={{ gap: 8 }}>
        <Text>{PEOPLE_ADMIN_TEXT.ownerConfirm(person.displayName)}</Text>
        <Button
          label={busy ? PEOPLE_ADMIN_TEXT.working : PEOPLE_ADMIN_TEXT.ownerButton(person.displayName)}
          onPress={() => void onMakeOwner(person).then(() => setConfirming(null))}
          disabled={busy}
        />
        <Button label={PEOPLE_ADMIN_TEXT.cancel} variant="secondary" onPress={() => setConfirming(null)} disabled={busy} />
      </View>
    );
  }
  return (
    <View style={{ gap: 8 }}>
      {owner ? <Button label={PEOPLE_ADMIN_TEXT.makeOwner} variant="secondary" onPress={() => setConfirming('owner')} disabled={busy} /> : null}
      {remove ? <Button label={PEOPLE_ADMIN_TEXT.remove} variant="secondary" onPress={() => setConfirming('remove')} disabled={busy} /> : null}
    </View>
  );
}
