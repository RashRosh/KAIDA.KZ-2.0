# Current state — D-H1-SCALE

## Verified base

- `main` / `origin/main` — `593d2f9a9e3e6077f70afa1c9f790e3be4361954` (PR #317).
- Merged-main CI: `KAIDA verify` 49089332774 PASS, `CodeQL` 49089332757 PASS.
- Latest checkpoint: `v0.0.135-operator-free-title-catalog` at `2bb0e41` (PR #316).

## Current task & next action

- **Current task:** `D-H1-SCALE` на ветке `slice/design-h1-scale`. [Контракт](../slices/design-h1-scale/SLICE_CONTRACT.md) фиксирует решение PO от 2026-12-13.
- **Last completed:** заголовки первого уровня переведены на 22 px. На узком desktop при 200% устранена обрезка «Моя витрина» за счёт переноса заголовков первого уровня кабинета. Проверены 11 снимков 2×.
- **Next action:** передать локальный коммит и снимки координатору для визуальной приёмки PO. Проверка контроллером и branch CI ожидаются.
- **Verification:** `pnpm lint`, `pnpm typecheck`, `pnpm test:unit` (950/950), `pnpm db:test:prepare` и `pnpm build` прошли. Целевая E2E-регрессия на production build: 46 прошли, 24 пропущены по существующим desktop-условиям.

Очередь работ ведётся в [EXECUTION_PLAN.md](../product/EXECUTION_PLAN.md). В этой ветке выполняется только микросрез типографики.
