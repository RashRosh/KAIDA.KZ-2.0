# Current state · D1.1 welcome flight (2026-12-18) and pending Step 3 closure

This is a concise operational snapshot, not the canonical queue. Queue: `docs/product/EXECUTION_PLAN.md`; approved visual authority: `docs/product/DESIGN_BASELINE.md`. Verify GitHub SHA, tags and CI directly before acting.

## Verified main checkpoint

- **Latest checkpoint tag:** `v0.0.140-production-kb-v2` at merge `0893f80374e41eed38232fe2ee191ab2b98cd994` (PR #328, Production KB v2 44/985/985 + `word-forms` 853 groups / 10,931 forms). Merged-main CI on `0893f80`: `KAIDA verify` `49268903528` PASS; `CodeQL` `49268903523` PASS.
- **Current main at D1.1 start:** `ff37cc3` (PR #339). `KAIDA verify` 50142926983 and `CodeQL` 50142927002 PASS. No checkpoint tag after `v0.0.140` yet.
- **Merged after the tag (PO 2026-12-17):** PR #330 CI timeout `20 → 30` min in `.github/workflows/ci.yml` (workflow `KAIDA verify`); PRs #331 / #333 / #332 — contracts `O-PERF-PHOTOS` / `O-PERF-I18N` / `O-CONCURRENCY-AUDIT`; PR #335 `O-PERF-PHOTOS` implementation (merge `4c40fe4`, migration `0039_public_photo_notify`, Caddy/deployment changes); PR #334 docs; PR #336 `O-PERF-I18N` implementation; PR #337 docs; PR #338 `O-CONCURRENCY-AUDIT` (report, two fixes, tests).
- **Merged-main CI on `0a32a2a`:** `CodeQL` `50137348512` and `KAIDA verify` `50137348649` PASS.
- **Merged-main CI on `55d0b78`:** `KAIDA verify` `50114383343` PASS; `CodeQL` `50114383297` PASS.

## Last completed

- **Step 3.4 `O-CONCURRENCY-AUDIT` merged** (PR #338, `0a32a2a`). Report: [`docs/reviews/CONCURRENCY_AUDIT_2026-12-17.md`](../reviews/CONCURRENCY_AUDIT_2026-12-17.md). `tear` models A1/A2/A3 against PostgreSQL 18 (1,000 runs × width 2 and 300 × width 3 each) pass after fixes. Two races found and fixed without visible behaviour change (`D-1 = A`): **F-1** operator removal could be cleared by a stale seller proposal (`insertRemoval` now stamps `clock_timestamp()` after the card lock); **F-2** deadlock between confirm-undo and a buyer report on a card with 2+ points (`undoReconfirmations` locks Offers in id order). 4 new tests in `tests/integration/concurrency-audit.test.ts`. No migrations, UI or text changes.
- **Step 3.3 `O-PERF-I18N` merged** (PR #336, `55d0b78`): buyer page dictionary 218,645 B → 22,500 B (`ru`); 275 unused texts listed for `O-TRANSL` in `docs/slices/perf-i18n/UNUSED_KEYS.md`.

## Current task & next action

- **Active work:** [D1.1](../slices/design-welcome-flight/SLICE_CONTRACT.md), welcome flight v5. PO 2026-12-18 authorised this isolated branch and draft PR in parallel with Step 3 closure.
- **D1.1 local evidence:** Playwright on `/welcome` checked the camera, landing, fallbacks and interruption. Buyer E2E covered language, navigation, seller entry and search intent (60 passed, 20 skipped by existing suite conditions). Typography and shape checks passed (7). Local production build used Webpack because Turbopack could not create a Windows junction even on the baseline.
- **D1.1 next:** draft PR, full CI with standard build, PO review on a phone and independent Controller verdict before merge. No changes to Step 3 closure.
- **Waits for PO:** manual check from the 3.4 contract §9 — open the draft confirmation screen in two browser tabs, press «Подтвердить» in both, expect one card, not two.
- **Open after merge:** closure sections in the 3.2 / 3.3 / 3.4 contracts and checkpoint tags (3.4 after the PO manual check). Possible separate small task: the F-1 leftover from the report (a proposal started between writing the removal and its commit still counts as after the removal; full fix needs the card lock in proposal creation, wider than `D-1 = A`).
- **Next action:** PO manual check of 3.4; close 3.2, 3.3 and 3.4 (closure sections, tags); then Step 4 (pilot launch gates) per `EXECUTION_PLAN.md`.

## Unclosed risks and constraints

- **Possible flaky E2E:** `tests/e2e/seller-photo-input.spec.ts:156` ([mobile] «two photos become drafts…», `naturalWidth > 0` of blob previews was `false`) failed once on docs-only merge `88e88db` (run `50074563595`); merged-main runs since then are green. Cause not found; if it fails again, investigate.
- **`/login` hydration mismatch (React #418)** exists on `main` before and after 3.3: `AuthModal` returns `null` on the server and a portal in the browser. Found in PR #336, out of its scope; needs a separate small fix.
- Production text parser (`SELLER_TEXT_INPUT`), voice input (`SELLER_VOICE_INPUT`) and photo input (`SELLER_PHOTO_INPUT`) remain `off`; buyer rating display remains gated behind `BUYER_REPORTS_LOCAL_TESTING=1` until launch gates (KZ server/LLM, real OTP, anti-abuse, retention).
- `B-SUPPORT-TG`: PO gave a **provisional** Telegram support username `@kaidasup` (2026-12-17, «условно»), not final. Implementation still needs a separate PO permission; the account itself is not created by the agent.
- Formal Kazakh reviewer pass on new/updated KB v2 `KK` strings is deferred to a later localization pass (provisional KK policy).
- Cloud DB/E2E requires Docker and deterministic setup: `docker compose up -d --wait`, `pnpm db:migrate` (also syncs 10,931 `word_form_groups` from `word-forms.v1.csv`), `pnpm db:seed`, `pnpm db:test:prepare`; E2E runs on production build (`pnpm build`, then `pnpm test:e2e`). Full `pnpm verify` takes 17–20 min; CI limit is now 30 min.
- Never commit `tmp/`, `scripts/`, `.vscode/`, the personal PO review file or model identifiers.
