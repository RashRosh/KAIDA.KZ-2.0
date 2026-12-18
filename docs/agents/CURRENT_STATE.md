# Current state · Stage 1 & Stage 2 closed (2026-12-18)

This is a concise operational snapshot, not the canonical queue. Queue: `docs/product/EXECUTION_PLAN.md`; approved visual authority: `docs/product/DESIGN_BASELINE.md`. Verify GitHub SHA, tags and CI directly before acting.

## Verified main checkpoint

- **Current `main` & latest checkpoint tag:** `v0.0.146-concurrency-f1-lock` at merge `e2a37573d07570c7dd5d7312ed39ebccc987c5a1` (PR #343, head `22dc442066d2c782f2aed7563cd8bccb87a0b769`, Stage 2 Tail 2: residual F-1 card-lock closure). Merged-main CI on `e2a3757`: `KAIDA verify` `50348255622` PASS; `CodeQL` `50348255778` PASS.
- **Stage 2 technical tails on `main` (both CLOSED, green on merged-main CI):**
  - Tail 1 `login-hydration-fix`: PR #342 (`5ed1ab0`) → merge `df817f5fc01cf54607088c97b968ffc16437cb71` (`KAIDA verify` `50326652113` PASS, `CodeQL` `50326652033` PASS); annotated tag `v0.0.145-login-hydration-fix`.
  - Tail 2 `concurrency-f1-lock`: PR #343 (`22dc442`) → merge `e2a37573d07570c7dd5d7312ed39ebccc987c5a1` (`KAIDA verify` `50348255622` PASS, `CodeQL` `50348255778` PASS); annotated tag `v0.0.146-concurrency-f1-lock`.
- **Stage 1 checkpoints on `main` (all CLOSED & green):** D1.1 `v0.0.141-design-welcome-flight` (`7ca518a`), 3.2 `v0.0.142-perf-photos` (`4c40fe4`), 3.3 `v0.0.143-perf-i18n` (`55d0b78`), 3.4 `v0.0.144-concurrency-audit` (`0a32a2a`, PR #341 docs closure).

## Last completed

- **Stage 2 Tail 1 (`login-hydration-fix`, PR #342, `v0.0.145-login-hydration-fix`):** eliminated `/login` `AuthModal` React `#418` hydration mismatch on `ru`/`kk` via `useSyncExternalStore` and removed the `/login` bypass in `tests/e2e/perf-i18n.spec.ts`.
- **Stage 2 Tail 2 (`concurrency-f1-lock`, PR #343, `v0.0.146-concurrency-f1-lock`):** closed residual F-1 window (`insertRemoval` ↔ seller proposal creation) via `lockCardsForProposal(tx, cardIds)` across all existing-card seller proposal paths + `409 OFFER_CHANGED` HTTP mapping; 586/586 integration PASS, 20/20 flake-free runs, independent KAIDA Controller PASS.
- **Stage 2 docs closure (`docs/closure-stage2-tails`):** closed both Stage 2 contracts (`v0.0.145`, `v0.0.146`) and updated `EXECUTION_PLAN.md` and `CURRENT_STATE.md`.

## Current task & next action

- **Active work:** none (Stage 1 and Stage 2 fully closed).
- **Next action:** Stage 3 — Step 4 pilot launch gate decisions with PO (`EXECUTION_PLAN.md` §4 / §5.2), starting with **Question 1: `O-PILOT`** (pilot scope, access mode, language, operator role), taking into account PO's zero-budget / `O-PAID-INFRA` constraint (`PROJECT_RULES.md` §10.1), followed by `O-AUTH`, `O-ABUSE`, `O-LEGAL`, `O-TRANSL`, `O-D0-ORG`, `O-PRELAUNCH-COPY`.

## Unclosed risks and constraints

- **Possible flaky E2E:** `tests/e2e/seller-photo-input.spec.ts:156` ([mobile] blob preview `naturalWidth > 0`) failed once on `88e88db` (`50074563595`); green since. Investigate if it recurs.
- Production AI input (`SELLER_TEXT_INPUT`, `SELLER_VOICE_INPUT`, `SELLER_PHOTO_INPUT`) stays `off`; buyer rating display stays gated behind `BUYER_REPORTS_LOCAL_TESTING=1` until Step 4 launch gates.
- `B-SUPPORT-TG`: PO gave provisional Telegram `@kaidasup` (2026-12-17), not final; implementation requires separate PO permission.
- Formal Kazakh reviewer pass on KB v2 and UI `KK` strings remains deferred (provisional KK policy).
- Cloud/local DB & E2E: `docker compose up -d --wait`, `pnpm db:migrate` (syncs 10,931 `word_form_groups`), `pnpm db:seed`, `pnpm db:test:prepare`; E2E runs on production build (`pnpm build`, or `next build --webpack` on Windows if Turbopack junction fails, then `pnpm test:e2e`). CI limit is 30 min.
- Never commit `tmp/`, `scripts/`, `.vscode/`, the personal PO review file or model identifiers.
