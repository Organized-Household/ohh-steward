import {
  ageAttestationFor,
  AUTH_MESSAGES,
  cleanCurrency,
  DEFAULT_CURRENCY,
  isBillingPeriod,
  isPlanId,
  normalizeEmail,
  passwordBreaksRule,
  pickCurrency,
  passwordTooLong,
  type BillingPeriod,
  type PlanId,
} from '@ohh/shared';

// The sign-up form's rules (DIP-S4.2 D-3, R-5; DIP-S4.6 D-2), used by the page and again by the server.

export const MAX_NAME = 60;
export const DEFAULT_TIME_ZONE = 'America/Toronto';

export const REGISTER_MESSAGES = {
  firstName: 'Enter your first name, up to 60 characters.',
  lastName: 'Enter your last name, up to 60 characters.',
  email: AUTH_MESSAGES.emailInvalid,
  passwordMissing: 'Choose a password.',
  passwordTooLong: AUTH_MESSAGES.passwordTooLong,
  passwordWeak: AUTH_MESSAGES.passwordWeak,
  passwordRule: AUTH_MESSAGES.passwordRule,
  plan: 'Choose a plan.',
  period: 'Choose monthly or yearly.',
  ageConfirmed: "Tick the box to confirm you're 18 or older.",
  ageHint: 'Tick the box above to continue.',
  tooManyTries: AUTH_MESSAGES.tooManyTries,
  failed: "We couldn't create your household. Check your connection and try again.",
  failedIndividual: "We couldn't create your account. Check your connection and try again.",
  notConfigured: "Sign-up isn't open on this site yet.",
  // DIP-STEW-139 D-7: when the form never reached the server. It names the page's own button, since this
  // page has no Try again.
  offline: 'You’re offline, or the connection dropped. When you’re back online, send the form again.',
} as const;

export type RegisterField = 'firstName' | 'lastName' | 'email' | 'password' | 'plan' | 'period' | 'ageConfirmed';

const REGISTER_FIELDS: readonly RegisterField[] = [
  'firstName',
  'lastName',
  'email',
  'password',
  'plan',
  'period',
  'ageConfirmed',
];

/** The 18+ statement shown beside the checkbox (DIP-S4.6 B-1). */
/** The 18+ statement the page shows for a plan (DIP-STEW-142 D-3). */
export function ageStatementFor(plan: PlanId): string {
  return ageAttestationFor(plan).wording;
}

/** The "couldn't create" message for a plan: an Individual account isn't a household (DIP-STEW-142 D-2). */
export function registerFailedMessage(plan: PlanId): string {
  return plan === 'individual' ? REGISTER_MESSAGES.failedIndividual : REGISTER_MESSAGES.failed;
}

export interface RegisterInput {
  firstName: string;
  lastName: string;
  email: string;
  password: string;
  plan: PlanId;
  period: BillingPeriod;
  timeZone: string;
  /** The family's currency, picked from the browser's time zone and language (DIP-STEW-189 D-3, D-5). */
  currency: string;
  /** The owner ticked the 18+ box. Only the JSON value true counts (DIP-S4.6 D-2). */
  ageConfirmed: true;
}

export type RegisterCheck =
  | { ok: true; value: RegisterInput }
  | { ok: false; errors: Partial<Record<RegisterField, string>> };

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function name(value: unknown): string | null {
  const trimmed = text(value).trim();
  return trimmed.length >= 1 && trimmed.length <= MAX_NAME ? trimmed : null;
}

const ZONE_SHAPE = /^[A-Za-z0-9_+\-/]{1,64}$/;

/** A time zone name in the usual shape, or Toronto. The database checks it against its own list (R-4). */
export function cleanTimeZone(value: unknown): string {
  const zone = text(value).trim();
  return ZONE_SHAPE.test(zone) ? zone : DEFAULT_TIME_ZONE;
}

/** The browser's time zone, or Toronto when it can't be read. */
export function browserTimeZone(): string {
  try {
    return cleanTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone);
  } catch {
    return DEFAULT_TIME_ZONE;
  }
}

/** The browser's currency pick: time zone first, then the language's region, then CAD (DIP-STEW-189 D-5). */
export function browserCurrency(): string {
  try {
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const locale = typeof navigator === 'undefined' ? null : navigator.language;
    return pickCurrency({ timeZone, locale });
  } catch {
    return DEFAULT_CURRENCY;
  }
}

