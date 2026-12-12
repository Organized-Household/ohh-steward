-- S2.4 Row level security for the visibility rules (documentation/dips/DIP-S2.4.md).
-- One-time DDL; no user input. Policies decide who sees and changes each row; grants
-- decide which columns a client may write at all.

-- 1. Helper functions (private; ATD §3.4) ---------------------------------------------

-- The signed-in caller's active person. At most one row (auth_user_id is unique).
create function private.current_person()
returns table (person_id uuid, household_id uuid, role public.person_role, is_owner boolean)
language sql stable security definer set search_path = '' as $$
  select p.id, p.household_id, p.role, h.owner_person_id = p.id
  from public.people p
  join public.households h on h.id = p.household_id
  where p.auth_user_id = auth.uid()
    and p.status = 'active'
    and p.deleted_at is null
$$;
comment on function private.current_person() is 'The signed-in caller''s active, not deleted person: id, household, role and whether they are the account owner. No row when there is none.';

-- A parent may change a child's budget while the child is under 18, or, at 18 or over,
-- until the child's first sign-in (Backlog S2.4 AC3; DIP-S2.4 D-2).
create function private.parent_can_edit_child(p_child_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select p.role = 'child'
       and (private.is_minor(p.id) or p.first_signed_in_at is null)
    from public.people p
    where p.id = p_child_id
  ), false)
$$;
comment on function private.parent_can_edit_child(uuid) is 'True while the child is under 18 in the household time zone, or has never signed in. False for anyone else or an unknown id.';

-- Who may see a budget (PIB §6.2 Visibility).
create function private.can_view_budget(p_budget_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case
      when b.kind = 'household' then me.role = 'parent'
      when b.owner_person_id = me.person_id then true
      when me.role <> 'parent' then false
      when o.role = 'child' then true
      when o.role = 'parent' then h.parent_visibility
      else false
    end
    from public.budgets b
    join private.current_person() me on me.household_id = b.household_id
    join public.households h on h.id = b.household_id
    left join public.people o on o.id = b.owner_person_id
    where b.id = p_budget_id
  ), false)
$$;
comment on function private.can_view_budget(uuid) is 'Own budget; the household budget and children''s budgets for a parent; the other parent''s budget while parent visibility is on. Never an other adult''s budget or another child''s.';

-- Who may change what is in a budget. Archived budgets are read-only.
create function private.can_edit_budget(p_budget_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select b.archived_at is null and case
      when b.kind = 'household' then me.role = 'parent'
      when b.owner_person_id = me.person_id then true
      when me.role = 'parent' and o.role = 'child' then private.parent_can_edit_child(o.id)
      else false
    end
    from public.budgets b
    join private.current_person() me on me.household_id = b.household_id
    left join public.people o on o.id = b.owner_person_id
    where b.id = p_budget_id
  ), false)
$$;
comment on function private.can_edit_budget(uuid) is 'Own budget; the household budget for a parent; a child''s budget for a parent while parent_can_edit_child. Never another parent''s or an other adult''s. False for an archived budget.';

revoke all on function private.current_person() from public, anon, authenticated;
revoke all on function private.parent_can_edit_child(uuid) from public, anon, authenticated;
revoke all on function private.can_view_budget(uuid) from public, anon, authenticated;
revoke all on function private.can_edit_budget(uuid) from public, anon, authenticated;

-- Policies run with the caller's rights, so the caller needs these three (DIP-S2.4 D-12).
-- PostgREST does not expose the private schema, so clients cannot call them directly.
grant usage on schema private to authenticated;
grant execute on function private.current_person() to authenticated;
grant execute on function private.can_view_budget(uuid) to authenticated;
grant execute on function private.can_edit_budget(uuid) to authenticated;

-- 2. Table privileges (DIP-S2.4 D-4) ---------------------------------------------------
-- anon keeps SELECT only (no policy gives it a row); authenticated gets exactly the
-- columns below. TRUNCATE, REFERENCES and TRIGGER go from both.
revoke all on table
  public.currency, public.households, public.people, public.budgets, public.categories,
  public.periods, public.budget_lines, public.balance_records, public.transactions,
  public.allowance_schedules, public.allowance_entries, public.daily_limits,
  public.purchase_requests, public.notices, public.balance_record_totals
  from anon, authenticated;
