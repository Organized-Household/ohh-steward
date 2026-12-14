import type { PlanId } from './plans';

// The owner's 18+ statement on the sign-up page (DIP-S4.6, OC-9; DIP-STEW-142 D-3). The page shows
// `wording`; the server records `version`. The database keeps the same words for each version
// (private.age_attestation_wordings), so a new wording needs a new version and a migration.
// Family keeps age-18-v1; Individual has its own words, because one person sets up an account,
// not a household.
export const AGE_ATTESTATIONS = {
  family: {
    version: 'age-18-v1',
    wording: "I'm 18 or older, and I'm the adult setting up this household.",
  },
  individual: {
    version: 'age-18-individual-v1',
    wording: "I'm 18 or older, and I'm setting up this account.",
  },
} as const satisfies Record<PlanId, { version: string; wording: string }>;

/** The Family statement (unchanged since S4.6). */
export const AGE_ATTESTATION = AGE_ATTESTATIONS.family;

/** The statement for a plan: the page shows its wording, the server records its version. */
export function ageAttestationFor(plan: PlanId): { version: string; wording: string } {
  return AGE_ATTESTATIONS[plan];
}
