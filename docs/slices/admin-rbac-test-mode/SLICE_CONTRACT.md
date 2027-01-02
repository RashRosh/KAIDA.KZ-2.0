# Slice Contract: Admin RBAC (`/operator`) + Isolated TEST MODE (20 Synthetic Food Products)

- **Base commit:** `b2bcb0ab68a36be053b3f2cd8905074d17bd3ba2` (`origin/main`)
- **Worktree / Branch:** `admin-rbac-test-mode` (`RashRosh/admin-rbac-test-mode`)
- **Release Gate:** Draft PR only; strict `HOLD merge / deploy / real seed / real owner bootstrap` until independent Security QA + Dot & PO acceptance. Never touch PR `#376`, VPS, DNS, `src/app/seller/kaida.css`, or `public/sw.js`.

## 1. Safe Admin Cabinet RBAC (Extending Existing `/operator`, Zero Duplication)

### 1.1 Schema (`drizzle/migrations/0047_admin_rbac_and_test_mode.sql`)
- `admin_roles`:
  - `user_id` (`uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE`)
  - `role` (`text NOT NULL CHECK (role IN ('owner', 'superuser'))`)
  - `granted_by_user_id` (`uuid NULL REFERENCES users(id)`)
  - `granted_at` (`timestamptz NOT NULL DEFAULT now()`)
  - `revoked_at` (`timestamptz NULL`)
  - `revoked_by_user_id` (`uuid NULL REFERENCES users(id)`)
  - Partial unique index `admin_roles_single_active_owner_uq` on `((1)) WHERE role = 'owner' AND revoked_at IS NULL` (enforces strictly <= 1 active `OWNER` at DB level).
- `admin_role_audit_log`:
  - `id` (`uuid PRIMARY KEY DEFAULT gen_random_uuid()`)
  - `actor_user_id` (`uuid NULL REFERENCES users(id)`)
  - `action` (`text NOT NULL CHECK (action IN ('bootstrap_owner', 'grant_superuser', 'revoke_superuser', 'denied_privilege_change', 'test_mode_enable', 'test_mode_disable'))`)
  - `target_user_id` (`uuid NULL REFERENCES users(id)`)
  - `target_role` (`text NULL CHECK (target_role IS NULL OR target_role IN ('owner', 'superuser'))`)
  - `reason` (`text NULL CHECK (reason IS NULL OR char_length(btrim(reason)) <= 240)`)
  - `created_at` (`timestamptz NOT NULL DEFAULT now()`)
  - Strictly append-only for the runtime application DB role (`kaida_app` holds ONLY `SELECT, INSERT`; `UPDATE, DELETE, TRUNCATE` revoked by `pnpm db:provision-app-role` and verified online by `verifyAppDatabaseRoleLeastPrivilege`).
  - Zero secrets, zero OTP codes, zero unmasked phones stored in audit logs.
- `auth_sessions`:
  - Add `step_up_verified_at` (`timestamptz NULL`). Effective recent-verification timestamp is `GREATEST(created_at, COALESCE(step_up_verified_at, created_at))`.

### 1.2 Server-Side Authorization & Security Invariants
- **Auth:** Existing SMS/Telegram OTP login (`verifyOtp`) without exceptions.
- **Per-request DB resolution bound to `user_id`:**
  - Every `/operator*` page and `/api/operator/*` route resolves admin state on the server via `resolveAdminSession(sessionToken)` on EVERY request.
  - Active `admin_roles` row (`revoked_at IS NULL`) grants `owner` or `superuser`.
  - Revoked `admin_roles` row (`revoked_at IS NOT NULL`) **immediately denies access** on the next request and overrides legacy `OPERATOR_PHONES`.
  - Legacy `OPERATOR_PHONES` (only when `ADMIN_RBAC_STRICT !== '1'` and no revoked DB row exists) maps strictly to `superuser` (NEVER `owner`), preserving all existing operator moderation tests and workflows while keeping deny-by-default when empty.
- **Role capabilities:**
  - `OWNER`: all moderation capabilities + TEST MODE + list/grant/revoke `SUPERUSER` + view admin audit log. Cannot demote/modify `OWNER` via API.
  - `SUPERUSER`: all existing moderation capabilities (`/operator`, feed, cards, removals, catalog, reports, rating flags, pilot access) + TEST MODE. Strictly **403 FORBIDDEN** on any grant/revoke/admin-role mutation (with `denied_privilege_change` audit entry). Cannot elevate self or others; cannot touch `OWNER`.
  - Ordinary user / anonymous: **404 NOT_FOUND** on `/operator*` and `/api/operator/*` (preserving existing stealth behavior) and **403/404** fail-closed on direct RBAC/test-mode endpoints.
