-- STEW-155 Edit a person's name (documentation/dips/DIP-STEW-155.md D-3).
-- One-time DDL; no user input. The new history kind is added on its own, because Postgres
-- needs an enum value committed before a function or trigger in a later migration uses it.
alter type public.audit_kind add value 'name_changed';
