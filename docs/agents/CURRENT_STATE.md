# Current state — post seller-rating 2a / line-height closure (2026-12-10)

This is a concise operational snapshot, not the canonical queue. Queue: `docs/product/EXECUTION_PLAN.md`; approved visual authority: `docs/product/DESIGN_BASELINE.md`. Verify GitHub SHA, tags and CI directly before acting.

## Verified main checkpoint

- **Latest checkpoint tag:** `v0.0.114-line-height-system` at merge `f1a6ae7` (PR #275, final head `7e04b47`).
- **Current main:** `e6e01b1` (PR #280 fix clock; PR #279 6-stage seller workflow plan).
- **Merged-main CI on `e6e01b1`:** `KAIDA verify` `48494190637` PASS; `CodeQL` `48494190665` PASS.
## Recently closed

- `v0.0.113-seller-rating-2a` (PR #274) — CLOSED at merge `f065a01`, final head `4a43336`; PO acceptance and KAIDA Controller APPROVED 2026-12-10; merged-main `KAIDA verify` `48476471232` PASS, `CodeQL` `48476471225` PASS; annotated tag exists on `origin`.
- `v0.0.114-line-height-system` (PR #275) — CLOSED at merge `f1a6ae7`, final head `7e04b47`; unified `calc(K·1em + C px)` line-height system in `PROJECT_RULES.md` §18.4; merged-main CodeQL PASS; annotated tag exists on `origin`.
- Earlier verified checkpoints `v0.0.110`–`v0.0.112` are also closed and tagged on `origin`: `2160e08`, `dc3dab8`, `bcc7110`.
- Newer main fixes #280 and #279 are green on `e6e01b1`; PR #275's earlier `KAIDA verify` `48478664840` was unstable on `seller-rating.spec.ts:64` target 44 px, then later main commits passed.
- Older closed slices remain owned by `EXECUTION_PLAN.md` and checkpoint tags.

## Current task & next action

- **Current task:** keep closure docs aligned with verified `main` and open work.
- **Open PRs:** #277 `slice/type-tracking`; #278 `fix/kk-nav-nearby-label`.
- **Next action:** prepare the `S-INPUT-HUB` Slice Contract (stage 1 of 6); no implementation until direct PO instruction and approval.
- **Later:** seller-rating slice 2b (rating line on B08 and `/points/[id]`) after PO decision.
- Seller optimization stages 2–6 remain staged in `EXECUTION_PLAN.md` §5.3; each start needs PO go-ahead and an approved contract.

## Unclosed risks and constraints

- Seller rating 2b is open; 2a must not imply buyer-visible rating.
- Production use of rating remains gated by the flag and PO decisions on real-user abuse protection and retention.
- Real OTP delivery, live AI text input in production, AI moderation and public launch remain unresolved; text parser stays production `off`.
- Cloud database/E2E requires Docker and deterministic test setup; branch CI and manual acceptance remain gate prerequisites.

## Local constraints

- Cloud container: `docker compose up -d --wait`, then `pnpm db:migrate`, `pnpm db:seed`, `pnpm db:test:prepare`; E2E on production build via `pnpm build` and `pnpm test:e2e`.
- Never commit personal/untracked `tmp/`, `scripts/`, `.vscode/`, `docs/reviews/localization-foundation-kk-review.docx`, or model identifiers.
- Verify every screenshot at `360 px` and `320 px + 200%` (`PROJECT_RULES.md` §18.4).
- No merge without PO acceptance and green final-head branch CI.
