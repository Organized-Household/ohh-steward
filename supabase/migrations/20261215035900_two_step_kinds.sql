-- S3.6 two-step sign-in (DIP-S3.6 D-2), part 1: new enum values.
-- In their own migration so the next one can use them (an added enum value can't be used in
-- the transaction that adds it).
alter type public.audit_kind add value 'two_step_removed';
alter type public.notice_kind add value 'two_step_removed';
