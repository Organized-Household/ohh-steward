// The owner's 18+ statement on the sign-up page (DIP-S4.6, OC-9). The page shows `wording`; the
// server records `version`. The database keeps the same words for each version
// (private.age_attestation_wordings), so a new wording needs a new version and a migration.
export const AGE_ATTESTATION = {
  version: 'age-18-v1',
  wording: "I'm 18 or older, and I'm the adult setting up this household.",
} as const;
