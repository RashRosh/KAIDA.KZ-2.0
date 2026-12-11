# Current state — post S-MANUAL-PRICE-LIST closure (2026-12-11)

This is a concise operational snapshot, not the canonical queue. Queue: `docs/product/EXECUTION_PLAN.md`; approved visual authority: `docs/product/DESIGN_BASELINE.md`. Verify GitHub SHA, tags and CI directly before acting.

## Verified main checkpoint

- **Latest checkpoint tag:** `v0.0.121-seller-manual-price-list` at merge `7daf721` (PR #295, `S-MANUAL-PRICE-LIST`).
- **Current main:** `7daf7219ab2286478518b94d323235644da522b6`.
- **Merged-main CI:** `KAIDA verify` `48719055289` PASS; `CodeQL` `48719055282` PASS.

## Current task & next action

- **Current task:** `S-MANUAL-PRICE-LIST` закрыт; утверждён пересмотр визуального стандарта на «Светлое атмосферное стекло» (`4/8/12/16 px` + `Medeo Sans` + `gemini-frontend-design`) в последовательности `AG-1 → AG-2 → AG-3 → AG-4`, затем Этап 6 `S-TEXT-UNIFIED-CONFIRM` (PO 2026-12-11).
- **Next action:** реализация `AG-1` (фундамент светлого стекла и собранных радиусов `4/8/12/16 px`) в ветке `slice/design-ag1-light-glass`.
- **No implementation starts** without direct PO instruction and an approved contract.

## Closed evidence

- `S-MANUAL-PRICE-LIST` PR #295 / `7daf721` / `v0.0.121-seller-manual-price-list`.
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
