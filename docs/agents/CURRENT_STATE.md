# Current state — post S-SHOWCASE-NAV closure (2026-12-10)

This is a concise operational snapshot, not the canonical queue. Queue: `docs/product/EXECUTION_PLAN.md`; approved visual authority: `docs/product/DESIGN_BASELINE.md`. Verify GitHub SHA, tags and CI directly before acting.

## Verified main checkpoint

- **Latest checkpoint tag:** `v0.0.117-seller-showcase-nav` at merge `ece9857` (PR #284).
- **Current main:** `ece98570be372725bc7ebad33daee4d2e1bea07c`.
- **Final head:** `04f8679194946679024c71e504d85cc1871272de`.
- **Merged-main CI:** `KAIDA verify` `48548703960` PASS; `CodeQL` `48548703991` PASS.
- **Branch CI:** `KAIDA verify` PR/push `48544532236`/`48544476693`; `CodeQL` `48544532336`; `Dependency review` `48544532194`; all PASS.
- **Controller:** `APPROVED FOR MERGE`; PO visual and user acceptance PASS 2026-12-10.

## Current task & next action

- **Current task:** `DR-1` (`design-radii-operator-tabs`).
- **Active branch:** `slice/design-radii-operator-tabs`.
- **Next action:** finish `DR-1`; then proceed through `DR-2` → `DR-3` → `DR-4` before `S-QUICK-PRICE-TOGGLE`.
- **No implementation starts** without direct PO instruction and an approved contract.

## Closed evidence

- `S-SHOWCASE-NAV` — CLOSED in PR #284 at `ece9857`.
- Checkpoint tag `v0.0.117-seller-showcase-nav` exists on `origin`.
- Full closure history and queue are owned by `EXECUTION_PLAN.md`.

## Unclosed risks and constraints

- `DR-1` remains in progress; `DR-2`–`DR-4` are the approved design-radii work queue.
- Production text parser remains `off`; seller rating 2b remains not implemented.
- Cloud DB/E2E requires Docker and deterministic setup.
- Never commit `tmp/`, `scripts/`, `.vscode/`, the personal PO review file or model identifiers.

## Local constraints

- Docker: `docker compose up -d --wait`, then `pnpm db:migrate`, `pnpm db:seed`, `pnpm db:test:prepare`.
- E2E runs on production build: `pnpm build`, then `pnpm test:e2e`.
- UI proof: `360 px` and `320 px + 200%`; no merge without PO acceptance and green final-head CI.
