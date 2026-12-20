# Current state · Verifying PH2 (`pilot-db-roles-pool-backups`) on `slice/pilot-db-roles-pool-backups` (2026-12-20)

This is a concise operational snapshot, not the canonical queue. Queue: `docs/product/EXECUTION_PLAN.md`; approved visual authority: `docs/product/DESIGN_BASELINE.md`. Verify GitHub SHA, tags and CI directly before acting.

## Verified main checkpoint

- **Current `main` HEAD (`origin/main`):** `c20a58a943b54f8bfed678474e17fa775403cb22` (PR #363 `PH1` merge, 2026-12-20; `KAIDA verify` `50669642809` PASS, `CodeQL` `50669642727` PASS, `OpenSSF Scorecard` `50669642717` PASS).
- **Latest checkpoint tag (`origin`):** `v0.0.155-pilot-deps-docker-build` (`32999005ad1422c5ff2741deef7a08aebfabb156 -> c20a58a943b54f8bfed678474e17fa775403cb22`, `KAIDA Controller`: `CHECKPOINT APPROVED`).
- **Active branch:** `slice/pilot-db-roles-pool-backups` (from `c20a58a`).

## Last completed

- **PH1 (`pilot-deps-docker-build`) — CLOSED (`v0.0.155-pilot-deps-docker-build`, PR #363, `c20a58a`, 2026-12-20).**
- **PH2 (`pilot-db-roles-pool-backups`) — Implemented via TDD per approved `docs/slices/pilot-db-roles-pool-backups/SLICE_CONTRACT.md`:**
  1. Least-privilege runtime DB role (`KAIDA_APP_DB_USER` / `KAIDA_APP_DB_PASSWORD`, `pnpm db:provision-app-role` in `src/db/provision-app-role.ts` + `src/cli/provision-app-db-role.ts`, `ops/deployment/up.ts`, `ops/deployment/preflight-rules.ts`, `ops/deployment/preflight.ts`) + `restart: unless-stopped` on `postgres` in `ops/deployment/docker-compose.yml`.
  2. `pg` pool sizing (`max = 15`, `DATABASE_POOL_MAX`) + `statement_timeout = 15_000` ms (`DATABASE_STATEMENT_TIMEOUT_MS`) in `src/db/client.ts` (disabled for bulk CLI imports), `timeout: 10_000` ms in `createWebPushSender`, and session advisory lock (`withReminderRunLock`) executing Web Push network calls outside open SQL transactions in `runActualityReminders`.
  3. Autonomous `ops/deployment/scripts/rotate-backups.sh` (`100755`, `umask 077`, `0700` permissions) + `pack-staged` in `ops/backup-restore/cli.ts` creating consistent MVCC R2 bundles via `--network none` `kaida-tools` without host Node/`pnpm` or `docker.sock`.

## Current task & next action

- **Current task:** local verification (`lint`, `typecheck`, `test:unit`, live PostgreSQL 18 + Linux Docker integration tests, `build`) and independent `KAIDA Controller` pre-PR audit for **PH2 (`pilot-db-roles-pool-backups`)**.
- **Verification seams (`PH2`):**
  - `tests/unit/deployment-preflight.test.ts` + `tests/integration/app-db-role.test.ts` — catches missing/reused `KAIDA_APP_DB_*` credentials, missing `postgres` `restart: unless-stopped`, `SUPERUSER`/`BYPASSRLS`/`CREATE` privilege leaks, and verifies runtime DML/sequences/triggers/`LISTEN` vs `42501` DDL/TRUNCATE denial.
  - `tests/unit/db-pool-and-push-timeout.test.ts` + `tests/integration/actuality-reminders.test.ts` — catches runaway queries (`57014`), missing Web Push socket timeout, `'idle in transaction'` connections during `send`, and advisory lock leaks on failure.
  - `tests/integration/rotate-backups-autonomous.test.ts` — catches missing `100755` bit, non-`0700` backup permissions, hidden host `node`/`pnpm` dependency, and verifies full R2 `backup:restore` + `backup:verify` into a clean PostgreSQL 18 container.
- **Next action:** pass `KAIDA Controller` pre-PR audit, commit & push `slice/pilot-db-roles-pool-backups`, open PR, wait for green branch CI, merge, verify merged-main CI, and push annotated tag `v0.0.156-pilot-db-roles-pool-backups`.

## Unclosed risks and constraints

- **Communication with PO:** speak plain human Russian without technical acronyms, library names, or Docker/SQL flags; reserve questions for real product/UX/budget decisions and explicit slice-start authorization.
- **VPS purchase on hold until `PH2–PH6` close:** PS.kz Basic-3 (4 vCPU, 4 GB RAM, 80 GB SSD, Almaty).
- Never commit `tmp/`, `scripts/`, `.vscode/`, personal PO review file or model identifiers.
