# Current state · P2 closed (v0.0.148) · Next: P3 Slice Contract (2026-12-19)

This is a concise operational snapshot, not the canonical queue. Queue: `docs/product/EXECUTION_PLAN.md`; approved visual authority: `docs/product/DESIGN_BASELINE.md`. Verify GitHub SHA, tags and CI directly before acting.

## Verified main checkpoint

- **Verified P2 merge on `main`:** `c3fcd531af6102667203643ffe78fdf6a1373e74` (PR #348, head `bca7499b1df91bd7f0efe1c753edf274f8b5632d`, merged 2026-12-19).
- **Latest checkpoint tag (`origin`):** `v0.0.148-pilot-auth-telegram-otp` at `c3fcd531af6102667203643ffe78fdf6a1373e74`.
- **Merged-main CI on `c3fcd53`:** `KAIDA verify` `50462173110` PASS; `CodeQL` `50462173118` PASS.
- **Prior pilot checkpoints on `main`:** `v0.0.147-pilot-legal-support-copy` (P1, PR #346, `920f338`, docs PR #347 `4b9cd09`), `v0.0.146-concurrency-f1-lock` (`e2a3757`), `v0.0.145-login-hydration-fix` (`df817f5`).

## Last completed

- **P2 (`pilot-auth-telegram-otp`) — CLOSED at `v0.0.148-pilot-auth-telegram-otp` (PR #348, `c3fcd53`):**
  - Free Telegram Bot OTP delivery (`O-AUTH`) via unified `resolveOtpDelivery()` for both login (`AuthModal`) and point contact verification (`PointDetailsFields`), with AES-256-GCM ephemeral envelope wiped on first delivery, `timingSafeEqual` webhook auth, strict `contact.user_id === from.id` + exact phone match, and `403` auto-relink.
  - Fail-closed production disabling of `testOtpDelivery` / `auth.testCode` (`O-PRELAUNCH-COPY` fully closed) enforced at runtime (`503 AUTH_UNAVAILABLE`) and in `deploy:preflight`.
  - Audited operator manual OTP fallback and DB/env pilot seller allowlist (`/operator/pilot-access`, `O-PILOT`, `404` for non-operators, open buyer flows, `PilotSellerInviteOnly` screen).
  - Additive migration `0040_pilot_auth_telegram_otp.sql`; independent KAIDA Controller PASS; `src/app/seller/kaida.css` untouched; paid SMS & `O-OTP-AUTOFILL` remain deferred until budget.

## Current task & next action

- **Active queue (PO 2026-12-19):** P1 CLOSED (`v0.0.147`) → P2 CLOSED (`v0.0.148`) → **P3 (`pilot-perimeter-retention`)** NEXT (Slice Contract draft).
- **Next action:** PO review and approval of the P3 (`pilot-perimeter-retention`) Slice Contract (`docs/slices/pilot-perimeter-retention/SLICE_CONTRACT.md` on local branch `slice/pilot-perimeter-retention` — Caddy `X-Kaida-Client-IP` + `trusted-proxy` OTP source protection in `ops/deployment/`, basic server-side rate limits on unprotected public POST endpoints, ready-to-install `systemd`/`cron` schedules for daily `search-events:purge`, `buyer-action-events:purge`, `otp-source:maintenance worker`, log/backup rotation, and 1-year retention for moderation reports/removals). No P3 code changes before PO approval.

## Unclosed risks and constraints

- **Closed-pilot flags (PO 2026-12-19):** AI input (`SELLER_*_INPUT`, `SELLER_COMMENT_TRANSLATOR`) stays `off` until KZ AI runtime `R-AI-HOSTING`; `BUYER_REPORTS_LOCAL_TESTING=1` in pilot env; `SEARCH_EVENTS_ORIGIN=organic` and `BUYER_ACTION_EVENTS_ORIGIN=organic` stay off until daily `purge` jobs are scheduled and verified (P3).
- **Deferred post-pilot:** paid SMS provider & `O-OTP-AUTOFILL` (until budget); formal KK review (`O-KK-PROOF`).
- **Observed unrelated E2E flakes in CI:** `seller-photo-input.spec.ts:156` (blob preview), `seller-text-journey.spec.ts:153` (30s timeout on PR #348 attempt 1), `ux1a-app-shell.spec.ts:42` (`getComputedStyle` race on `c3fcd53` attempt 1); all passed on rerun.
- **Local/CI DB & build:** `docker compose up -d --wait`, `pnpm db:migrate`, `pnpm db:seed`, `pnpm db:test:prepare`; E2E runs on production build (`pnpm build`). CI limit is 30 min.
- Never commit `tmp/`, `scripts/`, `.vscode/`, the personal PO review file or model identifiers.
