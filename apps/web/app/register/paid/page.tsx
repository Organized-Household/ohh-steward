import type { Metadata } from 'next';
import type { CSSProperties } from 'react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { STORE_LINKS, fonts } from '@ohh/shared';
import { FREE_TEST, StoreButton } from '../../home-content';
import { BrandEmblem } from '../../brand-emblem';
import homeStyles from '../../home.module.css';
import styles from '../register.module.css';
import { paidPageState, type PaidPageState } from '../../../lib/checkout';
import { CHECKOUT_TEXT } from '../../../lib/checkout-client';
import { checkoutSetup } from '../../../lib/checkout-stripe';

// STEW-87 D-5 (AC2, AC3): where Stripe sends the owner back after paying. It reads the Checkout
// Session to say whether payment finished; it never changes the household (the webhook does, S4.4).
// While the free test is on (dev and the public site), this page doesn't exist.

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Steward', robots: { index: false, follow: false } };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const TITLES: Record<PaidPageState, { title: string; lead: string }> = {
  paid: { title: CHECKOUT_TEXT.paidTitle, lead: CHECKOUT_TEXT.paidLead },
  not_finished: { title: CHECKOUT_TEXT.notFinishedTitle, lead: CHECKOUT_TEXT.notFinishedLead },
  unavailable: { title: CHECKOUT_TEXT.unavailableTitle, lead: CHECKOUT_TEXT.unavailableLead },
};

export default async function PaidPage({ searchParams }: { searchParams: SearchParams }) {
  if (FREE_TEST) notFound();
  const params = await searchParams;
  const sessionId = typeof params.session_id === 'string' ? params.session_id : undefined;
  const setup = checkoutSetup();
  const state = await paidPageState(setup?.deps ?? null, sessionId);
  const text = TITLES[state];
  const fontVariables = {
    '--register-font-display': fonts.display.webStack,
    '--register-font-body': fonts.body.webStack,
  } as CSSProperties;

  return (
    <div className={styles.page} style={fontVariables}>
      <header className={styles.wrap}>
        <nav className={styles.nav} aria-label="Main">
          <Link href="/" className={styles.brand} aria-label="Steward home">
            <BrandEmblem className={styles.mark} />
            <span className={`${styles.display} ${styles.brandName}`}>Steward</span>
          </Link>
        </nav>
      </header>
      <main className={styles.wrap}>
        <section className={styles.done} aria-labelledby="paid-title">
          <h1 id="paid-title" className={`${styles.display} ${styles.title}`}>
            {text.title}
          </h1>
          <p className={styles.doneLead}>{text.lead}</p>
          {state === 'paid' ? (
            <div className={homeStyles.stores}>
              <StoreButton small="Get it on" name="Google Play" address={STORE_LINKS.googlePlay} />
              <StoreButton small="Download on the" name="App Store" address={STORE_LINKS.appStore} />
            </div>
          ) : (
            <Link className={styles.link} href="/register?payment=cancelled">
              {CHECKOUT_TEXT.tryAgain}
            </Link>
          )}
        </section>
      </main>
    </div>
  );
}
