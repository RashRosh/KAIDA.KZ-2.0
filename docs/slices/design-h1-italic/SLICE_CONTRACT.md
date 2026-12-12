# D-H1-ITALIC — Фирменный плотный курсив `Medeo Sans` на H1-шапках экранов

- **Статус:** `APPROVED` (поручение PO 2026-12-13 после визуальной пробы Варианта Б и приёмки `D1`)
- **База:** `main` `aa78bf6` (`PR #311`, `D1`)
- **Источники:** [DESIGN_BASELINE.md](../../product/DESIGN_BASELINE.md) (`Medeo Sans`, `medeo-font@1.1.0`, встроенный `MedeoSansVariable-Italic.woff2`), [CUSTOMER_JOURNEY_MAP.md](../../product/CUSTOMER_JOURNEY_MAP.md).

---

## 1. Задача и границы slice

Усилить единую визуальную связь наклонного логотипа `kaida?` с интерфейсом: перевести **шапочные и экранные `H1` / `.h1` заголовки** на плотный фирменный курсив **Medeo Sans Variable Italic** (`font-weight: 700` для крупных L1/hero-заголовков, `font-weight: 650` для компактных 17 px L2-шапок), сохранив **названия товаров и цены (`tabular-nums`) строго прямыми** для быстрой читаемости.

### Входит в slice (7 CSS-файлов + `BuyerMore.tsx`, без правки `src/app/seller/kaida.css`)
1. `src/app/(buyer)/_ui/search-home.module.css` — `.title` (главная поиска `/` «Что ищете?»): `700 italic` (`26 px`).
2. `src/app/(buyer)/nearby/nearby.module.css` — `.screen .top h1` (`/nearby` «Рядом с вами»): `700 italic` (`26 px`).
3. `src/app/(buyer)/favourites/favourites.module.css` — `.top h1` (`/favourites` «Сохранённое»): `700 italic` (`26 px`).
4. `src/app/(buyer)/more/buyer-more.module.css` + `BuyerMore.tsx` — решение PO «А» (2026-12-13): шапка L1 `/more` («Ещё») выровнена с остальными главными разделами покупателя в `700 italic` (`1.625rem` = `26 px` при базе `16 px`, масштабируется при 200%, `--track-headline`).
5. `src/app/(buyer)/_ui/offer.module.css` — `.top h1` (`/offers/[id]`, `/points/[id]`, `/sellers/[id]`, `/more/help`, жалоба): `650 italic` (`17 px`) + `padding-inline-end: 2px`. Заголовок товара `.heading h1, .heading h2` (`#offer-title`) остаётся строго прямым.
6. `src/app/seller/_kaida/seller-screen.module.css` — `.screen :global(.bar-t)` (`700 italic` `21 px` для L1, `650 italic` `17 px` для L2 с кнопкой «Назад») и убран сброс `.h1` до `400`.
7. `src/app/seller/kaida-app.css` — `.kaida .h1` (`700 italic`) и `.kaida .bar-t` (`650 italic` для `/operator/**`).

### Вне границ slice
- Контентные названия товаров в карточках выдачи, избранного, витрины точки и на странице предложения (`article h3`, `#offer-title`, `.title` списков), все цены (`tabular-nums`), кнопки, формы, подзаголовки `h2`/`h3` и диалоги (`AuthModal` / `Sheet`) — остаются строго прямыми. **Явное решение PO «А» (2026-12-13):** единое правило для всех верхних `<h1>`-шапок (`<Bar>`, `h1.bar-t`) на всех экранах, включая динамические заголовки шапки на экранах редактора продавца и оператора — везде плотный курсив `650–700 italic`.
- `src/app/seller/kaida.css` не изменяется.
- 0 миграций БД, 0 изменений API/бизнес-логики.

---

## 2. Сверка с CJM (`PROJECT_RULES.md` §3.1)

Чисто типографическое оформление заголовков экранов не меняет ни один пользовательский шаг, маршрут, CTA или видимость информации в [карте пути KAIDA](../../product/CUSTOMER_JOURNEY_MAP.md). Читаемость цен и названий товаров полностью сохранена.

---

## 3. Приёмка и проверки
- `pnpm lint`, `pnpm typecheck`, `pnpm test:unit` (включая `type-tracking.test.ts` и `shape-radii.test.ts`), `pnpm build`.
- `tests/e2e/design-h1-italic.spec.ts` (`mobile` + `desktop`): проверяет `fontStyle === 'italic'` и `Number(fontWeight) >= 650` на H1-шапках экранов, `fontStyle === 'normal'` на названиях товаров и ценах, и `0 px` горизонтального переполнения на `360 px` и `320 px + 200%`.
- Визуальная приёмка PO по 2× скриншотам (`360 px` + `320 px 200%`), независимый KAIDA Controller, branch CI, merge и checkpoint tag.
