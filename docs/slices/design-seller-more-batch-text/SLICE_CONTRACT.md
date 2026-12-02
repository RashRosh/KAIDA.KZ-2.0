# E8 — «Ещё», пакетное обновление и текстовый ввод (S23–S29) в новом дизайне — Slice Contract

**Статус: CLOSED — checkpoint `v0.0.108-design-seller-more-batch-text` (§10).** Утверждён PO 2026-12-02 («ок»); визуально принят PO 2026-12-02 («ок»). Завершает перенос кабинета продавца на новый дизайн (E1–E8).
**Base:** `main` `94967f5` (checkpoint `v0.0.107-design-seller-point-form`).
**Основание:** финальный этап переноса кабинета продавца на новый дизайн (PO 2026-11-29, зафиксирована в [E1 SLICE_CONTRACT.md](../design-seller-showcase/SLICE_CONTRACT.md)): E1 (`v0.0.100`) → E2 (`v0.0.103`) → E4 (`v0.0.104`) → E5 (`v0.0.105`) → E6 (`v0.0.106`) → E7 (`v0.0.107`) → **E8 «Ещё», пакет, текст**.
**Визуальный стандарт:** [DESIGN_BASELINE.md](../../product/DESIGN_BASELINE.md) и токены каркаса E1–E7 (`src/app/seller/_kaida/seller-screen.module.css`).
**Граница доставки:** mobile + русский (`PROJECT_RULES.md` §18.5; новые ключи не требуются, при появлении — симметрично в `ru` и `kk`).

## 1. Пользовательская задача

Продавец пользуется экраном «Ещё» (настройки, уведомления, переключение в режим покупателя, выход), пакетным обновлением предложений и сценариями текстового ввода (ввод текста, разбор списка, проверка наличия/выключения, отложенные строки) в едином новом дизайне кабинета E1–E7. Поведение, тексты, маршруты и флаги (`SELLER_TEXT_INPUT`) не меняются.

## 2. Scope

### 2.1 «Ещё» (`/seller/more`, `SellerMore.tsx`, `PushToggle.tsx`)
- Карточка профиля/аккаунта, список действий (переход к покупателю, язык, уведомления `PushToggle`, выход) — на токенах `seller-screen.module.css` (`detailActions` / `detailActionRow` ≥ 52 px, `SellerIcon`, радиус 14 px, цели ≥ 44 px).

### 2.2 Пакетное обновление (`/seller/batch`, `SellerBatchChangeSetCreate.tsx`)
- Карточка выбора точки, список строк пакетного ввода, баннеры ошибок/подсказок, кнопки добавления/удаления строк ≥ 44 px и основной CTA «Проверить изменения» 52 px — на токенах `seller-screen.module.css`, без переполнения и «зигзага» на `320 px + 200%`.

### 2.3 Текстовый ввод и разбор (`/seller/text-input`, `/seller/text-input/review`, `SellerTextInput.tsx`, `SellerTextInputReview.tsx`, `SellerTextAvailability.tsx`, `SellerTextHeld.tsx`)
- Экран ввода текста (`SellerTextInput`): выбор точки, поле текста, подсказки примеров, баннеры ошибок/лимитов, основная кнопка 52 px.
- Экран разбора (`SellerTextInputReview`, `SellerTextAvailability`, `SellerTextHeld`): карточки новых позиций, обновлений цен, включения/выключения, отложенных/неясных строк, дубликатов; бейджи статусов, кнопки действий ≥ 44 px и основные CTA 52 px на токенах `seller-screen.module.css`.

## 3. Explicit out of scope

- Включение `SELLER_TEXT_INPUT=real` в production, изменение логики парсера, новые API, миграции БД, изменение `src/app/seller/kaida.css`, экраны покупателя и оператора, изменение текстов и валидации.

## 4. Закрытые contracts (§4)

Ревизий закрытых контрактов **нет**:
- `seller-ai-text-input`, `seller-ai-text-real-parser`, `S-TEXT-AVAILABILITY`, `S-TEXT-DUPLICATES`, `S-TEXT-PRICE-UPDATE`, `S-TEXT-SWITCH-ON` — все сценарии разбора, отложенных строк, дубликатов, наличия и обновления цен сохраняются без изменения логики;
- `S12` (пакетное обновление), `seller-entry-contextual-auth`, `push-reminders` — маршруты, переключение роли и переключатель уведомлений не меняются;
- `design-seller-showcase` (E1) — `kaida.css` не трогается, все стили только в `src/app/seller/_kaida/seller-screen.module.css`.

## 5. Ожидаемые модули

