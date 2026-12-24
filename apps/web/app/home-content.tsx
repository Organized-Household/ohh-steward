import type { CSSProperties } from 'react';
import { PLANS, fonts, formatPrice, storeHref, type Plan, type StoreLinks } from '@ohh/shared';
import styles from './home.module.css';
import { BrandEmblem } from './brand-emblem';

// S4.1 marketing home page content (DIP-S4.1). One page with sections, matching the WebHome mockup, with
// the owner's prices (OC-3). No sign-in, budget data or forms here (AC4): daily use is on the phone.

export const REGISTER_PATH = '/register';

/**
 * STEW-175 (owner, Dec 20: testers are invited before payment exists): while true, the pages say
 * testing is free and nothing is charged. STEW-87 (DIP-STEW-87 B-2): it is the Vercel setting
 * NEXT_PUBLIC_FREE_TEST, on unless set to exactly "off". Dev and the public site keep it on; only the
 * stories/stripe preview turns it off to try Stripe test payments. At launch, set it to "off".
 */
export function freeTestFrom(value: string | undefined): boolean {
  return value !== 'off';
}

// Written out in full so Next.js inlines it on both server and browser.
export const FREE_TEST = freeTestFrom(process.env.NEXT_PUBLIC_FREE_TEST);

export const FREE_TEST_TEXT = {
  banner: "Free while we test. No card needed, and you won't be charged.",
  // Owner, Dec 23: while Stripe runs in test mode (dev), testers pay with Stripe's public test card.
  stripeTestBanner: "Testing: use card 4242 4242 4242 4242, any future date and any CVC. You won't be charged.",
  pricesLine: 'These are the prices after launch. Testers use it free.',
  join: 'Join the free test',
} as const;

/** The plan button's words: "Join the free test" while FREE_TEST, else the plan's own. */
export function planButtonText(plan: Plan['id'], freeTest: boolean = FREE_TEST): string {
  return freeTest ? FREE_TEST_TEXT.join : PLAN_TEXT[plan].choose;
}

/**
 * STEW-175: the banner at the top of the home and register pages while FREE_TEST. Owner, Dec 23: with the
 * free test off, it comes back with the test-card words while Stripe runs in test mode (stripeTest, worked
 * out on the server from the sk_test_ key, so it can't show with a live key).
 */
export function FreeTestBanner({ freeTest = FREE_TEST, stripeTest = false }: { freeTest?: boolean; stripeTest?: boolean }) {
  if (!freeTest && !stripeTest) return null;
  return (
    <div className={styles.freeTest} role="note">
      {freeTest ? FREE_TEST_TEXT.banner : FREE_TEST_TEXT.stripeTestBanner}
    </div>
  );
}

export const HOME_TEXT = {
  pill: 'A family budget app',
  heroTitle: 'Every budget in your home,',
  heroTitleQuiet: 'in one calm place.',
  heroLead:
    'Parents keep their own budgets. Kids get their own too, so they learn to plan, save and ask before they spend.',
  signUp: 'Sign up your household',
  seePricing: 'See pricing',
  howTitle: 'How it works',
  howLead: 'Set it up once on the web, then use it every day on your phone.',
  kidsEyebrow: 'FOR KIDS',
  kidsTitle: 'Learning to budget starts early.',
  kidsLead:
    'Each child has their own budget, sees only their own money, and signs in with a username and PIN. No email needed.',
  privacyTitle: 'Your budget stays yours.',
  privacyText:
    "Each parent has their own budget. The account owner decides whether parents can see each other's, and the other parent is always told when that changes. Parents always see their children's budgets.",
  pricingTitle: 'Pick the plan that fits',
  pricingLead: 'Prices in US dollars, plus tax.',
  familyBadge: 'Pay yearly, get 1 month free',
  storeIntro: 'After you sign up, get the app for your phone:',
  comingSoon: 'Coming soon',
  footerBy: 'by Organized Household',
} as const;

export const STEPS = [
  {
    title: 'Sign up your household',
    text: 'Create your account on the web and choose Family or Individual.',
  },
  {
    title: 'Give everyone a budget',
    text: 'Each parent, each child and the shared household get their own budget, with one list of categories.',
  },
  {
    title: 'Track it on your phone',
    text: 'Add spending in seconds, see what is left this month, and answer your kids’ requests.',
  },
] as const;

export const KID_POINTS = [
  { title: 'A daily spending limit', text: 'Under the limit, they just spend. Over it, they ask a parent first.' },
  { title: 'Allowance they can count on', text: 'It shows as expected, and counts once they mark it received.' },
  { title: 'Savings goals', text: 'Each goal is its own savings account with a target to reach.' },
  { title: 'Parents can help', text: 'Parents can view and fix a child’s entries until they turn 18.' },
] as const;

