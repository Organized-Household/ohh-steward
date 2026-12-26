# DIP — STEW-195: The sign-up page says what happens with payment

| Field | Value |
|---|---|
| Story | STEW-195 (Dec 26). Joseph's Dec 22 adjustment, his go Dec 26 ("Go ahead."). Batch 7, holding branch `stories/batch-7`. |
| Author / date | BHong, 2026-12-26 |
| Readiness | Draft, waiting on review. **Wording only; no money, data or sign-in change.** |
| Sources | `apps/web/app/register/register-content.tsx` REGISTER_TEXT.noChargeNow, shown under the plan summary on `/register` and `/register/existing` in every mode. With the free test off (dev since Dec 22), Submit opens Stripe Checkout right away, so "You won't be charged now. We'll ask you to pay later" is wrong there. `/account` already lets the owner cancel (STEW-89 billing portal). |

## Decisions
- **D-1.** Free test on: the line stays as it is.
- **D-2.** Free test off: the line reads "You'll pay on the next page, on Stripe's secure checkout. You can cancel anytime on your account page."
- **D-3.** The choice is made on the server page (`FREE_TEST`) and passed to `RegisterContent` as a prop, like `paymentCancelled` and `stripeTest`, so both `/register` and `/register/existing` follow it. The old code comment "Nothing is charged here: payments are paused" is corrected.

## Choices
- **B-1. Wording with payments on.** (a) D-2. (b) Shorter: "You'll pay on the next page with Stripe." **Default: (a)**, since it also says how to cancel.

## Tests
- Web unit: the summary shows the free-test line with `freeTest` true and the D-2 line with it false; both pages pass the flag.

## Smoke test for Joseph
1. On steward-preview, open `/register`: under the price it says you'll pay on the next page with Stripe and can cancel anytime.
2. Same on `/register/existing`.
