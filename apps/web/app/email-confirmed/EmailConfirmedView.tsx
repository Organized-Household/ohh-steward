'use client';

import { useSyncExternalStore } from 'react';
import type { StoreLinks } from '@ohh/shared';
import { StoreButton } from '../home-content';
import homeStyles from '../home.module.css';
import styles from '../register/register.module.css';
import { EMAIL_CONFIRMED_TEXT, readAndClear, type ConfirmOutcome } from '../../lib/email-confirmed';

// STEW-196 D-2: the address is read and cleared once, on the first client read, before the page
// paints; only the outcome is kept. The server (and hydration) shows "One moment…".
let clientOutcome: ConfirmOutcome | null = null;
function readOnce(): ConfirmOutcome {
  if (clientOutcome === null) {
    clientOutcome = readAndClear(window.location, (path) => window.history.replaceState(window.history.state, '', path));
  }
  return clientOutcome;
}
const noSubscription = () => () => {};
const serverOutcome = (): ConfirmOutcome => 'checking';

export function EmailConfirmedView({ storeLinks }: { storeLinks: StoreLinks }) {
  const outcome = useSyncExternalStore(noSubscription, readOnce, serverOutcome);

  if (outcome === 'checking') {
    return <p className={styles.doneLead}>{EMAIL_CONFIRMED_TEXT.checking}</p>;
  }
  const confirmed = outcome === 'confirmed';
  return (
    <section className={styles.done} aria-labelledby="email-confirmed-title">
      <h1 id="email-confirmed-title" className={`${styles.display} ${styles.title}`}>
        {confirmed ? EMAIL_CONFIRMED_TEXT.confirmedTitle : EMAIL_CONFIRMED_TEXT.expiredTitle}
      </h1>
      <p className={styles.doneLead}>{confirmed ? EMAIL_CONFIRMED_TEXT.confirmedLead : EMAIL_CONFIRMED_TEXT.expiredLead}</p>
      <div className={homeStyles.stores}>
        <StoreButton small="Get it on" name="Google Play" address={storeLinks.googlePlay} />
        <StoreButton small="Download on the" name="App Store" address={storeLinks.appStore} />
      </div>
    </section>
  );
}