grant select on table
  public.currency, public.households, public.people, public.budgets, public.categories,
  public.periods, public.budget_lines, public.balance_records, public.transactions,
  public.allowance_schedules, public.allowance_entries, public.daily_limits,
  public.purchase_requests, public.notices, public.balance_record_totals
  to anon;

grant select on table
  public.currency, public.households, public.budgets, public.categories,
  public.periods, public.budget_lines, public.balance_records, public.transactions,
  public.allowance_schedules, public.allowance_entries, public.daily_limits,
  public.purchase_requests, public.notices, public.balance_record_totals
  to authenticated;
grant select (id, household_id, display_name, role, status, deleted_at, created_at)
  on table public.people to authenticated;

grant update (parent_visibility) on table public.households to authenticated;
grant insert (household_id, name), update (name, deleted_at) on table public.categories to authenticated;
grant update (name, currency) on table public.budgets to authenticated;
grant insert (household_id, budget_id, start_date, end_date) on table public.periods to authenticated;
grant insert (household_id, period_id, category_id, planned_amount),
      update (category_id, planned_amount), delete
  on table public.budget_lines to authenticated;
grant insert (household_id, budget_id, kind, name, currency, opening_balance, target_amount,
              target_date, is_main_spending),
      update (name, opening_balance, target_amount, target_date, is_main_spending,
              archived_at, deleted_at)
  on table public.balance_records to authenticated;
grant insert (household_id, budget_id, balance_record_id, category_id, direction, amount,
              description, occurred_on, occurred_at_time, store),
      update (balance_record_id, category_id, direction, amount, description, occurred_on,
              occurred_at_time, store, deleted_at)
  on table public.transactions to authenticated;
grant insert (household_id, budget_id, child_person_id, amount, frequency, day, start_date,
              destination_record_id, active),
      update (amount, frequency, day, start_date, destination_record_id, active)
  on table public.allowance_schedules to authenticated;
grant insert (household_id, child_person_id, amount), update (amount), delete
  on table public.daily_limits to authenticated;
grant insert (household_id, budget_id, child_person_id, amount, description, category_id,
              balance_record_id, reason)
  on table public.purchase_requests to authenticated;
grant update (read_at) on table public.notices to authenticated;

-- 3. Policies (all for signed-in callers only) ------------------------------------------

-- Reference data.
create policy currency_read on public.currency for select to authenticated using (true);

-- Households: members read; only the owner may change parent visibility (AC5).
create policy households_read on public.households for select to authenticated
  using (id = (select me.household_id from private.current_person() me));
create policy households_owner_update on public.households for update to authenticated
  using (id = (select me.household_id from private.current_person() me))
  with check (id = (select me.household_id from private.current_person() me where me.is_owner));

-- People: members read display fields of their own household.
create policy people_read on public.people for select to authenticated
  using (household_id = (select me.household_id from private.current_person() me));

-- Categories: members read; parents add and change.
create policy categories_read on public.categories for select to authenticated
  using (household_id = (select me.household_id from private.current_person() me));
create policy categories_parent_insert on public.categories for insert to authenticated
  with check (household_id = (select me.household_id from private.current_person() me where me.role = 'parent'));
create policy categories_parent_update on public.categories for update to authenticated
  using (household_id = (select me.household_id from private.current_person() me where me.role = 'parent'))
  with check (household_id = (select me.household_id from private.current_person() me where me.role = 'parent'));

-- Budgets.
create policy budgets_read on public.budgets for select to authenticated
  using (private.can_view_budget(id));
create policy budgets_update on public.budgets for update to authenticated
  using (private.can_edit_budget(id)) with check (private.can_edit_budget(id));

-- Periods.
create policy periods_read on public.periods for select to authenticated
  using (private.can_view_budget(budget_id));
create policy periods_insert on public.periods for insert to authenticated
  with check (private.can_edit_budget(budget_id));

-- Planned amounts, through their period's budget.
create policy budget_lines_read on public.budget_lines for select to authenticated
  using (exists (select 1 from public.periods p
                 where p.id = budget_lines.period_id and private.can_view_budget(p.budget_id)));
