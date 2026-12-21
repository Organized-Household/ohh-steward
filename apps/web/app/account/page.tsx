import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { webConfig } from '../../lib/env';
import { FREE_TEST } from '../home-content';
import { AccountContent } from './AccountContent';

export const metadata: Metadata = { title: 'Manage your subscription · OHh Steward', robots: { index: false, follow: false } };
// Read the settings on each request, on the server.
export const dynamic = 'force-dynamic';

// STEW-89 (S4.5): the account owner signs in to update payment or cancel. The page doesn't exist
// while the free test is on, so the public sees nothing of payments.
export default function AccountPage() {
  if (FREE_TEST) notFound();
  let config: ReturnType<typeof webConfig> | null = null;
  try {
    config = webConfig();
  } catch {
    config = null;
  }
  if (!config) {
    return (
      <main>
        <p>This site is not configured.</p>
      </main>
    );
  }
  return <AccountContent supabaseUrl={config.supabaseUrl} publishableKey={config.publishableKey} />;
}
