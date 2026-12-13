# Current state — D-H1-SCALE

## Verified base

- `main` / `origin/main` — `593d2f9a9e3e6077f70afa1c9f790e3be4361954` (PR #317).
- Merged-main CI: `KAIDA verify` 49089332774 PASS, `CodeQL` 49089332757 PASS.
- Latest checkpoint: `v0.0.135-operator-free-title-catalog` at `2bb0e41` (PR #316).

## Current task & next action

- **Current task:** `D-H1-SCALE` на ветке `slice/design-h1-scale`. [Контракт](../slices/design-h1-scale/SLICE_CONTRACT.md) фиксирует решение PO от 2026-12-13.
- **Last completed:** устранена вертикальная обрезка L1-шапок при 320 px и тексте 200%. Высота строки при обычном масштабе сохранилась на 28 px. Просмотрены 11 снимков после исправления.
- **Next action:** проверка CI на обновлённом PR #318 и передача результата координатору.
- **Verification:** `pnpm lint`, `pnpm typecheck`, `pnpm test:unit` (950/950), `pnpm build` и `buyer-help` + `design-h1-italic` в mobile и desktop (16/16) прошли локально.

Очередь работ ведётся в [EXECUTION_PLAN.md](../product/EXECUTION_PLAN.md). В этой ветке выполняется только микросрез типографики.
