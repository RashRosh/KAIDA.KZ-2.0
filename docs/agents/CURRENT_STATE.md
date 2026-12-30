# Current state · QA audit 2026-12-30 fixes (K-01..K-18) ready for final QA & DB verification

This is a concise operational snapshot, not the canonical queue. Queue: `docs/product/EXECUTION_PLAN.md`; approved visual authority: `docs/product/DESIGN_BASELINE.md`. Verify GitHub SHA, tags and CI directly before acting.

## Verified main checkpoint

- **Current `main` HEAD (`origin/main`):** `19def35054ee6cf4b4873cee4809f8522ec577e8` (PR #369 `PH6` merge, tag `v0.0.161-pilot-linux-docker-verification`).
- **Working tree:** all 18 QA audit fixes (`K-01..K-18`: Wave 1 `W1-A` + `W1-B`, Wave 2 `W2-A` + `W2-B`) implemented locally without creating branches, commits, push, or PR.

## Last completed

- **PH1–PH6 (`v0.0.155`–`v0.0.161`) — CLOSED on `origin/main` (`19def35`).**
- **Wave 1 (`W1-A` + `W1-B`) — Independent QA `PASS`:** atomic trading-point save (base + geo + details in 1 DB transaction + idempotent `clientRequestId`), local OSM `GET /api/seller/locations/reverse-geocode` & SSRF-safe `POST /api/seller/locations/resolve-map-link` (both gated by `isPilotSellerAllowed`), opaque bounded product autocomplete (`K-10`), hidden dead preview button with non-selectable missing-fields hint (`K-14`), honest «После публикации» unsaved preview badge (`K-15`).
- **Wave 2A (`W2-A`) — Independent QA `PASS WITH NOTES` (notes closed):** `form.body` scroll on 360×640 (`K-01`), `visualViewport`-aware `Sheet` (`K-02`), unified geo+address draft for new & edit points (`K-03`–`K-06`), fail-closed details load with Retry (`K-07`), single atomic submit (`K-08`), unified dirty guard (`K-09`), opaque bounded address dropdown (`K-10`), no login-phone auto-prefill (`K-11`), hours inheritance under hours + type-specific name placeholders (`K-12`), honest «Адрес найден» (`K-13`), no false `0` loading counter (`K-17`); updated stale `ux2-seller-onboarding.spec.ts` and `s10-contact-actions.spec.ts`.
- **Wave 2B (`W2-B`) — Implemented & QA-verified (1-line CSS `letter-spacing: var(--track-small)` fix applied and re-verified):** plain-language seller batch table on `/seller/batch` (`K-16`: 1+ rows, catalog autocomplete, per-row errors, separated existing-offer mode, S12 `min(2)` preserved) and fail-closed `NEXT_PUBLIC_SUPPORT_WHATSAPP_PHONE` across buyer/seller/invite/legal screens (`K-18`, hidden until PO confirms dedicated number).

## Current task & next action

- **Current task:** All 18 QA fixes (`K-01..K-18`) implemented, independently QA-audited, and verified on isolated PostgreSQL 18 (`kaida_test` on `127.0.0.1:55438`, container removed after run):
  - `pnpm lint` (`eslint . --max-warnings=0`) — **PASS**
  - `pnpm typecheck` (`next typegen && tsc --noEmit`) — **PASS**
  - `pnpm test:unit` — **114/114 files, 1,284/1,284 tests PASS** (buyer dict `10.34%` RU / `10.50%` KK)
  - `pnpm exec next build --webpack` — **PASS** (`79/79` static pages)
  - `pnpm db:test:prepare` — **PASS** (`PostgreSQL 18.0006`, `kaida_test` only)
  - Integration (`12/12` suites for K-01..K-18) — **71/71 tests PASS**
  - Playwright E2E (`18/18` suites, `mobile` + `desktop` for K-01..K-18, incl. `CardEditor.tsx` embedded-Escape fix) — **86/86 active tests PASS** (`0` failures).
- **Next action:** Awaiting PO authorization for the agreed commit/PR/CI package (no branch, commit, push, PR, or GitHub CI created yet).

## Unclosed risks and constraints

- **K-18 privacy:** WhatsApp support stays hidden by default until PO confirms and configures a dedicated support number (`NEXT_PUBLIC_SUPPORT_WHATSAPP_PHONE`); never use a personal number.
- **Untouched boundaries:** SMS/Mobizon and Telegram OTP auth unchanged; `src/app/seller/kaida.css` and `.env` untouched; existing Docker containers/DBs untouched; R2 `PHOTO_STORAGE_DIR` immutability preserved; production `kaida.kz` untouched.
- Never commit `tmp/`, `scripts/`, `.vscode/`, personal PO review file, personal data from local QA reports, or model identifiers.
