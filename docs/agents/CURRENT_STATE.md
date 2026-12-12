# Current state — post D1 & D-H1-ITALIC closure (2026-12-13)

This is a concise operational snapshot, not the canonical queue. Queue: `docs/product/EXECUTION_PLAN.md`; approved visual authority: `docs/product/DESIGN_BASELINE.md`. Verify GitHub SHA, tags and CI directly before acting.

## Verified main checkpoint

- **Latest checkpoint tag:** `v0.0.132-design-h1-italic` at merge `adf3e42` (PR #312, `D-H1-ITALIC`); previous `v0.0.131-design-welcome-d1` at merge `aa78bf6` (PR #311, `D1` + `B-TG-PROMISE`).
- **Current main:** `adf3e4202133c73f9b6a05be0b4a3c93e8bcc6ac`.
- **Merged-main CI:** `KAIDA verify` `49035310688` PASS; `CodeQL` `49035310696` PASS.

## Current task & next action

- **Current task:** закрыты `D1` (`/welcome` + `KaidaPulseLoader` + наклонный знак `?` + `B-TG-PROMISE`, `v0.0.131-design-welcome-d1`) и `D-H1-ITALIC` (плотный курсив `Medeo Sans` на H1-шапках экранов, `v0.0.132-design-h1-italic`); весь дизайн-блок поверхностей покупателя, продавца и `/welcome` завершён.
- **Next action:** ожидается выбор PO следующего направления по `EXECUTION_PLAN.md` (кандидаты: пакет техподготовки к пилоту `O-PERF-SEARCH-GEO` → `O-PERF-PHOTOS` → `O-PERF-I18N` → `O-CONCURRENCY-AUDIT` или другой приоритет PO).
- **No implementation starts** without direct PO instruction and an approved contract.

## Closed evidence

- `D-H1-ITALIC` PR #312 / `adf3e42` / `v0.0.132-design-h1-italic` (`KAIDA verify` `49035310688`, `CodeQL` `49035310696`).
- `D1` + `B-TG-PROMISE` PR #311 / `aa78bf6` / `v0.0.131-design-welcome-d1` (`KAIDA verify` `49017842539`, `CodeQL` `49017842549`).
- `B-HELP` PR #309 / `91ebc71` / `v0.0.130-buyer-help` (`KAIDA verify` `48994178920`, `CodeQL` `48994178822`).
- `B-SHARE-OFFER` PR #308 / `9c9a16f` / `v0.0.129-buyer-share-offer` (`KAIDA verify` `48989902369`, `CodeQL` `48989902377`).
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
