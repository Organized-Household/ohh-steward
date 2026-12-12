import type { Metadata } from 'next';
import { webConfig } from '../../lib/env';
import { ResetPasswordForm } from './ResetPasswordForm';

export const metadata: Metadata = { title: 'Reset your password · OHh Steward', robots: { index: false, follow: false } };
// Read the settings on each request, on the server, where VERCEL_ENV is set.
export const dynamic = 'force-dynamic';

export default function ResetPasswordPage() {
  let config: ReturnType<typeof webConfig> | null = null;
  try {
    config = webConfig();
  } catch {
    config = null;
  }
  return (
    <main>
      <h1>Reset your password</h1>
      {config ? (
        <ResetPasswordForm supabaseUrl={config.supabaseUrl} publishableKey={config.publishableKey} />
      ) : (
        <p>This site is not configured.</p>
      )}
    </main>
  );
}
