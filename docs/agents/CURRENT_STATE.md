# Current state — post design-seller-showcase (E1) closure (2026-11-29)

This file is a concise handoff, not the canonical queue. Queue and decisions: `docs/product/EXECUTION_PLAN.md`; approved visual authority: `docs/product/DESIGN_BASELINE.md`. Check GitHub SHA and CI directly before acting.

## Verified main checkpoint

- **Latest verified checkpoint:** annotated tag `v0.0.100-design-seller-showcase` at `ace34ffa7ff1c620ab788b7ac33bf172c5a0fb12` (`Merge pull request #247 from RashRosh/slice/design-seller-showcase`).
- **Merged-main CI on `ace34ff`:** `KAIDA verify` `46295367616` PASS, `CodeQL` `46295367588` PASS.
- **Recently closed work:**
  - Seller design migration E1 (item 20) — CLOSED at `v0.0.100-design-seller-showcase` (PR #247, final head `e882f32`; cabinet frame for `/seller/**` with scoped tokens in `src/app/seller/_kaida/seller-screen.module.css` on the seller layout, new bottom nav, S01 «Моя витрина», S15 «Актуальность», S16 «Архив», KAIDA-mark no-photo placeholder; `kaida.css` unchanged; buyer-readability seller probe now expects the cabinet `--ink3` #745784).
  - Buyer action events (item 19) — CLOSED at `v0.0.99-buyer-action-events` (PR #243; taps on «Маршрут» and phone/WhatsApp/Telegram in results and B08 recorded without buyer identity via `POST /api/offers/[id]/action-events`, owner/previews excluded, `BUYER_ACTION_EVENTS_ORIGIN=dev` by default, 90-day purge `pnpm buyer-action-events:purge`, migration `0035_buyer_action_events.sql`; `organic` gated on purge schedule + PO anti-abuse decision).
  - CJM 24.11 #2 «Исход визита» slice 1 (item 18) — CLOSED at `v0.0.98-visit-outcome` (PR #241, final head `1c8595d`, merge `6c76ce2`; B08 «Были здесь?», guest submission via `kaida_visitor` hash, operator badge «Без входа · только на проверку», `visit_outcomes` for P2-18, migration `0034_visit_outcomes.sql`, behind `BUYER_REPORTS_LOCAL_TESTING`).
  - Wholesale confirm fix PR #242 (`5c9475f`) — old wholesale line in its own unit on the confirm screen.
  - `B08 Opening Hours Sub-Block` (Issue #226, item 17) — CLOSED at `v0.0.97-b08-opening-hours` (PR #239, final head `a785529`, merge `7ec8086`; unified clock+calendar sub-block aligned on point-card 24 px icon rail; 320 px + 200% header/stack fix; permanent layout-control & visual self-check rule added to `docs/PROJECT_RULES.md` §18.4).
  - `S-WHOLESALE` slice 2 («Только опт», item 16) — CLOSED at `v0.0.96-wholesale-only` (`aa9493a`, PR #237 + closure PR #238).
  - `D6` Search Home (B02) — CLOSED at `v0.0.95-design-search-home` (`4ae5543`, PR #215 + PR #216 + closure PR #236; buyer visual migration D2–D6 complete).
  - `S-WHOLESALE` slice 1 («Оптовая цена рядом с розницей», item 15) — CLOSED at `v0.0.94-wholesale-price` (`6d121b4`, PR #231 + PR #233 + closure PR #235).

## Current task & next action

- **Current task:** PO-delegated priority queue (2026-11-27):
  1. ~~B08 Opening Hours Sub-Block (Issue #226)~~ — **CLOSED (`v0.0.97-b08-opening-hours`)**.
  2. ~~CJM 24.11 #2 «Исход визита» slice 1~~ — **CLOSED (`v0.0.98-visit-outcome`)**. Follow-ups outside it: rating (P1-18), reminder, buyer photo upload (separate slice, PO 29.11); before real users a separate PO decision on abuse protection and retention (cookie-only quota can be reset).
  3. ~~Buyer action events (route/contact taps)~~ — **CLOSED (`v0.0.99-buyer-action-events`)**.
  4. **Next:** CJM 24.11 #4 — **«Минимальный сигнал отдачи продавцу» (P2-18)** (routes and contacts from `buyer_action_events`, «Всё совпало» and problems from `visit_outcomes`, per trading point; only `organic` counts for real summaries).
  5. CJM 24.11 #3 + Issue #227 — **Единый список «Сохранённое»** (Favourites + Product tracking with explicit consent).
  6. Seller design migration (8 slices, PO order 2026-11-29): ~~E1 frame + S01 + S15/S16~~ — **CLOSED (`v0.0.100-design-seller-showcase`)**; P2-18 goes before E2 if its place is «Моя витрина» (E1 contract §8); then E2 «Мои точки» + товары точки (S17, S22), E4 new card/draft (S02/S03/S30), E5 edit (S04–S09), E6 preview/confirm/manage (S10–S14), E7 point form (S18–S21), E8 «Ещё», batch, text (S23–S29). Unstyled favourites error rows in `SearchScreen.tsx` lines 553–555 stay a buyer item outside this migration.
  7. Later separately: OSRM road distance pilot (draft PR #230).
- **Next action:** before starting P2-18, check open PRs for an existing `slice/` branch; then author its Slice Contract from updated `main` and get PO approval.

## Local constraints

- Cloud container: start `docker compose up -d --wait`, then `pnpm db:migrate`, `pnpm db:seed`, `pnpm db:test:prepare`; E2E runs on production build (`pnpm build`, then `pnpm test:e2e`).
- Never commit personal/untracked `tmp/`, `scripts/`, `.vscode/`, `docs/reviews/localization-foundation-kk-review.docx`, or model identifiers.
- Always visually inspect every screenshot (`360 px` and `320 px + 200%`) before showing PO (`docs/PROJECT_RULES.md` §18.4).
- No merge of any product slice without PO manual/visual acceptance and green branch CI on final head.
