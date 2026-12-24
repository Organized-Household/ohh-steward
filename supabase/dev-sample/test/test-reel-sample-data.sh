#!/usr/bin/env bash
# CI only, against the local Supabase stack (PGHOST/PGPORT/PGUSER/PGPASSWORD/PGDATABASE set by the
# job). Loads the fixture, runs the reel script as a preview (nothing may change), then applies it
# twice (same result both times) and checks the three budgets, Aldryn's budget and the totals.
set -euo pipefail
cd "$(dirname "$0")/../../.."

q() { psql -X -A -t -v ON_ERROR_STOP=1 -c "$1"; }
fail() { echo "FAIL: $*" >&2; exit 1; }

snapshot() {
  q "select md5(coalesce((select string_agg(x::text, '|' order by x::text) from steward.transactions x), '')
             || coalesce((select string_agg(x::text, '|' order by x::text) from steward.balance_records x), '')
             || coalesce((select string_agg(x::text, '|' order by x::text) from steward.budget_lines x), '')
             || coalesce((select string_agg(x::text, '|' order by x::text) from steward.categories x), '')
             || coalesce((select string_agg(x::text, '|' order by x::text) from steward.periods x), ''))"
}
aldryn() {
  q "select md5(coalesce((select string_agg(x::text, '|' order by x::text) from steward.transactions x
                          join steward.budgets b on b.id = x.budget_id join steward.people p on p.id = b.owner_person_id
                          where p.display_name like 'Aldryn%'), '')
             || coalesce((select string_agg(x::text, '|' order by x::text) from steward.balance_records x
                          join steward.budgets b on b.id = x.budget_id join steward.people p on p.id = b.owner_person_id
                          where p.display_name like 'Aldryn%'), ''))"
}
budget_of() {  # live entries, live accounts, this month's lines for one person
  q "select (select count(*) from steward.transactions t where t.budget_id = b.id and t.deleted_at is null)
            || ',' || (select string_agg(r.name, '/' order by r.name) from steward.balance_records r
                       where r.budget_id = b.id and r.archived_at is null and r.deleted_at is null)
            || ',' || (select count(*) from steward.budget_lines l join steward.periods pe on pe.id = l.period_id
                       where pe.budget_id = b.id
                         and pe.start_date = date_trunc('month', now() at time zone 'America/Toronto')::date)
     from steward.budgets b join steward.people p on p.id = b.owner_person_id
     where b.kind = 'personal' and p.display_name = '$1'"
}

psql -X -q -v ON_ERROR_STOP=1 -f supabase/dev-sample/test/reel-fixture.sql
before=$(snapshot)
aldryn_before=$(aldryn)

echo "== preview"
psql -X -v ON_ERROR_STOP=1 -f supabase/dev-sample/reel-sample-data.sql 2>&1 | tee /tmp/reel-preview.txt
grep -q 'RESULT: preview only' /tmp/reel-preview.txt || fail "preview did not finish"
grep -q "Aldryn's budget: unchanged" /tmp/reel-preview.txt || fail "preview did not check Aldryn's budget"
[ "$(snapshot)" = "$before" ] || fail "the preview changed the database"

for run in 1 2; do
  echo "== apply $run"
  psql -X -v ON_ERROR_STOP=1 -v apply=on -f supabase/dev-sample/reel-sample-data.sql 2>&1 | tee /tmp/reel-apply.txt
  grep -q 'RESULT: applied' /tmp/reel-apply.txt || fail "apply $run did not finish"
  [ "$(aldryn)" = "$aldryn_before" ] || fail "apply $run changed Aldryn's budget"
  got=$(budget_of 'Owner test'); [ "$got" = "24,Auto Maintenance/Chequing/Christmas/wardrobe,8" ] || fail "owner budget after apply $run: $got"
  got=$(budget_of 'AP3'); [ "$got" = "11,Bike fund/Spending,5" ] || fail "ap3 budget after apply $run: $got"
  got=$(budget_of 'Ap4'); [ "$got" = "24,Auto Maintenance/Chequing/Christmas/wardrobe,8" ] || fail "ap4 budget after apply $run: $got"
done

# The kept holding account had its opening balance reset; the messy account is archived, not deleted.
got=$(q "select count(*) from steward.balance_records r join steward.budgets b on b.id = r.budget_id
         join steward.people p on p.id = b.owner_person_id
         where p.display_name = 'Owner test' and r.name = 'Messy account' and r.archived_at is not null")
[ "$got" = "1" ] || fail "messy account not archived: $got"
got=$(q "select opening_balance from steward.balance_records r join steward.budgets b on b.id = r.budget_id
         join steward.people p on p.id = b.owner_person_id
         where p.display_name = 'Owner test' and r.name = 'wardrobe'")
[ "$got" = "120.00" ] || fail "wardrobe opening balance: $got"

# A second household with its own ap3 and ap4 makes the household unclear: the script must stop.
psql -X -q -v ON_ERROR_STOP=1 -f supabase/dev-sample/test/reel-fixture.sql
if psql -X -v ON_ERROR_STOP=1 -f supabase/dev-sample/reel-sample-data.sql >/tmp/reel-two.txt 2>&1; then
  fail "the script ran with two matching households"
fi
grep -q 'Expected exactly one household' /tmp/reel-two.txt || fail "wrong stop message: $(cat /tmp/reel-two.txt)"

echo "Reel sample data script: all checks passed"