export const PRIVACY_ROWS = [
  { who: 'Parents see children', what: 'Always' },
  { who: 'Children see', what: 'Only their own' },
  { who: 'Parents see each other', what: 'Owner decides' },
  { who: 'Children who turn 18', what: 'Parents view only' },
] as const;

export const PLAN_TEXT: Record<Plan['id'], { who: string; choose: string }> = {
  family: {
    who: 'Up to 7 people: 2 parents and up to 5 children. A budget for each person plus one shared household budget.',
    choose: 'Choose Family',
  },
  individual: { who: 'Just you, with one budget.', choose: 'Choose Individual' },
};

/** Fine print under the hero buttons, from the plan prices. */
export function heroPriceLine(): string {
  return `From ${formatPrice(PLANS.family.monthlyCents)} a month for the whole household, or ${formatPrice(
    PLANS.individual.monthlyCents,
  )} for one person.`;
}

export function yearlyLine(plan: Plan): string {
  return `or ${formatPrice(plan.yearlyCents)} a year, one month free`;
}

export function registerHref(plan?: Plan['id']): string {
  return plan ? `${REGISTER_PATH}?plan=${plan}` : REGISTER_PATH;
}

// The two phone pictures in the hero: invented sample content, decorative only (DIP-S4.1 D-2).
const SAMPLE_CATEGORIES = [
  { name: 'Groceries', value: '$410 / $600' },
  { name: 'Gas', value: '$120 / $200' },
  { name: 'Eating out', value: '$185 / $200' },
] as const;

function PhonePictures() {
  return (
    <div className={styles.phones} aria-hidden="true">
      <div className={styles.phone}>
        <div className={styles.screen}>
          <div className={styles.screenLabel}>Left to spend in December</div>
          <div className={styles.screenMoney}>$642</div>
          <div className={styles.track}>
            <div className={styles.fill} style={{ width: '73%' }} />
          </div>
          <div className={styles.request}>Leo is asking to buy a Lego set, $24</div>
          {SAMPLE_CATEGORIES.map((category) => (
            <div className={styles.row} key={category.name}>
              <span className={styles.rowName}>{category.name}</span>
              <span>{category.value}</span>
            </div>
          ))}
        </div>
      </div>
      <div className={styles.phoneSmall}>
        <div className={styles.screen}>
          <div className={styles.display} style={{ fontSize: '1.25rem' }}>
            Hi Leo
          </div>
          <div className={styles.kidMoney}>
            <div className={styles.kidMoneyLabel}>Your spending money</div>
            <div className={styles.kidMoneyValue}>$31.50</div>
          </div>
          <div className={styles.rowName} style={{ marginTop: '0.625rem', fontSize: '0.75rem' }}>
            Saving for a new bike
          </div>
          <div className={styles.track}>
            <div className={styles.fillMid} style={{ width: '57%' }} />
          </div>
          <div className={styles.small}>$86 of $150</div>
        </div>
      </div>
    </div>
  );
}

function PlanCard({ plan, featured }: { plan: Plan; featured: boolean }) {
  const text = PLAN_TEXT[plan.id];
  return (
    <div className={featured ? styles.planFeatured : styles.plan}>
      {featured ? <div className={styles.planBadge}>{HOME_TEXT.familyBadge}</div> : null}
      <h3 className={styles.planName} style={{ margin: 0 }}>
        {plan.name}
      </h3>
      <div className={styles.planPrice}>
        <span className={styles.price}>{formatPrice(plan.monthlyCents)}</span>
        <span className={styles.per}> a month</span>
      </div>
      <p className={styles.planYearly}>{yearlyLine(plan)}</p>
      <p className={styles.planWho}>{text.who}</p>
      <a href={registerHref(plan.id)} className={featured ? styles.button : styles.buttonSecondary}>
        {planButtonText(plan.id)}
      </a>
    </div>
  );
}

export function StoreButton({ small, name, address }: { small: string; name: string; address: string }) {
  const href = storeHref(address);
  if (!href) {
    return (
      <div className={styles.storeSoon}>
        <span className={styles.storeSmall}>{HOME_TEXT.comingSoon}</span>
        <span className={styles.storeName}>{name}</span>
      </div>
    );
  }
  return (
    <a className={styles.storeButton} href={href} target="_blank" rel="noopener noreferrer">
      <span className={styles.storeSmall}>{small}</span>
      <span className={styles.storeName}>{name}</span>
    </a>
  );
}

