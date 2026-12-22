// STEW-189: the family's currency at the top of first setup (DIP-STEW-189 D-6). Shown only to the
// owner and only while the database says it can still change (no money yet); hidden for everyone
// else and whenever it can't be read. The phone's own region is offered once, never applied by itself.
import { Button, Card, Input, Text } from '@ohh/shared/ui';
import type { SupabaseClient } from '@supabase/supabase-js';
import { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import {
  CURRENCY_TEXT,
  currencyChoices,
  loadCurrencyState,
  optionFor,
  phoneSuggestion,
  setHouseholdCurrency,
  type CurrencyClient,
  type CurrencyState,
} from '../lib/currency';

const ROW = { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' } as const;

export function CurrencyCard({
  supabase,
  onMessage,
  onChanged,
  disabled = false,
  refreshKey,
}: {
  supabase: SupabaseClient;
  onMessage: (message: { ok: boolean; text: string }) => void;
  /** Reads the setup screen again after a change, so amounts show the new currency. */
  onChanged: () => Promise<void>;
  disabled?: boolean;
  /** Changes when the setup screen is read again (an account added), so the card reads again and hides once money is in. */
  refreshKey?: unknown;
}) {
  const client = useMemo(() => supabase as unknown as CurrencyClient, [supabase]);
  const [state, setState] = useState<CurrencyState | null>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);

  async function load() {
    setState(await loadCurrencyState(client));
  }

  useEffect(() => {
    let active = true;
    void loadCurrencyState(client).then((next) => {
      if (active) setState(next);
    });
    return () => {
      active = false;
    };
  }, [client, refreshKey]);

  if (!state || !state.canChange) return null;

  const current = optionFor(state.options, state.currency);
  const suggestion = phoneSuggestion(state);
  const choices = currencyChoices(state.options, query);

  async function choose(code: string) {
    if (busy || code === state?.currency) {
      setOpen(false);
      return;
    }
    setBusy(true);
    const result = await setHouseholdCurrency(client, code);
    if (result.ok || result.reload) {
      setOpen(false);
      setQuery('');
      await load();
      if (result.ok) await onChanged();
    }
    onMessage({ ok: result.ok, text: result.message });
    setBusy(false);
  }

  const locked = busy || disabled;

  return (
    <Card>
      <View style={{ gap: 12 }}>
        <View style={{ ...ROW, justifyContent: 'space-between' }}>
          <Text variant="lead">{CURRENCY_TEXT.title}</Text>
          <Text>{CURRENCY_TEXT.current(current)}</Text>
        </View>
        <Text tone="mid">{CURRENCY_TEXT.help}</Text>
        {suggestion ? (
          <View style={{ gap: 8 }}>
            <Text>{CURRENCY_TEXT.suggest(suggestion)}</Text>
            <View style={ROW}>
              <Button label={CURRENCY_TEXT.use(suggestion.code)} onPress={() => void choose(suggestion.code)} disabled={locked} />
            </View>
          </View>
        ) : null}
        {open ? (
          <View style={{ gap: 8 }}>
            <Input
              id="currency-search"
              label={CURRENCY_TEXT.searchLabel}
              hint={CURRENCY_TEXT.searchHint}
              value={query}
              onChangeText={setQuery}
              autoCorrect={false}
            />
            {choices.map((option) => (
              <Button
                key={option.code}
                label={CURRENCY_TEXT.current(option)}
                variant={option.code === state.currency ? 'primary' : 'secondary'}
                onPress={() => void choose(option.code)}
                disabled={locked}
              />
            ))}
            {query.trim() !== '' && choices.length <= 3 ? <Text tone="mid">{CURRENCY_TEXT.noMatch}</Text> : null}
            <Button label={CURRENCY_TEXT.close} variant="secondary" onPress={() => setOpen(false)} disabled={busy} />
          </View>
        ) : (
          <View style={ROW}>
            <Button label={CURRENCY_TEXT.change} variant="secondary" onPress={() => setOpen(true)} disabled={locked} />
          </View>
        )}
      </View>
    </Card>
  );
}
