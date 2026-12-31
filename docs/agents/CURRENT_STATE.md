# Current state · PR #371 (KAIDA UI/UX Sprint + compact badge + installable PWA) ready for final QA & CI

This is a concise operational snapshot, not the canonical queue. Queue: `docs/product/EXECUTION_PLAN.md`; approved visual authority: `docs/product/DESIGN_BASELINE.md`. Verify GitHub SHA, tags and CI directly before acting.

## Verified main checkpoint

- **Current `main` HEAD (`origin/main`):** `7a4865371e1c2c5e9ded45c33bbbbb286cd726b9` (PR #370 `K-01..K-18` merge, deployed live on VPS `kaida.kz`, healthy, backup verified).
- **Active PR branch:** `slice/ui-ux-audit-sprint-2026-12-30` (PR #371, prior CI green on `6e0f05213e87f68333b8871affa91066856eff38`), with PO-requested delta staged locally:
  1. Compact photo-corner freshness pill on `SearchResultCard` (clock icon + short RU/KK age in bottom-left of photo/placeholder, full `aria-label` + `title`, no wide bar under price; `/offers/[id]` detailed caption and seller showcase unchanged).
  2. Installable PWA (approved `KaidaMark` PNG/SVG icons in `public/icons/`, `src/app/manifest.ts`, Next.js 16 `viewport` & `metadata`, `Cache-Control` headers for `/sw.js` & `/manifest.webmanifest`, subtle «Установить KAIDA» / «KAIDA орнату» row + iOS Share → Add to Home Screen guide in `BuyerMore` & `SellerMore`, single push-only `public/sw.js` untouched with zero offline caching).

## Last completed

- **PR #370 (`7a48653`) — CLOSED on `origin/main` and deployed to VPS.**
- **Combined PR #371 delta local verification:**
  - `pnpm lint` (`eslint . --max-warnings=0`) — **PASS (0 errors, 0 warnings)**
  - `pnpm typecheck` (`next typegen && tsc --noEmit`) — **PASS (0 errors)**
  - `pnpm test:unit` — **124/124 files, 1,382/1,382 tests PASS** (incl. `pwa-installable.test.ts` 13/13, `buyer-ui-track-a.test.ts`, `perf-i18n-dictionaries.test.ts`, `type-tracking.test.ts`, `shape-radii.test.ts`, `icon-vocabulary.test.ts`, `ui-kk-parity.test.ts`)
  - `pnpm exec next build --webpack` — **PASS (81/81 routes, `○ /manifest.webmanifest`)**
  - Isolated PostgreSQL 18 (`kaida_test`, container removed): targeted Playwright E2E (`pwa-installable`, `design-search-results`, `ui-sprint-buyer`, `buyer-help`, `actuality-reminders`, `design-favourites`, `design-nearby`, `design-offer`, `buyer-interest-feed`) — **100% PASS**, incl. real Chromium CDP `Page.getAppManifest` & `Page.getInstallabilityErrors === []`.
  - Real screenshots captured for compact badge (`320 / 360 / 390 / 1366` RU + `360` KK) and PWA icons + More install UI.

## Current task & next action

- **Current task:** Independent read-only KAIDA Controller review of the combined delta (compact badge + installable PWA) on top of `6e0f0521`.
- **Next action:** Push one coherent commit to PR #371, run one full GitHub CI check, and present both acceptance galleries + exact SHA + CI status to PO. **HOLD merge and VPS deploy until explicit PO approval.**

## Unclosed risks and constraints

- **Manual physical-device verification:** Real physical iOS Safari (Share → Add to Home Screen, opaque icon, standalone) and Android Chrome install prompt over HTTPS remain manual checks after deploy.
- **No merge / no deploy before PO acceptance:** `main` (`7a48653`) and live VPS (`kaida.kz`) remain untouched; restricted SSH key `~/.ssh/kaida_orca_release_v2` is never read, copied, or transmitted.
- **Untouched boundaries:** `public/sw.js`, `src/app/seller/kaida.css`, DB migrations/schema/roles, SMS/Mobizon & Telegram OTP auth protocol, `.env`, fail-closed empty `NEXT_PUBLIC_SUPPORT_WHATSAPP_PHONE`, and production data untouched.
