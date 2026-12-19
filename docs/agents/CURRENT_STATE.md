# Current state · P1 closed (v0.0.147) · Next: P2 Slice Contract (2026-12-19)

This is a concise operational snapshot, not the canonical queue. Queue: `docs/product/EXECUTION_PLAN.md`; approved visual authority: `docs/product/DESIGN_BASELINE.md`. Verify GitHub SHA, tags and CI directly before acting.

## Verified main checkpoint

- **Verified P1 merge on `main`:** `920f33823c8d1cfdc7f74d8fd0854480f0cd3a69` (PR #346, head `0f6d50b1e11d8cc80addd34f3d5d04a946c3fec9`, merged 2026-12-19).
- **Latest checkpoint tag (`origin`):** `v0.0.147-pilot-legal-support-copy` at `920f33823c8d1cfdc7f74d8fd0854480f0cd3a69`.
- **Merged-main CI on `920f338`:** `KAIDA verify` `50445331330` PASS; `CodeQL` `50445331298` PASS.
- **Prior Stage 2 & Step 4 checkpoints on `main`:** `v0.0.145-login-hydration-fix` (PR #342, `df817f5`), `v0.0.146-concurrency-f1-lock` (PR #343, `e2a3757`), PR #344 (Stage 2 docs closure, `c5a10c7`), PR #345 (Step 4 PO decisions, `a911dc2`).

## Last completed

- **P1 (`pilot-legal-support-copy`) — CLOSED at `v0.0.147-pilot-legal-support-copy` (PR #346, `920f338`):**
  - Built-in Server Component legal pages `/privacy` and `/terms` (`RU + KK`, 0 bytes added to client buyer dictionary, `O-PERF-I18N` budget preserved).
  - Fail-closed Telegram support link (`NEXT_PUBLIC_SUPPORT_TELEGRAM_USERNAME`, `@kaidasup` in pilot, hidden when unset/invalid) in `/more`, `/seller/more`, `/privacy`, and `/terms` (`B-SUPPORT-TG`).
  - `/privacy` & `/terms` links in buyer `/more` and seller `/seller/more` (`B-PRIVACY-LINK`), consent notice in `AuthModal`, full `confirm.responsibility` coverage in `SellerConfirmChange`, and removal of demo disclaimer `common.disclaimer` (`O-LEGAL`, demo part of `O-PRELAUNCH-COPY`).
  - Independent KAIDA Controller PASS; 0 migrations; `src/app/seller/kaida.css` untouched.

## Current task & next action

- **Active queue (PO 2026-12-19):** P1 CLOSED → **P2 (`pilot-auth-telegram-otp`)** APPROVED (`1A, 2A, 3A, 4B`), IN PROGRESS on `slice/pilot-auth-telegram-otp` (base `4b9cd09`) → P3 (`pilot-perimeter-retention`) PENDING.
- **Next action:** Implement P2 (`pilot-auth-telegram-otp`) via TDD and verify locally before independent KAIDA Controller audit.
  - **Seams (what catches / what misses):**
    - Unit (`otp-delivery.config`, `otp-envelope`, `telegram-webhook`, `pilot-seller-allowlist`, `preflight-rules`, `perf-i18n-dictionaries`): catches config/fail-closed matrix, AES-256-GCM AAD/tamper, secret `timingSafeEqual`, update filtering, allowlist parsing, preflight env checks, buyer i18n budget ≤ 25%; misses real PostgreSQL transactions and browser rendering.
    - Integration (PostgreSQL 18: migration `0040` upgrade, Telegram link+deliver+wipe+403 re-link, webhook spoof rejections, bot-vs-operator atomic claim race, operator `/api/operator/pilot/*` 404/403/audit, `/api/seller/setup` `403 PILOT_SELLER_INVITE_ONLY`, `requestPointContactCode` fail-closed): catches SQL constraints, concurrency races, API auth/privacy invariants; misses CSS/layout/browser focus.
    - E2E (Playwright mobile+desktop on production build + loopback Telegram stub): catches deep-link + webhook login, repeat login, point phone verify, `/operator/pilot-access` allowlist + manual OTP, `pilot-seller-invite-only` screen + open buyer flows, 0 px overflow (`360 px` & `320 px + 200%`, `ru`+`kk`), zero console/hydration errors; misses real external `api.telegram.org` network.

## Unclosed risks and constraints

- **Closed-pilot flags (PO 2026-12-19):** AI input (`SELLER_*_INPUT`, `SELLER_COMMENT_TRANSLATOR`) stays `off` until KZ AI runtime `R-AI-HOSTING`; `BUYER_REPORTS_LOCAL_TESTING=1` in pilot env; `organic` events stay off until daily `purge` jobs are scheduled and verified (P3).
- **Remaining `O-PRELAUNCH-COPY`:** `auth.testCode` / `testOtpDelivery` production fail-closed gate is scoped to P2 (not P1).
- **Possible flaky E2E:** `tests/e2e/seller-photo-input.spec.ts:156` ([mobile] blob preview `naturalWidth > 0`) failed once on `88e88db` (`50074563595`); green since.
- **KK translations:** formal Kazakh reviewer pass (`O-KK-PROOF`) remains deferred post-pilot.
- **Local/CI DB & build:** `docker compose up -d --wait`, `pnpm db:migrate` (syncs 10,931 `word_form_groups`), `pnpm db:seed`, `pnpm db:test:prepare`; E2E runs on production build (`pnpm build`, or `next build --webpack` on Windows if Turbopack junction fails). CI limit is 30 min.
- Never commit `tmp/`, `scripts/`, `.vscode/`, the personal PO review file or model identifiers.
