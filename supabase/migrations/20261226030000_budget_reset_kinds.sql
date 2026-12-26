-- STEW-200 Reset one member's budget (documentation/dips/DIP-STEW-200.md): the new notice and history
-- kinds, in their own migration so the next one can use them. One-time DDL; no user input.
alter type steward.notice_kind add value 'budget_reset';
alter type steward.notice_kind add value 'budget_reset_undone';
alter type steward.audit_kind add value 'budget_reset';
alter type steward.audit_kind add value 'budget_reset_undone';