- **Step-up / Recent Verified Session + CSRF on Privilege Mutations:**
  - Grant/revoke `SUPERUSER` requires:
    1. `role === 'owner'` (server DB check on `user_id`),
    2. `sameOrigin(request)` + explicit custom header `X-ASTAP-Admin-Action: 1` (CSRF protection),
    3. Recent OTP verification within `STEP_UP_MAX_AGE_SECONDS` (default 600s = 10 min); otherwise fails closed with `403 { error: { code: 'STEP_UP_REQUIRED' } }` (re-login via existing SMS/Telegram OTP refreshes `created_at` / `step_up_verified_at`).
  - Target user for `grant_superuser` MUST already exist in `users` AND have OTP-verified phone proof (`auth_sessions` or consumed `auth_otp_challenges`; fail closed with `404 TARGET_USER_NOT_FOUND` or `409 TARGET_NOT_VERIFIED`, and `409 CANNOT_MODIFY_OWNER` with persisted `denied_privilege_change` audit row if target is `owner`).
  - Never expose full owner/admin phone numbers in GitHub, fixtures, or server logs (mask as `+7 *** ***-XX-XX` in UI/logs where display is needed).

### 1.3 Owner Bootstrap & Migration/Rollback Runbook
- CLI `pnpm admin:bootstrap-owner` (`src/cli/bootstrap-admin-owner.ts`):
  - Root-only / owner-assisted; reads phone ONLY from env `ASTAP_BOOTSTRAP_OWNER_PHONE` or hidden `/dev/tty` prompt (never CLI args, never logged in full).
  - Verifies an existing verified `users` record exists (with active `auth_sessions` or consumed `auth_otp_challenges`), fails closed if any active `owner` already exists.
  - Inserts `admin_roles (role='owner')` + `admin_role_audit_log (action='bootstrap_owner')` in one transaction.
- Documented compatible migration + rollback plan in `docs/ops/ADMIN_RBAC_AND_TEST_MODE_RUNBOOK.md` (including `pnpm db:migrate` -> `pnpm db:provision-app-role`, zero real bootstrap run yet).

## 2. Isolated TEST MODE & Exact 20 Synthetic Food Products

### 2.1 Isolation Namespace (`0047_admin_rbac_and_test_mode.sql`)
- `test_seed_batches`:
  - `batch_id` (`text PRIMARY KEY CHECK (batch_id ~ '^[a-z0-9][a-z0-9_-]{2,63}$')`)
  - `product_count` (`integer NOT NULL CHECK (product_count = 20)`) — exact 20 distinct product cards (`card_id`)
  - `offer_count` (`integer NOT NULL CHECK (offer_count >= 20)`) — total offer rows (`21`, preserving the 2-point shared card scenario)
  - `synthetic_owner_user_id` (`uuid NOT NULL REFERENCES users(id)`)
  - `created_by_user_id` (`uuid NULL REFERENCES users(id)`)
  - `created_at` (`timestamptz NOT NULL DEFAULT now()`)
- Add nullable `test_batch_id text NULL REFERENCES test_seed_batches(batch_id) ON DELETE RESTRICT` to `sellers`, `locations`, `offers`, `photos`.
- **Fail-closed default visibility:**
  - `buyerVisibleOffersPredicate(cutoff, options?)` ALWAYS appends `isNull(offers.testBatchId)` unless `options?.includeTestMode === true`.
  - `includeTestMode === true` may ONLY be passed after server-side `resolveAdminTestMode(request)` confirms BOTH an active DB/admin session AND the HttpOnly `astap_admin_test_mode=1` cookie.
  - When `testModeActive === true`, every buyer read/API response sets `Cache-Control: private, no-store` and `Vary: Cookie`.
- **Zero leakage across ALL non-test subsystems:**
  - `photos.repository.ts` (`listPublicPhotoIds` & `findPhotoAccess`): test photos (`offers.test_batch_id IS NOT NULL` or `photos.test_batch_id IS NOT NULL`) are **NEVER** public, **NEVER** copied into `PUBLIC_PHOTO_DIR` (`/srv/public-photos`), and served by `/media/photos/[id]/[variant]` ONLY with `Cache-Control: private, no-store` to verified admins with active TEST MODE (404 to everyone else, including admins with TEST MODE off!).
  - `typo-vocabulary.ts`: excludes `offers.test_batch_id IS NOT NULL` from shared in-memory typo vocabulary cache.
  - `listLiveSearchExamples` (`/api/search/examples`): ALWAYS excludes `offers.test_batch_id IS NOT NULL`.
  - `recordSearchEvent` & `recordBuyerActionEvent`: skip/reject test-mode requests and test offers (`test_batch_id IS NOT NULL`).
  - `findDueOffers` (`reminders.repository.ts`) & `notifyCardRemoved`: strictly exclude `offers.test_batch_id IS NOT NULL` (zero push notifications / external calls).
  - `putFavourite`, `submitReport`, `submitVisitOutcome`, `loadReportContext`, `translate-published-seller-comment`, `purgeExpiredArchivedCards`: strictly exclude test offers so real buyer/rating/moderation/analytics state is never polluted.
  - Client `sessionStorage` caches (`NEARBY_SESSION_CACHE_KEY`, `last-search-state`, `kaida:visit-signal:*`) and in-memory `offer-distance`: TEST MODE responses carry server-authenticated `testMode: true` and are NEVER persisted to client storage; all caches are cleared on TEST MODE entry/exit, login, logout, and cross-tab session changes, and revalidated on `pageshow` / `visibilitychange`.

