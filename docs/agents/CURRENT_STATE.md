# Current state · Step 3 & D1.1 closed (2026-12-18)

This is a concise operational snapshot, not the canonical queue. Queue: `docs/product/EXECUTION_PLAN.md`; approved visual authority: `docs/product/DESIGN_BASELINE.md`. Verify GitHub SHA, tags and CI directly before acting.

## Verified main checkpoint

- **Current `main` & latest checkpoint tag:** `v0.0.141-design-welcome-flight` at merge `7ca518acbffed7f2f3959aaa81bd246bb846c519` (PR #340, head `a2f5fea53b82f906ac17c15194f226e948535da0`, D1.1 welcome flight v5). Merged-main CI on `7ca518a`: `KAIDA verify` `50229426271` PASS; `CodeQL` `50229426231` PASS.
- **Step 3 checkpoints on `main` (all green on merged-main CI):**
  - 3.2 `O-PERF-PHOTOS`: PR #335 (`0a45110`) → merge `4c40fe4` (`KAIDA verify` `50097637608` PASS, `CodeQL` `50097637604` PASS); annotated tag `v0.0.142-perf-photos` on `4c40fe4`.
  - 3.3 `O-PERF-I18N`: PR #336 (`94931ba`) → merge `55d0b78` (`KAIDA verify` `50114383343` PASS, `CodeQL` `50114383297` PASS); annotated tag `v0.0.143-perf-i18n` on `55d0b78`.
  - 3.4 `O-CONCURRENCY-AUDIT`: PR #338 (`9f606fa`) → merge `0a32a2a` (`KAIDA verify` `50137348649` PASS, `CodeQL` `50137348512` PASS); annotated tag `v0.0.144-concurrency-audit` on `0a32a2a`.

## Last completed

- **3.4 §9 two-tab browser verification PASS (2026-12-18):** tested on local production build of `main` (`7ca518a`, `SELLER_TEXT_INPUT=fake`, PostgreSQL 18 `kaida_test`) with two Playwright tabs in one Chromium context clicking «Подтвердить и опубликовать» simultaneously (`Promise.all`) on the same `/seller/change-sets/<id>` screen (and from two `/seller/text-input/review` tabs): both requests converged idempotently with HTTP `200` and the same `confirmedAt`, both tabs navigated to `/seller`, PostgreSQL recorded exactly **1** active offer (not 2), 0 server `5xx` errors and 0 page errors.
- **Docs-only closure for Step 3 (3.2–3.4) and D1.1** (`docs/closure-step3-and-d11`): `CLOSED` headers and closure sections for 3.2, 3.3, 3.4 and D1.1, plus `EXECUTION_PLAN.md` and `CURRENT_STATE.md`, with annotated checkpoint tags `v0.0.142-perf-photos` (`4c40fe4`), `v0.0.143-perf-i18n` (`55d0b78`), `v0.0.144-concurrency-audit` (`0a32a2a`).

## Current task & next action

- **Active work:** none (Step 3 and D1.1 closed).
- **Next action:** Stage 2 small technical tails (fix `/login` `AuthModal` React #418 hydration mismatch; PO decision on F-1 leftover window from `CONCURRENCY_AUDIT_2026-12-17.md`), then Stage 3 — Step 4 pilot launch gate decisions (`O-AUTH`, `O-ABUSE`, `O-LEGAL`, `O-PILOT`, `O-PAID-INFRA`, `O-TRANSL`, `O-D0-ORG`, `O-PRELAUNCH-COPY`) per `EXECUTION_PLAN.md`.

## Unclosed risks and constraints

- **`/login` hydration mismatch (React #418)** exists on `main` before and after 3.3: `AuthModal` returns `null` on the server and a portal in the browser; needs a separate small fix.
- **F-1 leftover window (`CONCURRENCY_AUDIT_2026-12-17.md`):** a seller proposal started between writing an operator removal and its commit still counts as after the removal; full fix needs the card lock during proposal creation (wider than `D-1 = A`, separate small task if approved by PO).
- **Possible flaky E2E:** `tests/e2e/seller-photo-input.spec.ts:156` ([mobile] blob preview `naturalWidth > 0`) failed once on `88e88db` (`50074563595`); green since. Investigate if it recurs.
- Production AI input (`SELLER_TEXT_INPUT`, `SELLER_VOICE_INPUT`, `SELLER_PHOTO_INPUT`) stays `off`; buyer rating display stays gated behind `BUYER_REPORTS_LOCAL_TESTING=1` until Step 4 launch gates.
- `B-SUPPORT-TG`: PO gave provisional Telegram `@kaidasup` (2026-12-17), not final; implementation requires separate PO permission.
- Formal Kazakh reviewer pass on KB v2 and UI `KK` strings remains deferred (provisional KK policy).
- Cloud/local DB & E2E: `docker compose up -d --wait`, `pnpm db:migrate` (syncs 10,931 `word_form_groups`), `pnpm db:seed`, `pnpm db:test:prepare`; E2E runs on production build (`pnpm build`, or `next build --webpack` on Windows if Turbopack junction fails, then `pnpm test:e2e`). CI limit is 30 min.
- Never commit `tmp/`, `scripts/`, `.vscode/`, the personal PO review file or model identifiers.
