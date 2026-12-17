# Current state — post Production KB v2 closure (`v0.0.140`, 2026-12-14, planned 3–4 day pause)

This is a concise operational snapshot, not the canonical queue. Queue: `docs/product/EXECUTION_PLAN.md`; approved visual authority: `docs/product/DESIGN_BASELINE.md`. Verify GitHub SHA, tags and CI directly before acting.

## Verified main checkpoint

- **Latest checkpoint tag:** `v0.0.140-production-kb-v2` at merge `0893f80374e41eed38232fe2ee191ab2b98cd994` (PR #328, Production KB v2 44/985/985 + deterministic `word-forms` rebuild 853 groups / 10,931 forms, exact head `5da1ae2`); previous `v0.0.139-perf-search-geo` at merge `278d0d1` (PR #326, `O-PERF-SEARCH-GEO`).
- **Current main:** `0893f80374e41eed38232fe2ee191ab2b98cd994`.
- **Merged-main CI on `v0.0.140` (`0893f80`):** `KAIDA verify` `49268903528` PASS; `CodeQL` `49268903523` PASS.

## Current task & next action

- **Current task:** None active — clean planned pause (3–4 days, PO 2026-12-14) after closing Step 1 (`v0.0.133`–`v0.0.135`), `D-H1-SCALE` (`v0.0.136`), Step 2 Seller AI Input (`S18` Voice `v0.0.137` + `S19` Photo `v0.0.138`), Step 3.1 (`O-PERF-SEARCH-GEO` `v0.0.139`), and **Production KB v2 + `word-forms` (`v0.0.140`)**.
- **Next action after pause:**
  1. ✅ CI housekeeping done (PO 2026-12-17, maintenance branch `maintenance/ci-timeout-30`): `timeout-minutes: 20 → 30` in `.github/workflows/ci.yml` (workflow `KAIDA verify`; full `pnpm verify` takes 17–19.5 min with 985 products and 853 word-form groups).
  2. Agree Slice Contract with PO for **Step 3.2: `O-PERF-PHOTOS`** (derived read-only public photo projection for Caddy static serving while keeping `PHOTO_STORAGE_DIR` immutable for R2 backup/restore), then **Step 3.3: `O-PERF-I18N`** (`src/i18n/messages.ts` split by locale & surface, ~-90% buyer payload), then **Step 3.4: `O-CONCURRENCY-AUDIT`**.
- **No implementation authorized** until PO resumes and approves the next Slice Contract.

## Closed evidence

- **Production KB v2 + `word-forms`** PR #328 / `0893f80` / `v0.0.140-production-kb-v2` (`KAIDA verify` `49268903528`, `CodeQL` `49268903523`).
- `O-PERF-SEARCH-GEO` (Step 3.1) PR #326 / `278d0d1` / `v0.0.139-perf-search-geo` (`KAIDA verify` `49218502135`, `CodeQL` `49218502171`).
- `S19` Seller Photo Input (`P2-10`) PR #322 / `b4953f4` / `v0.0.138-seller-photo-input` (`KAIDA verify` `49160598629`, `CodeQL` `49160598668`).
- `S18` Seller Voice Input (`P2-09`) PR #320 / `c1f8d29` / `v0.0.137-seller-voice-input` (`KAIDA verify` `49113417584`, `CodeQL` `49113417462`).
- `D-H1-SCALE` PR #318 / `5f3a1ce` / `v0.0.136-design-h1-scale`; Step 1 `v0.0.133`–`v0.0.135`; `D-H1-ITALIC` `v0.0.132`; `D1` + `B-TG-PROMISE` `v0.0.131`.
- Full closure history and queue are owned by `EXECUTION_PLAN.md`.

## Unclosed risks and constraints

- Production text parser (`SELLER_TEXT_INPUT`), voice input (`SELLER_VOICE_INPUT`) and photo input (`SELLER_PHOTO_INPUT`) remain `off`; buyer rating display remains gated behind `BUYER_REPORTS_LOCAL_TESTING=1` until launch gates (KZ server/LLM, real OTP, anti-abuse, retention).
- `B-SUPPORT-TG` remains paused until PO provides a real Telegram `@username`.
- Formal Kazakh reviewer pass on new/updated KB v2 `KK` strings is deferred to a later localization pass (provisional KK policy).
- Cloud DB/E2E requires Docker and deterministic setup: `docker compose up -d --wait`, `pnpm db:migrate` (also syncs 10,931 `word_form_groups` from `word-forms.v1.csv`), `pnpm db:seed`, `pnpm db:test:prepare`; E2E runs on production build (`pnpm build`, then `pnpm test:e2e`).
- Never commit `tmp/`, `scripts/`, `.vscode/`, the personal PO review file or model identifiers.
