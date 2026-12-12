# Database tests

`supabase test db` runs every file in `database/` against a fresh local Supabase stack built from the migrations (CI job `db-tests`, DIP-S2.1 D-6). Every file runs inside one transaction and ends in `rollback`. Names and e-mail addresses are invented; e-mail addresses use `@example.invalid`.

| File | Story |
|---|---|
| `database/s2_1_households_people.test.sql` | S2.1 Households and people |
| `database/s2_2_budgets_money.test.sql` | S2.2 Budgets and money |
| `database/s2_3_teaching_tables.test.sql` | S2.3 Teaching tables |
| `database/s2_4_access_rules.test.sql` | S2.4 Access rules |
| `database/s2_5_access_suite.test.sql` | S2.5 Access suite (below) |
| `database/s3_2_child_sign_in.test.sql` | S3.2 Username and PIN sign-in for children (route tests: `tooling/db-tests/kid-sign-in.routes.test.ts`) |

## Access suite coverage (S2.5)

The access suite (DIP-S2.5) checks every FC-04 combination as a grid: for each cell, whether a person can read a budget (the budget and its transactions) and whether they can add a transaction to it, run as the real `authenticated` role. Each assertion's message starts with its case id. Households: **k** (Pacific/Kiritimati, UTC+14), **p** (Pacific/Pago_Pago, UTC−11), **d** (America/Toronto, deleted during the test). A repository test (`tooling/repo-checks/access-suite.test.ts`) fails if a case id is in this table and not in the suite, or the other way round.

| FC-04 combination | Case ids | What is checked |
|---|---|---|
| Parent and parent, visibility on | PP-1 | Each parent reads the other's budget and cannot write it |
| Parent and parent, visibility off | PP-2 | Neither parent reads the other's budget; each keeps their own |
| Parent and parent, visibility back on | PP-3 | Both read again; neither writes the other's |
| Parent and the household budget | HB-1, HB-2 | Both parents read and write it, with visibility on and off |
| Parent and child under 18 | PC-1, PC-2 | Parents read and write the child's budget, with visibility on and off and after the child signs in |
| Parent and child 18 or over | PC-3, PC-4 | A child turning 18 today: parents write until the first sign-in, then only read |
| Child with no app access, before 18 | NA-1, NA-4 | Parents write the budget before and after the child's first sign-in |
| Child with no app access, after 18 | NA-2 | Parents still write the budget while the child has never signed in |
| Child with no app access, after first sign-in | NA-3 | Parents only read; the child reads and writes their own |
| Other adult | OA-1, OA-2 | Parents never read it; the other adult reads only their own budget |
| Child and child | CC-1, CC-2 | A child reads and writes only their own budget, under and over 18 |
| Child and the household budget | CH-1, CH-2 | A child never reads it, under and over 18 |
| Child and parent or other adult | CP-1, CP-2 | A child never reads a parent's or the other adult's budget |
| A second household | SH-1 | Nobody reads or writes another household's budgets |
| A deleted household | DH-1, DH-2 | Before: as usual. After: former members read nothing, a new sign-in restores nothing, other households unchanged |
| 18th birthday in the household time zone | BD-1, BD-2, BD-3, BD-4 | 18 today is 18, 18 tomorrow is not, in both zones |
| Midnight and the daily limit | MN-1, MN-2 | Yesterday's and today's spending stay within the limit; a future-dated purchase counts against today |
| No session, no person | AN-1 | `anon` and a signed-in user with no person read nothing |
