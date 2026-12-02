# Current state — post S-ROAD-DISTANCE closure (2026-12-02)

This file is a concise handoff, not the canonical queue. Queue and decisions: `docs/product/EXECUTION_PLAN.md`; approved visual authority: `docs/product/DESIGN_BASELINE.md`. Check GitHub SHA and CI directly before acting.

## Verified main checkpoint

- **Latest verified checkpoint:** annotated tag `v0.0.109-road-distance-osrm` at `3703901` (`Merge pull request #230 from RashRosh/slice/road-distance-osrm`).
- **Merged-main CI on `3703901`:** `KAIDA verify` `46936553807` PASS, `CodeQL` `46936553873` PASS.
- **Recently closed work:**
  - `S-ROAD-DISTANCE` (opt-in OSRM road distance pilot, item 29) — CLOSED at `v0.0.109-road-distance-osrm` (PR #230, final head `7daa323`, merge `3703901`; `ROAD_DISTANCE_ENABLED=0` by default, server-side OSRM Table matrix for Search & Nearby, full-list fallback to straight-line with `ru`/`kk` caption, in-tab distance handoff to Offer page, clickable Nearby distance link opening `/api/offers/[id]/route` in new tab, no DB migration, `kaida.css` unchanged).
  - Seller design migration E8 («Ещё», пакетное обновление и текстовый ввод S23–S29, item 28) — CLOSED at `v0.0.108-design-seller-more-batch-text` (PR #263, final head `4016006`, merge `80d49e4`; `SellerMore`, `PushToggle`, `SellerBatchChangeSetCreate`, `SellerTextInput`, `SellerTextInputReview`, `SellerTextAvailability`, `SellerTextHeld` on `seller-screen.module.css`; `.i-right` hook kept; `kaida.css` unchanged). **Completes the entire seller cabinet design migration (E1–E8).**
  - Seller design migration E7 (форма создания и правки торговой точки S18–S21, item 27) — CLOSED at `v0.0.107-design-seller-point-form` (PR #261, final head `5497bac`, merge `94967f5`; `SellerTradingPoints` form & geo sheets, `AddressSuggestionInput`, `PointContactsFields`, `PointContactStatus`, `OpeningHoursFields` on `seller-screen.module.css`; legacy `.banner.err`/`.banner.info p`/`p.c.c2` hooks kept; `kaida.css` unchanged).
  - Seller design migration E6 (предпросмотр, подтверждение изменений и управление карточкой S10–S14, item 26) — CLOSED at `v0.0.106-design-seller-preview-confirm` (PR #259, final head `73cddc4`, merge `45a19b0`; `CardPreviewScreen` status/point picker/retry, `SellerConfirmChange` confirm card + narrow `Kv` stack + no-photo banner + responsibility note, `CardScreen` & `RemovedCardScreen` on `seller-screen.module.css`; legacy `.card`/`.li`/`.ts`/`.kv` hooks kept; `kaida.css` unchanged).
  - Seller design migration E5 (правка карточки и цены по точкам S04–S09, item 25) — CLOSED at `v0.0.105-design-seller-card-edit` (PR #257, final head `b95f6d2`, merge `0804ef3`; `?edit=` points card & error notices, `?point=` notice + adaptive `@container` price/unit grid + 44 px reset, `prices` & `pricePoint` screens on `seller-screen.module.css`; `kaida.css` unchanged).
  - Seller design migration E4 (выбор способа ввода S02 и новая карточка / черновик S03, S30, item 24) — CLOSED at `v0.0.104-design-seller-new-card` (PR #255, final head `0a91836`, merge `7538362`; S02 `SourceSheet` & `AddProductsSheet` on `seller-screen.module.css` cards/tokens, S03/S30 `CardEditor` form controls, sticky footer, `@container` 320 px + 200% price+unit stack, wholesale-only switch card, wrapping pairs, 44 px delete-draft target, 52 px primary CTA; `kaida.css` unchanged).
  - Seller design migration E2 («Мои точки» S17 и «Товары точки» S22, item 23) — CLOSED at `v0.0.103-design-seller-points` (PR #253, final head `c072847`, merge `6172920`; S17 empty state with vector pin illustration, point cards on `seller-screen.module.css` tokens, badges, full-width 44 px actions, 52 px add CTA, styled `point-created-panel`; S22 summary card, 52 px primary CTA, styled empty/missing states; `kaida.css`, E7 add/edit form, and E4 `AddProductsSheet` untouched).
  - CJM 24.11 #3 + Issue #227 («Сохранённое» и подтверждение перед отслеживанием, item 22) — CLOSED at `v0.0.102-saved-list-and-tracking-consent` (PR #251, final head `60a7a25`, merge `240d086`, Issue #227 closed; unified «Сохранённое» at `/favourites` combining B09/B10 saved offers and `GET /api/interests` tracked products, explicit `TrackConfirmDialog` before `PUT /api/interests/{productId}` including after guest OTP with honest no-auto-notifications note, `320 px + 200%` header wrap fix, no DB migration, `kaida.css` unchanged).
  - P2-18 Seller feedback summary («Интерес покупателей · 7 дней», item 21) — CLOSED at `v0.0.101-seller-feedback-summary` (PR #249, final head `3f55296`, merge `ab28c45`; per-point 7-day summary on S01 via private `GET /api/seller/feedback-summary`, strict `origin='organic'` filter on `buyer_action_events`, `visit_outcomes` counts without buyer PII, honest inactive-tracking vs zero states, `@container` 320 px + 200% stack, no DB migration, `kaida.css` unchanged).
  - Seller design migration E1 (item 20) — CLOSED at `v0.0.100-design-seller-showcase` (PR #247, final head `e882f32`; cabinet frame for `/seller/**` with scoped tokens in `src/app/seller/_kaida/seller-screen.module.css` on the seller layout, new bottom nav, S01 «Моя витрина», S15 «Актуальность», S16 «Архив», KAIDA-mark no-photo placeholder; `kaida.css` unchanged; buyer-readability seller probe now expects the cabinet `--ink3` #745784).
  - Buyer action events (item 19) — CLOSED at `v0.0.99-buyer-action-events` (PR #243; taps on «Маршрут» and phone/WhatsApp/Telegram in results and B08 recorded without buyer identity via `POST /api/offers/[id]/action-events`, owner/previews excluded, `BUYER_ACTION_EVENTS_ORIGIN=dev` by default, 90-day purge `pnpm buyer-action-events:purge`, migration `0035_buyer_action_events.sql`; `organic` gated on purge schedule + PO anti-abuse decision).
  - CJM 24.11 #2 «Исход визита» slice 1 (item 18) — CLOSED at `v0.0.98-visit-outcome` (PR #241, final head `1c8595d`, merge `6c76ce2`; B08 «Были здесь?», guest submission via `kaida_visitor` hash, operator badge «Без входа · только на проверку», `visit_outcomes` for P2-18, migration `0034_visit_outcomes.sql`, behind `BUYER_REPORTS_LOCAL_TESTING`).
  - Wholesale confirm fix PR #242 (`5c9475f`) — old wholesale line in its own unit on the confirm screen.
  - `B08 Opening Hours Sub-Block` (Issue #226, item 17) — CLOSED at `v0.0.97-b08-opening-hours` (PR #239, final head `a785529`, merge `7ec8086`; unified clock+calendar sub-block aligned on point-card 24 px icon rail; 320 px + 200% header/stack fix; permanent layout-control & visual self-check rule added to `docs/PROJECT_RULES.md` §18.4).
  - `S-WHOLESALE` slice 2 («Только опт», item 16) — CLOSED at `v0.0.96-wholesale-only` (`aa9493a`, PR #237 + closure PR #238).
  - `D6` Search Home (B02) — CLOSED at `v0.0.95-design-search-home` (`4ae5543`, PR #215 + PR #216 + closure PR #236; buyer visual migration D2–D6 complete).
  - `S-WHOLESALE` slice 1 («Оптовая цена рядом с розницей», item 15) — CLOSED at `v0.0.94-wholesale-price` (`6d121b4`, PR #231 + PR #233 + closure PR #235).

## Current task & next action

- **Current task:** PO-delegated priority queue (2026-11-27 / 2026-12-02) — **ALL 7 ITEMS CLOSED**:
  1. ~~B08 Opening Hours Sub-Block (Issue #226)~~ — **CLOSED (`v0.0.97-b08-opening-hours`)**.
  2. ~~CJM 24.11 #2 «Исход визита» slice 1~~ — **CLOSED (`v0.0.98-visit-outcome`)**. Follow-ups outside it: rating (P1-18), reminder, buyer photo upload (separate slice, PO 29.11); before real users a separate PO decision on abuse protection and retention (cookie-only quota can be reset).
  3. ~~Buyer action events (route/contact taps)~~ — **CLOSED (`v0.0.99-buyer-action-events`)**.
  4. ~~CJM 24.11 #4 — «Минимальный сигнал отдачи продавцу» (P2-18)~~ — **CLOSED (`v0.0.101-seller-feedback-summary`)**.
  5. ~~CJM 24.11 #3 + Issue #227 — Единый список «Сохранённое»~~ — **CLOSED (`v0.0.102-saved-list-and-tracking-consent`)**.
  6. ~~Seller design migration (PO order 2026-11-29): E1 (`v0.0.100`) → E2 (`v0.0.103`) → E4 (`v0.0.104`) → E5 (`v0.0.105`) → E6 (`v0.0.106`) → E7 (`v0.0.107`) → E8 (`v0.0.108`)~~ — **CLOSED (complete)**. Unstyled favourites error rows in `SearchScreen.tsx` lines 553–555 stay a buyer item outside this migration.
  7. ~~OSRM road distance pilot (PR #230)~~ — **CLOSED (`v0.0.109-road-distance-osrm`)**.
- **Next action:** await PO selection of the next priority item from `docs/product/EXECUTION_PLAN.md`.

## Local constraints

- Cloud container: start `docker compose up -d --wait`, then `pnpm db:migrate`, `pnpm db:seed`, `pnpm db:test:prepare`; E2E runs on production build (`pnpm build`, then `pnpm test:e2e`).
- Never commit personal/untracked `tmp/`, `scripts/`, `.vscode/`, `docs/reviews/localization-foundation-kk-review.docx`, or model identifiers.
- Always visually inspect every screenshot (`360 px` and `320 px + 200%`) before showing PO (`docs/PROJECT_RULES.md` §18.4).
- No merge of any product slice without PO manual/visual acceptance and green branch CI on final head.