export function checkRegisterForm(raw: unknown): RegisterCheck {
  const body = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const errors: Partial<Record<RegisterField, string>> = {};

  const firstName = name(body.firstName);
  if (firstName === null) errors.firstName = REGISTER_MESSAGES.firstName;
  const lastName = name(body.lastName);
  if (lastName === null) errors.lastName = REGISTER_MESSAGES.lastName;
  const email = normalizeEmail(text(body.email));
  if (email === null) errors.email = REGISTER_MESSAGES.email;
  const password = text(body.password);
  if (password.length === 0) errors.password = REGISTER_MESSAGES.passwordMissing;
  else if (passwordTooLong(password)) errors.password = REGISTER_MESSAGES.passwordTooLong;
  else if (passwordBreaksRule(password)) errors.password = REGISTER_MESSAGES.passwordRule;
  const plan = isPlanId(body.plan) ? body.plan : null;
  if (plan === null) errors.plan = REGISTER_MESSAGES.plan;
  const period = isBillingPeriod(body.period) ? body.period : null;
  if (period === null) errors.period = REGISTER_MESSAGES.period;
  const ageConfirmed = body.ageConfirmed === true;
  if (!ageConfirmed) errors.ageConfirmed = REGISTER_MESSAGES.ageConfirmed;

  if (
    firstName === null ||
    lastName === null ||
    email === null ||
    plan === null ||
    period === null ||
    errors.password ||
    !ageConfirmed
  ) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    value: {
      firstName,
      lastName,
      email,
      password,
      plan,
      period,
      timeZone: cleanTimeZone(body.timeZone),
      currency: cleanCurrency(body.currency),
      ageConfirmed: true,
    },
  };
}

export type SendOutcome =
  | { kind: 'check_email'; paymentNotStarted?: true }
  | { kind: 'pay'; url: string; sessionId: string }
  | { kind: 'fields'; errors: Partial<Record<RegisterField, string>> }
  | { kind: 'message'; message: string };

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/** Posts the checked details to /api/register and turns the answer into what the page shows. */
export async function sendRegistration(input: RegisterInput, fetchImpl: FetchLike): Promise<SendOutcome> {
  let response: Response;
  let body: Record<string, unknown> = {};
  try {
    response = await fetchImpl('/api/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    });
    const parsed: unknown = await response.json().catch(() => ({}));
    if (typeof parsed === 'object' && parsed !== null) body = parsed as Record<string, unknown>;
  } catch {
    // fetch threw: the form never reached the server (DIP-STEW-139 D-7).
    return { kind: 'message', message: REGISTER_MESSAGES.offline };
  }
  // STEW-87: only a Stripe-hosted page on checkout.stripe.com is followed, never any other address.
  const pay = payAnswer(response.status, body);
  if (pay) return pay;
  if (response.status === 200 && body.status === 'check_email') {
    return body.payment === 'not_started' ? { kind: 'check_email', paymentNotStarted: true } : { kind: 'check_email' };
  }
  if (response.status === 400 && body.error === 'weak_password') {
    return { kind: 'fields', errors: { password: REGISTER_MESSAGES.passwordWeak } };
  }
  if (response.status === 400 && typeof body.fields === 'object' && body.fields !== null) {
    const errors: Partial<Record<RegisterField, string>> = {};
    for (const field of REGISTER_FIELDS) {
      const message = (body.fields as Record<string, unknown>)[field];
      // Only the page's own messages are shown, never text from elsewhere.
      if (typeof message === 'string' && (Object.values(REGISTER_MESSAGES) as string[]).includes(message)) {
        errors[field] = message;
      }
    }
    if (Object.keys(errors).length > 0) return { kind: 'fields', errors };
  }
  if (response.status === 429) return { kind: 'message', message: REGISTER_MESSAGES.tooManyTries };
  if (response.status === 503 && body.error === 'not_configured') {
    return { kind: 'message', message: REGISTER_MESSAGES.notConfigured };
  }
  return { kind: 'message', message: registerFailedMessage(input.plan) };
}

const CHECKOUT_ORIGIN = 'https://checkout.stripe.com';
const SESSION_ID = /^cs_test_[A-Za-z0-9]{10,200}$/;

/** A `{ status: 'pay' }` answer with a Stripe Checkout address and session id, or null (STEW-87). */
export function payAnswer(
  status: number,
  body: Record<string, unknown>,
): { kind: 'pay'; url: string; sessionId: string } | null {
  if (status !== 200 || body.status !== 'pay') return null;
  const { url, sessionId } = body;
  if (typeof url !== 'string' || typeof sessionId !== 'string' || !SESSION_ID.test(sessionId)) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.origin !== CHECKOUT_ORIGIN) return null;
  return { kind: 'pay', url: parsed.toString(), sessionId };
}

// STEW-193 (DIP-STEW-193 D-1): the short form for an existing OHh login, which brings its own email.
export type ExistingFields = Omit<RegisterInput, 'email' | 'password'>;

/** The sign-up rules without email and password, which come from the login. */
export function checkExistingRegisterForm(raw: unknown):
  | { ok: true; value: ExistingFields }
  | { ok: false; errors: Partial<Record<RegisterField, string>> } {
  const body = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  // Placeholders stand in for the two fields this form doesn't have; they are dropped below.
  const check = checkRegisterForm({ ...body, email: 'existing-login@example.com', password: 'Existing1login' });
  if (!check.ok) {
    const errors = { ...check.errors };
    delete errors.email;
    delete errors.password;
    return { ok: false, errors };
  }
  const value: Partial<RegisterInput> = { ...check.value };
  delete value.email;
  delete value.password;
  return { ok: true, value: value as ExistingFields };
}

