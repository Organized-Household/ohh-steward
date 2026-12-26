'use client';

import type { CSSProperties, FormEvent } from 'react';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  BILLING_PERIODS,
  PLAN_IDS,
  PLANS,
  fonts,
  periodPrice,
  type BillingPeriod,
  type PlanId,
  type StoreLinks,
  AUTH_MESSAGES,
} from '@ohh/shared';
import { Input } from '@ohh/shared/ui';
import { FreeTestBanner, StoreButton } from '../home-content';
import { BrandEmblem } from '../brand-emblem';
import homeStyles from '../home.module.css';
import {
  REGISTER_MESSAGES,
  ageStatementFor,
  browserCurrency,
  browserTimeZone,
  checkExistingRegisterForm,
  checkRegisterForm,
  sendRegistration,
  type RegisterField,
} from '../../lib/register-form';
import { CHECKOUT_TAB_KEY, CHECKOUT_TEXT, retryCheckout } from '../../lib/checkout-client';
import { createClient } from '../../lib/supabase-client';
import { EXISTING_TEXT, sendExisting, signInExisting, verifyExistingCode, type ExistingAuth } from '../../lib/register-existing-client';
import styles from './register.module.css';

// S4.2 sign-up page (DIP-S4.2 D-1, D-2, B-5, R-1), from the WebRegister mockup with the owner's plans
// (OC-2, OC-3). Nothing is charged on this page: with the free test the household starts unpaid, and
// with payments on Submit opens Stripe Checkout (STEW-87), which the line under the price says (STEW-195).
// S4.6: the owner ticks the 18+ statement before the button turns on (DIP-S4.6 D-1).

export const REGISTER_TEXT = {
  alreadySignedUp: 'Already signed up? Use the app on your phone.',
  planStep: '1. Choose a plan',
  periodLabel: 'How often to pay',
  aboutStep: '2. About you',
  summaryTitle: 'Your plan',
  tax: 'Tax',
  taxValue: 'Added when you pay',
  beforeTax: 'Before tax',
  noChargeNow: "You won't be charged now. We'll ask you to pay later, before anything is charged.",
  // STEW-195 (DIP-STEW-195 D-2): the line instead of noChargeNow once the free test is off.
  payNext: "You'll pay on the next page, on Stripe's secure checkout. You can cancel anytime on your account page.",
  doneTitle: 'Check your email',
  doneLead: 'Open the link we sent to confirm your address. Then get the app on your phone and sign in with that email.',
  doneExisting: 'Already have an account? Sign in on the app with this email.',
  backHome: 'Back to the home page',
  // The lines that name what is being made follow the plan picked on the page: a Family household,
  // or an Individual account, which is one person and not a household (DIP-STEW-142 D-1, D-2).
  family: {
    title: 'Sign up your household',
    lead: "You'll be the account owner. You can add the rest of the family in the app.",
    nameNote: 'Your household is named after your last name. You can give it a family nickname in the app.',
    submit: 'Create my household',
    submitting: 'Creating your household…',
  },
  individual: {
    title: 'Sign up',
    lead: "You'll be the account owner.",
    nameNote: 'Your account is named after your last name.',
    submit: 'Create my account',
    submitting: 'Creating your account…',
  },
} as const;

export const PLAN_POINTS: Readonly<Record<PlanId, string>> = {
  family: 'Up to 7 people, a budget for each, and a shared household budget',
  individual: 'Just you, with one budget',
};

export const PLAN_INCLUDES: Readonly<Record<PlanId, string>> = {
  family: 'Household of up to 7',
  individual: 'One person, one budget',
};

export const PERIOD_TEXT: Readonly<Record<BillingPeriod, { name: string; unit: string; renews: string }>> = {
  monthly: { name: 'Monthly', unit: '/month', renews: 'Renews every month. Prices in US dollars.' },
  yearly: { name: 'Yearly · 1 month free', unit: '/year', renews: 'Renews every year. Prices in US dollars.' },
};

type Fields = { firstName: string; lastName: string; email: string; password: string };

/** The button works only once the 18+ box is ticked, and not while sending (DIP-S4.6 D-1). */
export function canSubmit(busy: boolean, ageConfirmed: boolean): boolean {
  return ageConfirmed && !busy;
}

