// An empty state that could be hiding a dropped connection or a refused session (DIP-STEW-139 D-5).
// It checks first, and shows the empty text only when the check reached the server with a good session;
// otherwise it shows the "couldn't load" panel with what the check found.
import { Text } from '@ohh/shared/ui';
import { useEffect, useState } from 'react';
import { checkConnection, type CheckKind } from '../lib/connection';
import { useAuth } from '../lib/session';
import { LoadProblem } from './LoadProblem';

export function CheckedEmpty({ text, fallback, onTryAgain }: { text: string; fallback: string; onTryAgain: () => unknown }) {
  const { client } = useAuth();
  const [kind, setKind] = useState<CheckKind | null>(null);

  useEffect(() => {
    if (!client) return;
    let active = true;
    void checkConnection(client.auth).then((result) => {
      if (active) setKind(result);
    });
    return () => {
      active = false;
    };
  }, [client]);

  if (kind === null) return <Text tone="mid">…</Text>;
  if (kind === 'reached') return <Text tone="mid">{text}</Text>;
  return <LoadProblem fallback={fallback} onTryAgain={onTryAgain} known={kind} />;
}
