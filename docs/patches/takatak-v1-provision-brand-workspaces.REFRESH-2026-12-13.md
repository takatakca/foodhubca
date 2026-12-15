# Refresh of the takatak-v1 brand-workspace patch against current main (2026-12-13)

Nothing was written to `takatak-v1`: its Drive-master status is "GARÉ — LECTURE SEULE ABSOLUE" (still there on 2026-12-13, no
note or board comment lifts it). Everything below was done in a throwaway local copy with its git remote removed.

**Base used:** `takatak-v1` `main` `d807861` (PR #598, 2026-12-13). The patch in this folder is built on `b3282f3` (2026-10-09).

## Result of applying `takatak-v1-provision-brand-workspaces.patch` to `d807861`

- All new files apply cleanly: `scripts/provision-workspaces.ts`, `scripts/provision-workspaces-tests.ts`,
  `scripts/provision-workspaces-db-tests.ts`, `scripts/examples/provision-workspaces.example.json`,
  `src/lib/provisioning/workspace-provisioning-policy.ts`, `src/lib/provisioning/workspace-provisioning-runner.ts`,
  `docs/WORKSPACE_PROVISIONING.md`.
- Three hunks need a hand merge because the surrounding lines moved:
  1. `package.json`: add after `"ops:twilio-check": ...`:
     ```
     "provision:workspaces": "tsx --require ./scripts/register-server-only.cjs scripts/provision-workspaces.ts",
     "qa:provision-workspaces": "tsx scripts/provision-workspaces-tests.ts",
     "qa:provision-workspaces-db": "tsx --require ./scripts/register-server-only.cjs scripts/provision-workspaces-db-tests.ts",
     ```
  2. `.github/workflows/ci.yml`: one step "Workspace provisioning script (pure plan, no DB)" running
     `npm run qa:provision-workspaces` before "Secret scan" applies on its own; the second step (below) goes right after the
     `qa:lead-order-billing-db` step:
     ```
     - name: Workspace provisioning script against the ephemeral database
       env:
         NODE_ENV: development
       run: npm run qa:provision-workspaces-db
     ```
  3. `WORKLOG.md`: the October line is stale; write a new one when the work is really claimed.

## Proof run on `d807861` + patch + the hand merge (scratch copy)

| Check | Result |
|---|---|
| `npm ci` | passed |
| `npx prisma generate` | passed |
| `npm run typecheck` | exit 0 |
| `eslint` on the new files | 0 errors (3 "file ignored by pattern" warnings, the scripts folder is ignored) |
| `npm run qa:provision-workspaces` (pure plan, no database) | all provisioning policy tests passed |
| `npm run qa:provision-workspaces-db` | **not run**: `takatak-v1`'s CI uses a local Supabase stack (the migrations need the `auth` schema; a plain Postgres 16 stops with `schema "auth" does not exist`) and this cloud session has no Supabase CLI |

## What a session that is allowed to write must still do

1. Ask Matt to lift the lock for this one job (or note the need in the Drive "file B" as the master requires).
2. Check `takatak-v1` `main` again, branch from it, apply the patch and the three hand-merged hunks above.
3. Run the DB test in CI (it refuses any non-loopback `DATABASE_URL`), then open the PR.
4. Never run the script against a real database without Matt's approval of the JSON file and of the invitations.
