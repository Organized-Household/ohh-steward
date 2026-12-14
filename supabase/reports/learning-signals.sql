-- Learning signals report (STEW-111, DIP-STEW-111).
--
-- READ ONLY. Run this on the dev project until REL-1, in the Supabase SQL editor, by the owner.
-- Nothing gets copied out of the editor: read the figures there and close it.
--
-- One row per child under 18. Children and households show only opaque labels (no names, no
-- birth months). Columns:
--   weeks_with_entry / weeks_counted     weeks (Mon to Sun) with an entry the child made (M1)
--   goals_reached / goals_total          goals at or above their target (M2)
--   days_within_limit / days_counted     days since the daily limit was set, to yesterday (M3)

begin transaction read only;

select * from private.learning_signals();

rollback;
