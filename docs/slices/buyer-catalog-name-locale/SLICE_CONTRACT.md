# B-CATNAME-LOCALE — Название товара из каталога на языке покупателя

- **Статус:** `CLOSED` (PO 2026-12-13: `D-1 = A`, `П-1 = Вариант А` — сохранять уточнение продавца на его языке, на другом языке показывать каталожное название; на будущее в `O-TRANSL` зафиксировано распространение серверного автоперевода и на свободные названия вне каталога; PR #314, `v0.0.133-buyer-catalog-name-locale`)
- **База:** `main` `0e7854e` (`v0.0.132-design-h1-italic`)
- **Источники:** [FEATURE_MAP.md](../../product/FEATURE_MAP.md#seller-ai-first-model-product-owner-decisions-2026-09-2425) (п. 10, решение PO 2026-09-29), [EXECUTION_PLAN.md](../../product/EXECUTION_PLAN.md) (`B-CATNAME-LOCALE`), [catalog-localization](../catalog-localization/SLICE_CONTRACT.md), [seller-showcase-editor](../seller-showcase-editor/SLICE_CONTRACT.md), [pre-publication-buyer-preview](../pre-publication-buyer-preview/SLICE_CONTRACT.md), [CUSTOMER_JOURNEY_MAP.md](../../product/CUSTOMER_JOURNEY_MAP.md).
- **Граница доставки:** mobile + RU/KK проекция каталожных названий (0 миграций БД, без машинного перевода на лету).

---

## 1. Задача пользователя и точное поведение

Покупатель переключает интерфейс на русский (`ru`) или казахский (`kk`) и видит на всех покупательских экранах название каталожного товара на своём языке, а не на языке, на котором его ввёл продавец. Карточка вне каталога (`productId === null`) продолжает показываться словами продавца как есть.

### Правило выбора отображаемого названия (`П-1 = Вариант А`, чистая детерминированная функция)

Пусть у карточки есть `offers.title` (текст продавца) и опциональная привязка к каталогу `offers.productId`. Для каталожного товара в базе уже хранятся `products.name` (RU) и строки `product_localized_names(product_id, locale, name)`.

1. **Карточка вне каталога (`productId === null`):**
   - Возвращается `{ id: null, name: offers.title }` без изменений в обеих локалях (`ru` и `kk`).
2. **Карточка привязана к каталогу (`productId !== null`):**
   - Определяем `ruName = localizedName('ru') ?? products.name` и `kkName = localizedName('kk') ?? null`.
   - Сравнение начала строки выполняется детерминированно (нормализация `trim`, сжатие пробелов, нижний регистр, `ё → е`, граница слова/знака препинания: либо точное совпадение, либо следующий символ — не буква и не цифра).
   - **При `locale === 'ru'`:**
     - Если `offers.title` начинается с `ruName` (например, `Баранина` или `Баранина, лопатка`) → показываем `offers.title` (сохраняем уточнение продавца на русском).
     - Иначе (например, продавец создал карточку на казахском `Қой еті, жауырын` или `Қой еті, жауырын, жас`, либо через алиас) → показываем `ruName` (`Баранина`).
   - **При `locale === 'kk'`:**
     - Если `kkName !== null`:
       - Если `offers.title` начинается с `kkName` (например, `Қой еті, жауырын` или `Қой еті, жауырын, жас`) → показываем `offers.title` (сохраняем уточнение продавца на казахском).
       - Иначе (например, продавец ввёл `Баранина` или `Баранина, лопатка` на русском) → показываем `kkName` (`Қой еті, жауырын`).
     - Если `kkName === null` (пробел перевода в каталоге):
       - Показываем русское название (`offers.title`, если оно начинается с `ruName`, иначе `ruName`) — без пустых строк и без выдуманного перевода.
       - В DTO передаётся технический атрибут `nameLocale: 'ru'` (используется **только** как невидимый HTML-атрибут `<h3 lang="ru">` для экранных дикторов по `WCAG 3.1.2`; **никаких видимых пометок или бейджей на экране не рисуется**, по указанию PO 2026-12-13).

### Поверхности в scope
1. **Поиск (`/` + `GET/POST /api/search`):**
   - Карточки выдачи (`search.repository.ts` → `projectBuyerOffer`). Служебное поле `resolvedProduct` (не показывается в UI) сохраняет каноническое значение `S15B-2` / `search-word-forms`.
   - **Инвариант ранжирования (`S15B-4b`):** `classifyMatchLevel` продолжает оценивать совпадение слов запроса по исходному `offers.title` продавца (`sellerTitle`), чтобы порядок выдачи **никогда не зависел от языка интерфейса**.
2. **Карточка предложения (`/offers/[id]`):** через `getBuyerOffer` → `search.repository.ts` → `projectBuyerOffer`.
3. **«Рядом» (`/nearby` + `POST /api/discovery/nearby`):** `discovery.repository.ts` (переиспользует ту же чистую проекцию `resolveBuyerOfferTitle` / `projectBuyerOffer`).
4. **Витрина точки (`/points/[id]`):** через `getBuyerPointStorefront` → `search.repository.ts` → `projectBuyerOffer`.
5. **«Сохранённое» (`/favourites` + `GET /api/favourites` + `GET /api/interests`):**
   - Доступные сохранённые карточки — через `getBuyerOffer(..., { locale })`.
   - Недоступные сохранённые карточки (`manage-favourites.ts`) — также применяют `resolveBuyerOfferTitle` по `o.product_id` (с опциональным `titleLocale?: 'ru'` для невидимого `lang` в `UnavailableCard`).
   - Отслеживаемые товары (`GET /api/interests?locale=kk` → `listBuyerInterests` → `listInterestsByUser`) — локализуют `product.name` (и опциональный `nameLocale?: 'ru'` при fallback) вместо игнорирования `locale`.
6. **Предпросмотр «как увидят покупатели» у продавца:**
   - После публикации (`/offers/[id]?preview=1`) — автоматически через `getBuyerOffer`.
   - До публикации (`POST /api/seller/card-preview` → `buildCardPreview`) — принимает опциональный `productId?: string | null` (и при его отсутствии применяет то же тихое точное разрешение `resolveProduct`, что и `catalogLink` в `card-change-sets.ts`), чтобы превью в RU и KK совпадало с реальной карточкой покупателя.

### Вне границ slice (Explicit out of scope)
- **0 миграций БД**, без новых таблиц и колонок.
- Кабинет продавца (`/seller/**`, `CardEditor`, «Моя витрина», «Быстрый прайс-лист`, `offers.title` в БД) и модерация оператора — без изменений: продавец и оператор всегда видят и редактируют исходный текст продавца.
- Автоперевод свободных названий вне каталога (зафиксировано PO на будущее в рамках `O-TRANSL`, когда подключится реальный серверный LLM).
- Видимые бейджи/пометки языка рядом с названием (не добавляются).
- `src/app/seller/kaida.css` не изменяется.

---

## 2. Сверка с CJM (`PROJECT_RULES.md` §3.1)

| Шаг CJM | Поведение в карте пути | Соответствие в этом slice |
|---|---|---|
| `P1-01.2` (Смена языка) | Язык меняется на месте без сброса запроса; перевод каталога и комментария имеют разные источники. | **Соответствует полностью:** переключение RU ↔ ҚАЗ сразу обновляет названия каталожных карточек без потери запроса. |
| `P1-02.2` (Поиск) | Поиск по RU и KK находит те же Offers; порядок не зависит от языка. | **Соответствует полностью:** `classifyMatchLevel` использует исходный `offers.title`, ранжирование неизменно. |
| `P1-04.1`, `P1-05.2`, `P1-06.1`, `P1-09`, `P1-15.1` | Название товара читается понятно в Поиске, «Рядом», на B08, в «Сохранённом» и витрине точки. | **Соответствует полностью:** единая чистая проекция покрывает все 6 покупательских поверхностей и превью продавца. |

---

## 3. Узкая ревизия закрытых контрактов (`PROJECT_RULES.md` §4)

- **[`seller-showcase-editor`](../seller-showcase-editor/SLICE_CONTRACT.md) §2 («Search by the free name»):** пересматривается абзац *«Buyers see the Seller's name as written, in any interface language (catalog translations of product names no longer change the card title)»*. Для карточек с `productId !== null` восстанавливается локализованный показ из каталога по правилу Варианта А (уточнение продавца на том же языке сохраняется; на другом языке — чистое название каталога; для `productId === null` остаются слова продавца). Соответственно обновляются проверки в `tests/integration/catalog-localization.test.ts`, `tests/e2e/localization.spec.ts`, `tests/e2e/s7-real-seller-search.spec.ts` (продавец видит алиас «мясо барана», покупатель — каноническую «Баранину») и фикстура `tests/e2e/buyer-share-offer.spec.ts`.
- **[`pre-publication-buyer-preview`](../pre-publication-buyer-preview/SLICE_CONTRACT.md) §3.3:** аддитивное опциональное поле `productId: z.uuid().nullable().optional()` в `cardPreviewBodySchema` (старые вызовы без `productId` полностью совместимы).
- **[`offer-favourites`](../offer-favourites/SLICE_CONTRACT.md) / [`S13-interests`](../S13-interests/SLICE_CONTRACT.md):** аддитивное опциональное `titleLocale` / `nameLocale` для невидимого `lang` при fallback, без изменения состава списков и правил видимости.

---

## 4. Risk flags & Verification (Seams)

- **Риски:** 0 миграций БД, 0 новых внешних сервисов; риск регрессии — случайное изменение порядка `relevance` в `kk` или поломка уточнённых названий (`Баранина, лопатка`) в `ru`.
- **Seams и доказательства (TDD red → green):**
  1. **Unit seam (`resolveBuyerOfferTitle` + `projectBuyerOffer`):** RU/KK exact catalog name, RU/KK seller clarification prefix preservation, cross-language switch (`Баранина, лопатка` → `Қой еті, жауырын` и `Қой еті, жауырын, жас` → `Баранина`), missing KK fallback (`nameLocale: 'ru'`), free-title (`productId: null`).
  2. **Integration seam (`searchOffers`, `getBuyerOffer`, `getBuyerPointStorefront`, `findNearbyOffers`, `listFavourites`, `listBuyerInterests`, `buildCardPreview`):** реальная тестовая PostgreSQL 18 БД — проверка всех 7 read-моделей в `ru` и `kk`, инварианта `classifyMatchLevel` независимо от `locale`, и недоступного избранного.
  3. **E2E seam (`tests/e2e/localization.spec.ts`, `seller-showcase-editor.spec.ts`, `saved-list-and-tracking-consent.spec.ts`):** переключение RU ↔ ҚАЗ в браузере на Поиске, B08, «Рядом», витрине точки и «Сохранённом», проверка отсутствия видимых языковых бейджей и `0 px` переполнения на `360 px` и `320 px + 200%`.
- **Финальный gate:** `pnpm lint`, `pnpm typecheck`, `pnpm test:unit`, `pnpm test:integration`, `pnpm build`, E2E (`mobile + desktop`), 2× скриншоты RU и ҚАЗ на визуальную приёмку PO, независимый **KAIDA Controller**, зелёный branch CI, merge и чекпоинт-тег.

---

## 5. Закрытие

- **PR:** #314 (`slice/buyer-catalog-name-locale`, финальный head `811e45457556d07b0a6bdeda3e6e69a5e3e2b494`), слит в `main` коммитом `f4ffbcacd629b449d493598300b107a176a37a03`.
- **Branch CI на финальном head (`811e454`):** 5/5 PASS (`KAIDA verify` PR `49077177436` и push `49077172954`, `CodeQL` `49077177440` / `150964204091`, `Dependency review` `49077177434`).
- **Merged-main CI (`f4ffbcac`):** `KAIDA verify` `49078484740` PASS; `CodeQL` `49078484779` PASS.
- **Приёмка и контроль:** визуальная приёмка PO по 6 2×-скриншотам (`360 px` RU/KK и `320 px + 200%` KK, `0 px` переполнения, «принято в PR»); независимый **KAIDA Controller** `PASS WITH NOTE — APPROVED FOR MERGE` на `811e454` (`src/app/seller/kaida.css` не изменялся, 0 миграций).
- **Чекпоинт-тег:** `v0.0.133-buyer-catalog-name-locale` на `f4ffbcacd629b449d493598300b107a176a37a03`.
