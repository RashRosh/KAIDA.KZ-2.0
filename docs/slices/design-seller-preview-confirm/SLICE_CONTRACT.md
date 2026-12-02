# E6 — Предпросмотр, подтверждение изменений и управление карточкой (S10–S14) в новом дизайне — Slice Contract

**Статус: CLOSED — checkpoint `v0.0.106-design-seller-preview-confirm` (§10).** Утверждён PO 2026-12-02 («продолжай»); визуально принят PO 2026-12-02 («всё ок», финальный head — «продолжай»).
**Base:** `main` `0804ef3` (checkpoint `v0.0.105-design-seller-card-edit`).
**Основание:** разбивка переноса кабинета продавца на новый дизайн (PO 2026-11-29, зафиксирована в [E1 SLICE_CONTRACT.md](../design-seller-showcase/SLICE_CONTRACT.md)): E1 (`v0.0.100`) → P2-18 (`v0.0.101`) → CJM #3 + #227 (`v0.0.102`) → E2 (`v0.0.103`) → E4 (`v0.0.104`) → E5 (`v0.0.105`) → **E6 предпросмотр, подтверждение, управление** → E7 форма точки → E8 «Ещё», пакет, текст.
**Визуальный стандарт:** [DESIGN_BASELINE.md](../../product/DESIGN_BASELINE.md) и токены каркаса E1–E5 (`src/app/seller/_kaida/seller-screen.module.css`).
**Граница доставки:** mobile + русский (`PROJECT_RULES.md` §18.5; новые ключи не требуются, при появлении — симметрично в `ru` и `kk`).

## 1. Пользовательская задача

Продавец смотрит предпросмотр будущей карточки (`CardPreviewScreen`), проверяет и подтверждает изменения перед публикацией (`SellerConfirmChange` на `/seller/change-sets/[id]`) и управляет опубликованной, выключенной или снятой оператором карточкой (`CardScreen` и `RemovedCardScreen` на `/seller?card=...`) в едином новом дизайне кабинета продавца. Поведение публикации, ответственности продавца, подтверждения актуальности, включения/выключения и предпросмотра не меняется.

## 2. Scope

### 2.1 Предпросмотр карточки (`CardPreviewScreen.tsx`)
- Плашка статуса предпросмотра (`preview-status`) и список точек для многоточечной карточки (`preview-point`) на токенах `seller-screen.module.css` (`SellerIcon`, радиус 14 px, цели ≥ 44 px).
- Баннер ошибки загрузки (`notice noticeErr`) с кнопкой «Повторить» ≥ 44 px.
- Нижняя панель действий (`preview-actions`): основная кнопка 52 px («Перейти к публикации» / «Дополнить карточку»), второстепенная ≥ 44 px («Редактировать»).

### 2.2 Подтверждение изменений (`/seller/change-sets/[id]`, `SellerConfirmChange.tsx`)
- Карточки сводки изменений, строки «было → стало» (`.kv`), блок ответственности продавца перед публикацией, карточки конфликта/ошибки/успеха — на токенах `seller-screen.module.css` (`--surface`, `--line`, `--sunken`, радиус 14 px, `SellerIcon`, ровный перенос на `360 px` и `320 px + 200%` без клиппинга и «зигзага»).
- Основные кнопки подтверждения 52 px, второстепенные («Отмена» / «Назад») ≥ 44 px.

### 2.3 Управление карточкой (`/seller?card=...`, `CardScreen` и `RemovedCardScreen` в `SellerShowcase.tsx`)
- Обложка, бейджи статуса/актуальности, блок цены (розница/опт), карточки действий для одной точки и список точек для многоточечной карточки (включая `preview-action`, «Изменить только в этой точке», «Выключить / Включить», «Подтвердить актуальность») — на токенах `seller-screen.module.css` с целями ≥ 44 px и 52 px для основной кнопки.
- Экран снятой оператором карточки (`RemovedCardScreen`): notice/card причины снятия в стиле E1, кнопка «Исправить» 52 px.

## 3. Explicit out of scope

- Форма создания и правки торговой точки (E7), «Ещё», пакетное обновление и текстовый ввод (E8).
- Новые API, миграции БД, изменение `src/app/seller/kaida.css`, экраны покупателя (`OfferDetails` внутри предпросмотра не переделывается) и оператора, изменение текстов и логики подтверждения.

## 4. Закрытые contracts (§4)

Ревизий закрытых контрактов **нет**:
- `pre-publication-buyer-preview` / `post-publication-buyer-preview` — статус предпросмотра, инертные контакты и переход к реальной странице покупателя сохраняются;
- `seller-offer-management` / `seller-change-set` — явное подтверждение с текстом ответственности продавца и включение/выключение предложений не меняются;
- `wholesale-price` / `wholesale-only` — строка опта и `.kv` «Оптовая цена» на экране подтверждения сохраняются;
- `design-seller-showcase` (E1, `v0.0.100`) — `kaida.css` не трогается, все стили только в `src/app/seller/_kaida/seller-screen.module.css`.

