# DR-2 (`design-seller-hierarchy`) — Разгрузка первого экрана `/seller` и уборка «стен кнопок» — Slice Contract

**Статус: APPROVED — PO 2026-12-10; реализация в работе на ветке `slice/design-seller-hierarchy`.**
**Base:** `main` `217e6dc` (PR #286 `DR-1`).
**Основание:** Полное дизайн-ревью KAIDA.KZ 2.0 по `gemini-frontend-design/SKILL.md`, одобренное PO 2026-12-10 (`DR-1` [CLOSED] → **`DR-2`** → `DR-3` → `DR-4` → возврат к Этапу 3 продавца `S-QUICK-PRICE-TOGGLE`).
**Граница доставки:** mobile + русский ([PROJECT_RULES.md](../../PROJECT_RULES.md) §18.5); затрагивает presentation-слой Продавца и вкладки «Рейтинг» Оператора без изменения API, БД, прав доступа и бизнес-логики (§18.2).

## 1. Пользовательская задача

Убрать с экранов Продавца и Оператора визуальный шум из «стен кнопок» и конкурирующих ярко-фиолетовых CTA (§4 `gemini-frontend-design`), чтобы на каждом экране была **одна** явная главная кнопка действия, а на «Моей витрине» (`/seller`) первые карточки товаров поднимались в первый экран без лишнего скролла.

## 2. Scope

### 2.1 Компактный блок «Интерес покупателей · 7 дней» (`/seller`, `SellerFeedbackSummary.tsx`)
- При **≥ 2 точках** (`summary.points.length > 1`): заменить стек крупных кнопок `.feedbackPointBtn` на **компактный нативный выпадающий список `<select>` в одну строку** (`min-height: 44px`, `border-radius: 6px`, спокойный фон `var(--sunken)`, тонкая граница `var(--line)`, шеврон `▾`, `aria-label={t('feedback.pointsLabel')}`).
- Разместить `<select>` в одной строке со ссылкой `Товары точки >` (убирается дублирующая строка `<p className={frame.feedbackPointName}>` при `points.length > 1`). При 1 точке сохраняется строка с названием и ссылкой `Товары точки >`.

### 2.2 Спокойный сегмент вкладок «Все / Черновики / Архив» (`/seller`, `.seg`)
- Убрать заливку `var(--primary)` у `.seg > a[aria-current='page']` и тёмную рамку `var(--line-control)` у `.seg`.
- Сделать спокойный сегментированный переключатель: контейнер `var(--sunken)` + `1px solid var(--line)`, активная вкладка `var(--surface)` с мягкой тенью и `tabular-nums`, чтобы единственной фиолетовой CTA на `/seller` оставалась `+ Добавить или обновить товары`.

### 2.3 Уборка «стен кнопок» и конкурирующих фиолетовых CTA
1. **«Актуальность» (`ActualityScreens.tsx`):** на карточках списка заменить `btn-p sm` на спокойную `btn-o sm`, оставив единственной залитой фиолетовой CTA нижнюю sticky-кнопку `«Всё актуально · N»`.
2. **«Мои точки» (`SellerTradingPoints.tsx`):** внутри `.pointCard` заменить тяжёлую обведённую кнопку `btn-o` «Товары точки · N» на лёгкую строчную ссылку `.pointProductsLink` с иконкой, счётчиком (`tabular-nums`) и шевроном `>` (`min-height: 44px`).
3. **Форма торговой точки (`PointDetailsFields.tsx`):** внутри раскрывающихся подблоков расписания и подтверждения контактов заменить вложенные `btn-p` на `btn-o`, оставив единственной `btn-p lg w` нижнюю sticky «Сохранить».
4. **Редактор карточки (`CardEditor.tsx`):** убрать постоянно отключённую заглушку «Надиктовать · Пока недоступно» изнутри поля комментария.
5. **Оператор → «Рейтинг» (`RatingFlags.tsx`):** на карточках флагов заменить конкурирующие `btn-p w` («Учитывать ответы» / «Не учитывать ответы») на равноправные `btn-o w`, сохранив `btn-p w` только на шаге подтверждения исключения «Не учитывать эти ответы».

## 3. Explicit out of scope

- Удаление шрифта `Inter`, уборка `ALL CAPS` eyebrows, иерархия `<h1>/<h2>`, оверлеи поверх фото, копирайт — **`DR-3`**.
- Слияние палитр `AuthModal`/`/more`/`/operator`, замена `<Ic>` на `<SellerIcon>`, `prefers-reduced-motion`, sub-44px цели — **`DR-4`**.
- Изменения API, БД, прав доступа, `kaida.css` и бизнес-правил.

## 4. Сверка с CJM ([§3.1](../../PROJECT_RULES.md#31-сверка-с-cjm))

- Затрагиваемые экраны в [CUSTOMER_JOURNEY_MAP.md](../../product/CUSTOMER_JOURNEY_MAP.md): S01, S15, S17/форма точки, S03 и вкладка «Рейтинг» оператора.
- Все маршруты, переходы и бизнес-гарантии сохраняются; удаляется только неработающая кнопка-заглушка «Надиктовать». Расхождений с CJM нет.

## 5. Закрытые contracts (§4) и затрагиваемые тесты

- **Затрагиваемые закрытые визуальные contracts (ревизия по дизайн-ревью PO 2026-12-10):** `seller-feedback-summary`, `design-seller-showcase`, `design-seller-points`, `design-seller-point-form`, `seller-showcase-editor`, `seller-rating`.
- **2 существующие E2E-проверки** (обновляются строго по §18.5):
  1. `tests/e2e/seller-feedback-summary.spec.ts:174-181` — переключение точек через `<select>` (`getByRole('combobox')` + `selectOption`).
  2. `tests/e2e/seller-showcase-editor.spec.ts:88` — проверка отсутствия заглушки «Надиктовать» (`toHaveCount(0)`).

## 6. Risk flags (§5)

| Risk flag | Есть | Проверка |
|---|---|---|
| DB migration / Auth / Privacy / Public API / Concurrency | **нет** | Только UI-композиция и стили |
| Shared styles | **да (локальный)** | `kaida.css` не изменяется; только `seller-screen.module.css` + целевые компоненты; `type-tracking.test.ts` и `shape-radii.test.ts` |
| Presentation / Accessibility (§18.4) | **да** | `360 px` и `320 px + 200%` по `/seller`, `/seller?actuality=1`, `/seller/points`, `CardEditor` и `/operator/reports` → «Рейтинг»; цели ≥ 44 px, без overflow |

## 7. Acceptance criteria

1. В «Интерес покупателей · 7 дней» при ≥ 2 точках отображается `<select>` в 1 строку (≥ 44 px) без дубля названия точки; переключение точек меняет метрики и ссылку «Товары точки»; `360 px` и `320 px + 200%` без overflow и клиппинга.
2. Вкладки `.seg` на `/seller` используют спокойный сегмент (белая активная плитка, без фиолетовой заливки); на `/seller` остаётся одна главная фиолетовая CTA.
3. В `ActualityScreen`, `SellerTradingPoints`, `PointDetailsFields` и `RatingFlags` убраны конкурирующие фиолетовые CTA и «стены кнопок».
4. В `CardEditor` внутри поля комментария нет неактивной заглушки «Надиктовать».
5. `pnpm typecheck`, `pnpm lint`, `pnpm test:unit` (`type-tracking.test.ts`, `shape-radii.test.ts`) и целевой мобильный E2E зелёные; скриншоты осмотрены лично и приняты PO.
