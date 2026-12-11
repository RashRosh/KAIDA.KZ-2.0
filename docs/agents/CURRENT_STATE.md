# Current state — post AG-1..AG-4 Light Atmospheric Glass closure (2026-12-11)

This is a concise operational snapshot, not the canonical queue. Queue: `docs/product/EXECUTION_PLAN.md`; approved visual authority: `docs/product/DESIGN_BASELINE.md`. Verify GitHub SHA, tags and CI directly before acting.

## Verified main checkpoint

- **Latest checkpoint tag:** `v0.0.125-design-ag4-auth-operator-glass` at merge `eb344b9` (PR #300, `AG-4`).
- **Current main:** `eb344b909bffbe2b7f2086f01ec4513b1d4c9f05`.
- **Merged-main CI:** `KAIDA verify` `48772319682` PASS; `CodeQL` `48772319474` PASS.

## Current task & next action

- **Current task:** трек визуального стандарта «Светлое атмосферное стекло» (`4/8/12/16 px` + `Medeo Sans` + дисциплина чистого фронтенд-дизайна) полностью закрыт (`AG-1 → AG-2 → AG-3 → AG-4`, `v0.0.122..v0.0.125`). PO 2026-12-11 утвердил финальный **Этап 6 пути продавца (`S-TEXT-UNIFIED-CONFIRM`, решения `1 A, 2 A, 3 A`)**.
- **Next action:** реализация и проверка `S-TEXT-UNIFIED-CONFIRM` (единое подтверждение смешанного текстового списка без миграций БД) с последующей визуальной приёмкой PO.
- **No implementation starts** for subsequent slices without direct PO instruction and an approved contract.

## Closed evidence

- `AG-4` PR #300 / `eb344b9` / `v0.0.125-design-ag4-auth-operator-glass` (`KAIDA verify` `48772319682`, `CodeQL` `48772319474`).
- `AG-3` PR #299 / `8da91d8` / `v0.0.124-design-ag3-seller-glass` (`KAIDA verify` `48767209400`, `CodeQL` `48767209402`).
- `AG-2` PR #298 / `f7039ee` / `v0.0.123-design-ag2-buyer-glass` (`KAIDA verify` `48755398459`, `CodeQL` `48755398479`).
- `AG-1` PR #297 / `ab17c8f` / `v0.0.122-design-ag1-light-glass` (`KAIDA verify` `48734377115`, `CodeQL` `48734377222`).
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