## 5. Ожидаемые модули

- `src/app/seller/_components/CardPreviewScreen.tsx`;
- `src/app/seller/change-sets/[id]/_components/SellerConfirmChange.tsx`;
- `src/app/seller/_components/SellerShowcase.tsx` (`CardScreen`, `RemovedCardScreen`);
- `src/app/seller/_kaida/seller-screen.module.css`.

## 6. Risk flags

| Risk flag | Есть | Проверка |
|---|---|---|
| DB migration / Public API / Auth / Concurrency / Data loss | нет | Только слой представления существующих экранов |
| Shared styles | **да** | Токены и классы только в `seller-screen.module.css`; `kaida.css` не изменяется |
| Presentation / accessibility | **да** | `360 px` и `320 px + 200%` без переполнения, клиппинга и «зигзага» (§18.4), цели ≥ 44 px / 52 px, визуальный осмотр всех 2x скриншотов до показа PO |

## 7. Acceptance criteria

1. `CardPreviewScreen`: плашка статуса, список точек, ошибка с «Повторить» ≥ 44 px и футер 52 px оформлены на токенах `seller-screen.module.css`.
2. `SellerConfirmChange`: сводка изменений, блок ответственности и кнопки 52 px / ≥ 44 px оформлены в стиле E1/E5; строка `.kv` «Оптовая цена» и поведение подтверждения сохраняются.
3. `CardScreen` (одна точка, несколько точек, выключено) и `RemovedCardScreen`: карточки, бейджи, списки действий ≥ 44 px и основные кнопки 52 px оформлены в стиле E1/E5.
4. `src/app/seller/kaida.css` не изменён; экраны покупателя и оператора не затронуты.
5. Нет горизонтального overflow, клиппинга и «зигзага» на `360 px` и `320 px + 200%`.

## 8. Verification и manual acceptance

- **Targeted E2E (mobile RU):** новый `tests/e2e/design-seller-preview-confirm.spec.ts` (`CardScreen` 1 точка + несколько точек + снято оператором, `CardPreviewScreen` выбор точки, `SellerConfirmChange` на `360 px` и `320 px + 200%` с §18.4) + регрессия `seller-offer-management.spec.ts`, `post-publication-buyer-preview.spec.ts`, `wholesale-price.spec.ts`, `design-seller-showcase.spec.ts`.
- **Manual acceptance (PO):** просмотр 2x скриншотов `CardScreen`, `CardPreviewScreen` и `SellerConfirmChange` (`360 px` и `320 px + 200%`).

## 9. Сверка с CJM (§3.1)

Проверено по [CUSTOMER_JOURNEY_MAP.md](../../product/CUSTOMER_JOURNEY_MAP.md) (`P2-03`, `P2-06`, `P2-07`) на `main` `0804ef3`.

| Шаг | Основание (`0804ef3`) | Что делает slice | Мнение автора |
|---|---|---|---|
| [P2-03](../../product/CUSTOMER_JOURNEY_MAP.md#p2-03) Первая карточка товара | Предпросмотр и экран подтверждения публикации работают в старом стиле. | Переносит `CardPreviewScreen` и `SellerConfirmChange` на новый дизайн без изменения текста ответственности и шагов. | **Согласен.** |
| [P2-06](../../product/CUSTOMER_JOURNEY_MAP.md#p2-06) / [P2-07](../../product/CUSTOMER_JOURNEY_MAP.md#p2-07) Управление и актуальность | Экран карточки (`?card=`) и снятия оператором работают в старом стиле. | Переносит `CardScreen` и `RemovedCardScreen` на новый дизайн E1; все действия и возвраты прежние. | **Согласен.** |

## 10. Закрытие

- **Приёмка PO (2026-12-02):** визуальная приёмка 8 2x-скриншотов (`360 px` и `320 px + 200%`: `CardScreen` одна/несколько точек/снята, `CardPreviewScreen` выбор точки, `SellerConfirmChange`) пройдена («всё ок»; финальный head подтверждён «продолжай»).
- **KAIDA Controller:** первый аудит на `d79230f` — FAIL (нет E2E `CardPreviewScreen` по §8, две CSS-заметки на `320 px + 200%`); исправлено в `73cddc4`; повторный аудит — **PASS** на `73cddc4`.
- **Реализация и merge:** PR #259 (`slice/design-seller-preview-confirm`, final head `73cddc4`) слит в `main` (`45a19b0`).
- **Merged-main CI (`45a19b0`):** `KAIDA verify` `46878225168` PASS, `CodeQL` `46878224918` PASS.
- **Checkpoint:** аннотированный тег `v0.0.106-design-seller-preview-confirm` на `45a19b0`.
