# Current state — post Step 1 closure (`v0.0.133`–`v0.0.135`, 2026-12-13)

This is a concise operational snapshot, not the canonical queue. Queue: `docs/product/EXECUTION_PLAN.md`; approved visual authority: `docs/product/DESIGN_BASELINE.md`. Verify GitHub SHA, tags and CI directly before acting.

## Verified main checkpoint

- **Latest checkpoint tag:** `v0.0.135-operator-free-title-catalog` at merge `2bb0e41` (PR #316, `B-FREETITLE-ALERT` + mini `C-OPS`); previous `v0.0.134-seller-removal-notify` at merge `80c86a3` (PR #315, `S-REMOVAL-NOTIFY`) and `v0.0.133-buyer-catalog-name-locale` at merge `f4ffbcac` (PR #314, `B-CATNAME-LOCALE`).
- **Current main:** `2bb0e414978187857ffa395dd91ce29b844098b4`.
- **Merged-main CI:** `KAIDA verify` `49085103984` PASS; `CodeQL` `49085103830` PASS.

## Current task & next action

- **Current task:** закрыт Шаг 1 допилотного плана PO (2026-12-13): `B-CATNAME-LOCALE` (`v0.0.133`), `S-REMOVAL-NOTIFY` (`v0.0.134`) и `B-FREETITLE-ALERT` + мини-`C-OPS` (`v0.0.135`).
- **Next action:** согласовать с PO обновлённый Slice Contract по Шагу 2 — **голосовой ввод продавца (`S18`)** (и опциональный микросрез по размеру `H1` `26 px → 22 px` на L1-экранах, если PO подтвердит). Затем `S19` (фото) → Шаг 3 (техподготовка к пилоту `O-PERF-*` + `O-CONCURRENCY-AUDIT`) → Шаг 4 (launch-ворота).
- **No implementation starts** without direct PO instruction and an approved contract.

## Closed evidence

- `B-FREETITLE-ALERT` + mini `C-OPS` PR #316 / `2bb0e41` / `v0.0.135-operator-free-title-catalog` (`KAIDA verify` `49085103984`, `CodeQL` `49085103830`).
- `S-REMOVAL-NOTIFY` PR #315 / `80c86a3` / `v0.0.134-seller-removal-notify` (`KAIDA verify` `49083349646`, `CodeQL` `49083349681`).
- `B-CATNAME-LOCALE` PR #314 / `f4ffbcac` / `v0.0.133-buyer-catalog-name-locale` (`KAIDA verify` `49078484740`, `CodeQL` `49078484779`).
- `D-H1-ITALIC` PR #312 / `adf3e42` / `v0.0.132-design-h1-italic` (`KAIDA verify` `49035310688`, `CodeQL` `49035310696`).
- `D1` + `B-TG-PROMISE` PR #311 / `aa78bf6` / `v0.0.131-design-welcome-d1` (`KAIDA verify` `49017842539`, `CodeQL` `49017842549`).
- `B-HELP` PR #309 / `91ebc71` / `v0.0.130-buyer-help`; `B-SHARE-OFFER` PR #308 / `9c9a16f` / `v0.0.129-buyer-share-offer`; `B-SELLER-POINTS` PR #306 / `5538148` / `v0.0.128-buyer-seller-points` (Issue #217 closed).
- `seller-rating` slice 2b PR #304 / `aff085a` / `v0.0.127-seller-rating-2b`; `S-TEXT-UNIFIED-CONFIRM` PR #302 / `439e35d` / `v0.0.126-seller-text-unified-confirm`; `AG-1..AG-4` PR #297–#300 / `v0.0.122..v0.0.125`.
- Full closure history and queue are owned by `EXECUTION_PLAN.md`.

## Unclosed risks and constraints

- Production text parser remains `off`; buyer rating display remains gated behind `BUYER_REPORTS_LOCAL_TESTING=1` until launch gates (real OTP, anti-abuse, retention).
- `B-SUPPORT-TG` remains paused until PO provides a real Telegram `@username`.
- Cloud DB/E2E requires Docker and deterministic setup: `docker compose up -d --wait`, `pnpm db:migrate`, `pnpm db:seed`, `pnpm db:test:prepare`; E2E runs on production build (`pnpm build`, then `pnpm test:e2e`).
- Never commit `tmp/`, `scripts/`, `.vscode/`, the personal PO review file or model identifiers.
