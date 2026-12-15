import { fonts } from '@ohh/shared';
import Link from 'next/link';
import type { CSSProperties } from 'react';
import styles from './privacy.module.css';

// STEW-154: the public privacy policy for the testing period (TestFlight external testing needs a
// privacy policy link). Written from what the code does today: the migrations under
// supabase/migrations, the web routes in apps/web/lib and the phone code in apps/mobile/lib.
// No sign-in, forms or budget data on this page. When the product changes what it keeps, change
// this page in the same PR.

/** The owner's contact address for privacy questions (his word, Dec 15). */
export const PRIVACY_CONTACT_EMAIL = 'jwpunzalan@gmail.com';

export const PRIVACY_UPDATED = 'December 15, 2026';

export interface PrivacySection {
  title: string;
  paragraphs?: readonly string[];
  points?: readonly string[];
}

export const PRIVACY_INTRO = [
  'Steward is a family budget app by Organized Household. This policy explains what the testing version of Steward keeps about you and your family, why, and how to delete it.',
  'This is the policy for the testing period only. A lawyer is still reviewing how Steward handles children’s information, so this policy may change before Steward is in the app stores. We will update this page when it does.',
] as const;

export const PRIVACY_SECTIONS: readonly PrivacySection[] = [
  {
    title: 'Our aim: as little personal information as we can',
    paragraphs: [
      'Steward is built to work without personal details beyond what a budget needs. It has no ads and no tracking or analytics tools, and we never sell or share your information for advertising.',
    ],
  },
  {
    title: 'What Steward keeps',
    points: [
      'The account owner: first and last name, email address, the plan chosen at sign-up and the household’s time zone. Your password is handled by our sign-in service and is not kept in Steward’s own tables.',
      'A record that the account owner confirmed they are 18 or older: which wording they agreed to and when. No birth date is kept for adults.',
      'Other adults: the name a parent enters and a username. A parent makes their login with a temporary password, which the adult replaces the first time they sign in. An email address is kept only when a parent invites someone by email.',
      'Children: the name a parent enters, a username and a PIN for signing in, and their birth month and year, never the day. The month and year are used only to know when a child turns 18. Children don’t need an email address. If a parent chooses to invite a child by email instead, that email is kept for signing in.',
      'Your budget information: budgets, categories, accounts and savings goals, and each entry’s amount, date, description and store name, plus allowances, daily spending limits and purchase requests with their answers.',
      'Household settings: the household name, colour choices and who may see whose budget.',
      'A history of changes, such as who changed a budget or a person’s access, so parents can see what happened. It is kept while the household exists.',
      'To protect sign-ins: a count of wrong sign-in tries, so repeated guessing is paused. Two-step sign-in with an authenticator app is optional.',
    ],
  },
  {
    title: 'What Steward does not collect',
    paragraphs: [
      'No full birth dates, home addresses, phone numbers, bank account or card numbers, location, contacts or photos. Steward does not connect to your bank.',
    ],
  },
  {
    title: 'Importing a file',
    paragraphs: [
      'A parent can import entries from a spreadsheet file (CSV). The phone reads the file, then deletes its copy. Only the rows go to Steward, where they wait for a parent to review and approve them.',
    ],
  },
  {
    title: 'Notifications',
    paragraphs: [
      'Steward’s reminders and alerts are created on your phone. The app never asks for a push token, and no notification is sent to you from our servers.',
    ],
  },
  {
    title: 'Who can see what',
    points: [
      'Children see only their own budget.',
      'Parents always see their children’s budgets, and can view and fix a child’s entries until the child turns 18. After that, parents can only view them.',
      'The account owner decides whether parents can see each other’s budgets, and the other parent is told when that changes.',
      'People outside your household can’t see your household’s information.',
    ],
  },
  {
    title: 'Where your information is kept, and who helps us',
    points: [
      'Supabase stores Steward’s data and runs sign-in. During testing, the data is kept in the United States (Oregon). Supabase also sends sign-up and password emails.',
      'Vercel runs this website, in the United States.',
      'Resend delivers invite emails when a parent sends an invite by email.',
      'Expo delivers app updates to the Steward app on your phone.',
      'Apple delivers the test app through TestFlight, under Apple’s own privacy policy.',
      'Google delivers the test app on Android through Google Play testing, under Google’s own privacy policy.',
    ],
  },
  {
    title: 'Payments',
    paragraphs: ['The testing version of Steward takes no payments and keeps no payment details.'],
  },
  {
    title: 'Deleting your information',
    points: [
      'In the app, open Settings and choose Delete account. Your account, your personal budget and everything in it are deleted for good. The account owner first chooses another parent to become the owner.',
      'Entries you added to another person’s budget or the household budget stay, without your name. The history of changes stays while the household exists.',
      'A parent can remove a person on the People page, and then delete them for good.',
      'Deleting the whole household, or the account of the only parent, is not in the app yet. Email us and we will delete it for you.',
    ],
  },
  {
    title: 'Children',
    paragraphs: [
      'Steward is made for families, and children use it under a parent’s account. A parent creates each child’s login and decides what goes into the child’s budget. If you are a parent and want your child’s information changed or deleted, a parent in your household can do it in the app, or you can email us.',
    ],
  },
] as const;

export function PrivacyContent() {
  const style = {
    '--privacy-font-display': fonts.display.webStack,
  } as CSSProperties;
  return (
    <div className={styles.page} style={style}>
      <main className={styles.wrap}>
        <Link href="/" className={styles.brand}>
          Steward
        </Link>
        <h1 className={styles.title}>Privacy policy</h1>
        <p className={styles.badge}>Testing version · Last updated {PRIVACY_UPDATED}</p>
        {PRIVACY_INTRO.map((text) => (
          <p className={styles.text} key={text}>
            {text}
          </p>
        ))}
        {PRIVACY_SECTIONS.map((section) => (
          <section key={section.title} className={styles.section}>
            <h2 className={styles.heading}>{section.title}</h2>
            {section.paragraphs?.map((text) => (
              <p className={styles.text} key={text}>
                {text}
              </p>
            ))}
            {section.points ? (
              <ul className={styles.list}>
                {section.points.map((text) => (
                  <li key={text}>{text}</li>
                ))}
              </ul>
            ) : null}
          </section>
        ))}
        <section className={styles.section}>
          <h2 className={styles.heading}>Contact us</h2>
          <p className={styles.text}>
            Questions about privacy, or a request to see or delete your information: {PRIVACY_CONTACT_EMAIL}
          </p>
        </section>
      </main>
    </div>
  );
}
