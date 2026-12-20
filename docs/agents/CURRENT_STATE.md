# Current state · zero-cost tasks A–E and O-OC-LIC closed (2026-12-20)

This is a concise operational snapshot, not the canonical queue. Queue: `docs/product/EXECUTION_PLAN.md`; approved visual authority: `docs/product/DESIGN_BASELINE.md`. Verify GitHub SHA, tags and CI directly before acting.

## Verified main checkpoint

- **Verified merge on `main`:** `dc1da3cbdce15adddb93673ac19f7a6a2da3c38e` (PR #360, head `c6531bba42fc44fad9951235c0e743d19e6d5338`, merged 2026-12-20).
- **Latest checkpoint tag (`origin`):** `v0.0.154-seller-archive` at `dc1da3cbdce15adddb93673ac19f7a6a2da3c38e`.
- **Merged-main CI on `dc1da3c`:** `KAIDA verify` `50621718519` PASS; `CodeQL` `50621718590` PASS.
- **Completed milestones on `main`:** Stage 1 (`v0.0.133`–`v0.0.135`), Stage 2 (`v0.0.137`–`v0.0.138`, `v0.0.140`, `v0.0.145`–`v0.0.146`), Stage 3 (`v0.0.139`, `v0.0.142`–`v0.0.144`), 0-₸ Pilot Queue **P1–P3 (`v0.0.147`–`v0.0.149`)**, `B-FUZZY-SUGGEST` (`v0.0.150`), `B-INTEREST-FEED` S14 (`v0.0.151`), `B-MARKET-TEXT` (`v0.0.152`), `S-TG-CONTACT` (`v0.0.153`) and **`S-ARCHIVE` (`v0.0.154`)** are all `CLOSED`.

## Last completed

- **Zero-cost tasks A–E — all CLOSED:** A `B-FUZZY-SUGGEST` (`v0.0.150`), B `B-INTEREST-FEED` S14 (`v0.0.151`), C `B-MARKET-TEXT` (`v0.0.152`), D `S-TG-CONTACT` (`v0.0.153`), E `S-ARCHIVE` (`v0.0.154`).
- **`S-ARCHIVE` — CLOSED at `v0.0.154-seller-archive` (PR #360, `dc1da3c`; docs closure PR #361):** `/seller/archive` with archive date, days left, restore after review, «Удалить»; `offers:archive-purge` in the P3 schedule (`ARCHIVE_RETENTION_HOURS=720`); migration `0043` soft delete (D-1 = A, photos/FK rows kept, R2 unchanged); «Архив · N» in «Ещё» counted on the server (fix `c6531bb`).
- **`O-OC-LIC` — CLOSED 2026-12-20 (docs PR, PO D-3 = A):** opencorpora.org still serves the default nginx page (`faq.php` 404), so no dated copy is possible; CC BY-SA 3.0 notice `src/modules/search/word-forms/LICENSE-OPENCORPORA-CC-BY-SA-3.0.md` and the re-check in `PROVENANCE.md` are in the repository.

## Current task & next action

- **No active task.** Next action: awaiting PO direction; VPS deployment of the closed pilot (`O-PAID-INFRA`) when budget allows.

## Unclosed risks and constraints

- **Closed-pilot flags (PO 2026-12-19):** AI input stays `off` until `R-AI-HOSTING`; `BUYER_REPORTS_LOCAL_TESTING=1` in pilot env; `organic` event origins stay `off` until VPS timers pass `pnpm deploy:verify-retention`.
- **Deferred post-pilot:** paid VPS/hosting (`O-PAID-INFRA`), paid SMS & `O-OTP-AUTOFILL`, formal KK review (`O-KK-PROOF`), physical photo cleanup (`S-PHOTO-CLEANUP` + R2 review).
- **CSS note:** always place `-webkit-backdrop-filter` *before* `backdrop-filter`; pre-`v0.0.150` glass files still have reversed order.
- **Migration upgrade tests:** a new nullable column on an existing table breaks `SELECT *` dump comparisons in older upgrade tests; handle as for `0041`–`0043`.
- **E2E console checks:** a shared screen must not send client requests that return 4xx in other specs' flows (first-point setup without a Seller, «Ещё» with client-only mocked auth); prefer server-side reads.
- **Observed unrelated E2E flakes in CI:** `seller-photo-input.spec.ts:156`, `seller-text-journey.spec.ts:153`, `ux1a-app-shell.spec.ts:42`, `offer-price-unit.spec.ts:137` (`read ECONNRESET`), `seller-journey-corrections.spec.ts:89` [mobile]; all passed on rerun.
- **Local/CI DB & build:** `docker compose up -d --wait`, `pnpm db:migrate`, `pnpm db:seed`, `pnpm db:test:prepare`; E2E on production build (`pnpm build`). CI limit is 30 min. On Windows `tests/unit/public-photos-config.test.ts` fails on a POSIX path (CI on Linux passes).
- Never commit `tmp/`, `scripts/`, `.vscode/`, the personal PO review file or model identifiers.
