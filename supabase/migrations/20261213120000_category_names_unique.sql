-- S5.4 Household categories (documentation/dips/DIP-S5.4.md).
-- One-time DDL; no user input. AC4: a category name may not repeat a live category of the same
-- household, ignoring case and outer spaces (D-1). Another household may use the same name, and
-- a deleted category's name may be used again. Grants and policies are unchanged (D-2): parents
-- write through the S2.4 rules, everyone else is refused.
create unique index categories_household_name_live_key
  on public.categories (household_id, lower(btrim(name)))
  where deleted_at is null;

comment on index public.categories_household_name_live_key is
  'S5.4 AC4: one live category per name in a household, ignoring case and outer spaces.';
