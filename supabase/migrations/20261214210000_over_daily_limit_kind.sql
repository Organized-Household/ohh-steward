-- S7.3 Daily spending limit and "not approved" (documentation/dips/DIP-S7.3.md B-2).
-- One-time DDL; no user input. A new notice kind, alone in its own file: a value added to an enum
-- can't be used in the transaction that adds it, and the next migration uses it.
alter type public.notice_kind add value 'over_daily_limit';
