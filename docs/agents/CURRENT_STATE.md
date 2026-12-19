# Current state · B-INTEREST-FEED closed (v0.0.151) (2026-12-19)

This is a concise operational snapshot, not the canonical queue. Queue: `docs/product/EXECUTION_PLAN.md`; approved visual authority: `docs/product/DESIGN_BASELINE.md`. Verify GitHub SHA, tags and CI directly before acting.

## Verified main checkpoint

- **Verified merge on `main`:** `55f0e5f8665745a3d0cb59b71cc3719c2cb42308` (PR #354, head `d3148b3eb544fa5c1a43c76098f2938cb7a3e907`, merged 2026-12-19).
- **Latest checkpoint tag (`origin`):** `v0.0.151-buyer-interest-feed` at `55f0e5f8665745a3d0cb59b71cc3719c2cb42308`.
- **Merged-main CI on `55f0e5f`:** `KAIDA verify` `50526398850` PASS; `CodeQL` `50526398780` PASS.
- **Completed milestones on `main`:** Stage 1 (`v0.0.133`–`v0.0.135`), Stage 2 (`v0.0.137`–`v0.0.138`, `v0.0.140`, `v0.0.145`–`v0.0.146`), Stage 3 (`v0.0.139`, `v0.0.142`–`v0.0.144`), 0-₸ Pilot Queue **P1–P3 (`v0.0.147`–`v0.0.149`)**, **`B-FUZZY-SUGGEST` (`v0.0.150`)**, and **`B-INTEREST-FEED` S14 (`v0.0.151`)** are all `CLOSED`.

## Last completed

- **`B-INTEREST-FEED` (S14 «Для вас») — CLOSED at `v0.0.151-buyer-interest-feed` (PR #354, `55f0e5f`):**
  - Private API `GET/POST /api/discovery/for-you` (`Cache-Control: no-store`, session-only `resolveInterestUser`, transient `POST` `buyerLocation` proximity sort without storing coordinates, `FOR_YOU_OFFERS_LIMIT = 50`, `0` writes to `search_events`).
  - Buyer page `/for-you` (`AG-2` light glass, `-webkit-backdrop-filter` before `backdrop-filter`, RU/KK, tracked-product chips with inline unfollow, guest/empty/error states), entries from `/favourites` and `/` (shown only when signed in with ≥ 1 interest), 4-tab bottom nav (`buyer-nav-unify`) preserved.
  - 0 DB migrations, `O-PERF-I18N` `buyer.ru` 11.23% / `buyer.kk` 11.40% (`≤ 25%`), 603/603 PG18 integration + 37/37 E2E PASS, independent KAIDA Controller PASS.

## Current task & next action

- **Active task:** Task 3 **`B-MARKET-TEXT`** (#10) — APPROVED PO 2026-12-20 (D-1 = A, D-2 = A, D-3 = B, 4B); implementation on local branch `slice/market-text` (base `9667130`), not committed.
- **Next action:** finish TDD implementation + local verification, then independent KAIDA Controller audit before commit/PR.
- **Seams (TDD):** unit `formatMarketLocation` (labels RU/KK, dedupe, compact = market name only) and `locationIdentitySchema` (lengths, `marketId` xor `customMarketName`); PG18 integration: `0041` upgrade + idempotent seed, `GET /api/markets`, point create/update/setup with market fields (409 unknown market, clearing on `shop`), projection into Search / Nearby / For-You / B08 / `/points/[id]` / `/sellers/[id]` / card-preview; E2E `market-text.spec.ts` (seller form → buyer surfaces, RU/KK, 360/320+200%). Misses: real browser fonts/visual review by PO.

## Unclosed risks and constraints

- **Closed-pilot flags (PO 2026-12-19):** AI input (`SELLER_*_INPUT`, `SELLER_COMMENT_TRANSLATOR`) stays `off` until KZ AI runtime `R-AI-HOSTING`; `BUYER_REPORTS_LOCAL_TESTING=1` in pilot env; `SEARCH_EVENTS_ORIGIN=organic` and `BUYER_ACTION_EVENTS_ORIGIN=organic` stay `off` until VPS timers pass `pnpm deploy:verify-retention` (`PURGE_SCHEDULER_VERIFIED=yes`).
- **Deferred post-pilot:** paid VPS/hosting (`O-PAID-INFRA`), paid SMS & `O-OTP-AUTOFILL`, formal KK review (`O-KK-PROOF`).
- **CSS note for Turbopack/LightningCSS:** always place `-webkit-backdrop-filter` *before* `backdrop-filter` (standard CSS order); pre-`v0.0.150` glass files still have reversed order (separate visual follow-up).
- **Observed unrelated E2E flakes in CI:** `seller-photo-input.spec.ts:156`, `seller-text-journey.spec.ts:153`, `ux1a-app-shell.spec.ts:42`, `offer-price-unit.spec.ts:137` (`read ECONNRESET`); all passed on rerun.
- **Local/CI DB & build:** `docker compose up -d --wait`, `pnpm db:migrate`, `pnpm db:seed`, `pnpm db:test:prepare`; E2E runs on production build (`pnpm build`). CI limit is 30 min.
- Never commit `tmp/`, `scripts/`, `.vscode/`, the personal PO review file or model identifiers.
