# Current state — Production KB v2 in progress (after `v0.0.139`, 2026-12-14)

This is a concise operational snapshot, not the canonical queue. Queue: `docs/product/EXECUTION_PLAN.md`; approved visual authority: `docs/product/DESIGN_BASELINE.md`. Verify GitHub SHA, tags and CI directly before acting.

## Verified main checkpoint

- **Latest checkpoint tag:** `v0.0.139-perf-search-geo` at merge `278d0d15277b0075ea48567a2e9ed7fc72fbd5cf` (PR #326, `O-PERF-SEARCH-GEO`, exact head `fac42b6`); previous `v0.0.138-seller-photo-input` at merge `b4953f4` (PR #322, `S19` Seller Photo Input).
- **Current main:** `278d0d15277b0075ea48567a2e9ed7fc72fbd5cf`.
- **Merged-main CI on `v0.0.139` (`278d0d1`):** `KAIDA verify` `49218502135` PASS; `CodeQL` `49218502171` PASS.

## Current task & next action

- **Current task:** Production KB v2 import + deterministic `word-forms` rebuild — Slice Contract `docs/slices/production-kb-v2/SLICE_CONTRACT.md` (APPROVED PO 2026-12-13 / 2026-12-14), local branch `RashRosh/slice/production-kb-v2` (Orca worktree; intended remote `slice/production-kb-v2`) from `main` `edb6129`. Implementation committed locally, **not pushed, no PR**.
- **Done locally:** v2 package vendored (`src/modules/catalog/kb-package/v2/`, SHA-256 verified, `-text`); importer pins v1 + v2, defaults to v2, accepts v2 `base_source_*`, replaces package-owned names of installed Products without alias retention, keeps adoption retention only where no other Product owns the term, refuses v1 over v2; `word-forms.v1.csv` regenerated from v2 (853 groups / 10,931 forms / max 76, byte-identical rerun, LF) with reviewed exceptions (contract §6); 0 migrations.
- **Local verification:** lint, typecheck, `db:migrate` (sync 10,931 forms, 3,990 written, 8 removed), `db:seed`, `db:test:prepare`, unit 1012/1012, integration 562/562 (105 files), build, E2E search/catalog specs green.
- **Next action:** PO review of the dictionary exceptions (contract §6.3) and push / PR on PO instruction → branch CI → manual acceptance (contract §9) → KAIDA Controller → merge → checkpoint.
- **After Production KB v2:** continue Step 3 pre-pilot tech package (`O-PERF-PHOTOS` → `O-PERF-I18N` → `O-CONCURRENCY-AUDIT`).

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
