# DIP-STEW-186: Tell an already-registered email by email, not on screen

Joseph, Dec 22: "also we have to correct the behaviour that when it already exist, it should tell the registrant that the email it's using already registered." His pick: "Say it by email." Then "go".
Built into the holding branch `stories/stripe` (it touches /api/register, like PR 147), so it goes to dev in the same batch.

## AC (Jira STEW-186)
1. Same "Check your email" screen as a new sign-up; no household or second account.
2. That address gets one email: it already has a Steward account, sign in on the app, how to reset the password.
3. At most one such email per address in a short window.
4. Same with the free test on or off; the email carries no plan, payment or household details.

## Today
- `/api/register` answers `check_email` in three "already" cases: Auth says the email exists (`user_already_exists` / `email_exists`), Auth returns a user with no identities (an existing confirmed account), or the sign-in already has a household. Nothing is sent in those cases.
- Dev's only working mail path is Supabase Auth's SMTP (ohhsteward.support@gmail.com). The invite mailer (Resend) needs `RESEND_API_KEY` and `INVITE_FROM`, which aren't set on Vercel.

## Plan
D-1 In those three cases, the route asks Supabase Auth to send its **password-reset email** to that address (`resetPasswordForEmail`, with the same reset link the app uses, `/reset-password` on the web). It goes through dev's existing SMTP. **No new setting or secret.**
D-2 That email's wording becomes right for both cases through Supabase's "Reset password" template (B-1). Joseph's dashboard step (dev now; prod with REL-1):
   - Subject: `Your Steward account`
   - Body: "Someone asked to sign up for Steward, or to reset the password, with this email. This email already has a Steward account, so no new account was made. To use Steward, open the app and sign in with this email. Forgot your password? Use this link to set a new one: {{ .ConfirmationURL }}. If this wasn't you, ignore this email. Nothing has changed."
   It names no plan, payment, household or person (AC4).
D-3 The screen doesn't change (AC1). The mail is sent with Next's `after()`, once the answer has gone back, so the response takes the same time whether or not the email exists. A send failure is logged ("existing-account mail not sent", no address) and changes nothing on screen.
D-4 Limits (AC3): Supabase already refuses a second reset email to the same address within 60 seconds. On top of that, the route sends at most one per address per 15 minutes per server instance (in memory, keyed by a hash of the address). Real sign-ups keep working because the route already limits tries per caller.
D-5 Tests (vitest): each "already" case sends exactly once with the reset link; a new sign-up sends nothing extra; the answer is the same body in all cases; a second try inside 15 minutes sends nothing; a failed send doesn't change the answer; no address in logs.

## Decision
B-1 Which mail carries it?
  (a) Recommended: Supabase's reset-password email with the reworded template (D-2). It uses the SMTP dev already has, needs no new secret, and it hands them the reset link right away.
  (b) A separate "you already have an account" email through Resend (like invites). Needs a Resend account, domain set-up, and `RESEND_API_KEY` + `INVITE_FROM` on Vercel, so it waits on Joseph's setup.

## Review (Dec 22): approved, B-1 (a), with two conditions, both built:
1. The template reads naturally for a real forgot-password request too. Final text is in stripe-owner-steps.md step 7; prod needs the same template in January (REL-1).
2. Never to owner-made member logins with no real inbox: addresses ending in .invalid (kids.ohh-steward.invalid, members.ohh-steward.invalid) are skipped.

Risk: low-medium (sign-up path, mail). No migration.
