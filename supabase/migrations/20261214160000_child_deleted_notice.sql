-- S3.4 Delete my account (documentation/dips/DIP-S3.4.md D-1).
-- One-time DDL; no user input. A new notice kind, alone in its own file: a value added to an enum
-- can't be used in the transaction that adds it, and the next migration uses it.
alter type public.notice_kind add value 'child_deleted_account';
