# Current state · Implementing PH5 (`pilot-archive-tg-photos-oom`) on `slice/pilot-archive-tg-photos-oom`

This is a concise operational snapshot, not the canonical queue. Queue: `docs/product/EXECUTION_PLAN.md`; approved visual authority: `docs/product/DESIGN_BASELINE.md`. Verify GitHub SHA, tags and CI directly before acting.

## Verified main checkpoint

- **Current `main` HEAD (`origin/main`):** `91e21ad8ab99dec0e5913bc3e6a08999caee05cb` (PR #366 `PH4` merge; `KAIDA verify` `51770813928` PASS, `CodeQL` `51770813906` PASS, `OpenSSF Scorecard` `51770814034` PASS).
- **Latest checkpoint tag (`origin`):** `v0.0.158-pilot-api-abuse-hardening` (`65f00eb880a9a05d467fa2c97cc9dff4adcd4aea -> 91e21ad8ab99dec0e5913bc3e6a08999caee05cb`, `KAIDA Controller`: `CHECKPOINT APPROVED`).
- **Active branch:** `slice/pilot-archive-tg-photos-oom` (from `91e21ad`).

## Last completed

- **PH1 (`pilot-deps-docker-build`) — CLOSED (`v0.0.155-pilot-deps-docker-build`, PR #363, `c20a58a`).**
- **PH2 (`pilot-db-roles-pool-backups`) — CLOSED (`v0.0.156-pilot-db-roles-pool-backups`, PR #364, `2cbbc7b`).**
- **PH3 (`pilot-config-logs-onboarding`) — CLOSED (`v0.0.157-pilot-config-logs-onboarding`, PR #365, `0ef6c68`).**
- **PH4 (`pilot-api-abuse-hardening`) — CLOSED (`v0.0.158-pilot-api-abuse-hardening`, PR #366, `91e21ad`).**

## Current task & next action

- **Current task:** implementing **PH5 (`pilot-archive-tg-photos-oom`)** via vertical red → green TDD per approved `docs/slices/pilot-archive-tg-photos-oom/SLICE_CONTRACT.md` (`EXECUTION_PLAN.md` §4.1а, step 5 of 7).
- **Verification seams (`PH5`, TDD skill §Seams):**
  - `tests/unit/process-photo-concurrency.test.ts` — catches concurrency > 2, unbounded queue growth (`PHOTO_PROCESSOR_BUSY`), EXIF/GPS retention, or orientation/dimension drift from single-decode raw buffer processing; leaves container 4 GB cgroup stress test to PH6.
  - `tests/integration/photo-quota-release-migration-upgrade.test.ts` — catches migration `0044 -> 0045` row mutation or missing `released_at` / partial index; leaves runtime quota semantics to `pilot-archive-tg-photos-oom.test.ts`.
  - `tests/integration/pilot-archive-tg-photos-oom.test.ts` — catches: (1) 50-photo quota leaks on editor delete (`DELETE /api/seller/photos/[id]`), draft delete/update, published card photo replacement, >24h orphan uploads, >200/24h disk-fill abuse, R2 `PHOTO_STORAGE_DIR` mutation, cross-owner/attached release, and re-attaching released photos; (2) missing/duplicate/blocking `S-TG-CONTACT` background refresh on `GET /api/seller/me` (plus 0 external calls when `OTP_DELIVERY_MODE !== 'telegram'`); (3) soft-deleted `offers.deleted_at IS NOT NULL` leaking into operator `freeTitleCards`/`feedEvents`, `listCardOffers`/`findSellerOfCard`, `findCardCatalogLink`/`setCardProduct`, new `offer-reports`/`visit-outcomes`, or `listSellerComplaints` `cardId` (while preserving `loadReport` `current: null` + `readReportPhoto`).
- **Next action:** execute vertical red → green TDD cycles for PH5 (§2.2 Sharp -> §2.1 migration `0045` & photo quota release -> §2.3 `S-TG-CONTACT` background refresh -> §2.4 `deleted_at IS NULL` in 5 queries), run full local verification + `KAIDA Controller` Pre-PR audit, open PR, pass CI, merge, and tag `v0.0.159-pilot-archive-tg-photos-oom`.

## Unclosed risks and constraints

- **Communication with PO:** speak strictly in plain human Russian without technical acronyms, library names, environment variable names, or Docker/SQL flags; reserve questions for real product/UX/budget decisions and explicit slice-start authorization.
- **VPS purchase on hold until `PH5 → PH5b → PH6` close:** PS.kz Basic-3 (4 vCPU, 4 GB RAM, 80 GB SSD, Almaty).
- **R2 immutability invariant:** never delete or mutate files inside `PHOTO_STORAGE_DIR` (PH5 releases quota logically in DB only).
- Never commit `tmp/`, `scripts/`, `.vscode/`, personal PO review file or model identifiers.
