// One log line per sign-up on a Vercel preview (the dev site and the stories/stripe test link), so a
// test sign-up can be followed in the logs: which build answered, whether payments were on, the
// fixed answer code, and how checkout went. Never an email, a name, an id or a setting's value.

type Env = Record<string, string | undefined>;

/** Errors thrown on the way to Checkout that are safe to name (our own fixed messages). */
const OWN_ERRORS = new Set(['person_read_failed', 'household_read_failed', 'no_session_url']);
const WORD = /^[a-z_]{1,60}$/;
const STRIPE_TYPE = /^Stripe[A-Za-z]{1,60}$/;

/** A short, fixed-shape name for a checkout error: our own message, a Stripe error type and code, or "error". */
export function checkoutFailureKind(error: unknown): string {
  if (error instanceof Error && OWN_ERRORS.has(error.message)) return error.message;
  const { type, code } = (typeof error === 'object' && error !== null ? error : {}) as { type?: unknown; code?: unknown };
  if (typeof type === 'string' && STRIPE_TYPE.test(type)) {
    return typeof code === 'string' && WORD.test(code) ? `${type} ${code}` : type;
  }
  return 'error';
}

/** The answer's own fixed code (`status` or `error`), or "other". */
export async function answerCode(response: Response): Promise<string> {
  const body: unknown = await response
    .clone()
    .json()
    .catch(() => null);
  const record = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
  const code = typeof record.status === 'string' ? record.status : record.error;
  const extra = record.payment === 'not_started' ? ' (payment not_started)' : '';
  return typeof code === 'string' && WORD.test(code) ? `${code}${extra}` : 'other';
}

export interface RegisterTrace {
  paymentsOn: boolean;
  httpStatus: number;
  answer: string;
  /** "not called", "started", a StartOutcome reason, or a checkoutFailureKind(). */
  checkout: string;
}

/** The line, on a preview only; null in production and locally. */
export function registerTraceLine(env: Env, trace: RegisterTrace): string | null {
  if (env.VERCEL_ENV !== 'preview') return null;
  const branch = env.VERCEL_GIT_COMMIT_REF && /^[\w./-]{1,100}$/.test(env.VERCEL_GIT_COMMIT_REF) ? env.VERCEL_GIT_COMMIT_REF : 'unknown';
  return (
    `[register] preview ${branch}: payments ${trace.paymentsOn ? 'on' : 'off'}; ` +
    `answer ${trace.httpStatus} ${trace.answer}; checkout ${trace.checkout}`
  );
}
