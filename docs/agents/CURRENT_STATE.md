# Current state — post S-INPUT-HUB closure (2026-12-10)

This is a concise operational snapshot, not the canonical queue. Queue: `docs/product/EXECUTION_PLAN.md`; approved visual authority: `docs/product/DESIGN_BASELINE.md`. Verify GitHub SHA, tags and CI directly before acting.

## Verified main checkpoint

- **Latest checkpoint tag:** `v0.0.116-seller-input-hub` at merge `55043a1` (PR #282, final head `38ee03d`).
- **Current main:** `55043a1` (PR #282 S-INPUT-HUB, Этап 1).
- **Merged-main CI:** `KAIDA verify` `48512953481` PASS; `CodeQL` `48512953483` PASS.

## Recently closed

- `v0.0.115-type-tracking` (PR #277) — CLOSED at merge `67a3de5`, final head `d51fa95`; PO visual acceptance PASS 2026-12-10; merged-main `KAIDA verify` `48507167778` PASS, `CodeQL` `48507167826` PASS; annotated tag exists on `origin`.
- `v0.0.116-seller-input-hub` (PR #282) — CLOSED at merge `55043a1`, final head `38ee03d`.
- PR #282 PO visual acceptance PASS 2026-12-10: 10 2x screenshots at `360 px` and `320 px + 200%`.
- PR #282 Controller: `APPROVED FOR MERGE` on `38ee03d`.
- PR #282 branch CI: `KAIDA verify` PR `48510452506`, push `48510445722`, `CodeQL` `48510452615`, `Dependency review` `48510452501` PASS.
- PR #282 merged-main CI: `KAIDA verify` `48512953481` PASS, `CodeQL` `48512953483` PASS.
- PR #282 annotated tag `v0.0.116-seller-input-hub` exists on `origin` at `55043a1`.
- PR #278 — merged `72b082f`; kk bottom-panel labels «Маңайда» and «Таңдаулы».
- Earlier verified checkpoints `v0.0.110`–`v0.0.114` remain closed and tagged on `origin`.
- Full closure history is owned by `EXECUTION_PLAN.md`; no repeat implementation or tagging.

## Current task & next action

- **Current task:** prepare the next approved-contract work for seller optimization stage 2.
- **Active slice:** `S-SHOWCASE-NAV` (search, point chips on the Showcase, complaint-to-card link).
- **Next action:** prepare `SLICE_CONTRACT.md` for `S-SHOWCASE-NAV`; no implementation until direct PO instruction and approval.
- **Later:** stages 3–6 remain staged in `EXECUTION_PLAN.md` §5.3. Seller-rating slice 2b remains after PO decision.
- No open merged PR #277 or #278 remains in the closure queue.
- S-SHOWCASE-NAV readiness: S-INPUT-HUB dependency is closed.
- Stage 2 scope: showcase search, point chips, and the complaint-to-card link.
- No implementation starts without direct PO instruction and an approved contract.

## Unclosed risks and constraints

- Seller-rating 2b is not implemented and must not imply buyer-visible rating.
- Real OTP delivery, live AI input in production, AI moderation and public launch remain unresolved.
- Production text parser stays `off`; cloud DB/E2E requires Docker and deterministic setup.
- Branch CI, manual PO acceptance and the Controller gate remain merge prerequisites.
- The S-INPUT-HUB contract is closed; no new work is authorized inside that slice.
- The S-SHOWCASE-NAV contract is not yet prepared or approved.

## Local constraints

- Docker: `docker compose up -d --wait`, then `pnpm db:migrate`, `pnpm db:seed`, `pnpm db:test:prepare`.
- E2E runs on production build: `pnpm build`, then `pnpm test:e2e`.
- Never commit `tmp/`, `scripts/`, `.vscode/`, the personal PO review file or model identifiers.
- UI proof: `360 px` and `320 px + 200%`; no merge without PO acceptance and green final-head CI.
