# Admin RBAC (`/operator`) & Isolated TEST MODE Runbook

> **Release Gate:** Do NOT run owner bootstrap or production test-product seeding until independent Security QA and Product Owner acceptance are completed.

## 1. Migration & Least-Privilege DB Role Order

Migration `drizzle/migrations/0047_admin_rbac_and_test_mode.sql` is strictly additive:
- Adds `admin_roles`, `admin_role_audit_log`, `test_seed_batches`.
- Adds nullable `auth_sessions.step_up_verified_at`.
- Adds nullable `test_batch_id` (with `ON DELETE RESTRICT` FK to `test_seed_batches(batch_id)`) to `sellers`, `locations`, `offers`, `photos`.

Run in this exact order using the migrator DB credentials:

```bash
pnpm db:migrate
pnpm db:provision-app-role
```

Verify that:
1. `pnpm db:migrate` finishes cleanly and is idempotent on repeat.
2. `pnpm db:provision-app-role` grants DML-only (`SELECT, INSERT, UPDATE, DELETE`) on application tables including `admin_roles` and `test_seed_batches`, while enforcing **strictly append-only privileges (`SELECT, INSERT` ONLY; NEVER `UPDATE`, `DELETE`, or `TRUNCATE`)** on `public.admin_role_audit_log` for `KAIDA_APP_DB_USER` (`kaida_app`), with zero DDL or superuser privileges.
3. `pnpm deploy:preflight` (online check via `verifyAppDatabaseRoleLeastPrivilege`) verifies both least-privilege role attributes and exact `SELECT=true, INSERT=true, UPDATE=false, DELETE=false, TRUNCATE=false` privileges on `public.admin_role_audit_log`.

## 2. Safe `OWNER` Bootstrap (Root / Owner-Assisted Only)

Prerequisites:
- The intended `OWNER` must have already completed at least one real OTP login (SMS or Telegram) in ASTAP so their verified `users` record exists.
- Never pass phone numbers as CLI arguments, never write them into files/git/docs, and never log unmasked phones.

Interactive hidden TTY prompt (recommended):

```bash
pnpm admin:bootstrap-owner
```

Or via process-only environment variable (cleared immediately after execution):

```bash
ASTAP_BOOTSTRAP_OWNER_PHONE="+7XXXXXXXXXX" pnpm admin:bootstrap-owner
```

Safety invariants enforced by the CLI + DB:
- Fails closed if no verified `users` row exists for the phone.
- Fails closed if an active `OWNER` already exists (enforced in both transaction logic and DB partial unique index `admin_roles_single_active_owner_uq`).
- Inserts `admin_roles (role='owner')` and `admin_role_audit_log (action='bootstrap_owner')` atomically.
- Logs only the masked phone (`+7 *** ***-XX-XX`) and `userId`.

## 3. Legacy `OPERATOR_PHONES` Transition & Strict Cutover

- While `ADMIN_RBAC_STRICT` is unset (default), phones listed in `OPERATOR_PHONES` map strictly to `superuser` (never `owner`) **unless** a revoked row exists in `admin_roles` for that user.
- Revoking a `superuser` in `/operator/access` writes `revoked_at = now()` in `admin_roles`, which **immediately** blocks access on the very next request and overrides `OPERATOR_PHONES`.
- Once `OWNER` and all needed `SUPERUSER` accounts are provisioned in `admin_roles`, set `ADMIN_RBAC_STRICT=1` in the runtime environment to disable legacy `OPERATOR_PHONES` fallback completely.

## 4. Isolated TEST MODE & 20 Synthetic Food Products

All 20 distinct synthetic food product cards (`product_count = 20`, 21 offer rows `offer_count = 21` preserving the 2-point shared card scenario with a distinct `priceOwn: true` price on point 2) live under an explicit `test_batch_id` namespace and are invisible to ordinary buyers, public photo sync (`PUBLIC_PHOTO_DIR`), search examples, typo vocabulary, push reminders, favourites, reports, visit outcomes, translation, archive purge, and analytics.

### 4.1 Dry-run validation (no DB or disk writes)

```bash
pnpm test-products:seed --dry-run
```

### 4.2 Idempotent apply (exact 20 distinct product cards / 21 offer rows)

```bash
pnpm test-products:seed --apply --batch-id astap-food-test-v1
```

Re-running `--apply` with the same `--batch-id` is a safe no-op (`status=already_exists`) after asserting exact 20 distinct product cards and 21 offer rows.

### 4.3 Full transactional rollback (DB + disk photo cleanup)

```bash
pnpm test-products:seed --rollback --batch-id astap-food-test-v1
```

Rollback deletes strictly rows tagged with `test_batch_id = 'astap-food-test-v1'` (`offer_card_removals`, `offer_photos`, `offers`, `photos`, `locations`, `sellers`, `test_seed_batches`, and the synthetic owner user `+99900000001` if unreferenced) and removes only that batch's `.display.webp` / `.thumb.webp` files from `PHOTO_STORAGE_DIR`.

Post-rollback verification SQL:

```sql
SELECT count(*) FROM test_seed_batches WHERE batch_id = 'astap-food-test-v1';
SELECT count(*) FROM offers WHERE test_batch_id = 'astap-food-test-v1';
SELECT count(*) FROM photos WHERE test_batch_id = 'astap-food-test-v1';
SELECT count(*) FROM locations WHERE test_batch_id = 'astap-food-test-v1';
SELECT count(*) FROM sellers WHERE test_batch_id = 'astap-food-test-v1';
```

All 5 counts must be `0`.

## 5. Emergency Revocation & Schema Rollback Plan

### 5.1 Emergency revocation of a `SUPERUSER`
- Preferred: revoke via `/operator/access` as `OWNER` (fresh OTP session within 10 minutes).
- Break-glass SQL (migrator role):

```sql
UPDATE admin_roles
SET revoked_at = now()
WHERE user_id = '<target-user-uuid>' AND role = 'superuser' AND revoked_at IS NULL;
```

Access and TEST MODE stop working immediately on the next request.

### 5.2 Full feature rollback (if migration 0047 must be reverted before production use)
1. Roll back all test batches via `pnpm test-products:seed --rollback --batch-id <id>` (confirm 0 rows in `test_seed_batches` and `test_batch_id IS NOT NULL`).
2. Deploy previous application revision.
3. Only if strictly required on a non-production/pre-release DB, drop the additive columns and tables in reverse dependency order (`offers/photos/locations/sellers.test_batch_id`, `test_seed_batches`, `auth_sessions.step_up_verified_at`, `admin_role_audit_log`, `admin_roles`). Never drop audit tables once production RBAC actions have occurred.
