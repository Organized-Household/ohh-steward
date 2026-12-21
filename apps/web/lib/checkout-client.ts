import { payAnswer, type FetchLike } from './register-form';

// STEW-87 (DIP-STEW-87 B-3, D-5): browser side of the paid flow. Used only while the free test is off
// (the stories/stripe preview); nothing here shows on dev or the public site.

export const CHECKOUT_TAB_KEY = 'steward.checkoutSession';

export const CHECKOUT_TEXT = {
  cancelledTitle: 'Payment wasn\u2019t finished',
  cancelledLead: 'Your household is saved, and nothing was charged.',
  tryAgain: 'Try again',
  tryingAgain: 'Opening the payment page\u2026',
  noSession:
    'This browser tab can\u2019t reopen the payment page. Write to ohhsteward.support@gmail.com and we\u2019ll help you finish.',
  retryFailed: 'The payment page didn\u2019t open. Please try again in a minute.',
  alreadyPaid: 'This household is already paid. Get the app on your phone and sign in.',
  paymentNotStarted:
    'Your household is saved, but the payment page didn\u2019t open. Write to ohhsteward.support@gmail.com and we\u2019ll help you finish.',
  paidTitle: 'You\u2019re all set',
  paidLead: 'Thanks for subscribing. Confirm your email with the link we sent, then get the app and sign in.',
  notFinishedTitle: 'Payment wasn\u2019t finished',
  notFinishedLead: 'Nothing was charged. Go back to the sign-up page to try again.',
  unavailableTitle: 'We couldn\u2019t check your payment',
  unavailableLead: 'Please refresh this page in a minute.',
} as const;

export type RetryOutcome =
  | { kind: 'pay'; url: string; sessionId: string }
  | { kind: 'message'; message: string };

/** Posts the kept session id to /api/checkout/retry and says what the page does next. */
export async function retryCheckout(sessionId: string | null, fetchImpl: FetchLike): Promise<RetryOutcome> {
  if (!sessionId) return { kind: 'message', message: CHECKOUT_TEXT.noSession };
  try {
    const response = await fetchImpl('/api/checkout/retry', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId }),
    });
    const parsed: unknown = await response.json().catch(() => ({}));
    const body = typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
    const pay = payAnswer(response.status, body);
    if (pay) return pay;
    if (response.status === 409 && body.error === 'already_paid') return { kind: 'message', message: CHECKOUT_TEXT.alreadyPaid };
    if (response.status === 404) return { kind: 'message', message: CHECKOUT_TEXT.noSession };
    return { kind: 'message', message: CHECKOUT_TEXT.retryFailed };
  } catch {
    return { kind: 'message', message: CHECKOUT_TEXT.retryFailed };
  }
}
