import type { Metadata } from 'next';
import { STORE_LINKS } from '@ohh/shared';
import { stripeTestMode } from '../lib/payments';
import { HomeContent } from './home-content';

// S4.1 marketing home page (DIP-S4.1). The content lives in home-content.tsx so its tests can pass
// store addresses in; this page uses the shared store links (empty until the listings exist).
export const metadata: Metadata = {
  title: 'Steward · A family budget app',
  description:
    'Every budget in your home in one calm place. Parents keep their own budgets, and kids get their own too.',
};

export default function HomePage() {
  return <HomeContent storeLinks={STORE_LINKS} stripeTest={stripeTestMode()} />;
}
