-- S3.7 owner-made logins (DIP-S3.7 D-1, D-3), part 1: new enum values.
-- In their own migration so the next one can use them (an added enum value can't be used in
-- the transaction that adds it).
alter type public.sign_in_type add value 'username_password';
alter type public.audit_kind add value 'password_set';
alter type public.audit_kind add value 'password_reset';
