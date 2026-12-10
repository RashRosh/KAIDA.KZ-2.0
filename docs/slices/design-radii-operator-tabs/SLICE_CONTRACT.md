# DR-1 (`design-radii-operator-tabs`) — Единая шкала радиусов по всему приложению + фикс вкладок `/operator/reports` — Slice Contract

**Статус: APPROVED — PO 2026-12-10; реализация в работе на ветке `slice/design-radii-operator-tabs`.**
**Base:** `main` `ece9857` (verified checkpoint `v0.0.117-seller-showcase-nav`, PR #284).
**Основание:** Полное дизайн-ревью KAIDA.KZ 2.0 по `gemini-frontend-design/SKILL.md`, одобренное PO 2026-12-10 (`DR-1` → `DR-2` → `DR-3` → `DR-4` → возврат к Этапу 3 продавца `S-QUICK-PRICE-TOGGLE`).
**Граница доставки:** mobile + русский ([PROJECT_RULES.md](../../PROJECT_RULES.md) §18.5); затрагивает presentation-слой всех трёх ролей (Покупатель, Продавец, Оператор) без изменения API, БД, прав доступа и бизнес-логики (§18.2).

## 1. Пользовательская задача

Убрать «мыльные» чрезмерные скругления (`14 / 20 / 24 / 28 / 999 px`) и хаос из 16+ разных радиусов по всему приложению, введя жёсткую единую 3-шаговую шкалу токенов (`6 / 10 / 14 px` + `4 px` для статусных меток), чтобы кнопки, поля ввода, карточки и шторки чётко отличались по форме. Одновременно починить баг на экране `/operator/reports`, где у вкладок «Открытые / Закрытые / Рейтинг» полностью отсутствует визуальная индикация активной вкладки.

## 2. Scope

### 2.1 Ревизия визуального стандарта (`docs/product/DESIGN_BASELINE.md`)
- Зафиксировать решение PO от 2026-12-10 о новой шкале радиусов (заменяет прежнее правило `Radius 14 для controls/cards, 20 для banners, 28 для sheet/dialog`):
  - `--radius-tag: 4px` — компактные бейджи, статусы, плашки свежести, `ОПТ`, счётчики фото, подсказки (вместо `999 px` пилюль).
  - `--radius-control: 6px` — все кнопки (`.btn`, `.btn-p`, `.btn-o`, `.btn-g`, `.ib`, контакты, маршрут, сердечко, ответы на жалобы), поля ввода и поиска (`.inp`, textarea, search bar на `/` и `/?q=`), сегментированные переключатели, популярные запросы и концентричные внутренние фото/плитки внутри `10 px` карточек.
  - `--radius-card: 10px` — все карточки, баннеры, уведомления, тосты, поповеры и галерея фото товара (`.frame`).
  - `--radius-sheet: 14px` — bottom sheets (`14px 14px 0 0`) и модальные диалоги (`14px`).
  - `999px` / `50%` разрешены **только** для настоящих круглых элементов: аватары, радио-кнопки, переключатели-тумблеры, точки индикатора галереи, спиннеры, круглые точки-индикаторы.
  - Концентричность: внутренний радиус вложенного элемента строго меньше внешнего (`6 px` внутри `10 px` карточки; `6 px` внутри `10 px` сегмента `.seg`).

### 2.2 Унификация радиусов по всему приложению (Покупатель + Вход + Продавец + Оператор)
- Общие токены: `src/app/globals.css`, `src/app/seller/kaida.css`, `src/app/seller/kaida-app.css`.
- Продавец: `seller-screen.module.css`, `complaints.module.css`, `text-input.module.css` + inline `borderRadius` в seller TSX (`SellerShowcase.tsx`, `CardEditor.tsx`, `CardPreviewScreen.tsx`, `ActualityScreens.tsx`, `SellerMore.tsx`, `CommentTranslationAssist.tsx`, `src/app/seller/batch/page.tsx`, `src/app/seller/_kaida/ui.tsx`).
- Покупатель и Вход: `search-home`, `search-results`, `offer`, `nearby`, `favourites`, `point-storefront`, `sort-popover`, `buyer-nav`, `wholesale-line`, `first-entry`, `AuthModal.tsx`, скелетоны `SearchResultCard.tsx` / `FavouritesView.tsx`.
- Оператор: `src/app/_components/report.css`, `src/app/operator/_components/OperatorApp.tsx`.

### 2.3 Починка сломанных вкладок на `/operator/reports`
- В `src/app/_components/report.css` стилизовать `.kaida .report-flow .tabs` как горизонтальную underline-полосу (`border-bottom: 1px solid var(--line)`, `flex-wrap: wrap`, цели ≥ 44×44 px, `tabular-nums`), а `.btn-g[aria-pressed="true"]` — жирным акцентным текстом `var(--primary-text)` и нижним подчёркиванием `2px solid var(--primary)`.

## 3. Explicit out of scope

- Перестройка композиции `/seller` («Интерес покупателей · 7 дней», уборка конкурирующих фиолетовых CTA, разгрузка карточек точек, sticky-подвал `CardEditor`) — **`DR-2`**.
- Удаление шрифта `Inter`, уборка `ALL CAPS` eyebrows, перестройка `<h1>/<h2>`, перенос оверлеев с фото, правки текстов — **`DR-3`**.
- Слияние палитр `AuthModal`/`/more`/`/operator`, замена `<Ic>` на `<SellerIcon>`, `prefers-reduced-motion` — **`DR-4`**.
- Любые изменения API, схемы БД, auth/privacy, Offer lifecycle и бизнес-правил.

## 4. Сверка с CJM ([§3.1](../../PROJECT_RULES.md#31-сверка-с-cjm))

- Затрагиваемые поверхности в [CUSTOMER_JOURNEY_MAP.md](../../product/CUSTOMER_JOURNEY_MAP.md): экраны покупателя (B02–B10, витрина точки), продавца (S01–S30, жалобы) и оператора (очередь жалоб и рейтинг).
- Ни один маршрут, переход, порог или бизнес-инвариант CJM не изменяется. Починка `.tabs` на `/operator/reports` делает существующее переключение очередей оператора визуально явным. Расхождений с CJM нет.

## 5. Закрытые contracts (§4) и тесты

- **Затрагиваемые закрытые визуальные contracts (утверждённая ревизия радиусов PO 2026-12-10):** `design-search-home`, `design-search-results`, `design-offer`, `design-nearby`, `design-favourites`, `design-seller-showcase`, `design-seller-points`, `design-seller-new-card`, `design-seller-card-edit`, `design-seller-preview-confirm`, `design-seller-point-form`, `design-seller-more-batch-text`, `seller-rating`.
- **4 существующие E2E-проверки старых `14px`/`20px` радиусов** (обновляются на `10px` строго по §18.5):
  1. `tests/e2e/design-favourites.spec.ts:78` (`card.borderRadius` → `10px`)
  2. `tests/e2e/design-offer.spec.ts:95` (`frame.borderRadius` → `10px`)
  3. `tests/e2e/design-search-results.spec.ts:56` (`card.borderRadius` → `10px`)
  4. `tests/e2e/design-seller-showcase.spec.ts:106` (`el.borderRadius` → `10px`)

## 6. Risk flags (§5)

| Risk flag | Есть | Проверка |
|---|---|---|
| DB migration / Auth / Privacy / Public API / Concurrency | **нет** | Только CSS-токены, радиусы и стилизация `.tabs` оператора |
| Shared styles (`kaida.css`, `globals.css`, `report.css`, CSS modules) | **да** | Новый unit-тест `tests/unit/shape-radii.test.ts` + `tests/unit/type-tracking.test.ts` + прогон всех `design-*.spec.ts` и `seller-rating.spec.ts` |
| Presentation / Accessibility (§18.4) | **да** | Осмотр 2x скриншотов на `360 px` и `320 px + 200%` по ключевым экранам всех 3 ролей, цели ≥ 44 px, без overflow |

## 7. Acceptance criteria

1. `DESIGN_BASELINE.md` обновлён новой 3-шаговой шкалой радиусов (`4 / 6 / 10 / 14 px`, решение PO 2026-12-10).
2. Кнопки и поля ввода имеют радиус `6 px`, карточки/баннеры/галерея — `10 px` (внутренние вложенные плитки/фото — `6 px`), шторки/модалки — `14 px`, статусные метки/свежесть — `4 px`; `999 px` пилюли убраны с поиска, чипов, статусов и свежести.
3. На `/operator/reports` вкладки «Открытые · N / Закрытые / Рейтинг» оформлены как underline-полоса с чётким выделением активной вкладки (`aria-pressed="true"`), целями ≥ 44 px и без overflow на `360 px` и `320 px + 200%`.
4. Новый unit-тест `tests/unit/shape-radii.test.ts`, `tests/unit/type-tracking.test.ts`, `pnpm typecheck`, `pnpm lint` (`--max-warnings=0`) зелёные.
5. Целевой мобильный E2E-прогон (`design-search-home`, `design-search-results`, `design-offer`, `design-nearby`, `design-favourites`, `design-seller-showcase`, `design-seller-points`, `design-seller-more-batch-text`, `seller-showcase-nav`, `seller-rating`) зелёный на production build; скриншоты осмотрены лично и приняты PO.
