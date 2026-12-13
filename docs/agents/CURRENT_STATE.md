# Current state — S18 seller voice input

## Verified base

- `main` / `origin/main` — `5f3a1ce` (PR #318, `D-H1-SCALE`); merged-main CI проверять на GitHub.
- Previous verified main: `593d2f9` (PR #317), `KAIDA verify` 49089332774 PASS, `CodeQL` 49089332757 PASS.
- Latest checkpoint: `v0.0.135-operator-free-title-catalog` at `2bb0e41` (PR #316).

## Current task & next action

- **Current task:** Шаг 2 — голосовой ввод продавца (`S18`, `P2-09`), [Slice Contract](../slices/seller-voice-input/SLICE_CONTRACT.md) APPROVED PO 2026-12-13 (`D-1..D-3 = A`); ветка `slice/seller-voice-input`, PR #320.
- **Last completed:** `D-H1-SCALE` ([контракт](../slices/design-h1-scale/SLICE_CONTRACT.md)) слит в `main` PR #318 (`5f3a1ce`); ветка голоса синхронизирована с ним.
- **Next action:** исправить 4 замечания KAIDA Controller по PR #320 (редиректы STT, строгая схема `{ text }`, освобождение микрофона при отмене во время запроса доступа, устаревшие ответы ошибок), затем branch CI, ручная приёмка PO и повторная проверка Controller. Seams — §9 контракта.
- **No further implementation** beyond the approved voice contract without a direct PO instruction.

Очередь работ ведётся в [EXECUTION_PLAN.md](../product/EXECUTION_PLAN.md). В этой ветке выполняется только голосовой ввод продавца (`S18`).
