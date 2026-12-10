# DR-3 (`design-typography-medeo`) — Единый шрифт `Medeo Sans`, отказ от `ALL CAPS` eyebrows и повсеместный `tabular-nums` — Slice Contract

**Статус: CLOSED — реализация завершена.**
**Закрыто: PR #288, merge `ec4dbdc`, 2026-12-10.**
**Base:** `main` (`c7a4c06`, после мержа PR #287 `DR-2`).  
**Основание:** Полное дизайн-ревью KAIDA.KZ 2.0 по `gemini-frontend-design` + решение PO 2026-12-10 перейти на шрифт [`medeo-font@1.1.0`](https://github.com/DNFDEVS/medeo-font/tree/main/packages/medeo-font) (SIL OFL 1.1).  
**Граница доставки:** mobile + русский ([PROJECT_RULES.md](../../PROJECT_RULES.md) §18.5); только presentation-слой (шрифт, типографика, `tabular-nums`, 1 точечная правка термина), без изменений API, БД, auth/privacy и бизнес-логики (§18.2).

---

## 1. Пользовательская задача

Перевести всё приложение с 3 разнородных шрифтов (`Inter` + `Roboto` + `Geologica`) на **один** современный вариативный шрифт **`Medeo Sans`** (`medeo-font@1.1.0`, лицензия **SIL OFL 1.1**, оси `wght 100–900` + `opsz 14–32`, единая таблица кернинга для казахской/русской кириллицы и латиницы, нативный `tabular-nums`), заменить мелкие `12 px` ALL CAPS eyebrows на спокойные sentence-case заголовки секций (`13–14 px`), выровнять шкалу заголовков (`h3 > h4` на витрине точки, убрать `< 13 px` текст в `SellerFeedbackSummary`) и включить `tabular-nums` на всех числах по всему приложению.

---

## 2. Scope

### 2.1 Переход на единый вариативный шрифт `Medeo Sans` (`medeo-font@1.1.0`, SIL OFL 1.1)
- Установить `medeo-font@1.1.0` (лицензия SIL OFL 1.1; зафиксировать решение в `DESIGN_BASELINE.md`) и удалить неиспользуемые `@fontsource-variable/inter`, `@fontsource/roboto`, `@fontsource/geologica`.
- Подключить `import 'medeo-font/sans.css';` ровно один раз в корневом `src/app/layout.tsx`, убрав дублирующиеся импорты шрифтов из `(buyer)/layout.tsx`, `seller/layout.tsx` и `operator/layout.tsx`.
- В `src/app/globals.css` и `src/app/seller/kaida.css` задать:
  - `--font-sans: var(--font-medeo-sans);`
  - `--sans: var(--font-medeo-sans);`
  - `--display: var(--font-medeo-sans);`
- Заменить все захардкоженные `Roboto, Geologica` в `nearby.module.css`, `search-results.module.css`, `sort-popover.module.css` на `var(--sans)` / `var(--display)`.
- Обновить `docs/product/DESIGN_BASELINE.md` §«Наблюдённые правила системы» (ревизия PO 2026-12-10: единый шрифт `Medeo Sans`, SIL OFL 1.1, заменяет `Roboto` + `Geologica` + `Inter`).
- Проверить на реальных скриншотах отображение казахских букв (`Ә, Ғ, Қ, Ң, Ө, Ұ, Ү, Һ, І`), кириллицы и знака тенге `₸`.

### 2.2 Отказ от `ALL CAPS` `< 13 px` eyebrows
Перевести все секционные eyebrows из `12 px uppercase` (`--track-caps`) в спокойный **sentence case `13–14 px` (`font-weight: 500`, `color: var(--ink2)`, `letter-spacing: var(--track-body)`)** без удаления текста (сохраняется 100% совместимость с закрытыми E2E-тестами):
- Покупатель: `.label` в `search-home.module.css` («Популярные запросы», «Товары каталога»), `.overline` в `offer.module.css` («Связаться», «От продавца», «Были здесь?», плюс на `/points/[id]`).
- Продавец и Оператор: `.ov` в `kaida.css` и `.sourceSectionLabel` в `seller-screen.module.css`.

### 2.3 Выравнивание иерархии текста и устранение `< 13 px` выше сгиба
- `src/app/(buyer)/points/[id]/point-storefront.module.css`: выровнять визуальную иерархию (`h3` «Товары в этой точке · N» `16 px` / `h4` название товара `15 px`).
- `src/app/seller/_kaida/seller-screen.module.css`: поднять `.feedbackChannels` и `.feedbackFoot` на `/seller` с `12 px` (`0.75rem`) до `13 px` (`0.8125rem`, `letter-spacing: var(--track-body)`).
- Все правила шрифтов строго соблюдают `tests/unit/type-tracking.test.ts` (§18.4, `line-height: calc(K·1em + C px)` и `--track-*`).

### 2.4 Повсеместный `font-variant-numeric: tabular-nums`
Добавить `font-variant-numeric: tabular-nums` на все счётчики, расстояния, свежесть, даты, цены и таймеры:
- Покупатель: `.count`, `.route`, `.confirmation` (`search-results.module.css`), `.counter`, `.fresh`, расстояния и счётчик символов (`offer.module.css`), расстояния и `.fresh` (`nearby.module.css`), `.count`, счётчики секций и `.fresh` (`favourites.module.css`), счётчик и `.confirmation` (`point-storefront.module.css`), `AuthModal` таймер/код.
- Продавец: `.pointSummaryTitle` (`seller-screen.module.css`), `.section`, `.meta`, `.deadline` (`complaints.module.css`), ценовые чипы (`text-input.module.css`).
- Оператор: `.report-amount`, `.report-unverified`, `.report-panel .c` (`report.css`).

### 2.5 Точечная правка термина в копирайте
- `src/i18n/messages.ts` (`buyer.signInHint`): заменить устаревшее «Чтобы сохранять товары в **избранное**» на «Чтобы сохранять товары в **Сохранённое**» (симметрично в `kk`). Закрытые тексты ссылок `Я продавец — моя витрина` и `Я покупатель — поиск товаров`, проверяемые в E2E, не меняются.

---

## 3. Explicit out of scope

- Перенос бейджа свежести и сердечка с миниатюр `104×104` в выдаче поиска (отдельная ревизия композиции карточек).
- Слияние палитр `AuthModal`/`/more`/`/operator`, замена `<Ic>` на `<SellerIcon>`, `prefers-reduced-motion`, sub-44px цели — **`DR-4`**.
- Изменения API, БД, роутинга и семантики `<h1>`.

---

## 4. Сверка с CJM ([§3.1](../../PROJECT_RULES.md#31-сверка-с-cjm))

- Затрагивает визуальную типографику на всех экранах Покупателя, Продавца и Оператора в [CUSTOMER_JOURNEY_MAP.md](../../product/CUSTOMER_JOURNEY_MAP.md).
- Ни один шаг, переход, заголовок `<h1>` или бизнес-правило CJM не меняются. Расхождений с CJM нет.

---

## 5. Risk flags (§5)

| Risk flag | Есть | Проверка |
|---|---|---|
| DB migration / Auth / Privacy / Public API / Concurrency | **нет** | Только npm-зависимость шрифта (SIL OFL 1.1), CSS-типографика и 1 строка в `messages.ts` |
| Shared styles + dependency (`medeo-font@1.1.0`) | **да** | `Dependency review` (OFL-1.1), `type-tracking.test.ts`, `shape-radii.test.ts`, `localization.test.ts`, проверка знака `₸` и казахских глифов в E2E |
| Presentation / Accessibility (§18.4) | **да** | Осмотр 2x скриншотов на `360 px` и `320 px + 200%` по всем 3 ролям (включая казахский тест `seller-showcase-editor.spec.ts`), без overflow и клиппинга |

---

## 6. Acceptance criteria

1. В `package.json` подключён `medeo-font@1.1.0` (SIL OFL 1.1), `medeo-font/sans.css` импортируется один раз в `src/app/layout.tsx`, прежние 3 пакета `@fontsource*` удалены, `--font-sans` / `--sans` / `--display` используют `var(--font-medeo-sans)`, захардкоженные `Roboto, Geologica` убраны.
2. `DESIGN_BASELINE.md` обновлён решением о переходе на `Medeo Sans` (SIL OFL 1.1).
3. Все секционные eyebrows (`.label`, `.overline`, `.ov`, `.sourceSectionLabel`) отображаются в обычном регистре (*sentence case*, `13–14 px`), без `text-transform: uppercase`.
4. На `/points/[id]` `h3` крупнее `h4`; на `/seller` в `SellerFeedbackSummary` нет текста `< 13 px`; `tabular-nums` включён на всех счётчиках, расстояниях, датах, свежести и таймерах.
5. `buyer.signInHint` использует актуальный термин «Сохранённое» (RU/KK).
6. `typecheck`, `lint`, все unit-тесты (`type-tracking.test.ts`, `shape-radii.test.ts`, `localization.test.ts`) и целевой мобильный E2E зелёные; скриншоты с `Medeo Sans` (включая `₸` и казахскую кириллицу) осмотрены лично и приняты PO.