export function HomeContent({ storeLinks, stripeTest = false }: { storeLinks: StoreLinks; stripeTest?: boolean }) {
  const fontVariables = {
    '--home-font-display': fonts.display.webStack,
    '--home-font-body': fonts.body.webStack,
  } as CSSProperties;

  return (
    <div className={styles.page} style={fontVariables}>
      <FreeTestBanner stripeTest={stripeTest} />
      <header className={styles.wrap}>
        <nav className={styles.nav} aria-label="Main">
          <a href="#top" className={styles.brand} aria-label="Steward home">
            <BrandEmblem className={styles.mark} />
            <span className={styles.brandName}>Steward</span>
          </a>
          <div className={styles.spacer} />
          <a href="#how" className={styles.navLink}>
            How it works
          </a>
          <a href="#kids" className={styles.navLink}>
            For kids
          </a>
          <a href="#pricing" className={styles.navLink}>
            Pricing
          </a>
          <a href={registerHref()} className={styles.buttonSmall}>
            {HOME_TEXT.signUp}
          </a>
        </nav>
      </header>

      <main id="top">
        <section className={styles.heroBand}>
          <div className={`${styles.wrap} ${styles.hero}`}>
            <div>
              <div className={styles.pill}>{HOME_TEXT.pill}</div>
              <h1 className={`${styles.display} ${styles.heroTitle}`}>
                {HOME_TEXT.heroTitle} <span className={styles.heroTitleQuiet}>{HOME_TEXT.heroTitleQuiet}</span>
              </h1>
              <p className={styles.lead}>{HOME_TEXT.heroLead}</p>
              <div className={styles.actions}>
                <a href={registerHref()} className={styles.button}>
                  {HOME_TEXT.signUp}
                </a>
                <a href="#pricing" className={styles.buttonSecondary}>
                  {HOME_TEXT.seePricing}
                </a>
              </div>
              <p className={styles.fineprint}>{heroPriceLine()}</p>
            </div>
            <PhonePictures />
          </div>
        </section>

        <section id="how" className={`${styles.wrap} ${styles.section}`}>
          <h2 className={`${styles.display} ${styles.sectionTitle}`}>{HOME_TEXT.howTitle}</h2>
          <p className={styles.sectionLead}>{HOME_TEXT.howLead}</p>
          <ol className={styles.steps}>
            {STEPS.map((step, index) => (
              <li className={styles.step} key={step.title}>
                <div className={styles.stepNumber} aria-hidden="true">
                  {index + 1}
                </div>
                <h3 className={`${styles.display} ${styles.stepTitle}`}>{step.title}</h3>
                <p className={styles.body}>{step.text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section id="kids" className={`${styles.wrap} ${styles.kidsOuter}`}>
          <div className={styles.kids}>
            <div>
              <div className={styles.eyebrow}>{HOME_TEXT.kidsEyebrow}</div>
              <h2 className={styles.kidsTitle}>{HOME_TEXT.kidsTitle}</h2>
              <p className={styles.kidsLead}>{HOME_TEXT.kidsLead}</p>
            </div>
            <ul className={styles.kidPoints}>
              {KID_POINTS.map((point) => (
                <li className={styles.kidPoint} key={point.title}>
                  <span className={styles.dot} aria-hidden="true" />
                  <div>
                    <div className={styles.kidPointTitle}>{point.title}</div>
                    <div className={styles.kidPointText}>{point.text}</div>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className={`${styles.wrap} ${styles.privacy}`}>
          <div>
            <h2 className={`${styles.display} ${styles.sectionTitle}`}>{HOME_TEXT.privacyTitle}</h2>
            <p className={styles.privacyText}>{HOME_TEXT.privacyText}</p>
          </div>
          <dl className={styles.privacyList}>
            {PRIVACY_ROWS.map((row) => (
              <div className={styles.privacyRow} key={row.who}>
                <dt className={styles.privacyWho}>{row.who}</dt>
                <dd className={styles.privacyWhat}>{row.what}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section id="pricing" className={styles.pricingBand}>
          <div className={`${styles.wrap} ${styles.pricing}`}>
            <h2 className={`${styles.display} ${styles.sectionTitle}`}>{HOME_TEXT.pricingTitle}</h2>
            {FREE_TEST ? <p className={styles.freeTestPrices}>{FREE_TEST_TEXT.pricesLine}</p> : null}
            <p className={styles.sectionLead}>{HOME_TEXT.pricingLead}</p>
            <div className={styles.plans}>
              <PlanCard plan={PLANS.family} featured />
              <PlanCard plan={PLANS.individual} featured={false} />
            </div>
            <p className={styles.storeIntro}>{HOME_TEXT.storeIntro}</p>
            <div className={styles.stores}>
              <StoreButton small="Get it on" name="Google Play" address={storeLinks.googlePlay} />
              <StoreButton small="Download on the" name="App Store" address={storeLinks.appStore} />
            </div>
          </div>
        </section>
      </main>

      <footer className={`${styles.wrap} ${styles.footer}`}>
        <span className={styles.footerBrand}>Steward</span>
        <span>{HOME_TEXT.footerBy}</span>
      </footer>
    </div>
  );
}
