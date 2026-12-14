// Unread notices at the top of Home's page body (S5.6; DIP-S5.6 D-4), so they show in every Home
// state. A heading with the count, then one card per notice, newest first, in the Main request card's
// look. "Got it" marks that notice read (B-1 a); nothing is marked read just by being shown.
// An over-limit notice (DIP-S7.3 B-2 a) also has "See spending", which opens that child's entries,
// shown only when the parent can view that budget.
import { Badge, Banner, Button, Text } from '@ohh/shared/ui';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { transactionsHref } from '../lib/entries';
import { NOTICE_TEXT, noticeWords, seeSpendingBudget, type LoadedNotices } from '../lib/notices';

export function NoticeCards({
  loaded,
  onGotIt,
}: {
  loaded: LoadedNotices | null;
  /** Marks one notice read; resolves to an error message, or null when it worked. */
  onGotIt: (id: string) => Promise<string | null>;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ id: string; message: string } | null>(null);
  if (!loaded || loaded.notices.length === 0) return null;

  const press = async (id: string) => {
    setBusy(id);
    setFailed(null);
    const message = await onGotIt(id);
    setBusy(null);
    if (message) setFailed({ id, message });
  };

  return (
    <View style={{ gap: 12, marginBottom: 16 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text variant="section" level={2}>
          {NOTICE_TEXT.heading}
        </Text>
        <Badge label={String(loaded.notices.length)} tone="accent" />
      </View>
      {loaded.notices.map((notice) => {
        const words = noticeWords(notice, loaded.names, loaded.timeZone, loaded.viewable);
        const spendingBudget = seeSpendingBudget(notice, loaded.viewable);
        return (
          <View key={notice.id} style={{ gap: 8 }}>
            <Banner tone="notice" title={words.title} message={words.body} />
            {failed?.id === notice.id ? <Banner tone="error" title={failed.message} /> : null}
            {spendingBudget ? (
              <Button
                label={NOTICE_TEXT.seeSpending}
                variant="secondary"
                onPress={() => router.push(transactionsHref(spendingBudget))}
              />
            ) : null}
            <Button
              label={NOTICE_TEXT.gotIt}
              variant="secondary"
              disabled={busy !== null}
              onPress={() => void press(notice.id)}
            />
          </View>
        );
      })}
    </View>
  );
}
