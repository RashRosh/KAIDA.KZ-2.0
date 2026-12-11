# Current state — post S-TEXT-BATCH-PUBLISH closure (2026-12-11)

This is a concise operational snapshot, not the canonical queue. Queue: `docs/product/EXECUTION_PLAN.md`; approved visual authority: `docs/product/DESIGN_BASELINE.md`. Verify GitHub SHA, tags and CI directly before acting.

## Verified main checkpoint

- **Latest checkpoint tag:** `v0.0.120-seller-text-batch-publish` at merge `c496d68` (PR #293, `S-TEXT-BATCH-PUBLISH`).
- **Current main:** `c496d68f9b1b2ff43c1fa6503d49005bde8e87ba`.
- **Merged-main CI:** `KAIDA verify` `48705419659` PASS; `CodeQL` `48705419680` PASS.

## Current task & next action

- **Current task:** `S-TEXT-BATCH-PUBLISH` закрыт; утверждён контракт Этапа 5 пути продавца `S-MANUAL-PRICE-LIST` (`1 A`, `2 A`, `3 A`, PO 2026-12-11).
- **Next action:** реализация Этапа 5 пути продавца `S-MANUAL-PRICE-LIST` в ветке `slice/seller-manual-price-list`.
- **No implementation starts** without direct PO instruction and an approved contract.

## Closed evidence

- `S-TEXT-BATCH-PUBLISH` PR #293 / `c496d68` / `v0.0.120-seller-text-batch-publish`.
- `S-QUICK-PRICE-TOGGLE` PR #291 / `5bf83ae` / `v0.0.119-seller-quick-price-toggle`.
- `DR-1..DR-4` закрыты на `v0.0.118-design-system-refresh`.
- Full closure history and queue are owned by `EXECUTION_PLAN.md`.

## Unclosed risks and constraints

- Production text parser remains `off`; seller rating 2b remains not implemented.
- Cloud DB/E2E requires Docker and deterministic setup.
- Docker: `docker compose up -d --wait`, then `pnpm db:migrate`, `pnpm db:seed`, `pnpm db:test:prepare`.
- E2E runs on production build: `pnpm build`, then `pnpm test:e2e`.
- Never commit `tmp/`, `scripts/`, `.vscode/`, the personal PO review file or model identifiers.
