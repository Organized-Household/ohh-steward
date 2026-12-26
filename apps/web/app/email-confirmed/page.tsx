import type { Metadata } from 'next';
import type { CSSProperties } from 'react';
import Link from 'next/link';
import { STORE_LINKS, fonts } from '@ohh/shared';
import { BrandEmblem } from '../brand-emblem';
import styles from '../register/register.module.css';
import { EmailConfirmedView } from './EmailConfirmedView';

// STEW-196 (DIP-STEW-196 D-2): where the sign-up confirm link lands. No Supabase client and no
// third-party script on this page; the client view clears the address before anything else.
export const metadata: Metadata = { title: 'Email confirmed · OHh Steward', robots: { index: false, follow: false } };

export default function EmailConfirmedPage() {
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
        <EmailConfirmedView storeLinks={STORE_LINKS} />
      </main>
    </div>
  );
}
