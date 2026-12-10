# Current state — post S-QUICK-PRICE-TOGGLE closure (2026-12-10)

This is a concise operational snapshot, not the canonical queue. Queue: `docs/product/EXECUTION_PLAN.md`; approved visual authority: `docs/product/DESIGN_BASELINE.md`. Verify GitHub SHA, tags and CI directly before acting.

## Verified main checkpoint

- **Latest checkpoint tag:** `v0.0.119-seller-quick-price-toggle` at merge `5bf83ae` (PR #291, `S-QUICK-PRICE-TOGGLE`).
- **Current main:** `5bf83aebb7fb1f99d35a5e1bc3d9f112182750af`.
- **Merged-main CI:** `KAIDA verify` `48617466065` PASS; `CodeQL` `48617466150` PASS.

## Current task & next action

- **Current task:** `S-QUICK-PRICE-TOGGLE` закрыт.
- **Next action:** Этап 4 пути продавца `S-TEXT-BATCH-PUBLISH`; подготовить `SLICE_CONTRACT.md` на утверждение PO.
- **No implementation starts** without direct PO instruction and an approved contract.

## Closed evidence

- `S-QUICK-PRICE-TOGGLE` PR #291 / `5bf83ae` / `v0.0.119-seller-quick-price-toggle`.
- `DR-1..DR-4` закрыты на `v0.0.118-design-system-refresh`.
- Full closure history and queue are owned by `EXECUTION_PLAN.md`.

## Unclosed risks and constraints

- Production text parser remains `off`; seller rating 2b remains not implemented.
- Cloud DB/E2E requires Docker and deterministic setup.
- Docker: `docker compose up -d --wait`, then `pnpm db:migrate`, `pnpm db:seed`, `pnpm db:test:prepare`.
- E2E runs on production build: `pnpm build`, then `pnpm test:e2e`.
- Never commit `tmp/`, `scripts/`, `.vscode/`, the personal PO review file or model identifiers.
