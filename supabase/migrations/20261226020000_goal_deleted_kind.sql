-- STEW-199 (documentation/dips/DIP-STEW-199.md): the notice a child gets when a parent deletes their goal.
-- Its own migration: a new enum value can't be used in the transaction that adds it. One-time DDL.
alter type steward.notice_kind add value 'goal_deleted';
