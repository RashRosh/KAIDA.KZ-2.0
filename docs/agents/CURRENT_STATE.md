# Current state — post O-PERF-SEARCH-GEO closure (`v0.0.139`, 2026-12-14)

This is a concise operational snapshot, not the canonical queue. Queue: `docs/product/EXECUTION_PLAN.md`; approved visual authority: `docs/product/DESIGN_BASELINE.md`. Verify GitHub SHA, tags and CI directly before acting.

## Verified main checkpoint

- **Latest checkpoint tag:** `v0.0.139-perf-search-geo` at merge `278d0d15277b0075ea48567a2e9ed7fc72fbd5cf` (PR #326, `O-PERF-SEARCH-GEO`, exact head `fac42b6`); previous `v0.0.138-seller-photo-input` at merge `b4953f4` (PR #322, `S19` Seller Photo Input).
- **Current main:** `278d0d15277b0075ea48567a2e9ed7fc72fbd5cf`.
- **Merged-main CI on `v0.0.139` (`278d0d1`):** `KAIDA verify` `49218502135` PASS; `CodeQL` `49218502171` PASS.

## Current task & next action

- **Current task:** None active (clean stop after `v0.0.139-perf-search-geo`).
- **Next action (PO approved 2026-12-14):** prepare Slice Contract & implement **Production KB v2 import** (44 categories / 985 products / 985 aliases — 5-file package already downloaded and SHA-256 verified, including `preserveLocalizedNameAsAlias` collision guard on 6 fixed KK names and `product_category_links` update on 4 recategorized products) **+ deterministic `word-forms` rebuild** (`ops/word-forms/generate.py` on pinned `pymorphy3==2.0.6` / `pymorphy3-dicts-ru==2.4.417150.4580142` via Docker) for the 303 new products.
- **After Production KB v2:** continue Step 3 pre-pilot tech package (`O-PERF-PHOTOS` → `O-PERF-I18N` → `O-CONCURRENCY-AUDIT`).
- **No implementation authorized** until the next Slice Contract is approved and PO starts the next session.

## Closed evidence

- `O-PERF-SEARCH-GEO` (Step 3.1) PR #326 / `278d0d1` / `v0.0.139-perf-search-geo` (`KAIDA verify` `49218502135`, `CodeQL` `49218502171`).
- `S19` Seller Photo Input (`P2-10`) PR #322 / `b4953f4` / `v0.0.138-seller-photo-input` (`KAIDA verify` `49160598629`, `CodeQL` `49160598668`).
- `S18` Seller Voice Input (`P2-09`) PR #320 / `c1f8d29` / `v0.0.137-seller-voice-input` (`KAIDA verify` `49113417584`, `CodeQL` `49113417462`).
- `D-H1-SCALE` PR #318 / `5f3a1ce` / `v0.0.136-design-h1-scale` (`KAIDA verify` `49108313717`, `CodeQL` `49108313677`).
- Step 1 pre-pilot product slices: `v0.0.133`–`v0.0.135` (PRs #314–#316, docs PR #317); `D-H1-ITALIC` `v0.0.132`; `D1` + `B-TG-PROMISE` `v0.0.131`.
- Full closure history and queue are owned by `EXECUTION_PLAN.md`.

## Unclosed risks and constraints

- Production text parser (`SELLER_TEXT_INPUT`), voice input (`SELLER_VOICE_INPUT`) and photo input (`SELLER_PHOTO_INPUT`) remain `off`; buyer rating display remains gated behind `BUYER_REPORTS_LOCAL_TESTING=1` until launch gates (KZ server/LLM, real OTP, anti-abuse, retention).
- `B-SUPPORT-TG` remains paused until PO provides a real Telegram `@username`.
- Cloud DB/E2E requires Docker and deterministic setup: `docker compose up -d --wait`, `pnpm db:migrate` (also syncs `word_form_groups` from `word-forms.v1.csv`), `pnpm db:seed`, `pnpm db:test:prepare`; E2E runs on production build (`pnpm build`, then `pnpm test:e2e`).
- Never commit `tmp/`, `scripts/`, `.vscode/`, the personal PO review file or model identifiers.
