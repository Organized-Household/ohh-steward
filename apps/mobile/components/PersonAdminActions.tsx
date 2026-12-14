import { Button, Text } from '@ohh/shared/ui';
import { useState } from 'react';
import { View } from 'react-native';
import { canMakeOwner, canRemove, PEOPLE_ADMIN_TEXT, type Viewer } from '../lib/people-admin';
import type { PersonRow } from '../lib/people';
import { TWO_STEP_TEXT } from '../lib/two-step';

// "Remove from household" and "Make account owner" on one person's row (S5.5; DIP-S5.5 D-3). Each
// asks first, inline, and names the person; nothing is sent before the confirm button. It renders
// inside People's ShellPage, so it sits in the fixed app shell.
// DIP-S3.6 D-5: "Turn off two-step sign-in" for a person with it on, for a parent (canTwoStep comes
// from the database's list), with the same ask-first confirm.
type Confirming = 'remove' | 'owner' | 'twoStep' | null;

export function PersonAdminActions({
  viewer,
  person,
  busy,
  onRemove,
  onMakeOwner,
  canTwoStep = false,
  onTurnOffTwoStep,
}: {
  viewer: Viewer | null;
  person: PersonRow;
  busy: boolean;
  onRemove: (person: PersonRow) => Promise<void>;
  onMakeOwner: (person: PersonRow) => Promise<void>;
  canTwoStep?: boolean;
  onTurnOffTwoStep?: (person: PersonRow) => Promise<void>;
}) {
  const [confirming, setConfirming] = useState<Confirming>(null);
  const remove = canRemove(viewer, person);
  const owner = canMakeOwner(viewer, person);
  const twoStep = canTwoStep && onTurnOffTwoStep !== undefined;
  if (!remove && !owner && !twoStep) return null;

  if (confirming === 'twoStep' && onTurnOffTwoStep) {
    return (
      <View style={{ gap: 8 }}>
        <Text>{TWO_STEP_TEXT.personConfirm(person.displayName)}</Text>
        <Button
          label={busy ? PEOPLE_ADMIN_TEXT.working : TWO_STEP_TEXT.personYes(person.displayName)}
          onPress={() => void onTurnOffTwoStep(person).then(() => setConfirming(null))}
          disabled={busy}
        />
        <Button label={PEOPLE_ADMIN_TEXT.cancel} variant="secondary" onPress={() => setConfirming(null)} disabled={busy} />
      </View>
    );
  }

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
      {twoStep ? <Button label={TWO_STEP_TEXT.personAction} variant="secondary" onPress={() => setConfirming('twoStep')} disabled={busy} /> : null}
      {remove ? <Button label={PEOPLE_ADMIN_TEXT.remove} variant="secondary" onPress={() => setConfirming('remove')} disabled={busy} /> : null}
    </View>
  );
}
