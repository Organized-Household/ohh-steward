import { Banner, Button, Card, HeaderBlock, Text } from '@ohh/shared/ui';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Redirect, useRouter } from 'expo-router';
import { useMemo, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Chip } from '../../components/Chip';
import { ShellPage } from '../../components/ShellPage';
import { useShell } from '../../components/ShellProvider';
import { budgetLabel } from '../../lib/home';
import {
  HOUSEHOLD_PATH,
  HOUSEHOLD_TEXT,
  leftOutNote,
  loadHouseholdScreen,
  loadMonth,
  nothingToShow,
  stepMonth,
  totalsCards,
  type HouseholdScreen,
  type HouseholdTotalsClient,
} from '../../lib/household-totals';
import { DO_OVER_PATH, DO_OVER_TEXT } from '../../lib/do-over';
import { hiddenForPlan } from '../../lib/menu';
import { formatMoney } from '../../lib/money';
import { periodLabel } from '../../lib/periods';
import { useAuth } from '../../lib/session';
import { usePageData } from '../../lib/use-page-data';
import { LoadProblem } from '../../components/LoadProblem';

// Household totals (S6.6 AC1–AC3; DIP-S6.6 B-1 a, B-2 a, D-3). Every budget a parent may view, added
// up by category for a month, with chips to show one budget, and a note naming the budgets left out.
// A child or other adult who reaches this page sees the refusal; the phone asks for no figures then.
// The database is the real gate: household_totals() refuses anyone but a parent.
const ROW = { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' } as const;

function asClient(client: SupabaseClient): HouseholdTotalsClient {
  return client as unknown as HouseholdTotalsClient;
}

export default function Household() {
  const { config, client: supabase, state } = useAuth();
  const { data: shell } = useShell();
  const router = useRouter();
  const client = useMemo(() => (supabase ? asClient(supabase) : null), [supabase]);
  const [filterId, setFilterId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  // The month shown, for the read when the page comes back into view (stepping months reads on its own).
  const monthRef = useRef<string | null>(null);
  // STEW-156: the last read shows at once; it reads again quietly each time the page comes into view
  // (NFR-5), for the month shown.
  const {
    data: screen,
    reload: load,
    show,
  } = usePageData<HouseholdScreen>(
    'household',
    async () => (client ? loadHouseholdScreen(client, monthRef.current) : null),
    state.status === 'signed-in',
  );
  monthRef.current = screen?.status === 'ok' ? screen.month : null;

  if (!config.ok || !client) return <Redirect href="/" />;
  if (state.status === 'signed-out') return <Redirect href="/sign-in" />;
  // DIP-STEW-143 D-4: an Individual plan has no Household totals; a direct route lands on My budget.
  if (hiddenForPlan(HOUSEHOLD_PATH, shell.plan)) return <Redirect href="/home" />;
  if (state.status === 'loading' || screen === null) return <ShellPage title={HOUSEHOLD_TEXT.title} back="/home" state="loading" />;

  if (screen.status === 'not-parent') {
    return (
      <ShellPage title={HOUSEHOLD_TEXT.title} back="/home" onRefresh={load}>
        <Text tone="mid">{HOUSEHOLD_TEXT.parentsOnly}</Text>
      </ShellPage>
    );
  }

  if (screen.status === 'error') {
    return (
      <ShellPage title={HOUSEHOLD_TEXT.title} back="/home" onRefresh={load}>
        <LoadProblem fallback={HOUSEHOLD_TEXT.loadFailed} onTryAgain={() => load()} />
      </ShellPage>
    );
  }

  const shown = screen;
  const filter = shown.budgets.some((b) => b.id === filterId) ? filterId : null;
  const cards = totalsCards(shown.rows, shown.budgets, shown.categories, filter, shown.incomeIds);
  const note = leftOutNote(shown.leftOut);
  const older = stepMonth(shown.months, shown.month, -1);
  const newer = stepMonth(shown.months, shown.month, 1);

  async function choose(next: string | null) {
    if (!client || !next || busy) return;
    setBusy(true);
    setFailed(false);
    const rows = await loadMonth(client, next);
    if (rows) show({ ...shown, month: next, rows });
    else setFailed(true);
    setBusy(false);
  }

  // B-2 a: tap a budget to show it alone; tap it again, or All, to show every budget.
  const pick = (id: string | null) => setFilterId((current) => (id === null || current === id ? null : id));

  return (
    <ShellPage title={HOUSEHOLD_TEXT.title} back="/home" onRefresh={load}>
      <Text tone="mid">{HOUSEHOLD_TEXT.subtitle}</Text>
      <View style={{ ...ROW, justifyContent: 'space-between' }}>
        <Arrow glyph="‹" label={HOUSEHOLD_TEXT.previous} disabled={!older || busy} onPress={() => void choose(older)} />
        <Text variant="section" level={2}>
          {periodLabel(shown.month)}
        </Text>
        <Arrow glyph="›" label={HOUSEHOLD_TEXT.next} disabled={!newer || busy} onPress={() => void choose(newer)} />
      </View>
      {shown.budgets.length > 1 ? (
        <View style={ROW}>
          <Chip label={HOUSEHOLD_TEXT.all} selected={filter === null} onPress={() => pick(null)} />
          {shown.budgets.map((b) => (
            <Chip
              key={b.id}
              label={budgetLabel(b)}
              accessibilityLabel={`${HOUSEHOLD_TEXT.chooseBudget}, ${budgetLabel(b)}`}
              selected={filter === b.id}
              onPress={() => pick(b.id)}
            />
          ))}
        </View>
      ) : null}
      {failed ? <Banner tone="error" title={HOUSEHOLD_TEXT.loadFailed} /> : null}
      {nothingToShow(cards) ? (
        <Text tone="mid">{HOUSEHOLD_TEXT.empty}</Text>
      ) : (
        cards.map((card) => {
          const money = (amount: number) => formatMoney(amount, card.currency);
          return (
            <View key={card.currency} style={{ gap: 16 }}>
              <HeaderBlock>
                <Text variant="small" tone="soft">
                  {HOUSEHOLD_TEXT.spentSoFar(card.budgetCount)}
                </Text>
                <Text variant="hero" tone="onDark" level={1}>
                  {money(card.spent)}
                </Text>
                <Text variant="small" tone="soft">
                  {HOUSEHOLD_TEXT.ofPlanned(money(card.planned))}
                </Text>
              </HeaderBlock>
              <Card>
                <Text variant="section" level={2}>
                  {HOUSEHOLD_TEXT.byCategory}
                </Text>
                {card.rows.map((row) => (
                  <View key={row.key} style={{ ...ROW, justifyContent: 'space-between' }}>
                    <View style={{ flexShrink: 1, gap: 2 }}>
                      <Text>{row.name}</Text>
                      <Text variant="small" tone="mid">
                        {HOUSEHOLD_TEXT.from(row.from)}
                      </Text>
                    </View>
                    <Text>{money(row.spent)}</Text>
                  </View>
                ))}
              </Card>
            </View>
          );
        })
      )}
      {note ? (
        <Text variant="small" tone="mid">
          {note}
        </Text>
      ) : null}
      {/* STEW-201 B-2 (a): the household do-over starts here, for the account owner only. */}
      {shell.me?.isOwner ? (
        <View style={{ flexDirection: 'row' }}>
          <Button label={DO_OVER_TEXT.open} variant="secondary" onPress={() => router.push(DO_OVER_PATH)} />
        </View>
      ) : null}
    </ShellPage>
  );
}

function Arrow({ glyph, label, disabled, onPress }: { glyph: string; label: string; disabled: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.4 : 1 }}
    >
      <Text variant="title">{glyph}</Text>
    </Pressable>
  );
}
