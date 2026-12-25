# Current state · Implementing PH5b (`pilot-seller-batch-access`) on `slice/pilot-seller-batch-access`

This is a concise operational snapshot, not the canonical queue. Queue: `docs/product/EXECUTION_PLAN.md`; approved visual authority: `docs/product/DESIGN_BASELINE.md`. Verify GitHub SHA, tags and CI directly before acting.

## Verified main checkpoint

- **Current `main` HEAD (`origin/main`):** `225d84ca9bdaaf34767543a6ec332be8dfde983e` (PR #367 `PH5` merge; `KAIDA verify` `51781978578` PASS, `CodeQL` `51781978581` PASS).
- **Latest checkpoint tag (`origin`):** `v0.0.159-pilot-archive-tg-photos-oom` (`9563b0a34e5077a97471a3a6a42fefad846ad3b3 -> 225d84ca9bdaaf34767543a6ec332be8dfde983e`, `KAIDA Controller`: `CHECKPOINT APPROVED`).
- **Active branch:** `slice/pilot-seller-batch-access` (from `225d84c`).

## Last completed

- **PH1 (`pilot-deps-docker-build`) — CLOSED (`v0.0.155-pilot-deps-docker-build`, PR #363, `c20a58a`).**
- **PH2 (`pilot-db-roles-pool-backups`) — CLOSED (`v0.0.156-pilot-db-roles-pool-backups`, PR #364, `2cbbc7b`).**
- **PH3 (`pilot-config-logs-onboarding`) — CLOSED (`v0.0.157-pilot-config-logs-onboarding`, PR #365, `0ef6c68`).**
- **PH4 (`pilot-api-abuse-hardening`) — CLOSED (`v0.0.158-pilot-api-abuse-hardening`, PR #366, `91e21ad`).**
- **PH5 (`pilot-archive-tg-photos-oom`) — CLOSED (`v0.0.159-pilot-archive-tg-photos-oom`, PR #367, `225d84c`).**

## Current task & next action

- **Current task:** implementing **PH5b (`pilot-seller-batch-access`)** via vertical red → green TDD per approved `docs/slices/pilot-seller-batch-access/SLICE_CONTRACT.md` (`EXECUTION_PLAN.md` §4.1а, step 6 of 7).
- **Verification seams (`PH5b`, TDD skill §Seams):**
  - `tests/unit/input-hub.test.ts` — catches broken `availableSellerInputMethods` ordering/gating for `allowBatchCreate` (`textInputEnabled = false` vs `true`, `hasEditableOffers = false` vs `true`), `readLastSellerInputMethod` / `saveLastSellerInputMethod` for `'batch'`, and `orderSellerInputMethods` ignoring `'batch'` when AI text is turned on; leaves DOM rendering, routing, and mobile layout to E2E.
  - `tests/e2e/pilot-seller-batch-access.spec.ts` + `tests/e2e/seller-input-hub.spec.ts` — catches missing/duplicate `'source-batch-input'` on `3101` (`SELLER_TEXT_INPUT=off`) vs `3100` (`SELLER_TEXT_INPUT=fake`), broken `kaida_seller_input_method` memory/reordering, broken or unsafe `?back=` navigation on `/seller/batch`, unwanted regression in `/seller/more` or point-level single-tap entry, and horizontal overflow/clipping/<52px targets at `360 px` and `320 px + 200%` text size; leaves actual form submission internals to existing `s12-batch-seller-input.spec.ts`.
- **Next action:** execute vertical red → green TDD cycles for PH5b (Cycle 1: `input-hub.ts` `'batch'` method & memory; Cycle 2: `SellerShowcase.tsx`, `InputMethodCards`, `/seller/batch/page.tsx` safe `back`, RU/KK seller dictionary keys; Cycle 3: `pilot-seller-batch-access.spec.ts` + updated `seller-input-hub.spec.ts` on `3100`/`3101` with `360 px` and `320 px + 200%` checks), run full local verification + `KAIDA Controller` Pre-PR audit, open PR, pass CI, merge, and tag `v0.0.160-pilot-seller-batch-access`.

## Unclosed risks and constraints

- **Communication with PO:** speak strictly in plain human Russian without technical acronyms, library names, environment variable names, or Docker/SQL flags; reserve questions for real product/UX/budget decisions and explicit slice-start authorization.
- **VPS purchase on hold until `PH5b → PH6` close:** PS.kz Basic-3 (4 vCPU, 4 GB RAM, 80 GB SSD, Almaty).
- **R2 immutability invariant:** never delete or mutate files inside `PHOTO_STORAGE_DIR`.
- Never commit `tmp/`, `scripts/`, `.vscode/`, personal PO review file or model identifiers.
