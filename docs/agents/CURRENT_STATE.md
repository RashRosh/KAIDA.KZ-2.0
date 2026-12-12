# Current state — post B-SELLER-POINTS closure (2026-12-12)

This is a concise operational snapshot, not the canonical queue. Queue: `docs/product/EXECUTION_PLAN.md`; approved visual authority: `docs/product/DESIGN_BASELINE.md`. Verify GitHub SHA, tags and CI directly before acting.

## Verified main checkpoint

- **Latest checkpoint tag:** `v0.0.128-buyer-seller-points` at merge `5538148` (PR #306, `B-SELLER-POINTS`, Issue #217 slice 2 — Issue #217 closed).
- **Current main:** `5538148d1486d2a1eefcd25d2570f7675764f08e`.
- **Merged-main CI:** `KAIDA verify` `48974676011` PASS; `CodeQL` `48974675778` PASS.

## Current task & next action

- **Current task:** slice `B-SELLER-POINTS` (Issue #217, срез 2 — публичный список точек продавца `/sellers/[id]` + кликабельное имя продавца на B08 и `/points/[id]`, решения PO `D-1 = A`, `D-2 = A`, `D-3 = A`) полностью закрыт на `main`; Issue #217 закрыт.
- **Next action:** ожидается выбор следующего среза от PO (например, `B-SHARE-OFFER`, `B-HELP`, `B-CONFIRM-TIME`, `/welcome` или предпилотный пакет `O-PERF-*` / `O-CONCURRENCY-AUDIT` из `docs/product/EXECUTION_PLAN.md`).
- **No implementation starts** without direct PO instruction and an approved contract.

## Closed evidence

- `B-SELLER-POINTS` (Issue #217 slice 2) PR #306 / `5538148` / `v0.0.128-buyer-seller-points` (`KAIDA verify` `48974676011`, `CodeQL` `48974675778`); Issue #217 closed.
- `seller-rating` slice 2b PR #304 / `aff085a` / `v0.0.127-seller-rating-2b` (`KAIDA verify` `48847121908`, `CodeQL` `48847121837`).
- `S-TEXT-UNIFIED-CONFIRM` PR #302 / `439e35d` / `v0.0.126-seller-text-unified-confirm` (`KAIDA verify` `48792994492`, `CodeQL` `48792994773`).
- `AG-1..AG-4` PR #297–#300 / `ab17c8f`..`eb344b9` / `v0.0.122..v0.0.125`.
- `S-MANUAL-PRICE-LIST` PR #295 / `7daf721` / `v0.0.121-seller-manual-price-list`.
- `S-TEXT-BATCH-PUBLISH` PR #293 / `c496d68` / `v0.0.120-seller-text-batch-publish`.
- `S-QUICK-PRICE-TOGGLE` PR #291 / `5bf83ae` / `v0.0.119-seller-quick-price-toggle`.
- `DR-1..DR-4` закрыты на `v0.0.118-design-system-refresh`.
- Full closure history and queue are owned by `EXECUTION_PLAN.md`.

## Unclosed risks and constraints

- Production text parser remains `off`; buyer rating display remains gated behind `BUYER_REPORTS_LOCAL_TESTING=1` until launch gates (real OTP, anti-abuse, retention).
- Cloud DB/E2E requires Docker and deterministic setup.
- Docker: `docker compose up -d --wait`, then `pnpm db:migrate`, `pnpm db:seed`, `pnpm db:test:prepare`.
- E2E runs on production build: `pnpm build`, then `pnpm test:e2e`.
- Never commit `tmp/`, `scripts/`, `.vscode/`, the personal PO review file or model identifiers.
