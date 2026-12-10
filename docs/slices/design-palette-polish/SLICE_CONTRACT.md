# DR-4 (`design-palette-polish`) — Единая палитра, focus-trap в `AuthModal`, motion-гигиена и `44 px` цели — Slice Contract

**Статус: CLOSED — реализация завершена.**
**Закрыто: PR #289, merge `6dfe78d`, checkpoint `v0.0.118-design-system-refresh`, 2026-12-10.**
**Base:** `main` (`ec4dbdc`, после мержа PR #288 `DR-3`).  
**Основание:** Полное дизайн-ревью KAIDA.KZ 2.0 по `gemini-frontend-design` (финальный этап 4 из 4) + решение PO 2026-12-10 убрать автономный прыжок `?` в `KaidaWordmark`.  
**Граница доставки:** mobile + русский ([PROJECT_RULES.md](../../PROJECT_RULES.md) §18.5); только presentation-слой и a11y-гигиена (`focus-trap`, `prefers-reduced-motion`, `44 px`), без изменений API, БД, auth/privacy-логики и роутинга (§18.2).

---

## 1. Пользовательская задача

Устранить оставшиеся визуальные и accessibility-швы между экранами:
1. Выровнять палитру `AuthModal`, `/more`, `/login`, `/operator/**` и `/seller/batch` с единым лавандовым baseline (`DESIGN_BASELINE.md`), избавившись от «серой» legacy-палитры и тёмных тостов.
2. Добавить полноценный `Tab` / `Shift+Tab` focus-trap в `AuthModal` (сохраняя `Escape` и возврат фокуса).
3. Закрыть оставшиеся пробелы `prefers-reduced-motion: reduce` (включая `globals.css`, программный `scrollTo` в `offer-details.tsx`, `:active scale` в `nearby`/`favourites`, спиннер в `point-storefront.module.css`) и убрать автономный холостой прыжок `?` в логотипе `kaida?` на `/`.
4. Поднять суб-44px интерактивные цели (`PhotoField.tsx:442` `height: 20` и `btn sm` `36 px` в `OperatorApp.tsx` / `seller/batch/page.tsx`) до минимум `44 px`.
5. Убрать смешение двух визуально разных наборов иконок на ключевых экранах продавца (`SellerMore.tsx`, `SellerShowcase.tsx`).

---

## 2. Scope

### 2.1 Унификация палитры `.kaida` (одним системным шагом)
- `src/app/seller/kaida.css`: выровнять токены `.kaida` с утверждённым лавандовым baseline (`--bg:#faf3fe`, `--surface:#fdfbff`, `--raised:#fdfbff`, `--sunken:#f4e9fb`, `--line:#e9d9f2`, `--line-control:#9073a0`, `--ink:#1f1026`, `--ink2:#5b406a`, `--ink3:#745784`, `--danger:#b21f41`, `--danger-soft:#ffeced`, `--warning:#9d4700`, `--warning-soft:#fff0e5`, `--success:#007950`, `--success-soft:#e7f9f0`) и перевести `.kaida .toast` на светлую поверхность (`var(--raised)` + `1px solid var(--line)` + `var(--ink)`), чтобы `AuthModal`, `/more`, `/login`, `/operator/**` и `/seller/batch` выглядели как часть одного продукта.
- `src/app/seller/_kaida/seller-screen.module.css`: убрать ставшее дублем переопределение тех же цветовых токенов, сохранив все специфичные для `/seller` правила.

### 2.2 Accessibility `AuthModal` и `44 px` цели
- `src/app/_components/AuthModal.tsx`: добавить `Tab` / `Shift+Tab` focus-trap внутри диалога (`role="dialog"` `aria-modal="true"`) без изменения логики OTP/входа и возврата фокуса на триггер.
- `src/app/seller/_components/PhotoField.tsx`: поднять кнопку удаления фото (`height: 20`) до минимум `44 px` touch-области.
- `src/app/operator/_components/OperatorApp.tsx` и `src/app/seller/batch/page.tsx`: заменить `36 px` `.btn.sm` на полноценные `44 px` цели (`.btn`).

### 2.3 Motion-гигиена (`prefers-reduced-motion: reduce`)
- `src/app/globals.css`: в `@media (prefers-reduced-motion: reduce)` добавить `animation-duration: 0.01ms !important; animation-iteration-count: 1 !important;`.
- `src/app/(buyer)/_ui/offer-details.tsx`: при `window.matchMedia('(prefers-reduced-motion: reduce)').matches` вызывать `scrollTo({ left: ..., behavior: 'auto' })` вместо `'smooth'`.
- `src/app/(buyer)/_ui/SearchIcon.tsx` (`KaidaWordmark`): убрать автономный холостой прыжок `?` каждые 15 с (утверждено PO 2026-12-10), сохранив статичный `<svg role="img" aria-label="KAIDA">` (`28 px`, `#9900CC`).
- `src/app/(buyer)/nearby/nearby.module.css`, `src/app/(buyer)/favourites/favourites.module.css`, `src/app/(buyer)/points/[id]/point-storefront.module.css`: при `prefers-reduced-motion: reduce` отключить `:active { transform: none; }` и анимацию спиннера.

### 2.4 Консистентность иконок на смешанных экранах продавца
- В `SellerMore.tsx` и `SellerShowcase.tsx` заменить action-иконки `<Ic>` (`user`, `layers`, `alert`, `search`, `left`, `close`, `power`, `eye`, `right`) на `<SellerIcon>` (добавив недостающие `strokeWidth="2"` пути в `SellerIcon.tsx`), сохранив брендовый плейсхолдер `<Ic name="logo" />` и утверждённую иконку `<Ic name="pencilpart" />`.

---

## 3. Explicit out of scope

- Перестройка композиции миниатюр `104×104` в выдаче поиска (`B03`).
- Рефакторинг всех legacy-вызовов `<Ic>` в `CardEditor.tsx` / `PointDetailsFields.tsx` (затрагивает только экраны, где оба набора смешаны бок о бок).
- Любые изменения API, БД, auth-сессий и продуктовых потоков.

---

## 4. Сверка с CJM ([§3.1](../../PROJECT_RULES.md#31-сверка-с-cjm))

- Затрагивает визуальную согласованность, доступность клавиатуры (`AuthModal`) и motion на экранах Покупателя, Входа, Продавца и Оператора в [CUSTOMER_JOURNEY_MAP.md](../../product/CUSTOMER_JOURNEY_MAP.md).
- Шаги и бизнес-правила CJM не меняются. Расхождений нет.

---

## 5. Risk flags (§5)

| Risk flag | Есть | Проверка |
|---|---|---|
| DB migration / Auth / Privacy / Public API / Concurrency | **нет** | Только CSS-палитра, motion-гигиена, keyboard focus-trap, `44 px` и SVG-иконки |
| Shared styles (`kaida.css`, `globals.css`) | **да** | `type-tracking.test.ts`, `shape-radii.test.ts`, проверка контраста и визуальный осмотр `AuthModal`, `/more`, `/seller`, `/operator` |
| Presentation / Accessibility (§18.4) | **да** | Осмотр 2x скриншотов на `360 px` и `320 px + 200%`, проверка `AuthModal` focus-trap и `prefers-reduced-motion` |

---

## 6. Acceptance criteria

1. `AuthModal`, `/more`, `/login`, `/operator`, `/operator/reports` и `/seller/batch` используют единую лавандовую палитру без серых legacy-артефактов и тёмных тостов; контраст ≥ WCAG AA.
2. В `AuthModal` клавиши `Tab` / `Shift+Tab` циклично удерживают фокус внутри модалки, `Escape` закрывает диалог и возвращает фокус.
3. Под `prefers-reduced-motion: reduce` отключаются все CSS-анимации, `:active scale`, спиннер и программный `smooth` scroll в галерее `offer-details.tsx`; логотип `kaida?` на `/` не подпрыгивает вхолостую.
4. На `PhotoField`, `OperatorApp` и `/seller/batch` нет кликабельных кнопок ниже `44 px`.
5. `SellerMore` и `SellerShowcase` используют единый `<SellerIcon>` для action-иконок (при сохранении `<Ic name="logo" />` и `<Ic name="pencilpart" />`).
6. `typecheck`, `lint`, все unit-тесты (`type-tracking`, `shape-radii`) и целевой мобильный E2E зелёные; скриншоты `360 px` и `320 px + 200%` приняты PO.
