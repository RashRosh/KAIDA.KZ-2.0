# Current state · Stage 3 Step 4 PO decisions recorded (2026-12-19)

This is a concise operational snapshot, not the canonical queue. Queue: `docs/product/EXECUTION_PLAN.md`; approved visual authority: `docs/product/DESIGN_BASELINE.md`. Verify GitHub SHA, tags and CI directly before acting.

## Verified main checkpoint

- **Current `main`:** `c5a10c7` (PR #344, Stage 2 docs closure); **latest checkpoint tag:** `v0.0.146-concurrency-f1-lock` at merge `e2a37573d07570c7dd5d7312ed39ebccc987c5a1` (PR #343, head `22dc442066d2c782f2aed7563cd8bccb87a0b769`). Merged-main CI on `e2a3757`: `KAIDA verify` `50348255622` PASS; `CodeQL` `50348255778` PASS.
- **Stage 2 technical tails on `main` (both CLOSED, green on merged-main CI):**
  - Tail 1 `login-hydration-fix`: PR #342 (`5ed1ab0`) → merge `df817f5fc01cf54607088c97b968ffc16437cb71` (`KAIDA verify` `50326652113` PASS, `CodeQL` `50326652033` PASS); annotated tag `v0.0.145-login-hydration-fix`.
  - Tail 2 `concurrency-f1-lock`: PR #343 (`22dc442`) → merge `e2a37573d07570c7dd5d7312ed39ebccc987c5a1` (`KAIDA verify` `50348255622` PASS, `CodeQL` `50348255778` PASS); annotated tag `v0.0.146-concurrency-f1-lock`.
- **Stage 1 checkpoints on `main` (all CLOSED & green):** D1.1 `v0.0.141-design-welcome-flight` (`7ca518a`), 3.2 `v0.0.142-perf-photos` (`4c40fe4`), 3.3 `v0.0.143-perf-i18n` (`55d0b78`), 3.4 `v0.0.144-concurrency-audit` (`0a32a2a`, PR #341 docs closure).

## Last completed

- **Stage 2 closure (PR #342, PR #343, PR #344 at `c5a10c7`):** `/login` hydration mismatch eliminated (`v0.0.145`), residual F-1 race closed via `lockCardsForProposal(tx, cardIds)` (`v0.0.146`, 586/586 integration PASS, 20/20 flake-free, independent KAIDA Controller PASS), and docs closed on `main`.
- **Stage 3 Step 4 — all 6 PO pilot launch-gate decisions recorded (2026-12-19, uncommitted on `docs/step4-po-decisions` in `EXECUTION_PLAN.md` §2, §4, §5.1, §5.2, §5.7):**
  1. `O-PILOT` (**1A + 2A + 3A**): 10–30 allowlisted sellers in one area/segment; free guest buyer browsing; RU primary + KK as-is (`O-KK-PROOF` post-pilot); operator post-moderation + manual onboarding.
  2. `O-AUTH` (**Option A**): free KAIDA Telegram bot via `OtpDelivery` + manual operator fallback; `testOtpDelivery` fail-closed off in production; paid SMS & `O-OTP-AUTOFILL` deferred.
  3. `O-ABUSE` (**1A + 2A**): direct Caddy on KZ VPS (Cloudflare DNS-only), `X-Kaida-Client-IP` in `ops/deployment/Caddyfile`, basic limits on public POST; retention — IP hashes 24 h, logs 30 d, backups 14–30 d, search/click events 90 d, reports/removals 1 yr.
  4. `O-LEGAL` + `B-PRIVACY-LINK` (**1A + 2A**): built-in `/privacy` + `/terms` (`RU + KK`), links in buyer & seller «More», consent line in `AuthModal` + verify `confirm.responsibility` coverage; honest draft by agent for PO approval prior to Slice Contract.
  5. `B-SUPPORT-TG` (**1A + 2A**): `@kaidasup` via `NEXT_PUBLIC_SUPPORT_TELEGRAM_USERNAME` (hidden if unset), external link «Поддержка в Telegram» in buyer & seller «More».
  6. **Pilot flags, data & `O-PRELAUNCH-COPY` (1A + 2A + 3A):** AI input flags (`SELLER_TEXT_INPUT`, `SELLER_VOICE_INPUT`, `SELLER_PHOTO_INPUT`, `SELLER_COMMENT_TRANSLATOR`) stay `off` in closed pilot until KZ AI runtime `R-AI-HOSTING`; `BUYER_REPORTS_LOCAL_TESTING=1` in pilot env (full trust loop + public rating); `SEARCH_EVENTS_ORIGIN=organic` + `BUYER_ACTION_EVENTS_ORIGIN=organic` ONLY after scheduled & verified daily `search-events:purge` + `buyer-action-events:purge` (90 d); remove/gate demo disclaimer and disable `auth.testCode` display in both `AuthModal` and `PointDetailsFields` / `point-details.application.ts`.
- **Proposed Pilot Slice Contract queue (pending PO confirmation & individual Slice Contracts — not permission to implement):**
  - **P1 (`pilot-legal-support-copy`)** → **P2 (`pilot-auth-telegram-otp`)** → **P3 (`pilot-perimeter-retention`)**.

## Current task & next action

- **Active branch (local, uncommitted):** `docs/step4-po-decisions` (branched from `main` `c5a10c7`).
- **Next action:** PO approval of docs-only commit/PR for Step 4 decisions (`docs/step4-po-decisions`) + confirmation of proposed queue **P1 → P2 → P3** and whether to start **P1** (first drafting `/privacy` & `/terms` text for PO review + P1 Slice Contract). Commit/PR only after PO instruction.

## Unclosed risks and constraints

- **Possible flaky E2E:** `tests/e2e/seller-photo-input.spec.ts:156` ([mobile] blob preview `naturalWidth > 0`) failed once on `88e88db` (`50074563595`); green since. Investigate if it recurs.
- Closed-pilot flags per PO 2026-12-19: AI input (`SELLER_*_INPUT`, `SELLER_COMMENT_TRANSLATOR`) stays `off` until KZ AI runtime `R-AI-HOSTING`; `BUYER_REPORTS_LOCAL_TESTING=1` for pilot env; `organic` events stay off until daily `purge` jobs are scheduled and verified.
- Formal Kazakh reviewer pass on KB v2 and UI `KK` strings remains deferred (`O-KK-PROOF`, provisional KK policy).
- Cloud/local DB & E2E: `docker compose up -d --wait`, `pnpm db:migrate` (syncs 10,931 `word_form_groups`), `pnpm db:seed`, `pnpm db:test:prepare`; E2E runs on production build (`pnpm build`, or `next build --webpack` on Windows if Turbopack junction fails, then `pnpm test:e2e`). CI limit is 30 min.
- Never commit `tmp/`, `scripts/`, `.vscode/`, the personal PO review file or model identifiers.
