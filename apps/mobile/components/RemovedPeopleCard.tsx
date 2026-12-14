import { Button, Card, Text } from '@ohh/shared/ui';
import { useState } from 'react';
import { View } from 'react-native';
import { PEOPLE_ADMIN_TEXT, type RemovedPerson } from '../lib/people-admin';
import { roleName } from '../lib/people';

// The Removed list on People (S5.5; DIP-S5.5 D-3; reviewer note 2). Parents only (the database
// returns nothing to anyone else). Restore where the database allows it; "Delete for good" only where
// the database says the person is a child of 18 or over, behind two confirms that name the person.
// It renders inside People's ShellPage, so it sits in the fixed app shell.
type Step = { id: string; step: 'first' | 'second' } | null;

export function RemovedPeopleCard({
  people,
  busy,
  onRestore,
  onDelete,
}: {
  people: RemovedPerson[];
  busy: boolean;
  onRestore: (person: RemovedPerson) => Promise<void>;
  onDelete: (person: RemovedPerson) => Promise<void>;
}) {
  const [deleting, setDeleting] = useState<Step>(null);
  if (people.length === 0) return null;

  return (
    <>
      <Text variant="section" level={2}>
        {PEOPLE_ADMIN_TEXT.removedHeading}
      </Text>
      <Card>
        {people.map((person) => (
          <View key={person.id} style={{ gap: 6, paddingVertical: 6 }}>
            <Text variant="label">{person.displayName}</Text>
            <Text tone="mid">{roleName({ role: person.role, isOwner: false })}</Text>
            {deleting?.id === person.id && deleting.step === 'first' ? (
              <View style={{ gap: 8 }}>
                <Text>{PEOPLE_ADMIN_TEXT.deleteConfirm(person.displayName)}</Text>
                <Button label={PEOPLE_ADMIN_TEXT.deleteContinue} onPress={() => setDeleting({ id: person.id, step: 'second' })} disabled={busy} />
                <Button label={PEOPLE_ADMIN_TEXT.cancel} variant="secondary" onPress={() => setDeleting(null)} disabled={busy} />
              </View>
            ) : deleting?.id === person.id && deleting.step === 'second' ? (
              <View style={{ gap: 8 }}>
                <Text>{PEOPLE_ADMIN_TEXT.deleteConfirmAgain(person.displayName)}</Text>
                <Button
                  label={busy ? PEOPLE_ADMIN_TEXT.working : PEOPLE_ADMIN_TEXT.deleteButton(person.displayName)}
                  onPress={() => void onDelete(person).then(() => setDeleting(null))}
                  disabled={busy}
                />
                <Button label={PEOPLE_ADMIN_TEXT.cancel} variant="secondary" onPress={() => setDeleting(null)} disabled={busy} />
              </View>
            ) : (
              <View style={{ gap: 8 }}>
                {person.canRestore ? (
                  <Button label={busy ? PEOPLE_ADMIN_TEXT.working : PEOPLE_ADMIN_TEXT.restore} variant="secondary" onPress={() => void onRestore(person)} disabled={busy} />
                ) : null}
                {person.canDelete && person.canRestore ? (
                  <Button
                    label={PEOPLE_ADMIN_TEXT.deleteForGood}
                    variant="secondary"
                    onPress={() => setDeleting({ id: person.id, step: 'first' })}
                    disabled={busy}
                  />
                ) : null}
              </View>
            )}
          </View>
        ))}
      </Card>
    </>
  );
}
