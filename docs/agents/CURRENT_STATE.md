# Current state · B-MARKET-TEXT closed (v0.0.152) (2026-12-20)

This is a concise operational snapshot, not the canonical queue. Queue: `docs/product/EXECUTION_PLAN.md`; approved visual authority: `docs/product/DESIGN_BASELINE.md`. Verify GitHub SHA, tags and CI directly before acting.

## Verified main checkpoint

- **Verified merge on `main`:** `ef468677fb411851523fb65fa7286b58447f69e8` (PR #356, head `e6df28ab48a40cf3e4a7433f76e95b68613ef91f`, merged 2026-12-20).
- **Latest checkpoint tag (`origin`):** `v0.0.152-market-text` at `ef468677fb411851523fb65fa7286b58447f69e8`.
- **Merged-main CI on `ef46867`:** `KAIDA verify` `50549412980` PASS (attempt 2, unrelated E2E flake on attempt 1); `CodeQL` `50549412910` PASS.
- **Completed milestones on `main`:** Stage 1 (`v0.0.133`–`v0.0.135`), Stage 2 (`v0.0.137`–`v0.0.138`, `v0.0.140`, `v0.0.145`–`v0.0.146`), Stage 3 (`v0.0.139`, `v0.0.142`–`v0.0.144`), 0-₸ Pilot Queue **P1–P3 (`v0.0.147`–`v0.0.149`)**, `B-FUZZY-SUGGEST` (`v0.0.150`), `B-INTEREST-FEED` S14 (`v0.0.151`) and **`B-MARKET-TEXT` (`v0.0.152`)** are all `CLOSED`.

## Last completed

- **`B-MARKET-TEXT` (#10) — CLOSED at `v0.0.152-market-text` (PR #356, `ef46867`):**
  - Additive migration `0041`: managed Almaty `markets` directory (RU/KK) and nullable `locations.market_*` fields (market, custom name, pavilion, row, stall, landmark); existing points valid with `NULL`.
  - Seller block «Расположение на рынке» for `market` / `pavilion` (D-2 = A) with «Другой рынок» (D-1 = A); buyer sees the full place on B08, `/points/[id]`, `/sellers/[id]`, market name only on compact cards (D-3 = B).
  - `production-kb-v2` 12/12, 84/84 E2E, `O-PERF-I18N` 0 new buyer keys, independent KAIDA Controller PASS.

## Current task & next action

- **Active task:** Task 4 **`S-TG-CONTACT`** (Telegram contact of a point via the KAIDA bot, stable Telegram user ID). Draft contract `docs/slices/seller-tg-contact/SLICE_CONTRACT.md` on local branch `slice/seller-tg-contact` (not committed).
- **Next action:** PO approval of the `S-TG-CONTACT` Slice Contract (decisions D-1, D-2, D-3 and migration `0042`). No implementation before approval.
- **Finding:** since `v0.0.81` `locations.telegram_username` is public without bot verification (seller-ai-text-real-parser §18); the plan row's «hidden in DB» note is outdated and is corrected by that contract.

## Unclosed risks and constraints

- **Closed-pilot flags (PO 2026-12-19):** AI input stays `off` until `R-AI-HOSTING`; `BUYER_REPORTS_LOCAL_TESTING=1` in pilot env; `organic` event origins stay `off` until VPS timers pass `pnpm deploy:verify-retention`.
- **Deferred post-pilot:** paid VPS/hosting (`O-PAID-INFRA`), paid SMS & `O-OTP-AUTOFILL`, formal KK review (`O-KK-PROOF`).
- **CSS note:** always place `-webkit-backdrop-filter` *before* `backdrop-filter`; pre-`v0.0.150` glass files still have reversed order.
- **Migration upgrade tests:** a new nullable column on an existing table breaks `SELECT *` dump comparisons in older upgrade tests (`perf-photos` fixed for `0041`); handle the same way for later migrations.
- **Observed unrelated E2E flakes in CI:** `seller-photo-input.spec.ts:156`, `seller-text-journey.spec.ts:153`, `ux1a-app-shell.spec.ts:42`, `offer-price-unit.spec.ts:137` (`read ECONNRESET`), `seller-journey-corrections.spec.ts:89` [mobile] (30 s timeout, merged-main `50549412980` attempt 1); all passed on rerun.
- **Local/CI DB & build:** `docker compose up -d --wait`, `pnpm db:migrate`, `pnpm db:seed`, `pnpm db:test:prepare`; E2E on production build (`pnpm build`). CI limit is 30 min.
- Never commit `tmp/`, `scripts/`, `.vscode/`, the personal PO review file or model identifiers.