- `src/app/seller/_components/SellerMore.tsx`;
- `src/app/seller/_components/PushToggle.tsx`;
- `src/app/seller/_components/SellerBatchChangeSetCreate.tsx`;
- `src/app/seller/_components/SellerTextInput.tsx`;
- `src/app/seller/_components/SellerTextInputReview.tsx`;
- `src/app/seller/_components/SellerTextAvailability.tsx`;
- `src/app/seller/_components/SellerTextHeld.tsx`;
- `src/app/seller/_kaida/seller-screen.module.css`;
- новый `tests/e2e/design-seller-more-batch-text.spec.ts`.

## 6. Risk flags

| Risk flag | Есть | Проверка |
|---|---|---|
| DB migration / Public API / Auth / Concurrency / Data loss | нет | Только слой представления существующих экранов |
| Shared styles | **да** | Токены и классы только в `seller-screen.module.css`; `kaida.css` не изменяется |
| Presentation / accessibility | **да** | `360 px` и `320 px + 200%` без переполнения, клиппинга и «зигзага» (§18.4), цели ≥ 44 px / 52 px, визуальный осмотр всех 2x скриншотов до показа PO |

## 7. Acceptance criteria

1. `/seller/more` (`SellerMore` + `PushToggle`): карточки, строки действий ≥ 52 px и кнопки ≥ 44 px оформлены на токенах `seller-screen.module.css`.
2. `/seller/batch` (`SellerBatchChangeSetCreate`): форма и карточки строк ≥ 44 px, основной CTA 52 px оформлены в стиле E1–E7.
3. `/seller/text-input` и `/seller/text-input/review` (`SellerTextInput`, `SellerTextInputReview`, `SellerTextAvailability`, `SellerTextHeld`): карточки, бейджи, баннеры, кнопки ≥ 44 px и CTA 52 px оформлены в стиле E1–E7.
4. `src/app/seller/kaida.css` не изменён; тексты, маршруты и поведение всех сценариев не изменены.
5. Нет горизонтального overflow, клиппинга и «зигзага» на `360 px` и `320 px + 200%`.

## 8. Verification и manual acceptance

- **Targeted E2E (mobile RU):** новый `tests/e2e/design-seller-more-batch-text.spec.ts` (`/seller/more`, `/seller/batch`, `/seller/text-input`, `/seller/text-input/review` на `360 px` и `320 px + 200%` с §18.4 и `Math.round` для высот ≥ 44 / 52 px) + регрессия `s12-batch-seller-input`, `seller-text-input`, `seller-text-availability`, `seller-text-duplicates`, `seller-text-price-update`, `seller-text-switch-on`.
- **Manual acceptance (PO):** просмотр 2x скриншотов `/seller/more`, `/seller/batch`, `/seller/text-input` и `/seller/text-input/review` (`360 px` и `320 px + 200%`).

## 9. Сверка с CJM (§3.1)

Проверено по [CUSTOMER_JOURNEY_MAP.md](../../product/CUSTOMER_JOURNEY_MAP.md) (`P2-07`, `P2-08`) на `main` `94967f5`.

| Шаг | Основание (`94967f5`) | Что делает slice | Мнение автора |
|---|---|---|---|
| [P2-07](../../product/CUSTOMER_JOURNEY_MAP.md#p2-07) Написать список и разобрать черновики | Экраны текстового ввода и разбора черновиков работают в старом стиле. | Переносит `/seller/text-input` и `/seller/text-input/review` на новый дизайн без изменения логики и текстов. | **Согласен.** |
| [P2-08](../../product/CUSTOMER_JOURNEY_MAP.md#p2-08) Список меняет существующие карточки | Пакетное обновление, обновление цен, наличие/выключение и «Ещё» — в старом стиле. | Переносит `/seller/batch`, `SellerTextAvailability`, `SellerTextHeld` и `/seller/more` на новый дизайн; поведение прежнее. | **Согласен.** |

## 10. Закрытие

- **Приёмка PO (2026-12-02):** визуальная приёмка 8 2x-скриншотов (`360 px` и `320 px + 200%`: `/seller/more`, `/seller/batch`, `/seller/text-input`, `/seller/text-input/review`) пройдена («ок»).
- **KAIDA Controller:** первый аудит на `a799822` — FAIL (добавить `320 px + 200%` для `/seller/text-input` и `banner err` на ошибке); исправлено в `40432ff` + сохранён `.i-right` для `seller-journey-corrections.spec.ts` в `4016006`; повторный аудит — **PASS (`IMPLEMENTATION APPROVED FOR MANUAL ACCEPTANCE`)** на `4016006`.
- **Реализация и merge:** PR #263 (`slice/design-seller-more-batch-text`, final head `4016006`) слит в `main` (`80d49e4`).
- **Merged-main CI (`80d49e4`):** `KAIDA verify` `46932782785` PASS, `CodeQL` `46932782801` PASS.
- **Checkpoint:** аннотированный тег `v0.0.108-design-seller-more-batch-text` на `80d49e4`. Перенос кабинета продавца E1–E8 полностью завершён.
