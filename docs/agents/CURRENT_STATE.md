# Current state — post D-H1-SCALE & S18 Voice Input closure (`v0.0.136`–`v0.0.137`, 2026-12-13)

This is a concise operational snapshot, not the canonical queue. Queue: `docs/product/EXECUTION_PLAN.md`; approved visual authority: `docs/product/DESIGN_BASELINE.md`. Verify GitHub SHA, tags and CI directly before acting.

## Verified main checkpoint

- **Latest checkpoint tag:** `v0.0.137-seller-voice-input` at merge `c1f8d29` (PR #320, `S18` Seller Voice Input); previous `v0.0.136-design-h1-scale` at merge `5f3a1ce` (PR #318, `D-H1-SCALE`).
- **Current main:** `c1f8d298fdac94eba80449e6d4cb6419e403a879`.
- **Merged-main CI:** `KAIDA verify` `49113417584` PASS; `CodeQL` `49113417462` PASS.

## Current task & next action

- **Current task:** Шаг 2, часть 2 — фото-ввод продавца (`S19`, `P2-10`), [Slice Contract](../slices/seller-photo-input/SLICE_CONTRACT.md) APPROVED PO 2026-12-13 («все А», `D-1..D-3 = A`); ветка `slice/seller-photo-input` от `85d19e8`, локальный коммит, без push/PR.
- **Last completed:** реализация по контракту; локально зелёные lint, typecheck, unit, integration, build и E2E (`seller-photo-input` + регресс §9 контракта); 5 снимков 2× для PO.
- **Next action:** координатор показывает снимки PO; после согласия — push, PR, branch CI, ручная приёмка PO и KAIDA Controller. Seams — §9 контракта.
- **No further implementation** beyond the approved photo contract without a direct PO instruction.

## Closed evidence

- `S18` Seller Voice Input (`P2-09`) PR #320 / `c1f8d29` / `v0.0.137-seller-voice-input` (`KAIDA verify` `49113417584`, `CodeQL` `49113417462`).
- `D-H1-SCALE` PR #318 / `5f3a1ce` / `v0.0.136-design-h1-scale` (`KAIDA verify` `49108313717`, `CodeQL` `49108313677`).
- Step 1 pre-pilot product slices: `B-FREETITLE-ALERT` + mini `C-OPS` PR #316 / `2bb0e41` / `v0.0.135`, `S-REMOVAL-NOTIFY` PR #315 / `80c86a3` / `v0.0.134`, `B-CATNAME-LOCALE` PR #314 / `f4ffbcac` / `v0.0.133` (docs closed in PR #317).
- `D-H1-ITALIC` PR #312 / `adf3e42` / `v0.0.132`; `D1` + `B-TG-PROMISE` PR #311 / `aa78bf6` / `v0.0.131`.
- Full closure history and queue are owned by `EXECUTION_PLAN.md`.

## Unclosed risks and constraints

- Production text parser (`SELLER_TEXT_INPUT`), voice input (`SELLER_VOICE_INPUT`) and photo input (`SELLER_PHOTO_INPUT`) remain `off`; buyer rating display remains gated behind `BUYER_REPORTS_LOCAL_TESTING=1` until launch gates (KZ server/LLM, real OTP, anti-abuse, retention).
- `B-SUPPORT-TG` remains paused until PO provides a real Telegram `@username`.
- Cloud DB/E2E requires Docker and deterministic setup: `docker compose up -d --wait`, `pnpm db:migrate`, `pnpm db:seed`, `pnpm db:test:prepare`; E2E runs on production build (`pnpm build`, then `pnpm test:e2e`).
- Never commit `tmp/`, `scripts/`, `.vscode/`, the personal PO review file or model identifiers.
