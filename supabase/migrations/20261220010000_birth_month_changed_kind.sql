-- STEW-174 Edit a child's birth month and year (documentation/dips/DIP-STEW-174.md D-6).
-- One-time DDL; no user input. The new history kind is added on its own, because Postgres
-- needs an enum value committed before a function in a later migration uses it.
alter type public.audit_kind add value 'birth_month_changed';
