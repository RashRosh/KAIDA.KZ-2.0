# Current state · S-TG-CONTACT closed (v0.0.153) (2026-12-20)

This is a concise operational snapshot, not the canonical queue. Queue: `docs/product/EXECUTION_PLAN.md`; approved visual authority: `docs/product/DESIGN_BASELINE.md`. Verify GitHub SHA, tags and CI directly before acting.

## Verified main checkpoint

- **Verified merge on `main`:** `2e34c1dfcd139e36e1b0d45af00beb1f50979e65` (PR #358, head `2e2441b204e237baa35c2ded7cccdf137ce7ac75`, merged 2026-12-20).
- **Latest checkpoint tag (`origin`):** `v0.0.153-seller-tg-contact` at `2e34c1dfcd139e36e1b0d45af00beb1f50979e65`.
- **Merged-main CI on `2e34c1d`:** `KAIDA verify` `50599586315` PASS; `CodeQL` `50599586368` PASS.
- **Completed milestones on `main`:** Stage 1 (`v0.0.133`–`v0.0.135`), Stage 2 (`v0.0.137`–`v0.0.138`, `v0.0.140`, `v0.0.145`–`v0.0.146`), Stage 3 (`v0.0.139`, `v0.0.142`–`v0.0.144`), 0-₸ Pilot Queue **P1–P3 (`v0.0.147`–`v0.0.149`)**, `B-FUZZY-SUGGEST` (`v0.0.150`), `B-INTEREST-FEED` S14 (`v0.0.151`), `B-MARKET-TEXT` (`v0.0.152`) and **`S-TG-CONTACT` (`v0.0.153`)** are all `CLOSED`.

## Last completed

- **`S-TG-CONTACT` — CLOSED at `v0.0.153-seller-tg-contact` (PR #358, `2e34c1d`):**
  - Additive migration `0042`: one bot-verified Telegram link per Seller (stable Telegram user ID, never exposed) and a per-point switch (D-2 = A).
  - Buyers see only bot-linked usernames (D-1 = A; typed values hidden, not deleted); username re-checked by stable ID at most every 24 h, «Обновить», incoming bot messages; hidden after 30 days without a check (D-3 = A). P2 OTP tables and flow untouched.
  - CI fix `2e2441b`: the first-point form (no Seller yet) no longer mounts the Telegram block, so no `403 SELLER_REQUIRED` request; route auth unchanged.
  - 73/73 integration, 51/51 E2E, `O-PERF-I18N` 0 new buyer keys, independent KAIDA Controller PASS.

## Current task & next action

- **Active task:** final Task 5 **`S-ARCHIVE`** (+ companion question `O-OC-LIC`). Draft contract `docs/slices/seller-archive/SLICE_CONTRACT.md` on local branch `slice/seller-archive` (not committed).
- **Next action:** PO approval of the `S-ARCHIVE` Slice Contract (D-1 soft vs hard delete and R2 photos, D-2 what enters the archive, D-3 bundle `O-OC-LIC` or not, `ARCHIVE_RETENTION_HOURS = 720`, migration `0043`). No implementation before approval.
- **Findings:** the archive list (S17, derived from `last_confirmed_at`) and restore via reconfirm already exist; no delete for published cards and no 30-day expiry yet. opencorpora.org served only a default nginx page on 2026-12-20 (licence primary source still unavailable).

## Unclosed risks and constraints

- **Closed-pilot flags (PO 2026-12-19):** AI input stays `off` until `R-AI-HOSTING`; `BUYER_REPORTS_LOCAL_TESTING=1` in pilot env; `organic` event origins stay `off` until VPS timers pass `pnpm deploy:verify-retention`.
- **Deferred post-pilot:** paid VPS/hosting (`O-PAID-INFRA`), paid SMS & `O-OTP-AUTOFILL`, formal KK review (`O-KK-PROOF`).
- **CSS note:** always place `-webkit-backdrop-filter` *before* `backdrop-filter`; pre-`v0.0.150` glass files still have reversed order.
- **Migration upgrade tests:** a new nullable column on an existing table breaks `SELECT *` dump comparisons in older upgrade tests; handle as for `0041`/`0042`.
- **E2E console checks:** any new client request on a shared screen must not return 4xx in flows of other specs (e.g. first-point setup without a Seller).
- **Observed unrelated E2E flakes in CI:** `seller-photo-input.spec.ts:156`, `seller-text-journey.spec.ts:153`, `ux1a-app-shell.spec.ts:42`, `offer-price-unit.spec.ts:137` (`read ECONNRESET`), `seller-journey-corrections.spec.ts:89` [mobile]; all passed on rerun.
- **Local/CI DB & build:** `docker compose up -d --wait`, `pnpm db:migrate`, `pnpm db:seed`, `pnpm db:test:prepare`; E2E on production build (`pnpm build`). CI limit is 30 min. On Windows `tests/unit/public-photos-config.test.ts` fails on a POSIX path (CI on Linux passes).
- Never commit `tmp/`, `scripts/`, `.vscode/`, the personal PO review file or model identifiers.
