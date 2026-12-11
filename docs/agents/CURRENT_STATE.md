# Current state — post seller-rating slice 2b closure (2026-12-11)

This is a concise operational snapshot, not the canonical queue. Queue: `docs/product/EXECUTION_PLAN.md`; approved visual authority: `docs/product/DESIGN_BASELINE.md`. Verify GitHub SHA, tags and CI directly before acting.

## Verified main checkpoint

- **Latest checkpoint tag:** `v0.0.127-seller-rating-2b` at merge `aff085a` (PR #304, `seller-rating` slice 2b).
- **Current main:** `aff085a7a2af6c9d282141d7ab5a4d7b2f1243dc`.
- **Merged-main CI:** `KAIDA verify` `48847121908` PASS; `CodeQL` `48847121837` PASS.

## Current task & next action

- **Current task:** срез 2б `seller-rating` (покупательский показ рейтинга продавца на B08 `/offers/[id]` и `/points/[id]`, решения PO `1 A, 2 A`), вся 6-этапная программа оптимизации пути продавца (`S-INPUT-HUB` → `S-TEXT-UNIFIED-CONFIRM`) и трек «Светлое атмосферное стекло» (`AG-1..AG-4`) полностью закрыты на `main`.
- **Next action:** ожидается выбор следующего направления от PO (кандидаты — в `docs/product/EXECUTION_PLAN.md`, включая `B-SELLER-POINTS`, голосовой/фото/видео AI-ввод и предпилотную подготовку `O-PERF-*` / `O-CONCURRENCY-AUDIT`).
- **No implementation starts** without direct PO instruction and an approved contract.

## Closed evidence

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
