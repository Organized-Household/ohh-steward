#!/usr/bin/env bash
# CI only, against the local Supabase stack (PGHOST/PGPORT/PGUSER/PGPASSWORD/PGDATABASE set by the
# job). Two households: "Remove test" (owner + a child login) and "Keep test" (owner = the guarded
# login). Runs remove-test-account.sql with made-up hashes: a preview (nothing may change), an apply
# (only "Remove test" and its two logins go), a second apply (nothing to remove), and the guard
# (the script stops when the guarded login is a member).
set -euo pipefail
cd "$(dirname "$0")/../../.."

q() { psql -X -A -t -v ON_ERROR_STOP=1 -c "$1"; }
fail() { echo "FAIL: $*" >&2; exit 1; }
sha() { printf '%s' "$1" | sha256sum | cut -d' ' -f1; }

REMOVE=remove-owner@example.invalid
KEEP=keep-owner@example.invalid
RH=$(sha "$REMOVE"); KH=$(sha "$KEEP")

make_household() {  # name, owner email, child email (optional)
  q "do \$\$
  declare h uuid := gen_random_uuid(); o uuid := gen_random_uuid(); u uuid := gen_random_uuid();
          c uuid := gen_random_uuid(); cu uuid := gen_random_uuid();
  begin
    insert into auth.users (id, aud, role, email) values (u, 'authenticated', 'authenticated', '$2');
    set constraints all deferred;
    insert into steward.households (id, name, owner_person_id, time_zone) values (h, '$1', o, 'America/Toronto');
    insert into steward.people (id, household_id, auth_user_id, display_name, role, sign_in_type)
      values (o, h, u, 'Owner', 'parent', 'email');
    set constraints all immediate;
    if '$3' <> '' then
      insert into auth.users (id, aud, role, email) values (cu, 'authenticated', 'authenticated', '$3');
      insert into steward.people (id, household_id, auth_user_id, display_name, role, sign_in_type, birth_month)
        values (c, h, cu, 'Kid', 'child', 'email', date '2015-04-01');
    end if;
  end \$\$"
}
run() { psql -X -v ON_ERROR_STOP=1 -v remove_hash="$RH" -v keep_hash="$KH" "$@" -f supabase/dev-sample/remove-test-account.sql 2>&1; }
state() { q "select (select count(*) from steward.households) || ',' || (select count(*) from auth.users) || ',' || (select count(*) from steward.people) || ',' || (select count(*) from steward.budgets)"; }

make_household 'Remove test' "$REMOVE" remove-kid@example.invalid
make_household 'Keep test' "$KEEP" ''
before=$(state)

echo "== preview"
run | tee /tmp/remove-preview.txt
grep -q 'RESULT: preview only' /tmp/remove-preview.txt || fail "preview did not finish"
grep -q 'Sign-ins: 2' /tmp/remove-preview.txt || fail "preview did not count the two logins"
[ "$(state)" = "$before" ] || fail "the preview changed the database"

echo "== apply"
run -v apply=on | tee /tmp/remove-apply.txt
grep -q 'RESULT: applied' /tmp/remove-apply.txt || fail "apply did not finish"
[ "$(q "select count(*) from steward.households where name = 'Remove test'")" = 0 ] || fail "household still there"
[ "$(q "select count(*) from steward.households where name = 'Keep test'")" = 1 ] || fail "the other household went"
[ "$(q "select count(*) from auth.users where email in ('$REMOVE', 'remove-kid@example.invalid')")" = 0 ] || fail "logins still there"
[ "$(q "select count(*) from auth.users where email = '$KEEP'")" = 1 ] || fail "the guarded login went"

echo "== apply again"
run -v apply=on | tee /tmp/remove-again.txt
grep -q 'No sign-in has that email' /tmp/remove-again.txt || fail "second run should find nothing"

echo "== guard"
# A new "Remove test" household whose child login is the guarded one (made-up hash for this run).
make_household 'Remove test' "$REMOVE" guarded-kid@example.invalid
guard_before=$(state)
if psql -X -v ON_ERROR_STOP=1 -v remove_hash="$RH" -v keep_hash="$(sha guarded-kid@example.invalid)" -v apply=on \
     -f supabase/dev-sample/remove-test-account.sql > /tmp/remove-guard.txt 2>&1; then
  fail "the guard did not stop the run"
fi
grep -q "reviewer's login is in this household" /tmp/remove-guard.txt || { cat /tmp/remove-guard.txt; fail "the guard message is missing"; }
[ "$(state)" = "$guard_before" ] || fail "the stopped run changed the database"
echo "OK: remove-test-account.sql"
