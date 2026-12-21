# Database runbook (S1.2)

How the OHh Steward database changes. Source: `documentation/dips/DIP-S1.2.md`.

Two rules hold everywhere:

- **CI applies every database change.** Nobody runs SQL or migrations by hand, from a laptop, or through a chat connector, on dev or prod.
- **Prod changes only from `main`, only after the owner approves.** Dev is `poqvothxwmjbtitqtbgh`; prod is `epyrsgsmvorxewmuuexr`.

## Layout

| Path | What it is |
|---|---|
| `migrations/` | Numbered migrations, applied in order by the Supabase CLI. |
| `reset/preview.sql` | Read-only report: what the one-time dev reset would remove, with exact row counts. |
| `reset/generate-reset.sql` | Read-only: prints the reset SQL from the live catalog. Same catalog, same bytes. |
| `reset/dev-reset.sql` | Added in the second S1.2 pull request: the exact SQL the owner approved. |
| `verify/list-objects.sql` | Read-only: the real objects in `public` and the migration history. Last line `public_objects=<n>`. |
| `dev-seed/test-households.sql` | Dev only: gives each email test account with no person a household, with that account as its active parent and owner. Only adds rows; safe to run again. |
| `dev-sample/reel-sample-data.sql` | Dev only: replaces the hand-entered test data in the owner's, ap3's and ap4's budgets of one test household with clean sample data for the reel screenshots. Leaves Aldryn's budget alone and stops if it would change. A push runs a preview that rolls back; only a hand-started run with apply ticked saves. Tested in CI by `dev-sample/test/test-reel-sample-data.sh`. |
| `reports/learning-signals.sql` | Read-only: the owner's learning signals report (STEW-111). See Reports below. |

## Workflows

