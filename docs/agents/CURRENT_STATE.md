# Current state — post visit-outcome slice 1 closure (2026-11-29)

This file is a concise handoff, not the canonical queue. Queue and decisions: `docs/product/EXECUTION_PLAN.md`; approved visual authority: `docs/product/DESIGN_BASELINE.md`. Check GitHub SHA and CI directly before acting.

## Verified main checkpoint

- **Latest verified checkpoint:** annotated tag `v0.0.98-visit-outcome` at `6c76ce28b29a12de6f4935703471f563332720c7` (`Merge pull request #241 from RashRosh/slice/visit-outcome`).
- **Merged-main CI on `6c76ce2`:** `KAIDA verify` `46240544182` PASS, `CodeQL` `46240544199` PASS.
- **Recently closed work:**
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
  3. **Next:** CJM 24.11 #4 — **«Минимальный сигнал отдачи продавцу» (P2-18)** (routes, contacts, «Всё совпало», and problems per trading point; reads `visit_outcomes`).
  4. CJM 24.11 #3 + Issue #227 — **Единый список «Сохранённое»** (Favourites + Product tracking with explicit consent).
  5. Later separately: OSRM road distance pilot (draft PR #230) and Seller design migration (including deferred PO 2026-11-26 items: old seller no-photo placeholder logo in `kaida.css` and unstyled favourites error rows in `SearchScreen.tsx` lines 553–555).
- **Next action:** before starting P2-18, check open PRs for an existing `slice/` branch; then author its Slice Contract from updated `main` and get PO approval.

## Local constraints

- Cloud container: start `docker compose up -d --wait`, then `pnpm db:migrate`, `pnpm db:seed`, `pnpm db:test:prepare`; E2E runs on production build (`pnpm build`, then `pnpm test:e2e`).
- Never commit personal/untracked `tmp/`, `scripts/`, `.vscode/`, `docs/reviews/localization-foundation-kk-review.docx`, or model identifiers.
- Always visually inspect every screenshot (`360 px` and `320 px + 200%`) before showing PO (`docs/PROJECT_RULES.md` §18.4).
- No merge of any product slice without PO manual/visual acceptance and green branch CI on final head.