export function RegisterDone({
  storeLinks,
  paymentNotStarted = false,
  existing = false,
}: {
  storeLinks: StoreLinks;
  paymentNotStarted?: boolean;
  /** STEW-193: a household made for an existing OHh login; no email to check. */
  existing?: boolean;
}) {
  return (
    <section className={styles.done} aria-labelledby="register-done">
      <div className={styles.doneIcon} aria-hidden="true">
        <svg width="42" height="42" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        </svg>
      </div>
      <h1 id="register-done" className={`${styles.display} ${styles.title}`}>
        {existing ? EXISTING_TEXT.doneTitle : REGISTER_TEXT.doneTitle}
      </h1>
      <p className={styles.doneLead}>{existing ? EXISTING_TEXT.doneLead : REGISTER_TEXT.doneLead}</p>
      {existing ? null : <p className={styles.doneNote}>{REGISTER_TEXT.doneExisting}</p>}
      {paymentNotStarted ? (
        <p className={styles.doneNote} role="alert">
          {CHECKOUT_TEXT.paymentNotStarted}
        </p>
      ) : null}
      <div className={homeStyles.stores}>
        <StoreButton small="Get it on" name="Google Play" address={storeLinks.googlePlay} />
        <StoreButton small="Download on the" name="App Store" address={storeLinks.appStore} />
      </div>
      <Link className={styles.link} href="/">
        {REGISTER_TEXT.backHome}
      </Link>
    </section>
  );
}

/** STEW-87 B-3: back from Stripe without paying. Shown only while the free test is off. */
export function CheckoutCancelled() {
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onTryAgain() {
    setBusy(true);
    setMessage(null);
    const kept = window.sessionStorage.getItem(CHECKOUT_TAB_KEY);
    const outcome = await retryCheckout(kept, (url, init) => fetch(url, init));
    if (outcome.kind === 'pay') {
      window.sessionStorage.setItem(CHECKOUT_TAB_KEY, outcome.sessionId);
      window.location.assign(outcome.url);
      return;
    }
    setBusy(false);
    setMessage(outcome.message);
  }

  return (
    <section className={styles.done} aria-labelledby="checkout-cancelled">
      <h1 id="checkout-cancelled" className={`${styles.display} ${styles.title}`}>
        {CHECKOUT_TEXT.cancelledTitle}
      </h1>
      <p className={styles.doneLead}>{CHECKOUT_TEXT.cancelledLead}</p>
      <button type="button" className={styles.submit} onClick={onTryAgain} disabled={busy}>
        {busy ? CHECKOUT_TEXT.tryingAgain : CHECKOUT_TEXT.tryAgain}
      </button>
      {message ? (
        <p className={styles.doneNote} role="alert">
          {message}
        </p>
      ) : null}
    </section>
  );
}

