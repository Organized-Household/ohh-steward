-- STEW-142 (documentation/dips/DIP-STEW-142.md D-3). An Individual plan is one person, so its
-- sign-up page asks for its own 18+ statement, without the word "household". The words are kept
-- as their own version, so each saved attestation names the exact words that were shown.
-- age-18-v1 (Family) is unchanged.
insert into private.age_attestation_wordings (version, wording)
  values ('age-18-individual-v1', 'I''m 18 or older, and I''m setting up this account.');
