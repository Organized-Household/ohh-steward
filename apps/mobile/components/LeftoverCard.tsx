// Leftover to savings card on My budget (STEW-120; DIP-STEW-120 D-2, D-3, D-7, D-9 5). Shows when the
// month that ended most recently had money left, it hasn't been moved, the person can edit the
// budget, and there is a main spending account and somewhere to save. Move calls move_leftover(),
// which checks everything again; Not now hides the card on this phone for that month. After a move
// the card says what moved until the page is left.
import { Banner, Button, Card, Input, Text } from '@ohh/shared/ui';
import type { SupabaseClient } from '@supabase/supabase-js';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import type { Budget } from '../lib/accounts';
import { todayIn } from '../lib/home';
import {
  asMoveClient,
  hideHere,
  isHiddenHere,
  LEFTOVER_TEXT,
  loadOffer,
  moveLeftover,
  type LeftoverOffer,
} from '../lib/leftover';
import { formatMoney } from '../lib/money';
import { asPeriodsClient, type CategoryRef, type Period } from '../lib/periods';
import { leftoverStorage } from '../lib/supabase';
import { Chip } from './Chip';

const ROW = { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' } as const;

export function LeftoverCard({
  supabase,
  budget,
  periods,
  categories,
  timeZone,
}: {
  supabase: SupabaseClient;
  budget: Budget;
  periods: readonly Period[];
  categories: readonly CategoryRef[];
  timeZone: string | null;
}) {
  const client = useMemo(() => asPeriodsClient(supabase), [supabase]);
  const mover = useMemo(() => asMoveClient(supabase), [supabase]);
  const storage = useMemo(() => leftoverStorage(), []);
  const [offer, setOffer] = useState<LeftoverOffer | null>(null);
  const [toId, setToId] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const periodKey = periods.map((p) => p.id).join(',');

  // STEW-156: a quiet reload of Home reads the offer again without hiding the card first, and keeps the
  // choice and amount being typed while the offer is the same one (same month, same amount).
  const offerKey = useRef<string | null>(null);
  // Another budget: its offer is read from scratch, so the last budget's card goes at once.
  useEffect(() => {
    offerKey.current = null;
    setOffer(null);
  }, [budget.id]);
  useEffect(() => {
    let live = true;
    void (async () => {
      const found = await loadOffer(client, budget, periods, categories, todayIn(timeZone));
      const hidden = found ? await isHiddenHere(storage, found.period.id) : true;
      if (!live) return;
      if (!found || hidden) {
        offerKey.current = null;
        setOffer(null);
        return;
      }
      setOffer(found);
      const key = `${budget.id}:${found.period.id}:${found.amount}`;
      if (offerKey.current === key) return;
      offerKey.current = key;
      setToId(found.choices[0]?.id ?? null);
      setAmount(found.start.toFixed(2));
      setError(null);
    })();
    return () => {
      live = false;
    };
    // periodKey stands for periods; categories and the budget's fields are what the offer reads.
  }, [client, storage, budget.id, budget.canEdit, budget.archivedAt, budget.currency, periodKey, categories, timeZone]);

  // "Moved …" stays until the page is left (D-3), and goes with a budget change.
  useFocusEffect(useCallback(() => () => setDone(null), []));
  useEffect(() => setDone(null), [budget.id]);

  if (done) return <Banner tone="notice" title={done} />;
  if (!offer) return null;
  const shown = offer;

  async function move() {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await moveLeftover(mover, shown, toId, amount);
    setBusy(false);
    if (result.ok) {
      offerKey.current = null;
      setOffer(null);
      setDone(result.message);
    } else setError(result.message);
  }

  async function notNow() {
    offerKey.current = null;
    setOffer(null);
    await hideHere(storage, shown.period.id);
  }

  return (
    <Card>
      <View style={{ gap: 12 }}>
        <Text variant="section" level={2}>
          {LEFTOVER_TEXT.title(formatMoney(shown.amount, shown.currency))}
        </Text>
        <Text tone="mid">{LEFTOVER_TEXT.line}</Text>
        <Text variant="label">{LEFTOVER_TEXT.to}</Text>
        <View style={ROW}>
          {shown.choices.map((c) => (
            <Chip key={c.id} label={c.name} selected={toId === c.id} onPress={() => setToId(c.id)} />
          ))}
        </View>
        <Input
          id="leftover-amount"
          label={LEFTOVER_TEXT.amountLabel(shown.currency)}
          keyboard="decimal-pad"
          maxLength={12}
          value={amount}
          error={error ?? undefined}
          onChangeText={(text) => {
            setAmount(text);
            setError(null);
          }}
        />
        <View style={ROW}>
          <Button label={busy ? LEFTOVER_TEXT.moving : LEFTOVER_TEXT.move} disabled={busy} onPress={() => void move()} />
          <Button label={LEFTOVER_TEXT.notNow} variant="secondary" disabled={busy} onPress={() => void notNow()} />
        </View>
      </View>
    </Card>
  );
}