/** STEW-193: a browser client that keeps no session anywhere (memory only). */
function existingClient(existing: { supabaseUrl: string; publishableKey: string }): SupabaseClient {
  return createClient(existing.supabaseUrl, existing.publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

export function RegisterContent({
  startPlan,
  storeLinks,
  paymentCancelled = false,
  existing,
  stripeTest = false,
  freeTest = true,
}: {
  startPlan: PlanId;
  storeLinks: StoreLinks;
  /** STEW-87 B-3: back from Stripe without paying; the page only sets it while the free test is off. */
  paymentCancelled?: boolean;
  /** STEW-193: "Sign in to start Steward" with an existing OHh login (/register/existing). */
  existing?: { supabaseUrl: string; publishableKey: string };
  /** Stripe runs in test mode (worked out on the server): show the test-card banner. */
  stripeTest?: boolean;
  /** STEW-195: the free test is on (FREE_TEST, read on the server page); off means Stripe Checkout comes next. */
  freeTest?: boolean;
}) {
  const [plan, setPlan] = useState<PlanId>(startPlan);
  const [period, setPeriod] = useState<BillingPeriod>('yearly');
  const [fields, setFields] = useState<Fields>({ firstName: '', lastName: '', email: '', password: '' });
  const [errors, setErrors] = useState<Partial<Record<RegisterField, string>>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [paymentNotStarted, setPaymentNotStarted] = useState(false);
  // STEW-193: the existing login's client (memory only), and its two-step code when it has one.
  const authRef = useRef<SupabaseClient | null>(null);
  const [needCode, setNeedCode] = useState(false);
  const [code, setCode] = useState('');
  // STEW-194: the signed-in login's token, in memory only; dropped on "Not you?" and when the page goes.
  const tokenRef = useRef<string | null>(null);
  const [signedInAs, setSignedInAs] = useState<string | null>(null);
  useEffect(() => {
    if (!existing) return;
    authRef.current = existingClient(existing);
    return () => {
      tokenRef.current = null;
      authRef.current = null;
    };
  }, [existing]);

  const fontVariables = {
    '--register-font-display': fonts.display.webStack,
    '--register-font-body': fonts.body.webStack,
  } as CSSProperties;

  const field = (name: keyof Fields) => (text: string) => setFields((current) => ({ ...current, [name]: text }));

  // STEW-194 D-1: step 1 signs in only. The token stays in memory (tokenRef), never stored.
  async function onSignIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const client = authRef.current;
    if (busy || !client) return;
    setMessage(null);
    setBusy(true);
    const auth = client.auth as unknown as ExistingAuth;
    const step = needCode ? await verifyExistingCode(code, auth) : await signInExisting(fields.email, fields.password, auth);
    setBusy(false);
    if (step.kind === 'code') {
      setNeedCode(true);
    } else if (step.kind === 'message') {
      setMessage(step.message);
    } else {
      tokenRef.current = step.token;
      setSignedInAs(fields.email.trim());
      setFields((current) => ({ ...current, password: '' }));
      setCode('');
      setNeedCode(false);
    }
  }

  // STEW-194 D-2, D-3: "Not you?" and a sign-in that ran out both drop the token and go back to step 1.
  function signInAgain(note: string | null = null) {
    tokenRef.current = null;
    if (existing) authRef.current = existingClient(existing);
    setSignedInAs(null);
    setNeedCode(false);
    setCode('');
    setFields((current) => ({ ...current, password: '' }));
    setMessage(note);
  }

  async function onSubmitExisting() {
    const token = tokenRef.current;
    const check = checkExistingRegisterForm({ ...fields, plan, period, timeZone: browserTimeZone(), currency: browserCurrency(), ageConfirmed });
    if (!check.ok) {
      setErrors(check.errors);
      return;
    }
    if (!token) {
      signInAgain(EXISTING_TEXT.signInAgain);
      return;
    }
    setErrors({});
    setBusy(true);
    const outcome = await sendExisting(check.value, token, (url, init) => fetch(url, init));
    setBusy(false);
    if (outcome.kind === 'pay') {
      window.sessionStorage.setItem(CHECKOUT_TAB_KEY, outcome.sessionId);
      window.location.assign(outcome.url);
      return;
    }
    if (outcome.kind === 'created') {
      tokenRef.current = null;
      setFields({ firstName: '', lastName: '', email: '', password: '' });
      setPaymentNotStarted(outcome.paymentNotStarted === true);
      setDone(true);
    } else if (outcome.kind === 'fields') {
      setErrors(outcome.errors);
    } else if (outcome.kind === 'signed_out') {
      signInAgain(outcome.message);
    } else {
      setMessage(outcome.message);
    }
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit(busy, ageConfirmed)) return;
    setMessage(null);
    if (existing) {
      await onSubmitExisting();
      return;
    }
    const check = checkRegisterForm({ ...fields, plan, period, timeZone: browserTimeZone(), currency: browserCurrency(), ageConfirmed });
    if (!check.ok) {
      setErrors(check.errors);
      return;
    }
    setErrors({});
    setBusy(true);
    const outcome = await sendRegistration(check.value, (url, init) => fetch(url, init));
    setBusy(false);
    if (outcome.kind === 'pay') {
      // STEW-87 D-4, B-3: keep the session id in this tab for "Try again", then go to Stripe.
      window.sessionStorage.setItem(CHECKOUT_TAB_KEY, outcome.sessionId);
      window.location.assign(outcome.url);
      return;
    }
    if (outcome.kind === 'check_email') {
      setFields({ firstName: '', lastName: '', email: '', password: '' });
      setAgeConfirmed(false);
      setPaymentNotStarted(outcome.paymentNotStarted === true);
      setDone(true);
    } else if (outcome.kind === 'fields') {
      setErrors(outcome.errors);
    } else {
      setMessage(outcome.message);
    }
  }

  const price = periodPrice(plan, period);
  const planText = REGISTER_TEXT[plan];

  return (
    <div className={styles.page} style={fontVariables}>
      <FreeTestBanner stripeTest={stripeTest} />
      <header className={styles.wrap}>
        <nav className={styles.nav} aria-label="Main">
          <Link href="/" className={styles.brand} aria-label="Steward home">
            <BrandEmblem className={styles.mark} />
            <span className={`${styles.display} ${styles.brandName}`}>Steward</span>
          </Link>
          <span className={styles.navNote}>{REGISTER_TEXT.alreadySignedUp}</span>
        </nav>
      </header>

      <main className={styles.wrap}>
        {paymentCancelled ? (
          <CheckoutCancelled />
        ) : done ? (
          <RegisterDone storeLinks={storeLinks} paymentNotStarted={paymentNotStarted} existing={Boolean(existing)} />
        ) : existing && signedInAs === null ? (
          <form className={styles.signIn} onSubmit={onSignIn} noValidate aria-labelledby="sign-in-title">
            <h1 id="sign-in-title" className={`${styles.display} ${styles.title}`}>
              {EXISTING_TEXT.signInTitle}
            </h1>
            <p className={styles.lead}>{EXISTING_TEXT.signInLead}</p>
            <section className={styles.card}>
              <div className={styles.fields}>
                <Input id="email" label="Email" type="email" autoComplete="username" value={fields.email} onChangeText={field('email')} />
                <Input
                  id="password"
                  label="Password"
                  type="password"
                  autoComplete="current-password"
                  value={fields.password}
                  onChangeText={field('password')}
                />
                {needCode ? (
                  <Input
                    id="two-step-code"
                    label={EXISTING_TEXT.code}
                    hint={EXISTING_TEXT.codeHint}
                    keyboard="number-pad"
                    maxLength={6}
                    value={code}
                    onChangeText={setCode}
                  />
                ) : null}
              </div>
              {message ? (
                <p role="alert" className={styles.error}>
                  {message}
                </p>
              ) : null}
              <button type="submit" className={styles.submit} disabled={busy} aria-busy={busy}>
                {busy ? EXISTING_TEXT.signingIn : EXISTING_TEXT.signIn}
              </button>
              <p className={styles.note}>
                {EXISTING_TEXT.newToOhh} <Link href="/register">{EXISTING_TEXT.signUpInstead}</Link>
              </p>
            </section>
          </form>
        ) : (
          <form className={styles.layout} onSubmit={onSubmit} noValidate>
            <div>
              <h1 className={`${styles.display} ${styles.title}`}>{existing ? EXISTING_TEXT.title : planText.title}</h1>
              <p className={styles.lead}>{existing ? EXISTING_TEXT.planLead : planText.lead}</p>

              <section className={styles.card} aria-labelledby="plan-step">
                <h2 id="plan-step" className={`${styles.display} ${styles.cardTitle}`}>
                  {REGISTER_TEXT.planStep}
                </h2>
                <div className={styles.choices}>
                  {PLAN_IDS.map((id) => (
                    <button
                      key={id}
                      type="button"
                      className={styles.choice}
                      aria-pressed={plan === id}
                      onClick={() => setPlan(id)}
                    >
                      <span className={styles.choiceName}>{PLANS[id].name}</span>
                      <span className={`${styles.display} ${styles.choicePrice}`}>
                        {periodPrice(id, 'monthly')}
                        <span className={styles.choiceUnit}> {PERIOD_TEXT.monthly.unit}</span>
                      </span>
                      <span className={styles.choicePoint}>{PLAN_POINTS[id]}</span>
                    </button>
                  ))}
                </div>
                <p className={styles.subLabel} id="period-label">
                  {REGISTER_TEXT.periodLabel}
                </p>
                <div className={styles.choices} role="group" aria-labelledby="period-label">
                  {BILLING_PERIODS.map((id) => (
                    <button
                      key={id}
                      type="button"
                      className={styles.choice}
                      aria-pressed={period === id}
                      onClick={() => setPeriod(id)}
                    >
                      <span className={styles.choiceName}>{PERIOD_TEXT[id].name}</span>
                      <span className={`${styles.display} ${styles.choicePrice}`}>
                        {periodPrice(plan, id)}
                        <span className={styles.choiceUnit}> {PERIOD_TEXT[id].unit}</span>
                      </span>
                    </button>
                  ))}
                </div>
                {errors.plan || errors.period ? (
                  <p role="alert" className={styles.error}>
                    {errors.plan ?? errors.period}
                  </p>
                ) : null}
              </section>

              <section className={styles.card} aria-labelledby="about-step">
                <h2 id="about-step" className={`${styles.display} ${styles.cardTitle}`}>
                  {REGISTER_TEXT.aboutStep}
                </h2>
                <div className={styles.fields}>
                  <Input id="first-name" label="First name" value={fields.firstName} onChangeText={field('firstName')} maxLength={60} error={errors.firstName} />
                  <Input id="last-name" label="Last name" value={fields.lastName} onChangeText={field('lastName')} maxLength={60} error={errors.lastName} />
                  {existing ? null : (
                    <>
                      <Input id="email" label="Email" type="email" value={fields.email} onChangeText={field('email')} error={errors.email} />
                      <Input
                        id="password"
                        label="Password"
                        type="password"
                        autoComplete="new-password"
                        hint={AUTH_MESSAGES.passwordRule}
                        value={fields.password}
                        onChangeText={field('password')}
                        error={errors.password}
                      />
                    </>
                  )}
                </div>
                <p className={styles.note}>{planText.nameNote}</p>
                {existing && signedInAs ? (
                  <p className={styles.note}>
                    {EXISTING_TEXT.signedInAs(signedInAs)}{' '}
                    <button type="button" className={styles.linkButton} onClick={() => signInAgain()}>
                      {EXISTING_TEXT.notYou}
                    </button>
                  </p>
                ) : null}
                {existing ? null : (
                  <p className={styles.note}>
                    {EXISTING_TEXT.link} <Link href="/register/existing">{EXISTING_TEXT.linkAction}</Link>
                  </p>
                )}
              </section>
            </div>

            <aside className={styles.summary} aria-labelledby="summary-title">
              <h2 id="summary-title" className={`${styles.display} ${styles.cardTitle}`}>
                {REGISTER_TEXT.summaryTitle}
              </h2>
              <dl className={styles.lines}>
                <div className={styles.line}>
                  <dt>
                    Steward {PLANS[plan].name}, {period}
                  </dt>
                  <dd className={styles.strong}>{price}</dd>
                </div>
                <div className={styles.line}>
                  <dt>{PLAN_INCLUDES[plan]}</dt>
                  <dd>Included</dd>
                </div>
                <div className={styles.line}>
                  <dt>{REGISTER_TEXT.tax}</dt>
                  <dd>{REGISTER_TEXT.taxValue}</dd>
                </div>
              </dl>
              <div className={styles.rule} />
              <div className={styles.total}>
                <span className={styles.strong}>{REGISTER_TEXT.beforeTax}</span>
                <span className={`${styles.display} ${styles.totalPrice}`}>{price}</span>
              </div>
              <p className={styles.small}>{PERIOD_TEXT[period].renews}</p>
              <p className={styles.noCharge}>{freeTest ? REGISTER_TEXT.noChargeNow : REGISTER_TEXT.payNext}</p>
              {message ? (
                <p role="alert" className={styles.error}>
                  {message}
                </p>
              ) : null}
              <label className={styles.attest} htmlFor="age-confirmed">
                <input
                  id="age-confirmed"
                  name="ageConfirmed"
                  type="checkbox"
                  className={styles.attestBox}
                  checked={ageConfirmed}
                  onChange={(event) => {
                    setAgeConfirmed(event.target.checked);
                    setErrors((current) => ({ ...current, ageConfirmed: undefined }));
                  }}
                  aria-invalid={errors.ageConfirmed ? true : undefined}
                />
                <span>{ageStatementFor(plan)}</span>
              </label>
              {errors.ageConfirmed ? (
                <p role="alert" className={styles.error}>
                  {errors.ageConfirmed}
                </p>
              ) : null}
              <button
                type="submit"
                className={styles.submit}
                disabled={!canSubmit(busy, ageConfirmed)}
                aria-describedby={ageConfirmed ? undefined : 'age-hint'}
              >
                {busy ? planText.submitting : planText.submit}
              </button>
              {ageConfirmed ? null : (
                <p id="age-hint" className={styles.small}>
                  {REGISTER_MESSAGES.ageHint}
                </p>
              )}
            </aside>
          </form>
        )}
      </main>
    </div>
  );
}
