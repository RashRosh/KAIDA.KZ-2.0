# Current state · B-FUZZY-SUGGEST closed (v0.0.150) (2026-12-19)

This is a concise operational snapshot, not the canonical queue. Queue: `docs/product/EXECUTION_PLAN.md`; approved visual authority: `docs/product/DESIGN_BASELINE.md`. Verify GitHub SHA, tags and CI directly before acting.

## Verified main checkpoint

- **Verified merge on `main`:** `0082c9148ca39db553ff954f7594d0ce0defc4ea` (PR #352, head `680fa66ffcc1c5702c92631ed210d226046642aa`, merged 2026-12-19).
- **Latest checkpoint tag (`origin`):** `v0.0.150-fuzzy-suggest` at `0082c9148ca39db553ff954f7594d0ce0defc4ea`.
- **Merged-main CI on `0082c91`:** `KAIDA verify` `50509264110` PASS; `CodeQL` `50509264055` PASS.
- **Completed milestones on `main`:** Stage 1 (`v0.0.133`–`v0.0.135`), Stage 2 (`v0.0.137`–`v0.0.138`, `v0.0.140`, `v0.0.145`–`v0.0.146`), Stage 3 (`v0.0.139`, `v0.0.142`–`v0.0.144`), 0-₸ Pilot Queue **P1–P3 (`v0.0.147`–`v0.0.149`)**, and **`B-FUZZY-SUGGEST` (`v0.0.150`)** are all `CLOSED`.

## Last completed

- **`B-FUZZY-SUGGEST` — CLOSED at `v0.0.150-fuzzy-suggest` (PR #352, `0082c91`):**
  - Deterministic 10-level catalog suggestions on `GET /api/catalog/suggestions`: `S15B-1` exact/prefix levels 1–6 preserved, word forms (`word_form_groups`) levels 7–8, typo-tolerant RU/KK fuzzy levels 9–10 (`pg_trgm` + KK diacritic folding + weighted edit distance, 0 false hits on negative corpus).
  - Perimeter scope `catalog-suggestions` (`120 / 60s` HMAC-IP in `trusted-proxy`, `429` + `Retry-After`, 0 raw IP storage/logging), `AbortController` race protection, `AG-2` light-glass `variant="menu"` on Search Results (with `-webkit-backdrop-filter` before `backdrop-filter` for Turbopack/LightningCSS), and live suggestions on `/welcome` strictly after `D1.1` stops (`phase === 'off'`).
  - 0 DB migrations, 0 new i18n keys (`O-PERF-I18N` ≤ 25% preserved), 0 `search_events` while typing; independent KAIDA Controller PASS.

## Current task & next action

- **Active task:** Implementing `B-INTEREST-FEED` (S14 «Для вас») on branch `slice/buyer-interest-feed` (`docs/slices/buyer-interest-feed/SLICE_CONTRACT.md`, PO approved 2026-12-19: D-1 = A, D-2 = A, D-3 = A, 4B).
- **TDD Seams:**
  - Unit (`tests/unit/for-you-feed.test.ts` + `perf-i18n-dictionaries.test.ts`): catches ranking determinism (actuality DESC + id ASC, distance ASC + geo-less last), `FOR_YOU_OFFERS_LIMIT = 50`, `activeOffersCount` before cap/filter, untracked `productId` isolation, strict Zod contracts, safe `/for-you` return allowlist, RU/KK parity & `≤ 25%` budget; misses real SQL/auth/browser layout.
  - Integration (`tests/integration/buyer-interest-feed.test.ts`): catches `401` + `no-store` for guests, `400` on invalid query/body/`userId` selector, User A vs B isolation, `buyerVisibleOffersPredicate` (active vs inactive/expired/`is_operator_removed`), no free-title leakage, transient geo distance without DB persistence or raw coords in DTO, `productId` filter, unfollow feed update, RU/KK catalog names, `0` rows added to `search_events`; misses browser rendering/hydration/touch targets.
  - E2E (`tests/e2e/buyer-interest-feed.spec.ts` + regressions `offer-favourites`, `saved-list-and-tracking-consent`, `buyer-nav-unify`, `perf-i18n`, `design-search-home`): catches guest→OTP→feed flow, 0-interest and 0-active-offer states, chip filtering + inline unfollow, opt-in geo without auto-prompt + denial fallback, `/favourites` & conditional `/` entries (absent for guests/0 interests), B08 return link, RU/KK switch, `360 px` / `320 px + 200%` / desktop zero overflow, 0 console/hydration errors; misses unit-level edge caps.
- **Next action:** Complete implementation and full local verification gate on `slice/buyer-interest-feed` for independent KAIDA Controller audit before commit/PR.

## Unclosed risks and constraints

- **Closed-pilot flags (PO 2026-12-19):** AI input (`SELLER_*_INPUT`, `SELLER_COMMENT_TRANSLATOR`) stays `off` until KZ AI runtime `R-AI-HOSTING`; `BUYER_REPORTS_LOCAL_TESTING=1` in pilot env; `SEARCH_EVENTS_ORIGIN=organic` and `BUYER_ACTION_EVENTS_ORIGIN=organic` stay `off` until VPS timers pass `pnpm deploy:verify-retention` (`PURGE_SCHEDULER_VERIFIED=yes`).
- **Deferred post-pilot:** paid VPS/hosting (`O-PAID-INFRA`), paid SMS & `O-OTP-AUTOFILL`, formal KK review (`O-KK-PROOF`).
- **CSS note for Turbopack/LightningCSS:** always place `-webkit-backdrop-filter` *before* `backdrop-filter` (standard CSS order); existing pre-`v0.0.150` glass files still have reversed order (tracked as separate visual follow-up, out of scope for `B-FUZZY-SUGGEST`).
- **Observed unrelated E2E flakes in CI:** `seller-photo-input.spec.ts:156`, `seller-text-journey.spec.ts:153`, `ux1a-app-shell.spec.ts:42`, `offer-price-unit.spec.ts:137` (`read ECONNRESET`); all passed on rerun.
- **Local/CI DB & build:** `docker compose up -d --wait`, `pnpm db:migrate`, `pnpm db:seed`, `pnpm db:test:prepare`; E2E runs on production build (`pnpm build`). CI limit is 30 min.
- Never commit `tmp/`, `scripts/`, `.vscode/`, the personal PO review file or model identifiers.