- **`.github/workflows/db-dev.yml`** runs on every push to `dev` (never on pull requests), in the GitHub environment `dev-database`, with the secret `SUPABASE_DEV_DB_URL`. Each job first checks that the connection string names the dev project and not prod. Jobs, in order:
  1. `preview`: runs `preview.sql` and `generate-reset.sql`, writes both to the job summary with the SQL's SHA-256, and uploads the SQL as the artifact `dev-reset-preview` (kept 7 days). Read only.
  2. `reset`: runs `reset/dev-reset.sql` in one transaction only when all three gates hold, and otherwise writes one line to the summary saying which gate did not:
     - the file is in the commit;
     - its SHA-256 equals the SQL generated from dev in this same run (nothing changed since the owner's yes);
     - the migration history still lists versions with no file in `migrations/` (the reset has not run yet).
  3. `migrate`: skips with "dev reset has not run yet" while that September history is there. Otherwise `supabase db push --dry-run`, then `supabase db push`, then `list-objects.sql` to the summary.
- **`.github/workflows/db-dev-seed.yml`** runs `dev-seed/test-households.sql` on dev, in the environment `dev-database`, behind the same dev check. It runs when the seed changes on `dev`, or by hand: Actions, "DB dev test households", Run workflow, branch `dev`. Accounts that already have a person are skipped, so running it twice changes nothing; the job summary shows how many households it made. Until registration (S4.2) exists, this is how a new test account gets a household.
- **`.github/workflows/db-dev-reel-data.yml`** runs `dev-sample/reel-sample-data.sql` on dev, in the environment `dev-database`, behind the same dev check. A push to `dev` that changes the script runs it as a preview: it does the work, prints what it removed and added, and rolls back. Saving needs a hand-started run: Actions, "DB dev reel sample data", Run workflow, branch `dev`, tick apply.
- **`.github/workflows/db-prod.yml`** is manual only (`workflow_dispatch`), runs only on `main`, in the GitHub environment `production`, which needs the owner's approval. It checks the connection string names prod, then dry run, push and object list.
- **`ci.yml` job `db-scripts`** tests these scripts on pull requests against a throwaway Postgres (`postgres:17.6`, no password, no secrets) and checks that migrations are forward-only against `origin/dev`.

## The one-time dev reset

1. The first S1.2 pull request merges into `dev`. Its `db-dev.yml` run shows the preview; `reset` and `migrate` skip. Nothing changes in the database.
2. Claude reads the preview job's summary and artifact through the GitHub API and shows the owner, quoted exactly: the tables with row counts, the other objects, the objects outside `public` and the full SQL with its SHA-256.
3. The owner says yes to that exact SQL in the conversation. If the generator stopped on an unknown dependency, that is a Blocking Question instead, and nothing is generated.
4. A second pull request commits the artifact byte for byte as `reset/dev-reset.sql` and adds an empty baseline migration. Its description quotes the owner's yes and the SHA-256. The owner approves it on GitHub.
5. Its merge runs the reset (if the SHA-256 still matches), then the baseline, then the object list. If dev changed after the yes, the SHA-256 differs, the reset does not run, and steps 2 to 4 start again.

The reset keeps auth users, storage, extensions and Edge Functions. Outside `public` it removes only what the owner chose (BQ-1, option A): triggers on `auth.users` that call a `public` function, pg_cron jobs, and the September migration history rows. It never uses `CASCADE`, `drop schema` or `truncate`; any unexpected dependency makes the whole transaction roll back.

## Adding a migration

1. Locally: `supabase migration new <snake_case_name>` (Supabase CLI 3.6.0). The file is `migrations/<14-digit timestamp>_<snake_case_name>.sql`.
2. Write the change. One schema story adds exactly one new file.
3. Open a pull request into `dev`. CI checks the name and that no existing migration is changed or deleted.
4. After the owner's approving review and the merge, `db-dev.yml` applies it to dev and lists the objects in the job summary.

Migrations are forward-only. Never edit or delete one that is on `dev`; a fix is a new migration.

## Prod release

At release time, from `main`: run **DB prod** (`db-prod.yml`) from the Actions tab and approve the `production` environment when GitHub asks. The owner adds `SUPABASE_PROD_DB_URL` to that environment when the prod project exists again; until then the job fails safely at its target check.

## Testing the scripts locally

With a local Postgres that allows passwordless connections:

```sh
PGHOST=localhost PGUSER=postgres pnpm run test:db
```

The tests create and drop a scratch database `ohh_reset_scripts_test` and never connect to Supabase.

## Database tests (S2.1 onward)

Schema rules are tested two ways. Both run in the `ci.yml` job `db-tests`, against a local Supabase stack that the CLI starts inside the runner (no secrets, never the hosted projects):

- **pgTAP** files in `tests/database/*.test.sql`, run by `supabase test db`. Each file runs in one transaction and rolls back.
- **Concurrency tests** in `tooling/db-tests/*.test.ts`, run by `pnpm run test:db:stack`. They open two real database sessions at once, which pgTAP cannot do.

The same job checks that `packages/shared/src/database.types.ts` matches `supabase gen types typescript --schema public`. When it differs, the job fails and uploads the freshly generated file as the artifact `generated-database-types`; commit that file unchanged. Never edit it by hand.

To run them locally (needs Docker and Supabase CLI 3.6.0):

```sh
supabase start
supabase migration up
supabase test db
PGHOST=127.0.0.1 PGPORT=54322 PGUSER=postgres PGPASSWORD=postgres PGDATABASE=postgres pnpm run test:db:stack
supabase stop --no-backup
```

Those are the local stack's built-in development credentials, not secrets.

## Reports

Saved read-only queries the owner runs by hand. The AI never runs them.

- `reports/learning-signals.sql` (STEW-111): per child under 18, weeks with an entry, goals reached
  and days within the daily limit (PIB M1 to M3). Open the dev project's SQL editor, paste the file
  and run it. It opens a read-only transaction and rolls back, and shows opaque labels only (no
  names or birth months). Run it on dev until REL-1, and copy nothing out of the editor. The
  function behind it, `private.learning_signals()`, can't be called by any app or client.