create policy budget_lines_insert on public.budget_lines for insert to authenticated
  with check (exists (select 1 from public.periods p
                      where p.id = budget_lines.period_id and private.can_edit_budget(p.budget_id)));
create policy budget_lines_update on public.budget_lines for update to authenticated
  using (exists (select 1 from public.periods p
                 where p.id = budget_lines.period_id and private.can_edit_budget(p.budget_id)))
  with check (exists (select 1 from public.periods p
                      where p.id = budget_lines.period_id and private.can_edit_budget(p.budget_id)));
create policy budget_lines_delete on public.budget_lines for delete to authenticated
  using (exists (select 1 from public.periods p
                 where p.id = budget_lines.period_id and private.can_edit_budget(p.budget_id)));

-- Accounts, savings and goals.
create policy balance_records_read on public.balance_records for select to authenticated
  using (private.can_view_budget(budget_id));
create policy balance_records_insert on public.balance_records for insert to authenticated
  with check (private.can_edit_budget(budget_id));
create policy balance_records_update on public.balance_records for update to authenticated
  using (private.can_edit_budget(budget_id)) with check (private.can_edit_budget(budget_id));

-- Transactions.
create policy transactions_read on public.transactions for select to authenticated
  using (private.can_view_budget(budget_id));
create policy transactions_insert on public.transactions for insert to authenticated
  with check (private.can_edit_budget(budget_id));
create policy transactions_update on public.transactions for update to authenticated
  using (private.can_edit_budget(budget_id)) with check (private.can_edit_budget(budget_id));

-- Allowance schedules: the child reads; parents write.
create policy allowance_schedules_read on public.allowance_schedules for select to authenticated
  using (private.can_view_budget(budget_id));
create policy allowance_schedules_parent_insert on public.allowance_schedules for insert to authenticated
  with check (household_id = (select me.household_id from private.current_person() me where me.role = 'parent')
              and private.can_edit_budget(budget_id));
create policy allowance_schedules_parent_update on public.allowance_schedules for update to authenticated
  using (household_id = (select me.household_id from private.current_person() me where me.role = 'parent')
         and private.can_edit_budget(budget_id))
  with check (household_id = (select me.household_id from private.current_person() me where me.role = 'parent')
              and private.can_edit_budget(budget_id));

-- Allowance entries: read only; written by S7.2's and S7.6's functions.
create policy allowance_entries_read on public.allowance_entries for select to authenticated
  using (private.can_view_budget(budget_id));

-- Daily limits: the child and the household's parents read; parents write.
create policy daily_limits_read on public.daily_limits for select to authenticated
  using (child_person_id = (select me.person_id from private.current_person() me)
         or household_id = (select me.household_id from private.current_person() me where me.role = 'parent'));
create policy daily_limits_parent_insert on public.daily_limits for insert to authenticated
  with check (household_id = (select me.household_id from private.current_person() me where me.role = 'parent'));
create policy daily_limits_parent_update on public.daily_limits for update to authenticated
  using (household_id = (select me.household_id from private.current_person() me where me.role = 'parent'))
  with check (household_id = (select me.household_id from private.current_person() me where me.role = 'parent'));
create policy daily_limits_parent_delete on public.daily_limits for delete to authenticated
  using (household_id = (select me.household_id from private.current_person() me where me.role = 'parent'));

-- Purchase requests: the child asks for themself; whoever sees the budget reads.
create policy purchase_requests_read on public.purchase_requests for select to authenticated
  using (private.can_view_budget(budget_id));
create policy purchase_requests_child_insert on public.purchase_requests for insert to authenticated
  with check (child_person_id = (select me.person_id from private.current_person() me where me.role = 'child')
              and private.can_edit_budget(budget_id));

-- Notices: the recipient reads and marks read.
create policy notices_recipient_read on public.notices for select to authenticated
  using (recipient_person_id = (select me.person_id from private.current_person() me));
create policy notices_recipient_update on public.notices for update to authenticated
  using (recipient_person_id = (select me.person_id from private.current_person() me))
  with check (recipient_person_id = (select me.person_id from private.current_person() me));