### 2.2 Exact 20 Synthetic Food Products (`pnpm test-products:seed`)
- Dataset (`src/modules/test-mode/synthetic-food-dataset.ts`) + safe CLI (`src/cli/seed-test-products.ts`):
  - **Exact 20 distinct synthetic food product cards (`card_id`) across 21 offer rows** (preserving the 2-point shared card `card-04-apples-shared` with distinct `priceOwn: true` on point 2); every title ends with ` тест` (`/\sтест$/u`, `<= 80` chars).
  - Diverse food categories (dairy, meat, vegetables/fruits, bakery, grains/groceries, honey/beverages, fish, nuts/sweets, oils/sauces, eggs/spices).
  - 4 clearly synthetic ownerless sellers (`Тестовый стенд ...`, zero real names/phones/private addresses, zero imitation of real sellers) and 6 synthetic points (single-point seller + multi-point seller + multi-point shared card; public market/shop/pavilion points with demo coords AND private `home` point without coords/contacts per current privacy rules).
  - Diverse prices & units (`kg`, `piece`, `liter`, `package` with pack size, `other`, retail+wholesale and wholesale-only `ОПТ`), freshness & statuses (fresh minutes/hours, ageing, near-archive, 2 inactive, 1 operator-removed), 0 / 1 / 2 / 3 photos derived cleanly via `processPhoto` from existing legal repo demo assets (`public/kaida/welcome-demo-honey.webp`, `public/kaida/welcome-flight/*.webp`), plus long titles (70–79 chars ending with ` тест`).
  - Synthetic photo-owner user uses reserved non-KZ ITU phone `+99900000001` (rejected by `normalizeKzPhone`, impossible to log in via OTP, removed cleanly on batch rollback).
  - CLI flags: `--batch-id <id>` (default `astap-food-test-v1`), `--dry-run`, `--apply` (idempotent transactional insert, asserts exact 20), `--rollback` (transactional delete strictly by `test_batch_id` + cleanup of only that batch's disk files in `PHOTO_STORAGE_DIR`).

### 2.3 Responsive RU/KK Admin & Test-Mode UI
- Extend existing `/operator` with responsive RU/KK support for:
  - Role & access management (`/operator/access`, linked from `/operator` header): OWNER manages `SUPERUSER` (grant by verified phone, revoke, audit log, step-up prompt when session > 10m); SUPERUSER sees read-only role badge without privilege controls.
  - Explicit TEST MODE toggle (`POST /api/operator/test-mode`) + prominent sticky RU/KK banner across `/operator` and buyer pages while active, with one-click exit clearing cookie & client caches.
- Update `tests/integration/prepare-database.ts` `expected` table list alphabetically for all new tables (`admin_role_audit_log`, `admin_roles`, `test_seed_batches`).

## 3. Required Verification
- `pnpm lint` (0 errors, 0 warnings), `pnpm typecheck` (0 errors), `pnpm test:unit` (all passing, including RBAC, step-up, CSRF, dataset exact-20 & suffix `тест`, i18n RU/KK parity & buyer share <= 25%, `type-tracking`, `shape-radii`).
- Isolated PG18 integration tests: `db:test:prepare`, owner bootstrap idempotency & fail-closed, grant/revoke & immediate revocation, SUPERUSER 403 on privilege escalation, step-up expiration & refresh, test-seed `--dry-run` / `--apply` / idempotent repeat / `--rollback` leaving 0 remnants, read/write/photo/push/analytics/cache isolation.
- Playwright E2E tests (RU/KK, mobile 360px + desktop 1366px): owner vs superuser vs ordinary user (`403`/`404`, grant/revoke, bypass/IDOR, direct URL `/offers/[id]` & `/media/photos/[id]/display` & `/points/[id]` & `/sellers/[id]`, cache, test-mode toggle & exit banner, zero data leakage).
