import { Button, Card, Text } from '@ohh/shared/ui';
import { Redirect } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { LoadProblem } from '../../components/LoadProblem';
import { ShellPage } from '../../components/ShellPage';
import { asHistoryClient, HISTORY_TEXT, loadHistory, loadOlder, type HistoryState } from '../../lib/history';
import { useAuth } from '../../lib/session';

// History (S11.2 / STEW-118; DIP-STEW-118; pattern: Goal history). A parent reads who changed what,
// newest first. Read-only: the cards have no actions and nothing here writes (AC3, D-5). The
// database decides which rows a parent may read; a child or other adult is told the page is for
// parents and no rows are read (AC2, D-2).
export default function History() {
  const { config, client: supabase, state } = useAuth();
  const client = useMemo(() => (supabase ? asHistoryClient(supabase) : null), [supabase]);
  const [page, setPage] = useState<HistoryState | null>(null);
  const [older, setOlder] = useState<'idle' | 'loading' | 'failed'>('idle');

  const load = useCallback(async () => {
    if (!client) return;
    setOlder('idle');
    setPage(await loadHistory(client));
  }, [client]);

  useEffect(() => {
    if (state.status !== 'signed-in') return;
    void load();
  }, [load, state.status]);

  if (!config.ok || !client) return <Redirect href="/" />;
  if (state.status === 'signed-out') return <Redirect href="/sign-in" />;
  if (state.status === 'loading' || page === null) return <ShellPage title={HISTORY_TEXT.title} back="/home" state="loading" />;

  if (page.status !== 'ok') {
    return (
      <ShellPage title={HISTORY_TEXT.title} back="/home" onRefresh={load}>
        {page.status === 'not-parent' ? <Text>{HISTORY_TEXT.parentsOnly}</Text> : null}
        {page.status === 'error' ? <LoadProblem fallback={HISTORY_TEXT.loadFailed} onTryAgain={() => load()} /> : null}
      </ShellPage>
    );
  }

  const ok = page;
  const showOlder = async () => {
    setOlder('loading');
    const next = await loadOlder(client, ok.lines, ok.names, ok.timeZone);
    if (!next) {
      setOlder('failed');
      return;
    }
    setOlder('idle');
    setPage({ ...ok, lines: next.lines, more: next.more });
  };

  return (
    <ShellPage title={HISTORY_TEXT.title} back="/home" onRefresh={load}>
      <Text tone="mid">{HISTORY_TEXT.intro}</Text>
      {ok.lines.length === 0 ? <Text>{HISTORY_TEXT.none}</Text> : null}
      <View style={{ gap: 8 }}>
        {ok.lines.map((line) => (
          <Card key={line.id}>
            <View style={{ gap: 2 }}>
              <Text variant="label">{line.what}</Text>
              <Text variant="small" tone="mid">
                {`${line.who} · ${line.when}`}
              </Text>
            </View>
          </Card>
        ))}
      </View>
      {older === 'failed' ? <Text tone="mid">{HISTORY_TEXT.olderFailed}</Text> : null}
      {ok.more ? (
        <Button
          label={older === 'loading' ? HISTORY_TEXT.loadingOlder : HISTORY_TEXT.showOlder}
          variant="secondary"
          disabled={older === 'loading'}
          onPress={() => void showOlder()}
        />
      ) : null}
    </ShellPage>
  );
}
