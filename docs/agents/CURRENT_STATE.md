# Current state — post S19 Photo Input closure (`v0.0.138`, 2026-12-13)

This is a concise operational snapshot, not the canonical queue. Queue: `docs/product/EXECUTION_PLAN.md`; approved visual authority: `docs/product/DESIGN_BASELINE.md`. Verify GitHub SHA, tags and CI directly before acting.

## Verified main checkpoint

- **Latest checkpoint tag:** `v0.0.138-seller-photo-input` at merge `b4953f4` (PR #322, `S19` Seller Photo Input); previous `v0.0.137-seller-voice-input` at merge `c1f8d29` (PR #320, `S18` Seller Voice Input).
- **Current main:** `18a87dd` (includes PR #324 test-only subpixel 44 px E2E rounding fix after `b4953f4`).
- **Merged-main CI on `v0.0.138` (`b4953f4`):** `KAIDA verify` `49160598629` PASS; `CodeQL` `49160598668` PASS.

## Current task & next action

- **Current task:** Шаг 3.1 `O-PERF-SEARCH-GEO` — Slice Contract `docs/slices/perf-search-geo/SLICE_CONTRACT.md` APPROVED PO 2026-12-14 (D-1 = A, D-2 = A); implementation committed locally on `slice/perf-search-geo` (migration `0038_perf_search_geo`, runtime word-form sync, indexed Search, geo-bounded Nearby `LIMIT 200`). Local lint/typecheck/migrate/seed/test-DB/unit/integration/build and targeted Search/Nearby E2E green.
- **Next action:** по команде PO — push, PR, branch CI, KAIDA Controller, manual acceptance (§10 контракта); затем `O-PERF-PHOTOS` → `O-PERF-I18N` → `O-CONCURRENCY-AUDIT`.

## Closed evidence

- `S19` Seller Photo Input (`P2-10`) PR #322 / `b4953f4` / `v0.0.138-seller-photo-input` (`KAIDA verify` `49160598629`, `CodeQL` `49160598668`).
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
