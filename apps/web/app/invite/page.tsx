import type { Metadata } from 'next';
import { STORE_LINKS } from '@ohh/shared';
import { webConfig } from '../../lib/env';
import { InviteContent } from './InviteContent';

export const metadata: Metadata = { title: 'Join your household · Steward', robots: { index: false, follow: false } };
// Read the settings on each request, on the server, where VERCEL_ENV is set.
export const dynamic = 'force-dynamic';

// S5.1 accept page (DIP-S5.1 D-2, R-3, R-6). The token is after # and never reaches the server's logs.
export default function InvitePage() {
  let config: ReturnType<typeof webConfig> | null = null;
  try {
    config = webConfig();
  } catch {
    config = null;
  }
  return (
    <main>
      <h1>Join your household on Steward</h1>
      {config ? (
        <InviteContent supabaseUrl={config.supabaseUrl} publishableKey={config.publishableKey} storeLinks={STORE_LINKS} />
      ) : (
        <p>This site is not configured.</p>
      )}
    </main>
  );
}
